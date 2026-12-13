import { useEffect, useState } from "react";
import { Plug, Unplug, Usb } from "lucide-react";
import {
  listSerialPorts,
  openSerial,
  resetToBootsel,
  type OpenSession,
  type PortInfo,
} from "./session";
import { TerminalView } from "./TerminalView";

const BAUD_RATES = [9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600];
const DEFAULT_BAUD_RATE = 115200;
const PORT_POLL_INTERVAL_MS = 1500;

const controlClass =
  "flex items-center gap-1.5 rounded border border-neutral-700 bg-neutral-800 px-2 py-1 enabled:hover:bg-neutral-700 disabled:opacity-50";

function describePort({ path, product }: PortInfo): string {
  const name = path.replace("/dev/cu.", "");
  return product ? `${name}（${product}）` : name;
}

export function SerialTab({ active }: { active: boolean }) {
  const [ports, setPorts] = useState<PortInfo[]>([]);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [baudRate, setBaudRate] = useState(DEFAULT_BAUD_RATE);
  const [open, setOpen] = useState<OpenSession | null>(null);
  const [resetting, setResetting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const connected = open !== null;
  // Picos are listed first, so the default is a Pico if there is one.
  const port = ports.find((p) => p.path === selectedPath) ?? ports[0];

  useEffect(() => {
    if (!active || connected) return;
    let stopped = false;
    let timer: number | undefined;
    const poll = async () => {
      try {
        const found = await listSerialPorts();
        if (!stopped) setPorts(found);
      } catch (error) {
        if (!stopped) setMessage(`ポートを取得できませんでした: ${error}`);
      }
      if (!stopped) timer = window.setTimeout(poll, PORT_POLL_INTERVAL_MS);
    };
    void poll();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [active, connected]);

  const connect = () => {
    setMessage(null);
    setSelectedPath(port.path);
    // Wrapped in a function, because setState calls functions it is given.
    setOpen(() => openSerial(port.path, baudRate));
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
      setOpen(null);
      setResetting(false);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-neutral-800 px-2 py-1.5">
        <select
          aria-label="シリアルポート"
          className={controlClass}
          disabled={connected || !port}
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
          disabled={connected}
          value={baudRate}
          onChange={(e) => setBaudRate(Number(e.target.value))}
        >
          {BAUD_RATES.map((rate) => (
            <option key={rate}>{rate}</option>
          ))}
        </select>
        {connected ? (
          <button
            type="button"
            className={controlClass}
            disabled={resetting}
            onClick={() => setOpen(null)}
          >
            <Unplug size={14} />
            切断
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
          {message}
        </span>
      </div>
      <div className="min-h-0 flex-1 p-1">
        <TerminalView
          active={active}
          open={open}
          // Firmware often ends lines with LF only.
          convertEol
          onClosed={() => setOpen(null)}
        />
      </div>
    </div>
  );
}
