use crate::{
    backend::Backend,
    terminal_process::{dimensions, TerminalOutput, TerminalProcess},
};
use serde::Deserialize;
use serde_json::json;
use std::{
    collections::HashMap,
    io::Write,
    path::Path,
    sync::{Arc, Mutex},
};
use tauri::Manager;

#[derive(Default)]
pub struct Terminals(Arc<Mutex<HashMap<String, TerminalSlot>>>);

enum TerminalSlot {
    Starting(uuid::Uuid),
    Running(TerminalProcess),
}

impl Terminals {
    pub fn close_all(&self) {
        let removed = std::mem::take(&mut *self.0.lock().unwrap());
        drop(removed);
    }
}

#[derive(Deserialize)]
#[serde(
    tag = "action",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum TerminalRequest {
    Open {
        session_id: String,
        cols: u16,
        rows: u16,
    },
    Read,
    Write {
        bytes: Vec<u8>,
    },
    Resize {
        cols: u16,
        rows: u16,
    },
    Close,
}

#[tauri::command]
pub async fn terminal_tab(
    view: tauri::Webview,
    id: String,
    request: TerminalRequest,
) -> Result<Option<TerminalOutput>, String> {
    if view.label() != "main" || uuid::Uuid::parse_str(&id).is_err() {
        return Err("Invalid terminal tab".into());
    }
    let terminals = view.state::<Terminals>().0.clone();
    match request {
        TerminalRequest::Open {
            session_id,
            cols,
            rows,
        } => {
            let size = dimensions(cols, rows)?;
            if session_id.is_empty() || session_id.len() > 128 {
                return Err("Invalid terminal session".into());
            }
            let ticket = uuid::Uuid::new_v4();
            {
                let mut slots = terminals.lock().unwrap();
                if slots.contains_key(&id) || slots.len() >= 8 {
                    return Err("Terminal tab limit reached".into());
                }
                slots.insert(id.clone(), TerminalSlot::Starting(ticket));
            }
            let directory = view
                .state::<Arc<Backend>>()
                .request("terminal_directory", json!({"sessionId": session_id}))
                .await;
            tauri::async_runtime::spawn_blocking(move || {
                let mut slots = terminals.lock().unwrap();
                if !matches!(slots.get(&id), Some(TerminalSlot::Starting(value)) if *value == ticket) {
                    return Err("Terminal tab was closed".into());
                }
                slots.remove(&id);
                let directory = directory?;
                let cwd = directory.as_str().ok_or("Project directory is unavailable")?;
                let process = TerminalProcess::open(Path::new(cwd), size)?;
                slots.insert(id, TerminalSlot::Running(process));
                Ok(None)
            }).await.map_err(|error| error.to_string())?
        }
        TerminalRequest::Close => {
            let removed = terminals.lock().unwrap().remove(&id);
            drop(removed);
            Ok(None)
        }
        TerminalRequest::Read => {
            let mut slots = terminals.lock().unwrap();
            let Some(TerminalSlot::Running(process)) = slots.get_mut(&id) else {
                return Err("Terminal tab is closed".into());
            };
            Ok(Some(process.read()))
        }
        TerminalRequest::Resize { cols, rows } => {
            let slots = terminals.lock().unwrap();
            let Some(TerminalSlot::Running(process)) = slots.get(&id) else {
                return Err("Terminal tab is closed".into());
            };
            process.resize(dimensions(cols, rows)?)?;
            Ok(None)
        }
        TerminalRequest::Write { bytes } => {
            if bytes.len() > 16 * 1024 {
                return Err("Terminal input is too large".into());
            }
            let writer = {
                let slots = terminals.lock().unwrap();
                let Some(TerminalSlot::Running(process)) = slots.get(&id) else {
                    return Err("Terminal tab is closed".into());
                };
                process.writer()
            };
            tauri::async_runtime::spawn_blocking(move || {
                writer
                    .lock()
                    .unwrap()
                    .write_all(&bytes)
                    .map_err(|error| error.to_string())
            })
            .await
            .map_err(|error| error.to_string())??;
            Ok(None)
        }
    }
}
