mod request;
mod script;
mod tabs;

use crate::browser_targets::BrowserTargets;
use request::Request;
use script::browser_script;
use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::{AppHandle, Manager};
use tokio::sync::oneshot;
use tokio::time::{timeout, Duration};

pub async fn execute(app: &AppHandle, input: Value) -> Result<Value, String> {
    let request: Request = serde_json::from_value(input).map_err(|_| "Invalid browser request")?;
    if request.operation == "availability" {
        return tabs::availability(app, &request).await;
    }
    if request.operation == "open" {
        return tabs::open(app, &request).await;
    }
    if matches!(request.operation.as_str(), "list" | "select" | "close") {
        return tabs::manage_tabs(app, &request).await;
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
        // An explicit zoom takes precedence over fitting the current document.
        let _ = view.eval("window.dispatchEvent(new Event('loop-browser-zoom'))");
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
