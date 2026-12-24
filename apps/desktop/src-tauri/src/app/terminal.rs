use std::{
    collections::HashMap,
    io::{Read, Write},
    path::Path,
    sync::{mpsc, Arc, Mutex},
    time::Duration,
};

use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use tauri::{
    ipc::{Channel, Response},
    State, WebviewWindow,
};

use crate::explorer::{local_path::validate_directory, paths::home_dir};

type Writer = Arc<Mutex<Box<dyn Write + Send>>>;

struct Session {
    master: Box<dyn MasterPty + Send>,
    writer: Writer,
    killer: Box<dyn ChildKiller + Send + Sync>,
    output_ready: mpsc::SyncSender<()>,
}

#[derive(Clone, Default)]
pub struct TerminalSessions(Arc<Mutex<HashMap<String, Session>>>);

impl TerminalSessions {
    fn start(
        &self,
        command: CommandBuilder,
        size: PtySize,
        output: Channel<Response>,
    ) -> Result<String, String> {
        let pair = native_pty_system()
            .openpty(size)
            .map_err(|e| e.to_string())?;
        let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
        let writer = pair.master.take_writer().map_err(|e| e.to_string())?;
        let mut child = pair
            .slave
            .spawn_command(command)
            .map_err(|e| e.to_string())?;
        drop(pair.slave);

        let id = uuid::Uuid::new_v4().to_string();
        let (output_ready, ready) = mpsc::sync_channel(1);
        self.0.lock().unwrap().insert(
            id.clone(),
            Session {
                master: pair.master,
                writer: Arc::new(Mutex::new(writer)),
                killer: child.clone_killer(),
                output_ready,
            },
        );
        let reader_id = id.clone();
        let sessions = self.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let mut buffer = [0; 8192];
            loop {
                match reader.read(&mut buffer) {
                    Ok(0) => break,
                    Ok(count) => {
                        if output
                            .send(Response::new(buffer[..count].to_vec()))
                            .is_err()
                            || ready.recv_timeout(Duration::from_secs(60)).is_err()
                        {
                            break;
                        }
                    }
                    Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
                    Err(_) => break,
                }
            }
            sessions.close(&reader_id);
            let _ = child.wait();
            // A zero-length message marks EOF; data messages always contain bytes.
            let _ = output.send(Response::new(Vec::<u8>::new()));
        });
        Ok(id)
    }

    fn close(&self, id: &str) {
        let session = self.0.lock().unwrap().remove(id);
        if let Some(mut session) = session {
            let _ = session.killer.kill();
        }
    }

    pub fn close_all(&self) {
        let sessions = std::mem::take(&mut *self.0.lock().unwrap());
        for (_, mut session) in sessions {
            let _ = session.killer.kill();
        }
    }
}

fn main_window(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("Terminal is available in the main window".into())
    }
}

fn dimensions(cols: u16, rows: u16) -> PtySize {
    PtySize {
        cols: cols.clamp(2, 500),
        rows: rows.clamp(2, 300),
        pixel_width: 0,
        pixel_height: 0,
    }
}

#[tauri::command]
pub async fn terminal_start(
    window: WebviewWindow,
    sessions: State<'_, TerminalSessions>,
    path: Option<String>,
    cols: u16,
    rows: u16,
    output: Channel<Response>,
) -> Result<String, String> {
    main_window(&window)?;
    let executable = super::cli::agent_executable(tauri::Manager::app_handle(&window).clone());
    let sessions = sessions.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let path = path
            .map(|path| Path::new(&path).to_path_buf())
            .or_else(home_dir)
            .ok_or("Home folder is unavailable")?;
        let path = validate_directory(&path)?;
        let mut command = CommandBuilder::new_default_prog();
        command.cwd(path);
        if let Ok(executable) = executable {
            command.env("LITE_EXPLORER", executable);
        }
        command.env("TERM", "xterm-256color");
        command.env("COLORTERM", "truecolor");
        sessions.start(command, dimensions(cols, rows), output)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn terminal_output_ready(
    window: WebviewWindow,
    sessions: State<'_, TerminalSessions>,
    id: String,
) -> Result<(), String> {
    main_window(&window)?;
    if let Some(session) = sessions.0.lock().unwrap().get(&id) {
        // Let terminal rendering pace the PTY reader so a fast command cannot flood the webview.
        let _ = session.output_ready.try_send(());
    }
    Ok(())
}

#[tauri::command]
pub async fn terminal_write(
    window: WebviewWindow,
    sessions: State<'_, TerminalSessions>,
    id: String,
    data: String,
) -> Result<(), String> {
    main_window(&window)?;
    let writer = sessions
        .0
        .lock()
        .unwrap()
        .get(&id)
        .map(|session| session.writer.clone())
        .ok_or("Terminal has closed")?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut writer = writer.lock().unwrap();
        writer
            .write_all(data.as_bytes())
            .and_then(|_| writer.flush())
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn terminal_resize(
    window: WebviewWindow,
    sessions: State<'_, TerminalSessions>,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    main_window(&window)?;
    if let Some(session) = sessions.0.lock().unwrap().get(&id) {
        session
            .master
            .resize(dimensions(cols, rows))
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn terminal_close(
    window: WebviewWindow,
    sessions: State<'_, TerminalSessions>,
    id: String,
) -> Result<(), String> {
    main_window(&window)?;
    let sessions = sessions.inner().clone();
    tauri::async_runtime::spawn_blocking(move || sessions.close(&id))
        .await
        .map_err(|e| e.to_string())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use tauri::ipc::InvokeResponseBody;

    #[test]
    fn terminal_runs_in_requested_folder_and_releases_session_at_eof() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().canonicalize().unwrap();
        let mut shell = CommandBuilder::new("/bin/sh");
        shell.cwd(&path);
        let (sender, receiver) = mpsc::channel();
        let output = Channel::new(move |body| {
            if let InvokeResponseBody::Raw(bytes) = body {
                let _ = sender.send(bytes);
            }
            Ok(())
        });
        let sessions = TerminalSessions::default();
        let id = sessions.start(shell, dimensions(80, 24), output).unwrap();
        {
            let mut sessions = sessions.0.lock().unwrap();
            let writer = &mut sessions.get_mut(&id).unwrap().writer;
            writer
                .lock()
                .unwrap()
                .write_all(b"printf '\\nHERE:%s\\n' \"$PWD\"; exit\r")
                .unwrap();
        }
        let mut output = Vec::new();
        loop {
            let bytes = receiver.recv_timeout(Duration::from_secs(5));
            let Ok(bytes) = bytes else {
                sessions.close(&id);
                panic!("Terminal did not finish");
            };
            if bytes.is_empty() {
                break;
            }
            output.extend(bytes);
            if let Some(session) = sessions.0.lock().unwrap().get(&id) {
                let _ = session.output_ready.try_send(());
            }
        }
        assert!(String::from_utf8_lossy(&output).contains(&format!("HERE:{}", path.display())));
        assert!(!sessions.0.lock().unwrap().contains_key(&id));
    }
}
