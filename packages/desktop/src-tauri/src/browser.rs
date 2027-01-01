use crate::browser_targets::BrowserTargets;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use serde::Deserialize;
use tauri::webview::{NewWindowResponse, PermissionResponse, WebviewBuilder};
use tauri::{LogicalPosition, LogicalSize, Manager, Rect, Url, Webview, WebviewUrl};

pub(crate) const DISABLE_DEFAULT_CONTEXT_MENU: &str =
    "window.addEventListener('contextmenu', event => event.preventDefault(), true);";

#[derive(Default, Clone)]
pub struct BrowserTitles(Arc<Mutex<HashMap<String, TabState>>>);

#[derive(Default)]
struct TabState {
    title: Option<String>,
    #[cfg(not(target_os = "macos"))]
    loading: bool,
}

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
    Navigate {
        url: Url,
    },
    OpenExternal {
        url: Url,
    },
    Location,
    Title,
    Status,
}

pub(crate) fn web_url(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https")
        && url.host().is_some()
        && url.username().is_empty()
        && url.password().is_none()
}

fn allowed_destination(url: &Url, interface: &Url) -> bool {
    web_url(url) && url.origin() != interface.origin()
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
    let native = |error: tauri::Error| error.to_string();
    match request {
        Request::Show {
            url,
            bounds,
            session,
        } => {
            let interface = webview.url().map_err(native)?;
            let allowed = move |url: &Url| allowed_destination(url, &interface);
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
                    .initialization_script(include_str!("browser-fit.js"))
                    .initialization_script(include_str!("browser-links.js"))
                    .focused(false)
                    .devtools(false)
                    .disable_drag_drop_handler()
                    .on_navigation(allowed)
                    .on_page_load(|view, payload| {
                        let started =
                            matches!(payload.event(), tauri::webview::PageLoadEvent::Started);
                        #[cfg(not(target_os = "macos"))]
                        {
                            view.state::<BrowserTitles>()
                                .0
                                .lock()
                                .unwrap()
                                .entry(view.label().into())
                                .or_default()
                                .loading = started;
                        }
                        if started {
                            view.state::<BrowserTargets>().committed(view.label());
                        }
                    })
                    .on_document_title_changed(move |view, title| {
                        let title = title.split_whitespace().collect::<Vec<_>>().join(" ");
                        title_store
                            .0
                            .lock()
                            .unwrap()
                            .entry(view.label().to_string())
                            .or_default()
                            .title = Some(title.chars().take(200).collect());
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
                if let Err(error) =
                    webview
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
        Request::Navigate { url } => {
            if !allowed_destination(&url, &webview.url().map_err(native)?) {
                return Err("This address cannot open in the browser pane".into());
            }
            tab.ok_or("Browser tab is no longer available")?
                .navigate(url)
                .map_err(native)?;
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
                    Request::Title => {
                        return Ok(titles
                            .0
                            .lock()
                            .unwrap()
                            .get(&label)
                            .and_then(|state| state.title.clone()))
                    }
                    Request::Status => {
                        let title = titles
                            .0
                            .lock()
                            .unwrap()
                            .get(&label)
                            .and_then(|state| state.title.clone());
                        #[cfg(target_os = "macos")]
                        let (url, loading, progress) = webkit_status(&tab).await?;
                        #[cfg(not(target_os = "macos"))]
                        let (url, loading, progress) = (
                            tab.url().ok().map(|url| url.to_string()),
                            titles
                                .0
                                .lock()
                                .unwrap()
                                .get(&label)
                                .is_some_and(|state| state.loading),
                            None::<f64>,
                        );
                        return Ok(Some(serde_json::json!({"url":url,"title":title,"loading":loading,"progress":progress}).to_string()));
                    }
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

#[cfg(target_os = "macos")]
async fn webkit_status(tab: &Webview) -> Result<(Option<String>, bool, Option<f64>), String> {
    let (send, receive) = tokio::sync::oneshot::channel();
    tab.with_webview(move |platform| {
        // Tauri runs this callback on the main thread with a live WKWebView.
        let (url, loading, progress) = unsafe {
            let view = &*platform.inner().cast::<objc2_web_kit::WKWebView>();
            (
                view.URL()
                    .and_then(|url| url.absoluteString())
                    .map(|url| url.to_string()),
                view.isLoading(),
                view.estimatedProgress(),
            )
        };
        let _ = send.send((url, loading, Some(progress)));
    })
    .map_err(|error| error.to_string())?;
    tokio::time::timeout(std::time::Duration::from_secs(2), receive)
        .await
        .map_err(|_| "Browser status timed out")?
        .map_err(|_| "Browser tab closed".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn address_bar_navigation_checks_the_same_origin_boundary_as_new_tabs() {
        let interface = Url::parse("https://loop.example/").unwrap();
        for (value, allowed) in [
            ("https://example.org/docs", true),
            ("http://localhost:3000/", true),
            ("https://loop.example/path", false),
            ("https://user@example.org/", false),
            ("file:///sample", false),
        ] {
            let request: Request = serde_json::from_value(serde_json::json!({
                "action": "navigate", "url": value
            }))
            .unwrap();
            let Request::Navigate { url } = request else {
                panic!("expected navigation")
            };
            assert_eq!(allowed_destination(&url, &interface), allowed);
        }
    }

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
