use crate::browser_targets::BrowserTargets;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use serde::Deserialize;
use tauri::webview::{NewWindowResponse, PermissionResponse, WebviewBuilder};
use tauri::{LogicalPosition, LogicalSize, Manager, Rect, Url, Webview, WebviewUrl};

pub(crate) const DISABLE_DEFAULT_CONTEXT_MENU: &str =
    "window.addEventListener('contextmenu', event => event.preventDefault(), true);";

#[derive(Default, Clone)]
pub struct BrowserTitles(Arc<Mutex<HashMap<String, String>>>);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Bounds {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

impl Bounds {
    fn rect(self) -> Result<Rect, String> {
        if [self.x, self.y, self.width, self.height]
            .iter()
            .any(|value| !value.is_finite() || *value < 0.0)
            || self.width < 1.0
            || self.height < 1.0
        {
            return Err("Invalid browser bounds".into());
        }
        Ok(Rect {
            position: LogicalPosition::new(self.x, self.y).into(),
            size: LogicalSize::new(self.width, self.height).into(),
        })
    }
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub enum Request {
    Show {
        url: Url,
        bounds: Bounds,
        session: Option<String>,
    },
    Hide,
    Close,
    Back,
    Forward,
    Reload,
    OpenExternal {
        url: Url,
    },
    Location,
    Title,
}

pub(crate) fn web_url(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https")
        && url.host().is_some()
        && url.username().is_empty()
        && url.password().is_none()
}

pub fn open_external(url: &Url) -> Result<(), String> {
    if !web_url(url) {
        return Err("Expected an HTTP or HTTPS address".into());
    }
    #[cfg(target_os = "macos")]
    let launcher = "open";
    #[cfg(target_os = "windows")]
    let launcher = "explorer.exe";
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let launcher = "xdg-open";
    std::process::Command::new(launcher)
        .arg(url.as_str())
        .spawn()
        .map(|_| ())
        .map_err(|error| error.to_string())
}

pub fn close_tabs(window: &tauri::Window) {
    for tab in window
        .webviews()
        .into_iter()
        .filter(|tab| tab.label().starts_with("browser-"))
    {
        let targets = window.state::<BrowserTargets>();
        targets.hide(tab.label(), None);
        if tab.close().is_ok() {
            targets.forget(tab.label());
            window
                .state::<BrowserTitles>()
                .0
                .lock()
                .unwrap()
                .remove(tab.label());
        }
    }
}

#[tauri::command]
pub async fn browser_tab(
    webview: Webview,
    id: String,
    request: Request,
) -> Result<Option<String>, String> {
    if webview.label() != "main" || uuid::Uuid::parse_str(&id).is_err() {
        return Err("Invalid browser tab".into());
    }
    let app = webview.app_handle();
    let titles = app.state::<BrowserTitles>().inner().clone();
    let label = format!("browser-{id}");
    let tab = app.get_webview(&label);
    let app_origin = webview.url().map_err(|error| error.to_string())?.origin();
    let allowed = move |url: &Url| web_url(url) && url.origin() != app_origin;
    let native = |error: tauri::Error| error.to_string();
    match request {
        Request::Show {
            url,
            bounds,
            session,
        } => {
            if !allowed(&url) {
                return Err("This address cannot open in the browser pane".into());
            }
            let bounds = bounds.rect()?;
            if let Some(tab) = tab {
                tab.set_bounds(bounds).map_err(native)?;
                tab.show().map_err(native)?;
            } else {
                let title_store = titles.clone();
                let builder = WebviewBuilder::new(label.clone(), WebviewUrl::External(url))
                    .initialization_script(DISABLE_DEFAULT_CONTEXT_MENU)
                    .focused(false)
                    .devtools(false)
                    .disable_drag_drop_handler()
                    .on_navigation(allowed)
                    .on_page_load(|view, payload| {
                        if matches!(payload.event(), tauri::webview::PageLoadEvent::Started) {
                            view.state::<BrowserTargets>().committed(view.label());
                        }
                    })
                    .on_document_title_changed(move |view, title| {
                        let title = title.split_whitespace().collect::<Vec<_>>().join(" ");
                        title_store
                            .0
                            .lock()
                            .unwrap()
                            .insert(view.label().to_string(), title.chars().take(200).collect());
                    })
                    .on_new_window(|_, _| NewWindowResponse::Deny)
                    .on_permission_request(|_, _| PermissionResponse::Deny)
                    .on_download(|_, event| {
                        !matches!(event, tauri::webview::DownloadEvent::Requested { .. })
                    });
                #[cfg(target_os = "macos")]
                let builder = builder.data_store_identifier(*b"loop-browser-tab");
                #[cfg(target_os = "windows")]
                let builder = builder
                    .data_directory(app.path().app_data_dir().map_err(native)?.join("browser"));
                let targets = app.state::<BrowserTargets>();
                targets.creating(&label);
                if let Err(error) = webview
                    .window()
                    .add_child(builder, bounds.position, bounds.size)
                {
                    targets.forget(&label);
                    return Err(native(error));
                }
            }
            if let Some(session) = session {
                app.state::<BrowserTargets>().show(&label, session);
            }
        }
        Request::OpenExternal { url } => open_external(&url)?,
        request => {
            if let Some(tab) = tab {
                match request {
                    Request::Hide => {
                        app.state::<BrowserTargets>().hide(&label, tab.url().ok());
                        tab.hide().map_err(native)?;
                    }
                    Request::Close => {
                        let targets = app.state::<BrowserTargets>();
                        targets.hide(&label, tab.url().ok());
                        tab.close().map_err(native)?;
                        targets.forget(&label);
                        titles.0.lock().unwrap().remove(&label);
                    }
                    Request::Title => return Ok(titles.0.lock().unwrap().get(&label).cloned()),
                    Request::Back => tab.eval("history.back()").map_err(native)?,
                    Request::Forward => tab.eval("history.forward()").map_err(native)?,
                    Request::Reload => tab.reload().map_err(native)?,
                    Request::Location => {
                        return tab.url().map(|url| Some(url.to_string())).map_err(native)
                    }
                    _ => unreachable!(),
                }
            }
        }
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_development_and_public_urls_but_only_without_credentials() {
        for (url, allowed) in [
            ("http://127.0.0.1:4173/", true),
            ("https://example.com", true),
            ("https://user:password@example.com", false),
            ("javascript:alert(1)", false),
            ("file:///example", false),
        ] {
            assert_eq!(web_url(&Url::parse(url).unwrap()), allowed, "{url}");
        }
    }
}
