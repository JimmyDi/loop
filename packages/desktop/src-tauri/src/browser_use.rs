use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, Url};
use tokio::sync::oneshot;
use tokio::time::{timeout, Duration};

const BROWSER_SCRIPT: &str = include_str!("browser_use.js");
const DOM_QUERY_SCRIPT: &str = include_str!("browser_dom_query.js");

fn browser_script(operation: &str) -> Result<std::borrow::Cow<'static, str>, String> {
    let query = operation == "query";
    #[cfg(debug_assertions)]
    if std::env::var_os("LOOP_DESKTOP_DEV_NODE").is_some() {
        let file = if query {
            "src/browser_dom_query.js"
        } else {
            "src/browser_use.js"
        };
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(file);
        return std::fs::read_to_string(path)
            .map(std::borrow::Cow::Owned)
            .map_err(|error| format!("Unable to read the development browser script: {error}"));
    }
    Ok(std::borrow::Cow::Borrowed(if query {
        DOM_QUERY_SCRIPT
    } else {
        BROWSER_SCRIPT
    }))
}

#[derive(Default)]
pub struct BrowserTargets {
    visible: Mutex<HashMap<String, String>>,
    awaiting_commit: Mutex<HashSet<String>>,
    hidden: Mutex<HashMap<String, (String, Url)>>,
    terminated: Mutex<HashSet<String>>,
}

impl BrowserTargets {
    pub fn creating(&self, label: &str) {
        self.awaiting_commit.lock().unwrap().insert(label.into());
    }

    pub fn committed(&self, label: &str) {
        self.awaiting_commit.lock().unwrap().remove(label);
        self.terminated.lock().unwrap().remove(label);
    }

    #[cfg(target_os = "macos")]
    pub fn terminated(&self, label: &str) {
        self.terminated.lock().unwrap().insert(label.into());
    }

    fn ready(&self, label: &str) -> bool {
        !self.awaiting_commit.lock().unwrap().contains(label)
    }

    pub fn show(&self, label: &str, session: String) {
        self.visible.lock().unwrap().insert(label.into(), session);
    }

    pub fn hide(&self, label: &str, address: Option<Url>) {
        let owner = self.visible.lock().unwrap().remove(label);
        if let (Some(owner), Some(address)) = (owner, address.filter(crate::browser::web_url)) {
            self.hidden.lock().unwrap().insert(owner, (label.into(), address));
        }
    }

    pub fn forget(&self, label: &str) {
        self.hide(label, None);
        self.hidden.lock().unwrap().retain(|_, (previous, _)| previous != label);
        self.terminated.lock().unwrap().remove(label);
        self.awaiting_commit.lock().unwrap().remove(label);
    }

