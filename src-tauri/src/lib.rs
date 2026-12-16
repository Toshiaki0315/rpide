mod firmware;
mod project;
mod serial;
mod session;
mod shell;

use session::Sessions;
use tauri::{Manager, State, webview::PageLoadEvent};

#[tauri::command]
fn session_write(sessions: State<'_, Sessions>, id: u32, data: String) {
    sessions.write(id, data.into_bytes());
}

#[tauri::command]
fn session_acknowledge(sessions: State<'_, Sessions>, id: u32, bytes: usize) {
    sessions.acknowledge(id, bytes);
}

#[tauri::command]
fn session_resize(
    sessions: State<'_, Sessions>,
    id: u32,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    sessions.resize(id, shell::pty_size(cols, rows))
}

#[tauri::command(async)]
fn session_close(sessions: State<'_, Sessions>, id: u32) {
    sessions.close(id);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(Sessions::default())
        .on_page_load(|webview, payload| {
            // A reloaded page has lost its tabs, so nothing else would close them.
            if payload.event() == PageLoadEvent::Started {
                webview.state::<Sessions>().close_all();
            }
        })
        .invoke_handler(tauri::generate_handler![
            session_write,
            session_acknowledge,
            session_resize,
            session_close,
            shell::shell_open,
            serial::serial_list_ports,
            serial::serial_open,
            serial::serial_reset_to_bootsel,
            project::project_open,
            project::project_set_board,
            project::firmware_list,
            firmware::build_open,
            firmware::flash_open,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
