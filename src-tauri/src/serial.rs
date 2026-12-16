//! USB serial ports of connected boards.

use std::{thread, time::Duration};

use serde::Serialize;
use serialport::{SerialPort, SerialPortType};
use tauri::State;

use crate::session::{Closed, Output, Sessions, Source};

const RASPBERRY_PI_VENDOR_ID: u16 = 0x2e8a;
/// Shares the vendor ID, but forwards the serial port of another board.
const DEBUG_PROBE_PRODUCT_ID: u16 = 0x000c;

/// How often blocked reads and writes check whether the session was closed.
const TIMEOUT: Duration = Duration::from_millis(100);

/// Opening the port at this rate asks the firmware to reboot into BOOTSEL mode.
const BOOTSEL_BAUD_RATE: u32 = 1200;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PortInfo {
    path: String,
    product: Option<String>,
    is_pico: bool,
}

#[tauri::command(async)]
pub fn serial_list_ports() -> Result<Vec<PortInfo>, String> {
    let ports = serialport::available_ports().map_err(|e| e.to_string())?;
    let mut ports: Vec<PortInfo> = ports
        .into_iter()
        // macOS also lists each port as /dev/tty.*, which waits for a carrier signal.
        .filter(|port| !port.port_name.starts_with("/dev/tty."))
        .filter_map(|port| match port.port_type {
            SerialPortType::UsbPort(usb) => Some(PortInfo {
                path: port.port_name,
                product: usb.product,
                is_pico: usb.vid == RASPBERRY_PI_VENDOR_ID && usb.pid != DEBUG_PROBE_PRODUCT_ID,
            }),
            _ => None,
        })
        .collect();
    ports.sort_by(|a, b| (!a.is_pico, &a.path).cmp(&(!b.is_pico, &b.path)));
    Ok(ports)
}

#[tauri::command(async)]
pub fn serial_open(
    sessions: State<'_, Sessions>,
    path: String,
    baud_rate: u32,
    output: Output,
) -> Result<u32, String> {
    let mut port = serialport::new(&path, baud_rate)
        .timeout(TIMEOUT)
        .open()
        .map_err(|e| e.to_string())?;
    // The Pico sends nothing over USB until the host signals that it is ready.
    port.write_data_terminal_ready(true)
        .map_err(|e| e.to_string())?;
    start(&sessions, path, port, output).map_err(|e| e.to_string())
}

fn start(
    sessions: &Sessions,
    path: String,
    port: Box<dyn SerialPort>,
    output: Output,
) -> serialport::Result<u32> {
    let writer = port.try_clone()?;
    Ok(sessions.start(
        Source::Serial { path },
        Box::new(port),
        Box::new(writer),
        output,
        |error| Closed {
            exit_code: None,
            error: error.map(|e| e.to_string()),
        },
    ))
}

#[tauri::command(async)]
pub fn serial_reset_to_bootsel(sessions: State<'_, Sessions>, path: String) -> Result<(), String> {
    sessions.interrupt_serial(&path);
    let mut port = serialport::new(&path, BOOTSEL_BAUD_RATE)
        .timeout(TIMEOUT)
        .open()
        .map_err(|e| e.to_string())?;
    // The Pico SDK reboots as soon as the rate is set, MicroPython when DTR
    // drops. The port may therefore already be gone, so errors are expected.
    let _ = port.write_data_terminal_ready(true);
    thread::sleep(TIMEOUT);
    let _ = port.write_data_terminal_ready(false);
    Ok(())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::session::tests::{output, read_until, wait_closed};
    use serialport::TTYPort;
    use std::io::{Read, Write};

    fn open_pair(
        sessions: &Sessions,
    ) -> (
        TTYPort,
        u32,
        std::sync::mpsc::Receiver<crate::session::tests::Message>,
    ) {
        let (mut device, mut host) = TTYPort::pair().unwrap();
        device.set_timeout(Duration::from_secs(5)).unwrap();
        host.set_timeout(TIMEOUT).unwrap();
        let (output, messages) = output();
        let id = start(sessions, "pair".into(), Box::new(host), output).unwrap();
        (device, id, messages)
    }

    #[test]
    fn exchanges_data_and_releases_the_port() {
        let sessions = Sessions::default();
        let (mut device, id, messages) = open_pair(&sessions);

        device.write_all(b"MicroPython\r\n>>> ").unwrap();
        read_until(&messages, ">>> ");

        // Stay idle past the timeout to check that the session survives it.
        thread::sleep(TIMEOUT * 3);
        sessions.write(id, b"help()\r".to_vec());
        let mut received = [0; 7];
        device.read_exact(&mut received).unwrap();
        assert_eq!(&received, b"help()\r");

        sessions.close(id);
        assert!(messages.recv_timeout(Duration::from_secs(1)).is_err());
    }

    #[test]
    fn reports_interruption() {
        let sessions = Sessions::default();
        let (_device, _id, messages) = open_pair(&sessions);
        sessions.interrupt_serial("pair");
        assert_eq!(wait_closed(&messages), r#"{"exitCode":null,"error":null}"#);
    }

    #[test]
    fn reports_unplugged_device() {
        let sessions = Sessions::default();
        let (device, id, messages) = open_pair(&sessions);
        drop(device);
        wait_closed(&messages);
        sessions.close(id);
    }
}
