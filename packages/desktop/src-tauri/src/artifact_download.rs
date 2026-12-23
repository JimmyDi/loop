use std::io::ErrorKind;
use std::path::Path;
use tauri::webview::DownloadEvent;
use tauri::{Manager, Url, Webview};
use uuid::Uuid;

pub fn allowed(address: &Url, url: &Url, downloads: &Path, destination: &Path) -> bool {
    if url.origin() != address.origin() {
        return false;
    }
    let Some(mut segments) = url.path_segments() else {
        return false;
    };
    let (Some("api"), Some("sessions"), Some(session), Some(group), item, None) = (
        segments.next(),
        segments.next(),
        segments.next(),
        segments.next(),
        segments.next(),
        segments.next(),
    ) else {
        return false;
    };
    let supported = match (group, item) {
        ("artifacts", Some(id)) => id == "archive" || Uuid::parse_str(id).is_ok(),
        ("files", None) => url
            .query_pairs()
            .any(|(key, path)| key == "path" && !path.is_empty()),
        _ => false,
    };
    Uuid::parse_str(session).is_ok()
        && supported
        && destination.is_absolute()
        && destination.parent() == Some(downloads)
        && downloads.is_dir()
        && destination
            .symlink_metadata()
            .is_err_and(|error| error.kind() == ErrorKind::NotFound)
}

fn request_id(address: &Url, url: &Url) -> Option<Uuid> {
    if url.origin() != address.origin() {
        return None;
    }
    let (_, value) = url
        .query_pairs()
        .find(|(name, _)| name == "downloadRequest")?;
    Uuid::parse_str(&value).ok()
}

fn notify(view: &Webview, address: &Url, url: &Url, status: &str) {
    if let Some(id) = request_id(address, url) {
        let detail = serde_json::json!({ "id": id.to_string(), "status": status });
        let _ = view.eval(format!(
            "window.dispatchEvent(new CustomEvent('loop:artifact-download', {{ detail: {detail} }}));"
        ));
    }
}

pub fn handle(view: &Webview, address: &Url, event: DownloadEvent<'_>) -> bool {
    match event {
        DownloadEvent::Requested { url, destination } => {
            let accepted = view
                .path()
                .download_dir()
                .is_ok_and(|downloads| allowed(address, &url, &downloads, destination));
            notify(
                view,
                address,
                &url,
                if accepted { "started" } else { "failed" },
            );
            accepted
        }
        DownloadEvent::Finished { url, success, .. } => {
            notify(
                view,
                address,
                &url,
                if success { "complete" } else { "failed" },
            );
            true
        }
        _ => true,
    }
}

#[tauri::command]
pub fn open_artifact_downloads(view: Webview) -> Result<(), String> {
    let directory = view
        .path()
        .download_dir()
        .map_err(|error| error.to_string())?;
    let status = std::process::Command::new("/usr/bin/open")
        .arg(directory)
        .status()
        .map_err(|error| error.to_string())?;
    if status.success() {
        Ok(())
    } else {
        Err("Unable to open Downloads".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_only_local_artifact_downloads_to_unused_paths_in_downloads() {
        let address = Url::parse("http://127.0.0.1:3400/").unwrap();
        let collection = "/api/sessions/00000000-0000-4000-8000-000000000001/artifacts/";
        let single = address
            .join(&format!("{collection}00000000-0000-4000-8000-000000000002"))
            .unwrap();
        let archive = address
            .join(&format!("{collection}archive?id=example"))
            .unwrap();
        let downloads = Path::new(env!("CARGO_MANIFEST_DIR"));
        let destination = downloads.join(Uuid::new_v4().to_string());
        let file = single.join("../files?path=report.docx").unwrap();
        assert!(allowed(&address, &file, downloads, &destination));
        let action = single.join("../files/actions").unwrap();
        assert!(!allowed(&address, &action, downloads, &destination));
        assert!(allowed(&address, &single, downloads, &destination));
        assert!(allowed(&address, &archive, downloads, &destination));
        assert!(!allowed(&address, &address, downloads, &destination));
        let mut external = archive;
        external.set_port(Some(3500)).unwrap();
        assert!(!allowed(&address, &external, downloads, &destination));
        assert!(!allowed(
            &address,
            &single,
            downloads,
            Path::new("artifact")
        ));
        assert!(!allowed(
            &address,
            &single,
            downloads,
            &downloads.join("Cargo.toml")
        ));
        assert!(!allowed(
            &address,
            &single,
            downloads,
            &downloads.join("child/artifact")
        ));
    }

    #[test]
    fn uses_only_valid_request_ids_from_the_app_origin() {
        let address = Url::parse("http://127.0.0.1:3400/").unwrap();
        let id = Uuid::new_v4();
        let valid = address.join(&format!("?downloadRequest={id}")).unwrap();
        assert_eq!(request_id(&address, &valid), Some(id));
        let invalid = address.join("?downloadRequest=invalid").unwrap();
        assert_eq!(request_id(&address, &invalid), None);
        let mut wrong_origin = valid;
        wrong_origin.set_port(Some(3500)).unwrap();
        assert_eq!(request_id(&address, &wrong_origin), None);
    }
}
