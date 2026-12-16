//! Builds firmware and writes it to boards. The output goes to a console tab.

use std::path::{Path, PathBuf};

use portable_pty::CommandBuilder;
use tauri::State;

use crate::{
    project::Board,
    session::{Output, Sessions},
    shell,
};

/// Arguments: project directory, build directory, board.
const BUILD: &str = r#"
cmake -S "$1" -B "$2" -G Ninja "-DPICO_BOARD=$3" || exit
exec cmake --build "$2"
"#;

/// Arguments: UF2 file.
/// The board needs a moment to show up after it was asked to reboot.
const FLASH: &str = r#"
if ! picotool info >/dev/null 2>&1; then
  echo "BOOTSELモードのPicoを待っています（最大20秒）"
  echo "見つからない場合は、BOOTSELボタンを押しながらUSBに接続してください"
  deadline=$((SECONDS + 20))
  until picotool info >/dev/null 2>&1 || [ "$SECONDS" -ge "$deadline" ]; do
    sleep 0.3
  done
fi
exec picotool load --verify --execute "$1"
"#;

fn build_command(project: &Path, board: Board) -> CommandBuilder {
    let build_dir = board.build_dir(project);
    let mut command = shell::script(
        BUILD,
        [
            project.as_os_str(),
            build_dir.as_os_str(),
            board.sdk_name().as_ref(),
        ],
    );
    command.cwd(project);
    command
}

#[tauri::command(async)]
pub fn build_open(
    sessions: State<'_, Sessions>,
    path: PathBuf,
    board: Board,
    cols: u16,
    rows: u16,
    output: Output,
) -> Result<u32, String> {
    let command = build_command(&path, board);
    shell::open(&sessions, command, shell::pty_size(cols, rows), output).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn flash_open(
    sessions: State<'_, Sessions>,
    path: PathBuf,
    firmware: PathBuf,
    cols: u16,
    rows: u16,
    output: Output,
) -> Result<u32, String> {
    let command = shell::script(FLASH, [path.join(firmware).as_os_str()]);
    shell::open(&sessions, command, shell::pty_size(cols, rows), output).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        project::firmware_list,
        session::tests::{output, wait_closed},
    };

    /// Needs the Pico SDK and the Arm toolchain, and takes about a minute.
    /// Run with `cargo test -- --ignored`.
    #[test]
    #[ignore]
    fn builds_firmware_for_every_board() {
        let dir = tempfile::tempdir().unwrap();
        // Spaces and quotes must not break the commands.
        let project = dir.path().join("my project's $HOME");
        std::fs::create_dir(&project).unwrap();
        std::fs::write(
            project.join("CMakeLists.txt"),
            "cmake_minimum_required(VERSION 3.13)\n\
             include($ENV{PICO_SDK_PATH}/external/pico_sdk_import.cmake)\n\
             project(smoke C CXX ASM)\n\
             pico_sdk_init()\n\
             add_executable(smoke main.c)\n\
             target_link_libraries(smoke pico_stdlib)\n\
             pico_add_extra_outputs(smoke)\n",
        )
        .unwrap();
        std::fs::write(project.join("main.c"), "int main(void) { return 0; }\n").unwrap();

        for board in [Board::Pico, Board::PicoW, Board::Pico2, Board::Pico2W] {
            let sessions = Sessions::default();
            let (output, messages) = output();
            let command = build_command(&project, board);
            let id = shell::open(&sessions, command, shell::pty_size(80, 24), output).unwrap();
            assert_eq!(wait_closed(&messages), r#"{"exitCode":0,"error":null}"#);
            sessions.close(id);
            assert_eq!(
                firmware_list(project.clone(), board).unwrap(),
                [PathBuf::from(format!(
                    "build_{}/smoke.uf2",
                    board.sdk_name()
                ))]
            );
        }
    }
    #[test]
    fn closing_stops_the_whole_command() {
        let dir = tempfile::tempdir().unwrap();
        let marker = dir.path().join("finished");
        // Like a build: a shell that runs a program that runs another one.
        let command = shell::script(
            r#"sh -c 'echo started; sleep 2; touch "$0"' "$1" || exit; true"#,
            [marker.as_os_str()],
        );
        let sessions = Sessions::default();
        let (output, messages) = output();
        let id = shell::open(&sessions, command, shell::pty_size(80, 24), output).unwrap();
        crate::session::tests::read_until(&messages, "started");
        sessions.close(id);
        std::thread::sleep(std::time::Duration::from_secs(3));
        assert!(!marker.exists());
    }
}
