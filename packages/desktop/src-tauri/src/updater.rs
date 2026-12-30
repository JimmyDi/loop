use crate::backend::Backend;
use serde_json::{json, Value};
use std::sync::Arc;
use tauri::Manager;
use tauri_plugin_updater::{Update, UpdaterExt};
use tokio::{
    sync::{mpsc, watch},
    task::JoinHandle,
    time::{interval, Duration, MissedTickBehavior},
};

type Check = Result<Option<Update>, String>;
type Download = (Update, Result<Vec<u8>, String>);

fn requested_version(action: &str, version: &str) -> bool {
    action.strip_prefix("update:") == Some(version) && !version.is_empty()
}

pub async fn report(backend: &Backend, phase: &str, version: Option<&str>, message: Option<&str>) {
    let _ = backend
        .request(
            "state",
            json!({ "state": { "phase": phase, "version": version, "message": message } }),
        )
        .await;
}

pub async fn run(app: tauri::AppHandle, backend: Arc<Backend>, mut events: mpsc::Receiver<String>) {
    let mut checks = interval(Duration::from_secs(4 * 60 * 60));
    checks.set_missed_tick_behavior(MissedTickBehavior::Skip);
    let mut retry = interval(Duration::from_secs(3));
    retry.set_missed_tick_behavior(MissedTickBehavior::Skip);
    let (progress, mut progress_receiver) = watch::channel::<Value>(Value::Null);
    let mut check_job: Option<JoinHandle<Check>> = None;
    let mut available: Option<Update> = None;
    let mut download_job: Option<JoinHandle<Download>> = None;
    let mut pending: Option<(Update, Vec<u8>)> = None;
    let mut stopped = false;
    let mut requested_stop = false;
    if app
        .path()
        .app_data_dir()
        .ok()
        .is_some_and(|path| path.join("update-error.txt").exists())
    {
        // Preserve the failure until the next periodic check.
        checks.tick().await;
    }
    loop {
        let action = tokio::select! {
            _ = checks.tick() => "check".to_string(),
            _ = retry.tick(), if pending.is_some() && !stopped => "retry".to_string(),
            _ = progress_receiver.changed() => {
                let state = progress_receiver.borrow_and_update().clone();
                let _ = backend.request("state", json!({"state": state})).await;
                continue;
            },
            result = async { check_job.as_mut().unwrap().await }, if check_job.is_some() => {
                check_job = None;
                match result.unwrap_or_else(|error| Err(error.to_string())) {
                    Ok(update) => {
                        available = update;
                        if let Some(update) = &available {
                            report(&backend, "available", Some(&update.version), None).await;
                        } else {
                            report(&backend, "latest", None, None).await;
                        }
                    }
                    Err(error) if available.is_none() => {
                        report(&backend, "error", None, Some(&error)).await;
                    }
                    Err(_) => {} // Keep the last offer during a temporary outage.
                }
                continue;
            },
            result = async { download_job.as_mut().unwrap().await }, if download_job.is_some() => {
                download_job = None;
                progress_receiver.borrow_and_update();
                match result {
                    Ok((update, Ok(bytes))) => {
                        pending = Some((update, bytes));
                        stopped = false;
                        requested_stop = false;
                        "retry".to_string()
                    }
                    Ok((update, Err(error))) => {
                        report(&backend, "available", Some(&update.version), Some(&error)).await;
                        available = Some(update);
                        continue;
                    }
                    Err(error) => {
                        report(&backend, "error", None, Some(&error.to_string())).await;
                        continue;
                    }
                }
            },
            event = events.recv() => match event { Some(value) => value, None => return },
        };
        if action == "disconnected" {
            app.state::<crate::terminal::Terminals>().close_all();
            if let Some(job) = check_job.take() {
                job.abort();
            }
            if let Some(job) = download_job.take() {
                job.abort();
            }
            // A restart restores the backend without replaying a running task.
            if let Some(window) = app.get_window("main") {
                crate::browser::close_tabs(&window);
            }
            if let Some(window) = app.get_webview("main") {
                let _ = window.eval("document.body.textContent='Loop service stopped. Close and reopen the application.'");
            }
            while let Some(event) = events.recv().await {
                if event == "quit" {
                    app.exit(1);
                    return;
                }
            }
            return;
        }
        if action == "quit" {
            if let Some(job) = check_job.take() {
                job.abort();
            }
            if let Some(job) = download_job.take() {
                job.abort();
            }
            if let Err(error) = backend.shutdown().await {
                report(&backend, "error", None, Some(&error)).await;
                continue;
            }
            app.state::<crate::terminal::Terminals>().close_all();
            app.exit(0);
            return;
        }
        if action == "check" && pending.is_none() && download_job.is_none() && check_job.is_none() {
            if let Ok(path) = app.path().app_data_dir() {
                let _ = std::fs::remove_file(path.join("update-error.txt"));
            }
            let config = app.config().plugins.0.get("updater");
            if config
                .and_then(|value| value.get("pubkey"))
                .and_then(Value::as_str)
                .unwrap_or_default()
                .is_empty()
            {
                report(&backend, "disabled", None, None).await;
                continue;
            }
            if available.is_none() {
                report(&backend, "checking", None, None).await;
            }
            check_job = Some(tokio::spawn(check(app.clone())));
            continue;
        }
        if action.starts_with("update:") {
            let Some(update) = available.take() else {
                continue;
            };
            if !requested_version(&action, &update.version) {
                available = Some(update);
                continue;
            }
            if let Some(job) = check_job.take() {
                job.abort();
            }
            download_job = Some(tokio::spawn(download(update, progress.clone())));
            continue;
        }
        let Some((update, bytes)) = pending.as_ref() else {
            continue;
        };
        if stopped && action != "check" && action != "stop" {
            continue;
        }
        if action == "stop" {
            requested_stop = true;
        }
        let stop = requested_stop;
        if stop {
            report(&backend, "stopping", Some(&update.version), None).await;
        }
        match backend.request("prepare", json!({ "stop": stop })).await {
            Ok(value) if value == true => {
                report(&backend, "installing", Some(&update.version), None).await;
                if let Err(error) = backend.shutdown().await {
                    report(&backend, "error", Some(&update.version), Some(&error)).await;
                    stopped = true;
                    continue;
                }
                app.state::<crate::terminal::Terminals>().close_all();
                if let Err(error) = update.install(bytes) {
                    if let Ok(path) = app.path().app_data_dir() {
                        let _ = std::fs::write(path.join("update-error.txt"), error.to_string());
                    }
                }
                app.restart();
            }
            Ok(_) => {
                report(
                    &backend,
                    if requested_stop {
                        "stopping"
                    } else {
                        "waiting"
                    },
                    Some(&update.version),
                    None,
                )
                .await
            }
            Err(error) => {
                let _ = backend.request("resume", json!({})).await;
                report(&backend, "error", Some(&update.version), Some(&error)).await;
                stopped = true;
                requested_stop = false;
            }
        }
    }
}