    fn target(&self, session: &str) -> Result<String, String> {
        let targets = self.visible.lock().unwrap();
        let mut matches = targets.iter().filter(|(_, owner)| *owner == session);
        let (label, _) = matches
            .next()
            .ok_or("Open a browser tab in this chat first")?;
        if matches.next().is_some() {
            return Err("The active browser tab is changing. Try again.".into());
        }
        Ok(label.clone())
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Request {
    session_id: String,
    operation: String,
    url: Option<Url>,
    new_tab: Option<bool>,
    expected: Option<Value>,
    reference: Option<String>,
    point: Option<Value>,
    #[cfg(target_os = "macos")]
    color: Option<crate::browser_screenshot_color::VisualColor>,
    value: Option<String>,
    files: Option<Value>,
    delta_y: Option<i32>,
    scale: Option<f64>,
    locator: Option<Value>,
    query: Option<Value>,
    wait_for_text: Option<String>,
    since: Option<String>,
    wait: Option<bool>,
    key: Option<String>,
    code: Option<String>,
    modifiers: Option<Vec<String>>,
    hold_ms: Option<u64>,
    caret: Option<String>,
    tab_id: Option<uuid::Uuid>,
    timeout_ms: Option<u64>,
}

pub async fn execute(app: &AppHandle, input: Value) -> Result<Value, String> {
    let request: Request = serde_json::from_value(input).map_err(|_| "Invalid browser request")?;
    if request.operation == "availability" {
        return availability(app, &request).await;
    }
    if request.operation == "open" {
        return open(app, &request).await;
    }
    if matches!(request.operation.as_str(), "list" | "select" | "close") {
        return manage_tabs(app, &request).await;
    }
    if !matches!(
        request.operation.as_str(),
        "inspect" | "snapshot" | "screenshot" | "focusPointer" | "describe" | "click" | "clickAt" | "hover" | "fill" | "typeText" | "press" | "submit"
            | "scroll" | "zoom" | "find" | "back" | "forward" | "reload" | "query" | "setFiles"
            | "dropFiles" | "chooseFiles" | "fileSelection"
    ) {
        return Err("Unsupported browser operation".into());
    }
    #[cfg(not(target_os = "macos"))]
    if request.operation == "hover" {
        return Err("Hover is unavailable in this WebView. Use Chromium to hover.".into());
    }
    #[cfg(not(target_os = "macos"))]
    if request.operation == "clickAt" {
        return Err("Screenshot clicks are unavailable in this WebView. Use Chromium to click.".into());
    }
    let targets = app.state::<BrowserTargets>();
    let label = targets.target(&request.session_id)?;
    // WKWebView evaluations queued by Wry before the first commit lose their callbacks.
    if !targets.ready(&label) {
        return Err("Browser page is not ready".into());
    }
    let view = app
        .get_webview(&label)
        .ok_or("Browser tab is no longer available")?;
    let address = view.url().map_err(|_| "Browser address is unavailable")?;
    if !matches!(address.scheme(), "http" | "https") {
        return Err("Browser page is not ready".into());
    }
    let origin = address.origin().ascii_serialization();
    if request.operation == "inspect" {
        return Ok(json!({"tab":label,"origin":origin,"address":address.as_str()}));
    }
    let observe = matches!(request.operation.as_str(), "snapshot" | "find" | "query");
    if request.expected.as_ref().and_then(|v| v["tab"].as_str()) != Some(label.as_str())
        || request.expected.as_ref().and_then(|v| v["origin"].as_str()) != Some(origin.as_str())
        || (!observe && request
            .expected
            .as_ref()
            .and_then(|v| v["address"].as_str())
            != Some(address.as_str()))
    {
        return Err("Browser tab or site changed. Take a new snapshot.".into());
    }
    if request.operation == "focusPointer" {
        #[cfg(target_os = "macos")]
        crate::browser_hover::focus_pointer(&view).await?;
        return Ok(json!({}));
    }
    #[cfg(target_os = "macos")]
    if request.operation == "hover" {
        crate::browser_hover::focus_pointer(&view).await?;
        if targets.target(&request.session_id)? != label || view.url().ok().as_ref() != Some(&address) {
            return Err("Browser tab or site changed. Observe the target again.".into());
        }
    }
    if request.operation == "zoom" {
        let scale = request
            .scale
            .filter(|scale| (0.5..=2.0).contains(scale))
            .ok_or("Browser page zoom must be between 50% and 200%")?;
        view.set_zoom(scale).map_err(|error| error.to_string())?;
        return Ok(json!({"performed": "zoom", "scale": scale}));
    }
    if request.operation == "reload" {
        view.reload().map_err(|error| error.to_string())?;
        return Ok(json!({"performed": "reload"}));
    }
    if request.operation == "screenshot" {
        #[cfg(not(target_os = "macos"))]
        return Err("Screenshots are unavailable in this WebView. Use Chromium to capture the page.".into());
        #[cfg(target_os = "macos")]
        {
            let budget = Duration::from_millis(request.timeout_ms.unwrap_or(5_000).min(5_000));
            let point = request.point.as_ref().map(|value| (value["x"].as_f64(), value["y"].as_f64()))
                .and_then(|(x, y)| Some((x?, y?)));
            let data = crate::browser_screenshot::screenshot(&view, budget, request.color, point).await?;
            if targets.target(&request.session_id)? != label || view.url().ok().as_ref() != Some(&address) {
                return Err("Browser tab or site changed. Take a new screenshot.".into());
            }
            return Ok(data);
        }
    }
    let args = json!({"operation": request.operation, "origin": origin,
        "address": address.as_str(), "reference": request.reference, "value": request.value, "point": request.point,
        "files": request.files,
        "deltaY": request.delta_y, "locator": request.locator, "query": request.query,
        "waitForText": request.wait_for_text, "since": request.since, "wait": request.wait, "key": request.key,
        "code": request.code, "modifiers": request.modifiers, "holdMs": request.hold_ms, "caret": request.caret,
        "expected": request.expected});
    let source = browser_script(&request.operation)?;
    let source = source.trim_end().trim_end_matches(';');
    // Returning a string works on both WKWebView and WebView2.
    let script = format!("JSON.stringify(({source})({args}))");
    let (send, receive) = oneshot::channel();
    let send = Mutex::new(Some(send));
    view.eval_with_callback(script, move |result| {
        if let Some(send) = send.lock().unwrap().take() {
            let _ = send.send(result);
        }
    })
    .map_err(|_| "Unable to evaluate browser operation")?;
    let result = timeout(Duration::from_millis(request.timeout_ms.unwrap_or(5_000).min(5_000)), receive)
        .await
        .map_err(|_| "Browser operation timed out")?
        .map_err(|_| "Browser operation was interrupted")?;
    let result: String = serde_json::from_str(&result).map_err(|_| "Invalid browser response")?;
    if result.len() > 128_000 {
        return Err("Browser response exceeded its size limit".into());
    }
    let result: Value = serde_json::from_str(&result).map_err(|_| "Invalid browser response")?;
    if let Some(error) = result["error"].as_str() {
        return Err(error.into());
    }
    if result["ok"] != true {
        return Err("Browser page did not return a result".into());
    }
    #[cfg(target_os = "macos")]
    if matches!(request.operation.as_str(), "hover" | "clickAt") {
        let point = serde_json::from_value(result["value"].clone())
            .map_err(|_| "Invalid browser pointer position")?;
        if targets.target(&request.session_id)? != label || view.url().ok().as_ref() != Some(&address) {
            return Err("Browser tab or site changed. Observe the target again.".into());
        }
        crate::browser_hover::pointer(&view, point, request.operation == "clickAt").await?;
        return Ok(json!({"performed": request.operation}));
    }
    Ok(result["value"].clone())
}

async fn availability(app: &AppHandle, request: &Request) -> Result<Value, String> {
    let targets = app.state::<BrowserTargets>();
    let view = targets.target(&request.session_id).ok().and_then(|label| app.get_webview(&label));
    let active = view.as_ref().and_then(|view| view.url().ok()).filter(crate::browser::web_url);
    let hidden = targets.hidden.lock().unwrap().get(&request.session_id).map(|(_, url)| url.clone());
    let terminated = view.as_ref().is_some_and(|view| targets.terminated.lock().unwrap().contains(view.label()));
    let reason = if crate::browser_availability::screen_locked() {
        Some("locked")
    } else if crate::browser_availability::window_hidden(app).await {
        Some("hidden")
    } else if terminated || (view.is_none() && (hidden.is_some() || manage_tabs(app, request).await.is_err())) {
        Some("unavailable")
    } else {
        None
    };
    Ok(json!({"address": active.or(hidden), "reason": reason}))
}

async fn manage_tabs(app: &AppHandle, request: &Request) -> Result<Value, String> {
    let operation = if request.operation == "availability" { "list" } else { request.operation.as_str() };
    let main = app.get_webview("main").ok_or("Desktop browser is unavailable")?;
    let detail = json!({
        "sessionId": request.session_id,
        "action": operation,
        "id": request.tab_id.map(|id| id.to_string()),
        "url": request.expected.as_ref().and_then(|expected| expected["url"].as_str()),
    });
    let script = format!(
        "(() => {{ const detail = {detail}; window.dispatchEvent(new CustomEvent('loop:browser-tabs', {{detail}})); return JSON.stringify(detail.result ?? null); }})()"
    );
    let (send, receive) = oneshot::channel();
    let send = Mutex::new(Some(send));
    main.eval_with_callback(script, move |result| {
        if let Some(send) = send.lock().unwrap().take() {
            let _ = send.send(result);
        }
    })
    .map_err(|_| "Unable to request browser tabs")?;
    timeout(Duration::from_millis(if request.operation == "availability" { 700 } else { 5_000 }), async {
        let response = receive.await.map_err(|_| "Browser request was interrupted")?;
        let encoded: String = serde_json::from_str(&response).map_err(|_| "Invalid tab response")?;
        let result: Value = serde_json::from_str(&encoded).map_err(|_| "Invalid tab response")?;
        if result.is_null() {
            return Err("The browser tab or active chat is unavailable");
        }
        if operation == "select" {
            let id = request.tab_id.ok_or("A browser tab ID is required")?;
            let label = format!("browser-{id}");
            let targets = app.state::<BrowserTargets>();
            while targets.target(&request.session_id).ok().as_deref() != Some(label.as_str()) {
                tokio::time::sleep(Duration::from_millis(25)).await;
            }
        }
        Ok(result)
    })
    .await
    .map_err(|_| "The browser tab request timed out")?
    .map_err(str::to_string)
}

async fn open(app: &AppHandle, request: &Request) -> Result<Value, String> {
    let main = app.get_webview("main").ok_or("Desktop browser is unavailable")?;
    let origin = main.url().map_err(|_| "Desktop interface address is unavailable")?.origin();
    let url = request
        .url
        .as_ref()
        .filter(|url| crate::browser::web_url(url) && url.origin() != origin)
        .ok_or("This address cannot open in the browser pane")?;
    let targets = app.state::<BrowserTargets>();
    let new_tab = request.new_tab.unwrap_or(false);
    if !new_tab && active_tab_at(app, &targets, &request.session_id, url, None).is_some() {
        return Ok(json!({"opened": url.as_str()}));
    }
    let id = uuid::Uuid::new_v4();
    let requested_label = format!("browser-{id}");
    let detail = json!({"id": id.to_string(), "sessionId": request.session_id, "url": url.as_str(), "newTab": new_tab});
    let script = format!(
        "(() => {{ const detail = {detail}; const accepted = !window.dispatchEvent(new CustomEvent('loop:browser-open', {{detail, cancelable: true}})); return JSON.stringify({{handled: detail.handled === true || accepted, selectedId: detail.selectedId ?? (accepted ? detail.id : null)}}); }})()"
    );
    let (send, receive) = oneshot::channel();
    let send = Mutex::new(Some(send));
    main.eval_with_callback(script, move |result| {
        if let Some(send) = send.lock().unwrap().take() {
            let _ = send.send(result);
        }
    })
    .map_err(|_| "Unable to request a browser tab")?;

    timeout(Duration::from_secs(5), async {
        let selected = match timeout(Duration::from_secs(2), receive).await {
            Ok(Ok(response)) => open_reply(&response),
            Ok(Err(_)) => Err("The desktop browser open response was interrupted"),
            Err(_) => Err("The desktop browser did not reply to the open request"),
        };
        let selected = match selected {
            Ok(selected) => selected,
            Err(error) => {
                // The UI can create the tab before its reply reaches the native host.
                let recovery = timeout(Duration::from_millis(750), async {
                    loop {
                        if active_tab_at(app, &targets, &request.session_id, url, new_tab.then_some(requested_label.as_str())).is_some() {
                            break;
                        }
                        tokio::time::sleep(Duration::from_millis(25)).await;
                    }
                }).await;
                return if recovery.is_ok() { Ok(json!({"opened": url.as_str()})) } else { Err(error) };
            }
        };
        if new_tab && selected != id {
            return Err("The desktop returned a different tab for the new-tab request");
        }
        let label = format!("browser-{selected}");
        while targets.target(&request.session_id).ok().as_deref() != Some(label.as_str()) {
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
        if selected != id {
            let view = app.get_webview(&label).ok_or("Browser tab is no longer available")?;
            let previous = view.url().map_err(|_| "Browser address is unavailable")?;
            if &previous != url {
                view.navigate(url.clone()).map_err(|_| "Unable to navigate the browser tab")?;
                loop {
                    if targets.target(&request.session_id).ok().as_deref() != Some(label.as_str()) {
                        return Err("The active browser tab changed during navigation");
                    }
                    if view.url().is_ok_and(|current| current != previous) {
                        break;
                    }
                    tokio::time::sleep(Duration::from_millis(25)).await;
                }
            }
        }
        Ok(json!({"opened": url.as_str()}))
    })
    .await
    .map_err(|_| "The browser tab did not become visible or finish opening the address")?
    .map_err(str::to_string)
}

fn active_tab_at(app: &AppHandle, targets: &BrowserTargets, session: &str, url: &Url, required_label: Option<&str>) -> Option<()> {
    let label = targets.target(session).ok()?;
    if required_label.is_some_and(|required| required != label.as_str()) {
        return None;
    }
    let current = app.get_webview(&label)?.url().ok()?;
    (&current == url).then_some(())
}

fn open_reply(response: &str) -> Result<uuid::Uuid, &'static str> {
    const INVALID: &str = "The desktop browser did not confirm the selected tab";
    let mut reply: Value = serde_json::from_str(response).map_err(|_| INVALID)?;
    if let Some(encoded) = reply.as_str() {
        if let Ok(id) = uuid::Uuid::parse_str(encoded) {
            return Ok(id);
        }
        reply = serde_json::from_str(encoded).map_err(|_| INVALID)?;
    }
    if let Some(id) = reply["selectedId"].as_str().and_then(|id| uuid::Uuid::parse_str(id).ok()) {
        return Ok(id);
    }
    if reply["handled"].as_bool() == Some(false) && reply["selectedId"].is_null() {
        return Err("This chat is not currently bound to the Loop Desktop browser");
    }
    Err(INVALID)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn browser_target_waits_for_the_first_commit_even_if_hidden_and_shown() {
        let targets = BrowserTargets::default();
        targets.creating("browser-a");
        targets.show("browser-a", "chat".into());
        assert_eq!(targets.target("chat").unwrap(), "browser-a");
        assert!(!targets.ready("browser-a"));
        targets.hide("browser-a", None);
        targets.show("browser-a", "chat".into());
        assert!(!targets.ready("browser-a"));
        targets.committed("browser-a");
        assert!(targets.ready("browser-a"));
        targets.creating("browser-b");
        targets.forget("browser-b");
        assert!(targets.ready("browser-b"));
    }

    #[test]
    fn hidden_browser_addresses_are_scoped_to_the_chat() {
        let targets = BrowserTargets::default();
        let first = Url::parse("https://example.test/first").unwrap();
        let second = Url::parse("https://example.test/second").unwrap();
        targets.show("browser-a", "chat-a".into());
        targets.hide("browser-a", Some(first.clone()));
        targets.show("browser-b", "chat-b".into());
        targets.hide("browser-b", Some(second.clone()));
        assert_eq!(targets.hidden.lock().unwrap()["chat-a"].1, first);
        assert_eq!(targets.hidden.lock().unwrap()["chat-b"].1, second);
        targets.forget("browser-a");
        assert!(!targets.hidden.lock().unwrap().contains_key("chat-a"));
    }

    #[test]
    fn open_reply_decodes_tab_id_and_distinguishes_failure_types() {
        let id = uuid::Uuid::new_v4();
        let payload = json!({"handled": true, "selectedId": id.to_string()});
        assert_eq!(open_reply(&payload.to_string()), Ok(id));
        assert_eq!(open_reply(&json!(payload.to_string()).to_string()), Ok(id));
        assert_eq!(open_reply(&json!(id.to_string()).to_string()), Ok(id));
        assert_eq!(
            open_reply(r#"{"handled":false,"selectedId":null}"#),
            Err("This chat is not currently bound to the Loop Desktop browser")
        );
        assert_eq!(
            open_reply(r#"{"handled":true,"selectedId":"invalid"}"#),
            Err("The desktop browser did not confirm the selected tab")
        );
    }
}
