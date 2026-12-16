import { Channel, invoke } from "@tauri-apps/api/core";

export interface TerminalSize {
  cols: number;
  rows: number;
}

export interface PortInfo {
  path: string;
  product: string | null;
  isPico: boolean;
}

/** Why a session ended without the user closing it. */
export interface Closed {
  exitCode: number | null;
  error: string | null;
}

/** How a session ended. `opened` is false if it could not be started. */
export interface SessionEnd extends Closed {
  opened: boolean;
}

export interface SessionEvents {
  /** Call `done` once the data is rendered, so that more can be sent. */
  onData(data: Uint8Array, done: () => void): void;
  onClosed(closed: Closed): void;
}

export interface Session {
  write(data: string): void;
  resize(size: TerminalSize): void;
  close(): void;
}

export type OpenSession = (
  size: TerminalSize,
  events: SessionEvents,
) => Promise<Session>;

/** Rendered bytes are reported in steps to avoid one call per chunk. */
const ACKNOWLEDGE_STEP = 64 * 1024;

/** A serial port can only be reopened after its previous session is closed. */
let closing: Promise<unknown> = Promise.resolve();

export async function openSession(
  command: string,
  args: Record<string, unknown>,
  events: SessionEvents,
): Promise<Session> {
  let id: number | null = null;
  let unacknowledged = 0;
  let input = "";
  let sending = false;

  const acknowledge = (bytes: number) => {
    unacknowledged += bytes;
    if (id !== null && unacknowledged >= ACKNOWLEDGE_STEP) {
      void invoke("session_acknowledge", { id, bytes: unacknowledged });
      unacknowledged = 0;
    }
  };

  const output = new Channel<ArrayBuffer | Closed>();
  output.onmessage = (message) => {
    if (message instanceof ArrayBuffer) {
      events.onData(new Uint8Array(message), () =>
        acknowledge(message.byteLength),
      );
    } else {
      events.onClosed(message);
    }
  };

  await closing;
  id = await invoke<number>(command, { ...args, output });
  acknowledge(0);

  return {
    // One call at a time, because concurrent calls could arrive out of order.
    async write(data) {
      input += data;
      if (sending) return;
      sending = true;
      try {
        while (input) {
          const next = input;
          input = "";
          await invoke("session_write", { id, data: next });
        }
      } finally {
        sending = false;
      }
    },
    resize(size) {
      void invoke("session_resize", { id, ...size });
    },
    close() {
      closing = Promise.allSettled([closing, invoke("session_close", { id })]);
    },
  };
}

export const openShell: OpenSession = (size, events) =>
  openSession("shell_open", { ...size }, events);

export const openSerial =
  (path: string, baudRate: number): OpenSession =>
  (_size, events) =>
    openSession("serial_open", { path, baudRate }, events);

/** For ports that have just appeared, which may not be ready at once. */
export const withRetries =
  (open: OpenSession, attempts = 4, delayMs = 500): OpenSession =>
  async (size, events) => {
    for (let attempt = 1; ; attempt++) {
      try {
        return await open(size, events);
      } catch (error) {
        if (attempt === attempts) throw error;
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  };

export const listSerialPorts = () => invoke<PortInfo[]>("serial_list_ports");

/** Also ends the session that is using the port, and notifies its tab. */
export const resetToBootsel = (path: string) =>
  invoke<void>("serial_reset_to_bootsel", { path });
