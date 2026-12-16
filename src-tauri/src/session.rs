//! Byte streams shown in console tabs.
//!
//! A session connects one tab to a shell or a serial port. Each session has a
//! reader thread that forwards output to the webview and a writer thread that
//! keeps slow devices from blocking the UI.

use std::{
    collections::HashMap,
    io::{ErrorKind, Read, Write},
    sync::{
        Arc, Condvar, Mutex,
        atomic::{AtomicU32, Ordering},
        mpsc,
    },
    thread::{self, JoinHandle},
};

use portable_pty::{ChildKiller, MasterPty, PtySize};
use serde::Serialize;
use tauri::ipc::{Channel, InvokeResponseBody};

/// Reading pauses while the webview has this many bytes left to render.
const MAX_PENDING_BYTES: usize = 512 * 1024;

/// Output is sent as raw bytes, followed by one JSON-encoded [`Closed`].
pub type Output = Channel<InvokeResponseBody>;

/// Sent when a session ends, unless its tab closed it.
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Closed {
    pub exit_code: Option<u32>,
    pub error: Option<String>,
}

/// Limits how much output is in flight to the webview.
#[derive(Default)]
struct Flow {
    state: Mutex<FlowState>,
    changed: Condvar,
}

#[derive(Default)]
struct FlowState {
    pending: usize,
    closed: bool,
    interrupted: bool,
}

impl Flow {
    /// Blocks until more output may be sent. Returns false once closed.
    fn wait_for_room(&self) -> bool {
        let state = self
            .changed
            .wait_while(self.state.lock().unwrap(), |s| {
                !s.closed && s.pending >= MAX_PENDING_BYTES
            })
            .unwrap();
        !state.closed
    }

    fn sent(&self, bytes: usize) {
        self.state.lock().unwrap().pending += bytes;
    }

    fn acknowledge(&self, bytes: usize) {
        let mut state = self.state.lock().unwrap();
        state.pending = state.pending.saturating_sub(bytes);
        self.changed.notify_all();
    }

    fn close(&self) {
        self.state.lock().unwrap().closed = true;
        self.changed.notify_all();
    }

    /// Closes the session, but still tells the tab about it.
    fn interrupt(&self) {
        self.state.lock().unwrap().interrupted = true;
        self.close();
    }

    fn is_interrupted(&self) -> bool {
        self.state.lock().unwrap().interrupted
    }

    fn is_closed(&self) -> bool {
        self.state.lock().unwrap().closed
    }
}

pub enum Source {
    Shell {
        master: Box<dyn MasterPty + Send>,
        killer: Box<dyn ChildKiller + Send + Sync>,
    },
    Serial {
        path: String,
    },
}

struct Session {
    source: Source,
    input: mpsc::Sender<Vec<u8>>,
    flow: Arc<Flow>,
    reader: JoinHandle<()>,
}

impl Session {
    fn close(self) {
        self.flow.close();
        // Ends the writer thread, which the reader thread waits for.
        drop(self.input);
        if let Source::Shell { mut killer, .. } = self.source {
            // Once the reader is done the process is gone and its ID may be reused.
            if !self.reader.is_finished() {
                let _ = killer.kill();
            }
            return;
        }
        // Wait until the serial port is released so that it can be reopened.
        let _ = self.reader.join();
    }
}

#[derive(Default)]
pub struct Sessions {
    next_id: AtomicU32,
    open: Mutex<HashMap<u32, Session>>,
}

impl Sessions {
    /// Starts forwarding data. `on_end` runs when the reader stops, and turns
    /// the read error, if any, into the message shown in the tab.
    pub fn start(
        &self,
        source: Source,
        reader: Box<dyn Read + Send>,
        writer: Box<dyn Write + Send>,
        output: Output,
        on_end: impl FnOnce(Option<std::io::Error>) -> Closed + Send + 'static,
    ) -> u32 {
        let flow = Arc::new(Flow::default());
        let (input, input_queue) = mpsc::channel();

        let writer_flow = flow.clone();
        let writer_thread = thread::spawn(move || write_input(writer, input_queue, &writer_flow));

        let reader_flow = flow.clone();
        let reader = thread::spawn(move || {
            let error = forward_output(reader, &output, &reader_flow);
            let closed_by_app = reader_flow.is_closed();
            reader_flow.close();
            let closed = on_end(error);
            if closed_by_app {
                // The session is being dropped, which also stops the writer.
                let _ = writer_thread.join();
            }
            if (!closed_by_app || reader_flow.is_interrupted())
                && let Ok(json) = serde_json::to_string(&closed)
            {
                let _ = output.send(InvokeResponseBody::Json(json));
            }
        });

        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let session = Session {
            source,
            input,
            flow,
            reader,
        };
        self.open.lock().unwrap().insert(id, session);
        id
    }

    pub fn write(&self, id: u32, data: Vec<u8>) {
        if let Some(session) = self.open.lock().unwrap().get(&id) {
            let _ = session.input.send(data);
        }
    }

