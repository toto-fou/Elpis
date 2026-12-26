// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/terminal/connection.ts — WebSocket of one terminal session: heartbeat, reconnect, session end (4001) tied to the session generation. */
import { t } from "../../platform/i18n";
import { log } from "../../platform/log";
import type { SessionManager, SessionOwner } from "../auth/session";

export type TerminalStatus = "connecting" | "reconnecting" | "open" | "closed";

export interface ConnectionCallbacks {
  status(s: TerminalStatus): void;
  output(bytes: Uint8Array): void;
  /** Grid size sent on opening. */
  size(): { rows: number; cols: number };
  /** Info message to write to the terminal. */
  write(text: string): void;
  /** Session unknown to the server (4004 before opening): true if the caller handled it (tab removed). */
  unknown(): boolean;
  /** Failure before any opening (proxy, firewall): true if a fallback took over. */
  initialFailure(): boolean;
  /** The panel is still shown and mounted: a cut reconnects. */
  shouldReconnect(): boolean;
  /** Successful opening (re-arms the caller's warnings). */
  opened?(): void;
}

interface ConnectionOptions {
  url(): string;
  heartbeatMs: number;
  reconnectMs: number;
  factory?: (url: string) => WebSocket;
}

const newShellMessage = (): string => "\r\n\x1b[33m── " + t("terminal:session.new_shell") + " ──\x1b[0m\r\n";
const endMessage = (): string => "\r\n\x1b[90m" + t("terminal:session.ended_reconnecting") + "\x1b[0m\r\n";
/** Notice of a sandbox filling up, or whose quota is exceeded (`closed`: the server ends the session). */
export const quotaMessage = (percent: number, closed: boolean): string =>
  closed
    ? "\r\n\x1b[41;97m ⚠  " + t("terminal:session.quota_exceeded") + " \x1b[0m\r\n"
    : "\r\n\x1b[43;30m ⚠  " + t("terminal:session.quota_warning", { percent }) + " \x1b[0m\r\n";

/** Connection of one session; its timers and socket belong to an owner of the session generation. */
export class TerminalConnection {
  ws: WebSocket | null = null;
  alreadyOpened = false;
  private seenShell = false;
  private expired = false;
  private heartbeat: (() => void) | null = null;
  private resumeTimer: (() => void) | null = null;
  private owner: SessionOwner | null = null;
  private generation = -1;

  private readonly session: SessionManager;
  private readonly opts: ConnectionOptions;
  private readonly callbacks: ConnectionCallbacks;

  constructor(session: SessionManager, opts: ConnectionOptions, callbacks: ConnectionCallbacks) {
    this.session = session;
    this.opts = opts;
    this.callbacks = callbacks;
  }

  get isOpen(): boolean {
    return this.ws !== null && this.ws.readyState === 1;
  }

  /** Owner of the current generation (recreated after an account change). */
  private ownerRef(): SessionOwner {
    if (!this.owner || !this.owner.active || this.owner.generation !== this.session.generation) {
      this.owner?.release();
      this.owner = this.session.owner("terminal");
      this.generation = this.owner.generation;
      this.owner.add(() => this.cut(1000, "session"));
    }
    return this.owner;
  }

  private stopTimers(): void {
    this.heartbeat?.();
    this.heartbeat = null;
    this.resumeTimer?.();
    this.resumeTimer = null;
  }

