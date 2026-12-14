use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, Url};
use tokio::sync::oneshot;
use tokio::time::{timeout, Duration};

use super::request::Request;
use crate::browser_targets::BrowserTargets;

pub(super) async fn availability(app: &AppHandle, request: &Request) -> Result<Value, String> {
    let targets = app.state::<BrowserTargets>();
    let view = targets.target(&request.session_id).ok().and_then(|label| app.get_webview(&label));
    let active = view.as_ref().and_then(|view| view.url().ok()).filter(crate::browser::web_url);
    let hidden = targets.hidden_address(&request.session_id);
    let terminated = view.as_ref().is_some_and(|view| targets.is_terminated(view.label()));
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

pub(super) async fn manage_tabs(app: &AppHandle, request: &Request) -> Result<Value, String> {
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

pub(super) async fn open(app: &AppHandle, request: &Request) -> Result<Value, String> {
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
