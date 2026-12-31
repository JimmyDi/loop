use crate::backend::Backend;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::ffi::{c_char, c_int, c_void, CString};
use std::fs::{File, OpenOptions};
use std::io::{self, Write};
use std::os::fd::{AsRawFd, BorrowedFd};
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::path::Path;
use std::sync::Arc;
use tauri::{Manager, Url, Webview};
use uuid::Uuid;

static EXPORT: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Preview {
    format: String,
    text: String,
}

fn parse(value: Value) -> Option<Preview> {
    let preview: Preview = serde_json::from_value(value).ok()?;
    (preview.format == "jsonl" && preview.text.ends_with('\n') && preview.text.len() >= 3)
        .then_some(preview)
}

fn allowed(label: &str, url: &Url, address: &str) -> bool {
    label == "main"
        && url.scheme() == "http"
        && url.host_str() == Some("127.0.0.1")
        && url.port().is_some()
        && Url::parse(address).is_ok_and(|local| local.origin() == url.origin())
}

fn write_report(directory: &Path, preview: &Preview, id: Uuid) -> io::Result<()> {
    stage_report(
        directory,
        preview,
        id,
        |file, bytes| file.write_all(bytes),
        File::sync_all,
        publish,
    )
}

unsafe extern "C" {
    fn tmpfile() -> *mut c_void;
    fn fileno(stream: *mut c_void) -> c_int;
    fn fclose(stream: *mut c_void) -> c_int;
    fn fclonefileat(src: c_int, dir: c_int, name: *const c_char, flags: u32) -> c_int;
}

