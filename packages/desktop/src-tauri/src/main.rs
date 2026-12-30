#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(target_os = "macos")]
mod artifact_download;
#[cfg(target_os = "macos")]
mod diagnostic_export;
mod backend;
mod browser;
mod browser_availability;
#[cfg(target_os = "macos")]
mod browser_hover;
#[cfg(target_os = "macos")]
mod browser_screenshot;
#[cfg(target_os = "macos")]
mod browser_screenshot_color;
mod browser_targets;
mod browser_use;
mod terminal;
mod terminal_process;
mod updater;
#[cfg(target_os = "macos")]
mod window_frame;

use serde_json::json;
use tauri::Manager;
use tokio::sync::mpsc;

fn main() {
    let smoke = std::env::args().any(|argument| argument == "--smoke-test");
    let (events, receiver) = mpsc::channel::<String>(32);
    let close_events = events.clone();
    let quit_events = events.clone();
    let mut builder = tauri::Builder::default();
    if !smoke {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_window("main") {
                let _ = window.set_focus();
            }
        }));
    }
    #[cfg(target_os = "macos")]
    let builder = builder.menu(|app| {
        use tauri::menu::{AboutMetadata, Menu, MenuItemKind, PredefinedMenuItem};

        let menu = Menu::default(app)?;
        // Tauri puts its native About item first in the macOS application menu.
        if let Some(MenuItemKind::Submenu(application)) = menu.items()?.first() {
            if let Some(MenuItemKind::Predefined(default_about)) = application.items()?.first() {
                let package = app.package_info();
                let about = PredefinedMenuItem::about(
                    app,
                    Some(&format!("About {}", package.name)),
                    Some(AboutMetadata {
                        name: Some(package.name.clone()),
                        version: Some(package.version.to_string()),
                        copyright: app.config().bundle.copyright.clone(),
                        icon: app.default_window_icon().cloned(),
                        ..Default::default()
                    }),
                )?;
                application.remove(default_about)?;
                application.insert(&about, 0)?;
            }
        }
        Ok(menu)
    });
    #[cfg(target_os = "macos")]
    let builder = builder.on_web_content_process_terminate(|view| {
        if view.label().starts_with("browser-") {
            view.state::<browser_targets::BrowserTargets>()
                .terminated(view.label());
        }
    });
    #[cfg(target_os = "macos")]
    let builder = builder.invoke_handler(tauri::generate_handler![
        browser::browser_tab,
        terminal::terminal_tab,
        artifact_download::open_artifact_downloads,
        diagnostic_export::save_diagnostics
    ]);
    #[cfg(not(target_os = "macos"))]
    let builder = builder.invoke_handler(tauri::generate_handler![
        browser::browser_tab,
        terminal::terminal_tab
    ]);
    builder
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(terminal::Terminals::default())
        .manage(browser::BrowserTitles::default())
        .manage(browser_targets::BrowserTargets::default())
        .setup(move |app| {
            let data = if smoke {
                std::path::PathBuf::from(std::env::var("LOOP_DESKTOP_SMOKE_DIR")?)
            } else {
                app.path().app_data_dir()?
            };
            std::fs::create_dir_all(&data)?;
            let resources = if cfg!(debug_assertions) {
                std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../dist")
            } else {
                app.path().resource_dir()?.join("runtime")
            };
            let backend = tauri::async_runtime::block_on(backend::Backend::start(
                resources,
                data.clone(),
                smoke.then(|| data.join("data")),
                events,
                (!smoke).then(|| app.handle().clone()),
            ))
            .map_err(std::io::Error::other)?;
            if smoke {
                tauri::async_runtime::block_on(async {
                    let prepared = backend.request("prepare", json!({"stop": false})).await?;
                    if prepared != true {
                        return Err("Smoke test backend was busy".to_string());
                    }
                    backend.shutdown().await
                })
                .map_err(std::io::Error::other)?;
                std::fs::write(data.join("passed"), "desktop-ready")?;
                app.handle().exit(0);
                return Ok(());
            }
            let address: tauri::Url = backend.url.parse()?;
            let origin = address.origin();
            app.add_capability(
                json!({
                    "identifier": "desktop-browser",
                    "webviews": ["main"],
                    "local": false,
                    "remote": { "urls": [format!("{}/*", origin.ascii_serialization())] },
                    "permissions": ["allow-browser-tab", "allow-terminal-tab"]
                })
                .to_string(),
            )?;
            #[cfg(target_os = "macos")]
            app.add_capability(
                json!({
                    "identifier": "desktop-window",
                    "webviews": ["main"],
                    "local": false,
                    "remote": { "urls": [format!("{}/*", origin.ascii_serialization())] },
                    "permissions": ["core:window:allow-start-dragging", "core:window:allow-set-badge-count", "allow-open-artifact-downloads", "allow-save-diagnostics"]
                })
                .to_string(),
            )?;
            let mut bootstrap = address.clone();
            bootstrap.set_path("/__desktop/bootstrap");
            bootstrap
                .query_pairs_mut()
                .append_pair("token", &backend.token);
            let initial_script = r#"
                document.addEventListener('click', (event) => {
                    const anchor = event.target.closest?.('a[target="_blank"]');
                    if (!event.defaultPrevented && anchor && ['http:', 'https:'].includes(anchor.protocol)) {
                        event.preventDefault(); location.href = anchor.href;
                    }
                });
            "#;
            let config = tauri::utils::config::WindowConfig {
                label: "main".into(),
                url: tauri::WebviewUrl::External(bootstrap),
                title: "Loop".into(),
                width: 1200.0,
                height: 800.0,
                min_width: Some(800.0),
                min_height: Some(540.0),
                ..Default::default()
            };
            #[cfg(target_os = "macos")]
            let config = tauri::utils::config::WindowConfig {
                transparent: true,
                title_bar_style: tauri::TitleBarStyle::Overlay,
                hidden_title: true,
                // With multiple webviews the native window owns the traffic lights.
                traffic_light_position: Some(tauri::utils::config::LogicalPosition {
                    x: 20.0,
                    y: 24.0,
                }),
                ..config
            };
            app.manage(backend.clone());
            let window = tauri::WebviewWindowBuilder::from_config(app, &config)?;
            #[cfg(target_os = "macos")]
            let window = window
                .initialization_script("window.__LOOP_MACOS_TITLEBAR__ = true; window.__LOOP_ARTIFACT_DOWNLOAD_STATUS__ = true; window.__LOOP_DIAGNOSTIC_EXPORT__ = true;")
                .on_download(move |view, event| artifact_download::handle(&view, &address, event));
            let _window = window
                .initialization_script(browser::DISABLE_DEFAULT_CONTEXT_MENU)
                .initialization_script("window.__LOOP_DESKTOP_BROWSER__ = true; window.__LOOP_DESKTOP_TERMINAL__ = true;")
                .initialization_script(initial_script)
                .on_page_load(|view, payload| {
                    if matches!(payload.event(), tauri::webview::PageLoadEvent::Started) {
                        view.state::<terminal::Terminals>().close_all();
                        if let Some(window) = view.get_window("main") {
                            browser::close_tabs(&window);
                        }
                    }
                })
                .on_navigation(move |url| {
                    if url.origin() == origin {
                        return true;
                    }
                    let _ = browser::open_external(url);
                    false
                })
                .build()?;
            #[cfg(target_os = "macos")]
            window_frame::apply(&app.get_window("main").expect("main window"))?;
            if let Ok(message) = std::fs::read_to_string(data.join("update-error.txt")) {
                tauri::async_runtime::block_on(backend.request(
                    "state",
                    json!({"state": {"phase":"error", "message":message}}),
                ))
                .ok();
            }
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(updater::run(handle, backend, receiver));
            Ok(())
        })
        .on_window_event(move |window, event| {
            #[cfg(target_os = "macos")]
            if matches!(event, tauri::WindowEvent::Resized(_)) {
                if let Err(error) = window_frame::apply(window) {
                    eprintln!("Unable to update window corners: {error}");
                }
            }
            #[cfg(not(target_os = "macos"))]
            let _ = window;
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let _ = close_events.try_send("quit".into());
                api.prevent_close();
            }
        })
        .build(tauri::generate_context!())
        .expect("Unable to start Loop")
        .run(move |_, event| {
            if let tauri::RunEvent::ExitRequested {
                code: None, api, ..
            } = event
            {
                api.prevent_exit();
                let _ = quit_events.try_send("quit".into());
            }
        });
}