async fn check(app: tauri::AppHandle) -> Check {
    app.updater_builder()
        .timeout(Duration::from_secs(300))
        .build()
        .map_err(|e| e.to_string())?
        .check()
        .await
        .map_err(|e| e.to_string())
}

async fn download(update: Update, progress: watch::Sender<Value>) -> Download {
    let update = update.restart_after_install(true);
    let version = update.version.clone();
    let mut downloaded = 0_u64;
    let _ = progress.send(json!({"phase": "downloading", "version": version}));
    let bytes = update
        .download(
            |count, total| {
                downloaded += count as u64;
                let percentage = total
                    .filter(|total| *total > 0)
                    .map(|total| (downloaded as f64 / total as f64 * 100.0).min(100.0));
                let _ = progress.send(
                    json!({"phase": "downloading", "version": version, "progress": percentage}),
                );
            },
            || {},
        )
        .await
        .map_err(|e| e.to_string());
    (update, bytes)
}

#[cfg(test)]
mod tests {
    use super::requested_version;

    #[test]
    fn only_an_explicit_request_for_the_offered_version_starts_download() {
        for event in ["check", "retry", "stop", "update:", "update:1.0.0"] {
            assert!(!requested_version(event, "2.0.0"));
        }
        assert!(requested_version("update:2.0.0", "2.0.0"));
    }
}
