use serde::Deserialize;
use serde_json::Value;
use tauri::Url;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Request {
    pub(super) session_id: String,
    pub(super) operation: String,
    pub(super) url: Option<Url>,
    pub(super) new_tab: Option<bool>,
    pub(super) expected: Option<Value>,
    pub(super) reference: Option<String>,
    pub(super) point: Option<Value>,
    #[cfg(target_os = "macos")]
    pub(super) color: Option<crate::browser_screenshot_color::VisualColor>,
    pub(super) value: Option<String>,
    pub(super) files: Option<Value>,
    pub(super) delta_y: Option<i32>,
    pub(super) scale: Option<f64>,
    pub(super) locator: Option<Value>,
    pub(super) query: Option<Value>,
    pub(super) wait_for_text: Option<String>,
    pub(super) since: Option<String>,
    pub(super) wait: Option<bool>,
    pub(super) key: Option<String>,
    pub(super) code: Option<String>,
    pub(super) modifiers: Option<Vec<String>>,
    pub(super) hold_ms: Option<u64>,
    pub(super) caret: Option<String>,
    pub(super) tab_id: Option<uuid::Uuid>,
    pub(super) timeout_ms: Option<u64>,
}