  /** Closes the current socket without reconnecting (unmount, generation end). */
  cut(code?: number, reason?: string): void {
    this.stopTimers();
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      try {
        ws.close(code, reason);
      } catch (err) {
        log.debug("[terminal] socket already closed:", err);
      }
    }
  }

  /** Releases the connection and its owner. */
  dispose(): void {
    this.cut(1000, "unmount");
    this.owner?.release();
    this.owner = null;
  }

  send(data: string | Uint8Array<ArrayBuffer>): boolean {
    const ws = this.ws;
    if (!ws || ws.readyState !== 1) return false;
    try {
      ws.send(typeof data === "string" ? new TextEncoder().encode(data) : data);
      return true;
    } catch (err) {
      log.debug("[terminal] socket send failed:", err);
      return false;
    }
  }

  resize(rows: number, cols: number): boolean {
    const ws = this.ws;
    if (!ws || ws.readyState !== 1) return false;
    try {
      ws.send(JSON.stringify({ op: "resize", rows, cols }));
      return true;
    } catch (err) {
      log.debug("[terminal] socket resize failed:", err);
      return false;
    }
  }

  /** Opens the socket; true if a transport is active (WebSocket, or a fallback signalled by `initialFailure`). */
  connect(): Promise<boolean> {
    this.cut();
    const owner = this.ownerRef();
    return new Promise((resolve) => {
      this.callbacks.status(this.alreadyOpened ? "reconnecting" : "connecting");
      let ws: WebSocket;
      try {
        const url = this.opts.url();
        ws = this.opts.factory ? this.opts.factory(url) : new WebSocket(url);
      } catch (err) {
        log.warnThrottled(
          "terminal:socket creation",
          "[terminal] socket creation failed:",
          err instanceof Error ? err.name : "error",
        );
        const fallback = this.callbacks.initialFailure();
        if (!fallback) this.callbacks.status("closed");
        resolve(fallback);
        return;
      }
      ws.binaryType = "arraybuffer";
      this.ws = ws;
      let openedOnce = false;
      let settled = false;
      const settle = (v: boolean): void => {
        if (settled) return;
        settled = true;
        resolve(v);
      };

      ws.onopen = () => {
        if (this.ws !== ws) {
          try {
            ws.close();
          } catch (err) {
            log.debug("[terminal] stale socket already closed:", err);
          }
          return;
        }
        openedOnce = true;
        this.alreadyOpened = true;
        this.callbacks.opened?.();
        this.callbacks.status("open");
        const { rows, cols } = this.callbacks.size();
        this.resize(rows, cols);
        this.heartbeat = owner.interval(() => {
          if (this.ws !== ws || ws.readyState !== 1) return;
          try {
            ws.send(JSON.stringify({ op: "ping" }));
          } catch (err) {
            log.debug("[terminal] heartbeat send failed:", err);
          }
        }, this.opts.heartbeatMs);
        settle(true);
      };

      ws.onmessage = (ev: MessageEvent<unknown>) => {
        if (this.ws !== ws) return;
        const data = ev.data;
        if (data instanceof ArrayBuffer) {
          this.callbacks.output(new Uint8Array(data));
          return;
        }
        if (typeof data !== "string") return;
        let obj: unknown;
        try {
          obj = JSON.parse(data);
        } catch (err) {
          log.warnThrottled(
            "terminal:unreadable server message",
            "[terminal] unreadable server message:",
            err instanceof Error ? err.name : "error",
          );
          return;
        }
        if (!obj || typeof obj !== "object") return;
        const message = obj as { type?: unknown; fresh_shell?: unknown; percent?: unknown; closed?: unknown };
        if (message.type === "hello") {
          // New shell after a server recycle: scrollback intact but cwd and processes are gone.
          if (message.fresh_shell && this.seenShell) this.callbacks.write(newShellMessage());
          this.seenShell = true;
        } else if (message.type === "session_expired") {
          this.expired = true;
        } else if (message.type === "quota") {
          this.callbacks.write(quotaMessage(Number(message.percent), message.closed === true));
        } else if (message.type === "exit") {
          this.callbacks.write(endMessage());
          try {
            ws.close();
          } catch (err) {
            log.debug("[terminal] socket already closed:", err);
          }
        }
      };

      ws.onclose = (ev: CloseEvent) => {
        if (this.ws !== ws) return;
        this.ws = null;
        this.heartbeat?.();
        this.heartbeat = null;
        // 4001: session expired or revoked; no fallback nor reconnect, and only for the socket's generation.
        if (ev.code === 4001 || this.expired) {
          this.expired = false;
          this.session.signalExpiry(this.generation);
          settle(false);
          return;
        }
        if (!openedOnce) {
          if (ev.code === 4004 && this.callbacks.unknown()) {
            settle(false);
            return;
          }
          const fallback = this.callbacks.initialFailure();
          if (!fallback) this.callbacks.status("closed");
          settle(fallback);
          return;
        }
        const resuming = owner.active && this.callbacks.shouldReconnect();
        this.callbacks.status(resuming ? "reconnecting" : "closed");
        if (resuming) {
          this.resumeTimer = owner.timer(() => {
            this.resumeTimer = null;
            if (this.callbacks.shouldReconnect()) void this.connect();
          }, this.opts.reconnectMs);
        }
      };
    });
  }
}
