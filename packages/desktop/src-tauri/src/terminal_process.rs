use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::{
    io::{Read, Write},
    path::Path,
    sync::{mpsc, Arc, Mutex},
    thread,
};

type Writer = Arc<Mutex<Box<dyn Write + Send>>>;

pub struct TerminalProcess {
    master: Box<dyn MasterPty + Send>,
    child: Option<Box<dyn Child + Send + Sync>>,
    writer: Writer,
    output: mpsc::Receiver<Vec<u8>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalOutput {
    bytes: Vec<u8>,
    ended: bool,
    exit_code: Option<u32>,
}

pub fn dimensions(cols: u16, rows: u16) -> Result<PtySize, String> {
    if !(1..=1000).contains(&cols) || !(1..=500).contains(&rows) {
        return Err("Invalid terminal size".into());
    }
    Ok(PtySize {
        cols,
        rows,
        ..PtySize::default()
    })
}

impl TerminalProcess {
    pub fn open(cwd: &Path, size: PtySize) -> Result<Self, String> {
        if !cwd.is_absolute() || !cwd.is_dir() {
            return Err("Project directory is unavailable".into());
        }
        let pair = native_pty_system().openpty(size).map_err(message)?;
        let mut reader = pair.master.try_clone_reader().map_err(message)?;
        let writer = pair.master.take_writer().map_err(message)?;
        let mut shell = if cfg!(windows) {
            CommandBuilder::new(std::env::var_os("ComSpec").unwrap_or_else(|| "cmd.exe".into()))
        } else {
            CommandBuilder::new_default_prog()
        };
        shell.cwd(cwd);
        shell.env("TERM", "xterm-256color");
        shell.env("COLORTERM", "truecolor");
        shell.env_remove("LOOP_DESKTOP_TOKEN");
        shell.env_remove("TAURI_SIGNING_PRIVATE_KEY");
        shell.env_remove("TAURI_SIGNING_PRIVATE_KEY_PASSWORD");
        let child = pair.slave.spawn_command(shell).map_err(message)?;
        drop(pair.slave);
        let (sender, output) = mpsc::sync_channel(32);
        let process = Self {
            master: pair.master,
            child: Some(child),
            writer: Arc::new(Mutex::new(writer)),
            output,
        };
        thread::Builder::new()
            .name("loop-terminal-output".into())
            .spawn(move || {
                let mut buf = [0; 8192];
                loop {
                    match reader.read(&mut buf) {
                        Ok(0) => break,
                        Ok(size) => {
                            if sender.send(buf[..size].to_vec()).is_err() {
                                break;
                            }
                        }
                        Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
                        Err(_) => break,
                    }
                }
            })
            .map_err(message)?;
        Ok(process)
    }

    pub fn read(&mut self) -> TerminalOutput {
        let mut bytes = Vec::new();
        let mut ended = false;
        for _ in 0..8 {
            match self.output.try_recv() {
                Ok(chunk) => bytes.extend(chunk),
                Err(mpsc::TryRecvError::Empty) => break,
                Err(mpsc::TryRecvError::Disconnected) => {
                    ended = true;
                    break;
                }
            }
        }
        let exit_code = if ended {
            self.child
                .as_mut()
                .and_then(|child| child.try_wait().ok().flatten())
                .map(|status| status.exit_code())
        } else {
            None
        };
        TerminalOutput {
            bytes,
            ended,
            exit_code,
        }
    }

    pub fn resize(&self, size: PtySize) -> Result<(), String> {
        self.master.resize(size).map_err(message)
    }

    pub fn writer(&self) -> Writer {
        self.writer.clone()
    }
}

impl Drop for TerminalProcess {
    fn drop(&mut self) {
        let Some(mut child) = self.child.take() else {
            return;
        };
        if matches!(child.try_wait(), Ok(Some(_))) {
            return;
        }
        let _ = child.kill();
        if !matches!(child.try_wait(), Ok(Some(_))) {
            let _ = thread::Builder::new().spawn(move || {
                let _ = child.wait();
            });
        }
    }
}

fn message(error: impl std::fmt::Display) -> String {
    error.to_string()
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    #[test]
    fn closing_terminal_stops_the_shell() {
        let cwd = std::env::current_dir().unwrap();
        let mut terminal = TerminalProcess::open(&cwd, dimensions(80, 24).unwrap()).unwrap();
        assert!(terminal
            .child
            .as_mut()
            .unwrap()
            .try_wait()
            .unwrap()
            .is_none());
        let pid = terminal.child.as_ref().unwrap().process_id().unwrap();
        drop(terminal);
        let start = Instant::now();
        while std::process::Command::new("/bin/ps")
            .args(["-p", &pid.to_string(), "-o", "pid="])
            .output()
            .unwrap()
            .status
            .success()
        {
            assert!(
                start.elapsed() < Duration::from_secs(5),
                "shell was not reaped"
            );
            thread::sleep(Duration::from_millis(20));
        }
    }

    #[test]
    fn starts_in_project_and_transfers_interactive_io() {
        let cwd = std::env::current_dir().unwrap();
        let mut terminal = TerminalProcess::open(&cwd, dimensions(80, 24).unwrap()).unwrap();
        terminal.resize(dimensions(95, 28).unwrap()).unwrap();
        terminal
            .writer()
            .lock()
            .unwrap()
            .write_all(b"pwd; stty size; exit\n")
            .unwrap();
        let mut bytes = Vec::new();
        let start = Instant::now();
        loop {
            let part = terminal.read();
            bytes.extend(part.bytes);
            if part.ended {
                break;
            }
            assert!(
                start.elapsed() < Duration::from_secs(10),
                "shell did not complete"
            );
            thread::sleep(Duration::from_millis(20));
        }
        let output = String::from_utf8_lossy(&bytes);
        assert!(output.contains(cwd.to_str().unwrap()));
        assert!(output.contains("28 95"));
    }
}
