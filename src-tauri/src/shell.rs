//! Shells and commands running in a pseudo terminal.

use std::ffi::OsStr;

use portable_pty::{CommandBuilder, PtySize, native_pty_system};
use tauri::State;

use crate::session::{Closed, Output, Sessions, Source};

pub fn pty_size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        cols,
        rows,
        ..PtySize::default()
    }
}

fn login_shell() -> CommandBuilder {
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    let mut command = terminal_command(&shell);
    command.arg("-l");
    command
}

/// Runs a fixed script with the environment of the user's shell. Apps started
/// from Finder otherwise lack PATH entries and variables such as PICO_SDK_PATH.
///
/// Values must be passed as arguments, never by inserting them into the script.
pub fn script<'a>(script: &str, args: impl IntoIterator<Item = &'a OsStr>) -> CommandBuilder {
    let shell = std::env::var("SHELL")
        .ok()
        // The scripts do not work in shells with another syntax, such as fish.
        .filter(|shell| shell.ends_with("/zsh") || shell.ends_with("/bash"))
        .unwrap_or_else(|| "/bin/zsh".into());
    let mut command = terminal_command(&shell);
    command.args(["-l", "-i", "-c", script, "rpide"]);
    command.args(args);
    command
}

fn terminal_command(program: &str) -> CommandBuilder {
    let mut command = CommandBuilder::new(program);
    if let Some(home) = std::env::var_os("HOME") {
        command.cwd(home);
    }
    command.env("TERM", "xterm-256color");
    command.env("COLORTERM", "truecolor");
    // Apps started from Finder have no locale, which breaks non-ASCII input.
    if ["LC_ALL", "LC_CTYPE", "LANG"]
        .iter()
        .all(|name| std::env::var_os(name).is_none())
    {
        command.env("LC_CTYPE", "UTF-8");
    }
    command
}

pub fn open(
    sessions: &Sessions,
    command: CommandBuilder,
    size: PtySize,
    output: Output,
) -> anyhow::Result<u32> {
    let pty = native_pty_system().openpty(size)?;
    let reader = pty.master.try_clone_reader()?;
    let writer = pty.master.take_writer()?;
    let mut child = pty.slave.spawn_command(command)?;
    // Keeping the slave open would hide the end of the output.
    drop(pty.slave);

    let source = Source::Shell {
        master: pty.master,
        killer: child.clone_killer(),
    };
    Ok(sessions.start(source, reader, writer, output, move |_| {
        match child.wait() {
            Ok(status) => Closed {
                exit_code: Some(status.exit_code()),
                error: None,
            },
            Err(e) => Closed {
                exit_code: None,
                error: Some(e.to_string()),
            },
        }
    }))
}

#[tauri::command(async)]
pub fn shell_open(
    sessions: State<'_, Sessions>,
    cols: u16,
    rows: u16,
    output: Output,
) -> Result<u32, String> {
    open(&sessions, login_shell(), pty_size(cols, rows), output).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::session::tests::{output, read_until, wait_closed};

    #[test]
    fn runs_commands_resizes_and_reports_exit_code() {
        let sessions = Sessions::default();
        let (output, messages) = output();
        let id = open(
            &sessions,
            terminal_command("/bin/sh"),
            pty_size(80, 24),
            output,
        )
        .unwrap();

        // The arithmetic tells the result apart from the echoed input.
        sessions.write(id, "echo こんにちは$((40 + 2))\r".into());
        read_until(&messages, "こんにちは42");

        sessions.resize(id, pty_size(101, 33)).unwrap();
        sessions.write(id, "stty size\r".into());
        read_until(&messages, "33 101");

        sessions.write(id, "exit 3\r".into());
        assert_eq!(wait_closed(&messages), r#"{"exitCode":3,"error":null}"#);
        sessions.close(id);
    }
    #[test]
    fn closing_ends_the_shell() {
        let is_running = |pid: &str| {
            std::process::Command::new("ps")
                .args(["-p", pid])
                .output()
                .unwrap()
                .status
                .success()
        };
        let sessions = Sessions::default();
        let (output, messages) = output();
        let id = open(
            &sessions,
            terminal_command("/bin/sh"),
            pty_size(80, 24),
            output,
        )
        .unwrap();
        sessions.write(id, "echo \"<$$ $((40 + 2))>\"\r".into());
        let text = read_until(&messages, " 42>");
        let before_marker = text.split(" 42>").next().unwrap();
        let pid = before_marker.rsplit('<').next().unwrap().to_owned();
        assert!(is_running(&pid));

        sessions.close(id);
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while is_running(&pid) {
            assert!(std::time::Instant::now() < deadline, "shell still running");
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
    }
}
