import { useEffect, useEffectEvent, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import type { Closed, OpenSession, Session, SessionEnd } from "./session";

interface Props {
  /** Whether the tab is shown. Hidden terminals keep receiving output. */
  active: boolean;
  /** Opens the session to show. A new function replaces the session. */
  open: OpenSession | null;
  /** Moves to the line start on LF. Breaks full-screen programs in shells. */
  convertEol?: boolean;
  onClosed?: (end: SessionEnd) => void;
}

function describe({ exitCode, error }: Closed): string {
  if (error) return `切断されました: ${error}`;
  if (exitCode !== null) return `終了しました（コード ${exitCode}）`;
  return "切断されました";
}

function printNotice(terminal: Terminal, text: string) {
  terminal.write(`\r\n\x1b[0;33m[${text}]\x1b[0m\r\n`);
}

export function TerminalView({
  active,
  open,
  convertEol = false,
  onClosed,
}: Props) {
  const container = useRef<HTMLDivElement>(null);
  const [terminal, setTerminal] = useState<Terminal | null>(null);
  const notifyClosed = useEffectEvent((end: SessionEnd) => onClosed?.(end));

  useEffect(() => {
    const element = container.current!;
    const terminal = new Terminal({
      cursorBlink: true,
      fontFamily: "Menlo, monospace",
      fontSize: 13,
      scrollback: 10_000,
      theme: { background: "#171717" },
      convertEol,
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.loadAddon(
      new WebLinksAddon((_event, url) => void openUrl(url)),
    );
    terminal.open(element);

    // Also runs when the tab becomes visible. Hidden tabs have no size.
    const observer = new ResizeObserver(() => {
      if (element.offsetWidth > 0) fit.fit();
    });
    observer.observe(element);
    setTerminal(terminal);

    return () => {
      observer.disconnect();
      terminal.dispose();
    };
  }, [convertEol]);

  useEffect(() => {
    if (active) terminal?.focus();
  }, [active, terminal, open]);

  useEffect(() => {
    if (!terminal || !open) return;
    let disposed = false;
    let session: Session | null = null;

    open(
      { cols: terminal.cols, rows: terminal.rows },
      {
        onData: (data, done) => {
          if (!disposed) terminal.write(data, done);
        },
        onClosed: (closed) => {
          if (disposed) return;
          printNotice(terminal, describe(closed));
          notifyClosed({ ...closed, opened: true });
        },
      },
    ).then(
      (opened) => {
        if (disposed) {
          opened.close();
          return;
        }
        session = opened;
        // The terminal may have been resized while the session was opening.
        session.resize({ cols: terminal.cols, rows: terminal.rows });
      },
      (error) => {
        if (disposed) return;
        printNotice(terminal, `開始できませんでした: ${error}`);
        notifyClosed({ exitCode: null, error: String(error), opened: false });
      },
    );

    const input = terminal.onData((data) => session?.write(data));
    const resize = terminal.onResize((size) => session?.resize(size));
    return () => {
      disposed = true;
      input.dispose();
      resize.dispose();
      session?.close();
    };
  }, [terminal, open]);

  return <div ref={container} className="h-full w-full overflow-hidden" />;
}
