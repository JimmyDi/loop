use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Mutex;
use tauri::{AppHandle, Manager};
use tokio::sync::oneshot;
use tokio::time::{timeout, Duration};

#[derive(Default)]
pub struct BrowserTargets(Mutex<HashMap<String, String>>);

impl BrowserTargets {
    pub fn show(&self, label: &str, session: String) {
        self.0.lock().unwrap().insert(label.into(), session);
    }

    pub fn hide(&self, label: &str) {
        self.0.lock().unwrap().remove(label);
    }

    fn target(&self, session: &str) -> Result<String, String> {
        let targets = self.0.lock().unwrap();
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
    expected: Option<Value>,
    reference: Option<String>,
    value: Option<String>,
}

pub async fn execute(app: &AppHandle, input: Value) -> Result<Value, String> {
    let request: Request = serde_json::from_value(input).map_err(|_| "Invalid browser request")?;
    if !matches!(
        request.operation.as_str(),
        "inspect" | "snapshot" | "describe" | "click" | "fill"
    ) {
        return Err("Unsupported browser operation".into());
    }
    let targets = app.state::<BrowserTargets>();
    let label = targets.target(&request.session_id)?;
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
    if request.expected.as_ref().and_then(|v| v["tab"].as_str()) != Some(label.as_str())
        || request.expected.as_ref().and_then(|v| v["origin"].as_str()) != Some(origin.as_str())
        || request
            .expected
            .as_ref()
            .and_then(|v| v["address"].as_str())
            != Some(address.as_str())
    {
        return Err("Browser tab or site changed. Take a new snapshot.".into());
    }
    let args = json!({"operation": request.operation, "origin": origin,
        "address": address.as_str(), "reference": request.reference, "value": request.value, "expected": request.expected});
    let source = include_str!("browser_use.js")
        .trim_end()
        .trim_end_matches(';');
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
    let result = timeout(Duration::from_secs(5), receive)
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
    Ok(result["value"].clone())
}