fn anonymous_file(folder: &File) -> io::Result<File> {
    // SAFETY: tmpfile takes no arguments. The stream owns its descriptor until fclose.
    let stream = unsafe { tmpfile() };
    if stream.is_null() {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: stream is live. Duplicate the descriptor before closing the stream exactly
    // once, including when fileno or duplication fails. No report bytes enter stdio.
    let owned = unsafe {
        let fd = fileno(stream);
        let result = if fd < 0 {
            Err(io::Error::last_os_error())
        } else {
            BorrowedFd::borrow_raw(fd).try_clone_to_owned()
        };
        if fclose(stream) != 0 {
            return Err(io::Error::last_os_error());
        }
        result?
    };
    let file = File::from(owned);
    let metadata = file.metadata()?;
    if !metadata.is_file()
        || metadata.nlink() != 0
        || metadata.mode() & 0o7777 != 0o600
        || metadata.len() != 0
        || metadata.dev() != folder.metadata()?.dev()
    {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    Ok(file)
}

fn publish(file: &File, folder: &File, target: &CString) -> io::Result<()> {
    // SAFETY: both descriptors and the generated basename stay live for the call.
    // Darwin clones atomically and rejects existing names, including symlinks.
    if unsafe { fclonefileat(file.as_raw_fd(), folder.as_raw_fd(), target.as_ptr(), 0) } != 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

fn stage_report(
    directory: &Path,
    preview: &Preview,
    id: Uuid,
    write: impl FnOnce(&mut File, &[u8]) -> io::Result<()>,
    sync: impl FnOnce(&File) -> io::Result<()>,
    clone: impl FnOnce(&File, &File, &CString) -> io::Result<()>,
) -> io::Result<()> {
    if !directory.is_absolute() || directory.canonicalize()? != directory || !directory.is_dir() {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    const O_NOFOLLOW_ANY: i32 = 0x20000000;
    let folder = OpenOptions::new()
        .read(true)
        .custom_flags(O_NOFOLLOW_ANY)
        .open(directory)?;
    let target = CString::new(format!("loop-diagnostics-{id}.jsonl"))?;
    let mut file = anonymous_file(&folder)?;
    write(&mut file, preview.text.as_bytes())?;
    sync(&file)?;
    clone(&file, &folder, &target)
}

async fn save(view: Webview, value: Value) -> Option<&'static str> {
    let _guard = EXPORT.try_lock().ok()?;
    let backend = view.state::<Arc<Backend>>().inner().clone();
    let local = || {
        view.url()
            .is_ok_and(|url| allowed(view.label(), &url, &backend.url))
            && view.window().is_focused().unwrap_or(false)
    };
    let preview = parse(value)?;
    if !local() {
        return None;
    }
    let verified = backend
        .request("verify_diagnostic_export", json!({"preview": preview}))
        .await
        .ok()?;
    if verified != true || !local() {
        return None;
    }
    let directory = view.path().download_dir().ok()?;
    write_report(&directory, &preview, Uuid::new_v4()).ok()?;
    Some("saved")
}

#[tauri::command]
pub async fn save_diagnostics(view: Webview, preview: Value) -> &'static str {
    save(view, preview).await.unwrap_or("failed")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::{symlink, PermissionsExt};

    #[test]
    fn restricts_origin_and_payload() {
        let local = "http://127.0.0.1:12345/";
        assert!(allowed("main", &local.parse().unwrap(), local));
        assert!(!allowed("other", &local.parse().unwrap(), local));
        assert!(!allowed(
            "main",
            &"http://127.0.0.1:12346/".parse().unwrap(),
            local
        ));
        assert!(parse(json!({"format":"jsonl","text":"{}\n"})).is_some());
        for old in ["json", "txt"] {
            assert!(parse(json!({"format":old,"text":"{}\n"})).is_none());
        }
        assert!(parse(json!({"format":"jsonl","text":"{}"})).is_none());
        assert!(parse(json!({"format":"csv","text":"{}\n"})).is_none());
        assert!(parse(json!({"format":"jsonl","text":"{}\n","path":"extra"})).is_none());
        let large = json!({"code":"界".repeat(350000)}).to_string() + "\n";
        assert!(large.len() > 1_048_576);
        assert!(parse(json!({"format":"jsonl","text":large})).is_some());
    }

    #[test]
    fn writes_only_to_unused_private_files_beneath_a_real_directory() {
        let root = std::env::temp_dir().join(Uuid::new_v4().to_string());
        std::fs::create_dir(&root).unwrap();
        let directory = root.canonicalize().unwrap();
        let preview = parse(json!({"format":"jsonl","text":"{}\n"})).unwrap();
        let id = Uuid::new_v4();
        let file = directory.join(format!("loop-diagnostics-{id}.jsonl"));
        write_report(&directory, &preview, id).unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), b"{}\n");
        assert_eq!(file.metadata().unwrap().permissions().mode() & 0o777, 0o600);
        assert!(write_report(&directory, &preview, id).is_err());
        let link = directory.join("alias");
        symlink(&directory, &link).unwrap();
        assert!(write_report(&link, &preview, Uuid::new_v4()).is_err());
        std::fs::remove_file(link).unwrap();
        std::fs::remove_file(file).unwrap();
        assert!(entries(&directory).is_empty());
        std::fs::remove_dir(directory).unwrap();
    }

    fn isolated(test: impl FnOnce(&Path)) {
        let root = std::env::temp_dir().join(Uuid::new_v4().to_string());
        std::fs::create_dir(&root).unwrap();
        test(&root.canonicalize().unwrap());
        std::fs::remove_dir_all(root).unwrap();
    }

    fn entries(dir: &Path) -> Vec<std::path::PathBuf> {
        let mut paths: Vec<_> = std::fs::read_dir(dir)
            .unwrap()
            .map(|entry| entry.unwrap().path())
            .collect();
        paths.sort();
        paths
    }

    fn sample() -> Preview {
        Preview {
            format: "jsonl".into(),
            text: "{}\n{}\n".into(),
        }
    }

    #[test]
    fn partial_write_and_sync_errors_never_publish() {
        for partial in [true, false] {
            isolated(|dir| {
                let id = Uuid::new_v4();
                let target = dir.join(format!("loop-diagnostics-{id}.jsonl"));
                let existing = dir.join("existing");
                std::fs::write(&existing, b"keep").unwrap();
                let before = entries(dir);
                let result = stage_report(
                    dir,
                    &sample(),
                    id,
                    |file, bytes| {
                        assert_eq!(entries(dir), before);
                        let metadata = file.metadata()?;
                        assert!(metadata.is_file());
                        assert_eq!(metadata.nlink(), 0);
                        assert_eq!(metadata.mode() & 0o7777, 0o600);
                        assert_eq!(metadata.dev(), dir.metadata()?.dev());
                        if partial {
                            file.write_all(&bytes[..3])?;
                            return Err(io::Error::other("partial write"));
                        }
                        file.write_all(bytes)
                    },
                    |_| {
                        assert!(!partial && !target.exists());
                        Err(io::Error::other("sync failed"))
                    },
                    publish,
                );
                let reason = if partial {
                    "partial write"
                } else {
                    "sync failed"
                };
                assert_eq!(result.unwrap_err().to_string(), reason);
                assert!(!target.exists());
                assert_eq!(entries(dir), before);
                assert_eq!(std::fs::read(existing).unwrap(), b"keep");
            });
        }
    }

    #[test]
    fn preserves_existing_and_late_destination_files() {
        isolated(|dir| {
            let id = Uuid::new_v4();
            let target = dir.join(format!("loop-diagnostics-{id}.jsonl"));
            let result = stage_report(
                dir,
                &sample(),
                id,
                |file, bytes| file.write_all(bytes),
                |file| {
                    file.sync_all()?;
                    std::fs::write(&target, b"other")
                },
                publish,
            );
            assert!(result.is_err());
            assert_eq!(std::fs::read(&target).unwrap(), b"other");
            assert!(write_report(dir, &sample(), id).is_err());
            assert_eq!(std::fs::read(&target).unwrap(), b"other");
            assert_eq!(entries(dir), [target]);
        });
    }

    #[test]
    fn replacement_during_sync_is_not_removed_or_overwritten() {
        isolated(|dir| {
            let id = Uuid::new_v4();
            let target = dir.join(format!("loop-diagnostics-{id}.jsonl"));
            let moved = dir.join("moved");
            std::fs::write(&target, b"original").unwrap();
            let result = stage_report(
                dir,
                &sample(),
                id,
                |file, bytes| file.write_all(bytes),
                |file| {
                    file.sync_all()?;
                    std::fs::rename(&target, &moved)?;
                    symlink(&moved, &target)
                },
                publish,
            );
            assert_eq!(result.unwrap_err().kind(), io::ErrorKind::AlreadyExists);
            assert_eq!(std::fs::read_link(&target).unwrap(), moved);
            assert_eq!(std::fs::read(&moved).unwrap(), b"original");
            assert_eq!(entries(dir).len(), 2);
        });
    }

    #[test]
    fn clone_failure_leaves_directory_unchanged() {
        isolated(|dir| {
            let before = entries(dir);
            let result = stage_report(
                dir,
                &sample(),
                Uuid::new_v4(),
                |file, bytes| file.write_all(bytes),
                File::sync_all,
                |_, _, _| Err(io::ErrorKind::Unsupported.into()),
            );
            assert_eq!(result.unwrap_err().kind(), io::ErrorKind::Unsupported);
            assert_eq!(entries(dir), before);
        });
    }

    #[test]
    fn invalid_exports_never_start_writing() {
        isolated(|dir| {
            for text in ["", "{}", "[]", "\n"] {
                let payload = json!({"format":"jsonl", "text":text});
                assert!(parse(payload).is_none());
            }
            assert!(entries(dir).is_empty());
        });
    }

    #[test]
    fn publishes_exact_private_json_lines() {
        isolated(|dir| {
            let mut expected = Vec::new();
            for (format, text) in [("jsonl", "{}\n"), ("jsonl", "{\"code\":\"→\"}\n{}\n")] {
                let id = Uuid::new_v4();
                let preview = parse(json!({"format":format,"text":text})).unwrap();
                write_report(dir, &preview, id).unwrap();
                let target = dir.join(format!("loop-diagnostics-{id}.{format}"));
                assert_eq!(std::fs::read(&target).unwrap(), text.as_bytes());
                assert_eq!(
                    target.metadata().unwrap().permissions().mode() & 0o777,
                    0o600
                );
                expected.push(target);
                expected.sort();
                assert_eq!(entries(dir), expected);
            }
        });
    }
}