    pub fn acknowledge(&self, id: u32, bytes: usize) {
        if let Some(session) = self.open.lock().unwrap().get(&id) {
            session.flow.acknowledge(bytes);
        }
    }

    pub fn resize(&self, id: u32, size: PtySize) -> Result<(), String> {
        match self.open.lock().unwrap().get(&id).map(|s| &s.source) {
            Some(Source::Shell { master, .. }) => master.resize(size).map_err(|e| e.to_string()),
            _ => Ok(()),
        }
    }

    pub fn close(&self, id: u32) {
        let session = self.open.lock().unwrap().remove(&id);
        if let Some(session) = session {
            session.close();
        }
    }

    /// Releases a serial port that a tab is using, so that it can be reopened.
    pub fn interrupt_serial(&self, path: &str) {
        let sessions =
            self.take_where(|source| matches!(source, Source::Serial { path: p } if p == path));
        for session in sessions {
            session.flow.interrupt();
            session.close();
        }
    }

    pub fn close_all(&self) {
        self.take_where(|_| true)
            .into_iter()
            .for_each(Session::close);
    }

    fn take_where(&self, matches: impl Fn(&Source) -> bool) -> Vec<Session> {
        let mut open = self.open.lock().unwrap();
        open.extract_if(|_, session| matches(&session.source))
            .map(|(_, session)| session)
            .collect()
    }
}

/// Serial ports report these when no data arrived within the timeout.
fn is_retryable(error: &std::io::Error) -> bool {
    matches!(
        error.kind(),
        ErrorKind::TimedOut | ErrorKind::WouldBlock | ErrorKind::Interrupted
    )
}

fn forward_output(
    mut reader: Box<dyn Read + Send>,
    output: &Output,
    flow: &Flow,
) -> Option<std::io::Error> {
    let mut buffer = vec![0; 64 * 1024];
    while flow.wait_for_room() {
        match reader.read(&mut buffer) {
            Ok(0) => return None,
            Ok(n) => {
                flow.sent(n);
                if output
                    .send(InvokeResponseBody::Raw(buffer[..n].to_vec()))
                    .is_err()
                {
                    return None;
                }
            }
            Err(e) if is_retryable(&e) => {}
            Err(e) => return Some(e),
        }
    }
    None
}

fn write_input(mut writer: Box<dyn Write + Send>, input: mpsc::Receiver<Vec<u8>>, flow: &Flow) {
    for data in input {
        let mut rest = data.as_slice();
        while !rest.is_empty() {
            if flow.is_closed() {
                return;
            }
            match writer.write(rest) {
                Ok(n) => rest = &rest[n..],
                Err(e) if is_retryable(&e) => {}
                // The reader notices the same failure and reports it.
                Err(_) => return,
            }
        }
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::time::Duration;

    pub enum Message {
        Data(Vec<u8>),
        Closed(String),
    }

    pub fn output() -> (Output, mpsc::Receiver<Message>) {
        let (sender, receiver) = mpsc::channel();
        let channel = Channel::new(move |body| {
            let _ = sender.send(match body {
                InvokeResponseBody::Raw(bytes) => Message::Data(bytes),
                InvokeResponseBody::Json(json) => Message::Closed(json),
            });
            Ok(())
        });
        (channel, receiver)
    }

    /// Collects output until `expected` appears.
    pub fn read_until(messages: &mpsc::Receiver<Message>, expected: &str) -> String {
        let mut text = String::new();
        while !text.contains(expected) {
            match messages.recv_timeout(Duration::from_secs(10)) {
                Ok(Message::Data(bytes)) => text.push_str(&String::from_utf8_lossy(&bytes)),
                Ok(Message::Closed(json)) => panic!("closed early: {json}, output: {text}"),
                Err(_) => panic!("timed out waiting for {expected:?}, output: {text}"),
            }
        }
        text
    }

    pub fn wait_closed(messages: &mpsc::Receiver<Message>) -> String {
        loop {
            match messages.recv_timeout(Duration::from_secs(10)) {
                Ok(Message::Closed(json)) => return json,
                Ok(Message::Data(_)) => {}
                Err(_) => panic!("session did not close"),
            }
        }
    }

    #[test]
    fn output_pauses_until_acknowledged() {
        let sessions = Sessions::default();
        let (output, messages) = output();
        let id = sessions.start(
            Source::Serial {
                path: "endless".into(),
            },
            Box::new(std::io::repeat(b'x')),
            Box::new(std::io::sink()),
            output,
            |_| Closed::default(),
        );

        let drain = || {
            let mut total = 0;
            while let Ok(Message::Data(bytes)) = messages.recv_timeout(Duration::from_millis(300)) {
                total += bytes.len();
            }
            total
        };
        assert_eq!(drain(), MAX_PENDING_BYTES);
        sessions.acknowledge(id, MAX_PENDING_BYTES);
        assert_eq!(drain(), MAX_PENDING_BYTES);

        // Closing must not hang while the reader is paused.
        sessions.close(id);
    }
}
