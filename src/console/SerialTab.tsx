import { useEffect, useState } from "react";
import { Plug, Unplug, Usb } from "lucide-react";
import {
  listSerialPorts,
  openSerial,
  resetToBootsel,
  type OpenSession,
  type PortInfo,
  type SessionEnd,
  withRetries,
} from "./session";
import { controlClass } from "../ui";
import { TerminalView } from "./TerminalView";

const BAUD_RATES = [9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600];
const DEFAULT_BAUD_RATE = 115200;
const PORT_POLL_INTERVAL_MS = 1500;
const RECONNECT_POLL_INTERVAL_MS = 500;
/**
 * A board that was asked to reboot keeps its port for a moment. Reconnecting
 * right away would get in the way of the reboot.
 */
const RECONNECT_DELAY_MS = 2000;

function describePort({ path, product }: PortInfo): string {
  const name = path.replace("/dev/cu.", "");
  return product ? `${name}（${product}）` : name;
}

/** The port name can change when a board runs different firmware. */
function findAgain(lost: PortInfo, ports: PortInfo[]): PortInfo | undefined {
  const samePath = ports.find((port) => port.path === lost.path);
  if (samePath || !lost.isPico) return samePath;
  const picos = ports.filter((port) => port.isPico);
  return picos.length === 1 ? picos[0] : undefined;
}

export function SerialTab({ active }: { active: boolean }) {
  const [ports, setPorts] = useState<PortInfo[]>([]);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [baudRate, setBaudRate] = useState(DEFAULT_BAUD_RATE);
  const [open, setOpen] = useState<OpenSession | null>(null);
  /** The port to reconnect to once it is back. */
  const [lostPort, setLostPort] = useState<PortInfo | null>(null);
  const [resetting, setResetting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const connected = open !== null;
  // Picos are listed first, so the default is a Pico if there is one.
  const port = ports.find((p) => p.path === selectedPath) ?? ports[0];

  useEffect(() => {
    if (connected || (!active && !lostPort)) return;
    let stopped = false;
    let timer: number | undefined;
    const poll = async () => {
      try {
        const found = await listSerialPorts();
        if (stopped) return;
        setPorts(found);
        const port = lostPort && findAgain(lostPort, found);
        if (port) {
          setLostPort(null);
          setSelectedPath(port.path);
          setOpen(() => withRetries(openSerial(port.path, baudRate)));
          return;
        }
      } catch (error) {
        if (!stopped) setMessage(`ポートを取得できませんでした: ${error}`);
      }
      if (!stopped) {
        timer = window.setTimeout(
          poll,
          lostPort ? RECONNECT_POLL_INTERVAL_MS : PORT_POLL_INTERVAL_MS,
        );
      }
    };
    timer = window.setTimeout(poll, lostPort ? RECONNECT_DELAY_MS : 0);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [active, connected, lostPort, baudRate]);

  const connect = () => {
    setMessage(null);
    setSelectedPath(port.path);
    // Wrapped in a function, because setState calls functions it is given.
    setOpen(() => openSerial(port.path, baudRate));
  };

  const disconnect = () => {
    setOpen(null);
    setLostPort(null);
  };

  const onClosed = ({ opened }: SessionEnd) => {
    setOpen(null);
    if (opened) setLostPort(port);
  };

  const reset = async () => {
    setMessage(null);
    setResetting(true);
    try {
      await resetToBootsel(port.path);
      setMessage("BOOTSELモードへの再起動を要求しました");
    } catch (error) {
      setMessage(`再起動を要求できませんでした: ${error}`);
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-neutral-800 px-2 py-1.5">
        <select
          aria-label="シリアルポート"
          className={controlClass}
          disabled={connected || lostPort !== null || !port}
          value={port?.path ?? ""}
          onChange={(e) => setSelectedPath(e.target.value)}
        >
          {port ? (
            ports.map((p) => (
              <option key={p.path} value={p.path}>
                {describePort(p)}
              </option>
            ))
          ) : (
            <option value="">USBシリアルが見つかりません</option>
          )}
        </select>
        <select
          aria-label="ボーレート"
          className={controlClass}
          disabled={connected || lostPort !== null}
          value={baudRate}
          onChange={(e) => setBaudRate(Number(e.target.value))}
        >
          {BAUD_RATES.map((rate) => (
            <option key={rate}>{rate}</option>
          ))}
        </select>
        {connected || lostPort ? (
          <button
            type="button"
            className={controlClass}
            disabled={resetting}
            onClick={disconnect}
          >
            <Unplug size={14} />
            {connected ? "切断" : "再接続をやめる"}
          </button>
        ) : (
          <button
            type="button"
            className={controlClass}
            disabled={!port || resetting}
            onClick={connect}
          >
            <Plug size={14} />
            接続
          </button>
        )}
        <button
          type="button"
          className={controlClass}
          disabled={!port || resetting}
          title="1200bpsで接続し直して、BOOTSELモードで再起動します"
          onClick={() => void reset()}
        >
          <Usb size={14} />
          BOOTSELで再起動
        </button>
        <span role="status" className="text-neutral-400">
          {lostPort ? "ポートが戻ったら再接続します…" : message}
        </span>
      </div>
      <div className="min-h-0 flex-1 p-1">
        <TerminalView
          active={active}
          open={open}
          // Firmware often ends lines with LF only.
          convertEol
          onClosed={onClosed}
        />
      </div>
    </div>
  );
}
