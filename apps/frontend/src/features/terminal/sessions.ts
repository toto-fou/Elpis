// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/terminal/sessions.ts — editor terminal panel: named sessions (REST, one WebSocket each), SSE + POST fallback, container start, tabs, release. */
import {
  schemaReponseBacMoi,
  schemaReponseChoixBac,
  schemaReponseCreerSessionTerminal,
  schemaReponseSessionsTerminal,
} from "@elpis/contracts";
import type { SessionTerminal } from "@elpis/contracts";
import { nextTick, ref } from "vue";
import type { Ref } from "vue";
import type { ITerminalOptions, ITheme } from "@xterm/xterm";
import type { z } from "zod";

import type { HttpClient } from "../../platform/http/client";
import { failureMessage, valueOrNull } from "../../platform/http/result";
import type { ApiResult } from "../../platform/http/result";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { log } from "../../platform/log";
import { captureSession } from "../auth/session-guard";
import type { SessionManager } from "../auth/session";
import { TerminalConnection, quotaMessage } from "./connection";
import type { TerminalStatus } from "./connection";
import { loadXterm, createTerminal } from "./xterm";
import type { OwnedTerminal } from "./xterm";

/** A failure message followed by the usual advice. */
const withAdvice = (message: string): string => t("terminal:errors.advice", { message });
type Terminal = OwnedTerminal["term"];
type FitAddonRef = OwnedTerminal["fitAddon"];

type TabState = TerminalStatus | "idle";

/** Panel tab: a server session, or the legacy terminal (SSE) when the WebSocket is blocked. */
type TerminalTab = Pick<SessionTerminal, "id" | "name" | "created_at">;

interface TerminalState {
  sid: string;
  term: Terminal;
  fitAddon: FitAddonRef;
  container: HTMLElement;
  owned: OwnedTerminal;
  conn: TerminalConnection | null;
  sse: EventSource | null;
  transport: "ws" | "sse" | null;
  inputBuffer: string;
  inputTimer: ReturnType<typeof setTimeout> | null;
  sseWatchdog: ReturnType<typeof setTimeout> | null;
  resizeObserver: ResizeObserver | null;
  resizeTimer?: ReturnType<typeof setTimeout> | null;
  lastInputSentAt?: number;
  inputDropWarned?: boolean;
}

interface OverlayInit {
  visible: boolean;
  label: string;
  progress: number;
  error: string | null;
}

interface TerminalRefs {
  user: Ref<unknown>;
  readonly monacoRef: { instance: { layout(): void } | null };
}

interface TerminalContext {
  readonly http: HttpClient;
  showToast(message: string, type?: string): void;
  handleSessionExpired?: () => void;
}

interface TerminalCallbacks {
  checkDiskSoon(delay: number): void;
  links(term: Terminal): void;
  afterCommand(): void;
}

/** Synthetic tab of the legacy fallback: never sent to the server. */
const SID_LEGACY = "__legacy__";
const RECONNECT_MS = 1200;
const HEARTBEAT_MS = 25000;
/** Keystroke coalescing window: after an immediate first send over WS, classic debounce over POST. */
const _TERM_INPUT_COALESCE_MS = 30;
/** Size sent to the shell once resizing is set: one redraw instead of one per intermediate size. */
const _TERM_RESIZE_DEBOUNCE_MS = 120;

const LABELS: Readonly<Record<TabState, TextKey>> = {
  idle: "terminal:state.idle",
  connecting: "terminal:state.connecting",
  open: "terminal:state.open",
  reconnecting: "terminal:state.reconnecting",
  closed: "terminal:state.closed",
};

const OPTIONS_XTERM: ITerminalOptions = {
  theme: {
    background: "#1e1e1e",
    foreground: "#d4d4d4",
    cursor: "#aeafad",
    cursorAccent: "#1e1e1e",
    selectionBackground: "#264f78",
    selectionForeground: "#ffffff",
    black: "#1e1e1e",
    red: "#f44747",
    green: "#6a9955",
    yellow: "#d7ba7d",
    blue: "#569cd6",
    magenta: "#c586c0",
    cyan: "#4ec9b0",
    white: "#d4d4d4",
    brightBlack: "#808080",
    brightRed: "#f14c4c",
    brightGreen: "#73c991",
    brightYellow: "#e2c08d",
    brightBlue: "#6cb6ff",
    brightMagenta: "#d2a8ff",
    brightCyan: "#58d1c9",
    brightWhite: "#e8e8e8",
  },
  fontFamily: '"JetBrains Mono", "Fira Code", "Cascadia Code", Consolas, monospace',
  fontSize: 13,
  lineHeight: 1.35,
  cursorBlink: true,
  cursorStyle: "bar",
  scrollback: 5000,
};

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const now = (): number => (typeof performance !== "undefined" ? performance.now() : Date.now());
const escapeSelector = (v: string): string => (typeof CSS !== "undefined" && CSS.escape ? CSS.escape(v) : v);

/** Message for a container start failure, shown in the init overlay. */
function startFailureMessage(r: ApiResult<unknown>): string {
  if (r.type === "rejected" || r.type === "forbidden" || r.type === "conflict") {
    const raw = typeof r.error.raw === "string" ? r.error.raw.trim() : "";
    if (r.error.detail ?? raw) return r.error.detail ?? raw;
  }
  return (
    failureMessage(r, withAdvice(t("terminal:errors.start_failed")), {
      network: t("common:errors.network"),
    }) ?? t("common:errors.session_expired")
  );
}

function urlWs(sid: string): string {
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const base = proto + "//" + window.location.host;
  return sid === SID_LEGACY ? base + "/ws/terminal" : base + "/ws/terminal/" + encodeURIComponent(sid);
}

export function setupEditorTerminal(
  session: SessionManager,
  refs: TerminalRefs,
  ctx: TerminalContext,
  r: TerminalCallbacks,
) {
  const { http, showToast } = ctx;
  const layoutEditor = (): void => {
    void nextTick(() => refs.monacoRef.instance?.layout());
  };

  const showTerminal = ref(false);
  const terminalHeight = ref(250);
  const terminalInitOverlay = ref<OverlayInit>({ visible: false, label: "", progress: 0, error: null });
  const termSessions = ref<TerminalTab[]>([]);
  const termActiveSid = ref<string | null>(null);
  const termMaxSessions = ref(4);
  const termMultiSession = ref(true);
  const termRenamingSid = ref<string | null>(null);
  const termRenameValue = ref("");
  const termSessionStatus = ref<Record<string, TabState>>({});
  // Transport state per session: non-reactive, mutated in place.
  const _termStatesBySid = new Map<string, TerminalState>();
  // Editor theme linked to the skin; `null`: the original one.
  let currentTheme: ITheme | null = null;

  /** Applies the theme to open terminals and to future ones. */
  function applyTerminalTheme(theme: ITheme | null): void {
    currentTheme = theme;
    for (const st of _termStatesBySid.values()) {
      try {
        st.term.options.theme = theme ?? OPTIONS_XTERM.theme ?? {};
      } catch (err) {
        log.debug("[terminal] terminal already disposed:", err);
      }
    }
  }

  function setStatus(sid: string, status: TabState): void {
    if (!sid || termSessionStatus.value[sid] === status) return;
    termSessionStatus.value = { ...termSessionStatus.value, [sid]: status };
  }
  function clearStatus(sid: string): void {
    if (!sid || !(sid in termSessionStatus.value)) return;
    const next = { ...termSessionStatus.value };
    delete next[sid];
    termSessionStatus.value = next;
  }
  function termSessionState(sid: string): TabState {
    return termSessionStatus.value[sid] || "idle";
  }
  function termSessionTitle(sid: string): string {
    const label = t(LABELS[termSessionState(sid)]);
    return termMultiSession.value ? t("terminal:state.rename_hint", { state: label }) : label;
  }
  function _activeTermState(): TerminalState | null {
    const sid = termActiveSid.value;
    return sid ? (_termStatesBySid.get(sid) ?? null) : null;
  }

  // Container start shared by the editor and terminal openings; a failure allows a retry.
  let sandboxInit: Promise<boolean> | null = null;
  async function probeSandbox(): Promise<z.infer<typeof schemaReponseBacMoi> | null> {
    return valueOrNull(await http.request("/api/sandbox/me", {}, { schema: schemaReponseBacMoi }));
  }
  async function startSandbox(): Promise<boolean> {
    let probe: z.infer<typeof schemaReponseBacMoi> | null;
    try {
      probe = await probeSandbox();
    } catch (err) {
      log.warnThrottled(
        "terminal:sandbox probe",
        "[terminal] sandbox probe failed:",
        err instanceof Error ? err.name : "error",
      );
      probe = null;
    }
    if (probe?.container?.running) return true;
    terminalInitOverlay.value = {
      visible: true,
      label: t("terminal:init.starting_docker"),
      progress: 8,
      error: null,
    };
    try {
      const res = await http.request(
        "/api/sandbox/me",
        { method: "POST" },
        { json: { mode: "docker" }, schema: schemaReponseChoixBac },
      );
      if (res.type !== "ok") throw new Error(startFailureMessage(res));
      const data = res.value;
      const o = terminalInitOverlay.value;
      if (data.bootstrap?.container?.running) {
        o.progress = 100;
        await wait(300);
        o.visible = false;
        return true;
      }
      if (data.bootstrap?.container?.error) throw new Error(data.bootstrap.container.error);
      o.label = t("terminal:init.preparing_image");
      o.progress = 30;
      const start = Date.now();
      while (Date.now() - start < 60000) {
        await wait(800);
        const res2 = await http.request("/api/sandbox/me", {}, { schema: schemaReponseBacMoi });
        if (res2.type === "network" || res2.type === "expired" || res2.type === "stale")
          throw new Error(startFailureMessage(res2));
        if (res2.type !== "ok") continue;
        const s = res2.value;
        if (s.container?.running) {
          o.label = t("terminal:init.ready");
          o.progress = 100;
          await wait(350);
          o.visible = false;
          return true;
        }
        o.progress = Math.min(95, o.progress + 3);
        if (o.progress > 60) o.label = t("terminal:init.starting_container");
      }
      throw new Error("Timeout init container (60s)");
    } catch (e) {
      const o = terminalInitOverlay.value;
      o.error = e instanceof Error ? e.message : String(e);
      o.label = t("terminal:init.failed");
      return false;
    }
  }
  async function _ensureSandboxContainerReady(): Promise<boolean> {
    if (sandboxInit) return sandboxInit;
    sandboxInit = startSandbox();
    let ok: boolean;
    try {
      ok = await sandboxInit;
    } catch (err) {
      log.warnThrottled(
        "terminal:sandbox start",
        "[terminal] sandbox start failed:",
        err instanceof Error ? err.name : "error",
      );
      ok = false;
    }
    if (!ok) sandboxInit = null;
    return ok;
  }
  /** Container preparation forgotten: the next opening checks again (sandbox restarted, registration in 503). */
  function invalidateContainer(): void {
    sandboxInit = null;
  }
  function dismissTerminalInitOverlay(): void {
    terminalInitOverlay.value.visible = false;
    showTerminal.value = false;
    sandboxInit = null;
  }

  function _ensureXtermLoaded(): Promise<void> {
    return loadXterm().then(() => undefined);
  }

  const urlSessions = "/api/terminal/sessions";
  async function listSessions(): Promise<z.infer<typeof schemaReponseSessionsTerminal> | null> {
    return valueOrNull(await http.request(urlSessions, {}, { schema: schemaReponseSessionsTerminal }));
  }
  async function createSession(
    name?: string,
  ): Promise<
    Partial<z.infer<typeof schemaReponseCreerSessionTerminal>> & { error?: string; message?: string }
  > {
    const res = await http.request(
      urlSessions,
      { method: "POST" },
      { json: name ? { name } : {}, schema: schemaReponseCreerSessionTerminal },
    );
    if (res.type === "ok") return res.value;
    if (res.type === "rejected" && res.status === 429) return { error: "limit" };
    // Session ended or stale reply: already announced by the session guard.
    const message = failureMessage(res, withAdvice(t("terminal:errors.create_failed")), {
      network: t("terminal:errors.create_network"),
    });
    return message === null ? { error: "silent" } : { error: res.type, message };
  }
  /** Removal of a session row; its caller counts a 404 as removed, so that a failure never drops the tab. */
  function _apiDeleteSession(sid: string): Promise<ApiResult<undefined>> {
    return http.request(urlSessions + "/" + encodeURIComponent(sid), { method: "DELETE" });
  }
  function renameSession(sid: string, name: string): Promise<ApiResult<undefined>> {
    return http.request(urlSessions + "/" + encodeURIComponent(sid), { method: "PATCH" }, { json: { name } });
  }

  function resizeLegacy(rows: number, cols: number): void {
    void http.request("/api/terminal/resize", { method: "POST" }, { json: { rows, cols } }).then((res) => {
      if (res.type !== "ok")
        log.warnThrottled("terminal:history resize failed", "[terminal] history resize failed:", res.type);
    });
  }

  async function _mountSessionPane(sid: string): Promise<TerminalState | null> {
    const existing = _termStatesBySid.get(sid);
    if (existing) return existing;
    await nextTick();
    const container = document.querySelector<HTMLElement>(`[data-term-sid="${escapeSelector(sid)}"]`);
    if (!container) return null;
    const owned = createTerminal(currentTheme ? { ...OPTIONS_XTERM, theme: currentTheme } : OPTIONS_XTERM);
    const { term, fitAddon } = owned;
    term.open(container);
    const state: TerminalState = {
      sid,
      term,
      fitAddon,
      container: container,
      owned,
      conn: null,
      sse: null,
      transport: null,
      inputBuffer: "",
      inputTimer: null,
      sseWatchdog: null,
      resizeObserver: null,
    };
    _termStatesBySid.set(sid, state);
    r.links(term);
    // First keystroke sent at once over WS (echo without latency), the next ones grouped.
    term.onData((data) => {
      if (data.indexOf("\r") >= 0) r.afterCommand();
      const wsReady = state.transport === "ws" && !!state.conn && state.conn.isOpen;
      if (wsReady && !state.inputTimer && now() - (state.lastInputSentAt || 0) >= _TERM_INPUT_COALESCE_MS) {
        state.lastInputSentAt = now();
        _sendInputFor(state, data);
        return;
      }
      state.inputBuffer += data;
      if (!state.inputTimer) {
        state.inputTimer = setTimeout(() => {
          const buffer = state.inputBuffer;
          state.inputBuffer = "";
          state.inputTimer = null;
          state.lastInputSentAt = now();
          if (buffer) _sendInputFor(state, buffer);
        }, _TERM_INPUT_COALESCE_MS);
      }
    });
    term.onResize(({ rows, cols }) => {
      if (state.resizeTimer) clearTimeout(state.resizeTimer);
      state.resizeTimer = setTimeout(() => {
        state.resizeTimer = null;
        if (state.transport === "ws" && state.conn && state.conn.resize(rows, cols)) return;
        if (state.transport === "sse" || sid === SID_LEGACY) resizeLegacy(rows, cols);
      }, _TERM_RESIZE_DEBOUNCE_MS);
    });
    // Panel still hidden: grid 0 × 0, refitted on tab change.
    setTimeout(() => {
      if (_termStatesBySid.get(sid) !== state) return;
      try {
        fitAddon.fit();
      } catch (err) {
        log.debug("[terminal] terminal fit skipped:", err);
      }
    }, 100);
    state.resizeObserver = new ResizeObserver(() => {
      try {
        fitAddon.fit();
      } catch (err) {
        log.debug("[terminal] terminal fit skipped:", err);
      }
    });
    state.resizeObserver.observe(container);
    return state;
  }

  function _unmountSessionPane(sid: string): void {
    clearStatus(sid);
    const st = _termStatesBySid.get(sid);
    if (!st) return;
    st.conn?.dispose();
    st.conn = null;
    st.sse?.close();
    st.sse = null;
    if (st.sseWatchdog) clearTimeout(st.sseWatchdog);
    st.sseWatchdog = null;
    if (st.inputTimer) clearTimeout(st.inputTimer);
    st.inputTimer = null;
    if (st.resizeTimer) clearTimeout(st.resizeTimer);
    st.resizeTimer = null;
    st.resizeObserver?.disconnect();
    st.resizeObserver = null;
    try {
      st.owned.dispose();
    } catch (err) {
      log.debug("[terminal] terminal already released:", err);
    }
    _termStatesBySid.delete(sid);
  }

  /** Tells the user, once per outage, that keystrokes are no longer transmitted. */
  function warnKeystrokesLost(state: TerminalState): void {
    if (state.inputDropWarned) return;
    state.inputDropWarned = true;
    // "Reconnecting" only if a resume is coming (not after a final close).
    const resuming = state.sid === SID_LEGACY || termSessionState(state.sid) !== "closed";
    try {
      state.term?.write(
        "\r\n\x1b[33m── " +
          t(resuming ? "terminal:session.lost_reconnecting" : "terminal:session.lost_reopen") +
          "\x1b[0m\r\n",
      );
    } catch (err) {
      log.debug("[terminal] terminal already disposed:", err);
    }
  }

  function _sendInputFor(state: TerminalState, data: string): void {
    if (!state.term) return;
    if (state.transport === "ws" && state.conn && state.conn.send(data)) return;
    if (state.sid !== SID_LEGACY) {
      // Named session without WS: no server fallback, the keystroke is lost; said once per outage.
      warnKeystrokesLost(state);
      return;
    }
    void http.request("/api/terminal/input", { method: "POST" }, { json: { data } }).then((res) => {
      if (res.type === "ok") state.inputDropWarned = false;
      else {
        log.warnThrottled("terminal:input request failed", "[terminal] input request failed:", res.type);
        warnKeystrokesLost(state);
      }
    });
    if (!state.sse || state.sse.readyState === 2) {
      connectSse(state);
      return;
    }
    if (state.sseWatchdog) clearTimeout(state.sseWatchdog);
    state.sseWatchdog = setTimeout(() => {
      state.sseWatchdog = null;
      if (showTerminal.value && state.sse && _termStatesBySid.get(state.sid) === state) connectSse(state);
    }, 3000);
  }

  /** Opens the transport of a mounted session; false if the WS fails with no possible fallback (named session). */
  function _connectSessionTransport(state: TerminalState): Promise<boolean> {
    state.sse?.close();
    state.sse = null;
    if (state.sseWatchdog) clearTimeout(state.sseWatchdog);
    state.sseWatchdog = null;
    if (!state.conn) {
      const mounted = (): boolean => _termStatesBySid.get(state.sid) === state;
      state.conn = new TerminalConnection(
        session,
        { url: () => urlWs(state.sid), heartbeatMs: HEARTBEAT_MS, reconnectMs: RECONNECT_MS },
        {
          status: (s) => setStatus(state.sid, s),
          output: (octets) => {
            try {
              state.term.write(octets);
            } catch (err) {
              log.debug("[terminal] terminal already disposed:", err);
            }
            // Terminal lull: a command may have touched open files (no quota: echo on each keystroke).
            r.checkDiskSoon(1500);
          },
          size: () => ({ rows: state.term.rows, cols: state.term.cols }),
          write: (t) => {
            try {
              state.term.write(t);
            } catch (err) {
              log.debug("[terminal] terminal already disposed:", err);
            }
          },
          opened: () => {
            state.inputDropWarned = false;
            state.transport = "ws";
          },
          unknown: () => {
            if (state.sid === SID_LEGACY) return false;
            showToast(t("terminal:errors.gone"), "warning");
            removeLocally(state.sid);
            return true;
          },
          initialFailure: () => {
            if (state.sid !== SID_LEGACY) return false;
            log.warn("[terminal] WS failed, falling back to SSE");
            connectSse(state);
            return true;
          },
          shouldReconnect: () => showTerminal.value && mounted(),
        },
      );
    }
    return state.conn.connect();
  }

  /** Legacy fallback (synthetic tab only): output over SSE, input and size over POST. */
  function connectSse(state: TerminalState): void {
    if (state.sid !== SID_LEGACY) return;
    setStatus(state.sid, "open");
    state.sse?.close();
    state.sse = null;
    state.transport = "sse";
    resizeLegacy(state.term.rows, state.term.cols);
    const sse = new EventSource("/api/terminal/stream", { withCredentials: true });
    state.sse = sse;
    const stillMounted = (): boolean => _termStatesBySid.get(state.sid) === state;
    const loggedIn = (): boolean => !!refs.user.value;
    sse.onmessage = (event: MessageEvent<string>) => {
      if (state.sse !== sse) return;
      if (state.sseWatchdog) clearTimeout(state.sseWatchdog);
      state.sseWatchdog = null;
      const payload = event.data;
      if (payload === "[SESSION_EXPIRED]") {
        state.sse = null;
        sse.close();
        ctx.handleSessionExpired?.();
        return;
      }
      if (payload === "[EOF]") {
        try {
          state.term.write("\r\n\x1b[90m" + t("terminal:session.ended_reconnecting") + "\x1b[0m\r\n");
        } catch (err) {
          log.debug("[terminal] terminal already disposed:", err);
        }
        state.sse = null;
        sse.close();
        setTimeout(() => {
          if (loggedIn() && stillMounted()) connectSse(state);
        }, 1500);
        return;
      }
      try {
        const bin = atob(payload);
        const octets = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) octets[i] = bin.charCodeAt(i);
        state.term.write(octets);
        r.checkDiskSoon(1500);
      } catch {
        try {
          state.term.write(payload);
        } catch (err) {
          log.debug("[terminal] terminal already disposed:", err);
        }
      }
    };
    sse.addEventListener("quota", () => {
      if (state.sse === sse) state.term.write(quotaMessage(100, true));
    });
    sse.onerror = () => {
      if (state.sse !== sse) return;
      state.sse = null;
      sse.close();
      if (!stillMounted()) return;
      // Connection guard: without it, an expired session restarted an EventSource (401) every 2 s.
      setTimeout(() => {
        if (loggedIn() && stillMounted()) connectSse(state);
      }, 2000);
    };
  }

  function switchToLegacy(): void {
    if (session.account !== null) {
      showToast(withAdvice(t("terminal:errors.multi_unavailable")), "warning");
    }
    termMultiSession.value = false;
    termSessions.value = [
      {
        id: SID_LEGACY,
        name: t("terminal:session.default_name"),
        created_at: Math.floor(Date.now() / 1000),
      },
    ];
    termActiveSid.value = SID_LEGACY;
    void nextTick(async () => {
      const st = await _mountSessionPane(SID_LEGACY);
      if (st) void _connectSessionTransport(st);
    });
  }

  /** First opening: server sessions (one created if none), WS of the first; legacy fallback otherwise. */
  async function _initTerminalPanel(): Promise<void> {
    const alive = captureSession(session);
    const list = await listSessions();
    if (!list) {
      // An unreadable list is not an empty list: create nothing, say so.
      log.warnThrottled("terminal:sessions list", "[terminal] sessions list unavailable");
      if (alive()) {
        showToast(withAdvice(t("terminal:errors.list_unavailable")), "error");
      }
      showTerminal.value = false;
      return;
    }
    termMaxSessions.value = list.max || 4;
    let entries = list.sessions ?? [];
    let createdHere = false;
    if (entries.length === 0) {
      const created = await createSession();
      if (created.session) {
        termMaxSessions.value = created.max || termMaxSessions.value;
        entries = [created.session];
        createdHere = true;
      } else {
        switchToLegacy();
        return;
      }
    }
    const first = entries[0] as TerminalTab;
    termSessions.value = entries;
    termActiveSid.value = first.id;
    termMultiSession.value = true;
    const st = await _mountSessionPane(first.id);
    if (!st) {
      switchToLegacy();
      return;
    }
    const ok = await _connectSessionTransport(st);
    if (!ok) {
      // WS blocked: the row just created must not take a quota slot.
      if (createdHere) void _apiDeleteSession(first.id);
      _unmountSessionPane(first.id);
      termSessions.value = [];
      termActiveSid.value = null;
      switchToLegacy();
    }
  }

  async function mountAndConnect(sid: string): Promise<void> {
    const st = await _mountSessionPane(sid);
    if (st) void _connectSessionTransport(st);
  }

  async function toggleTerminal(): Promise<void> {
    if (showTerminal.value) {
      showTerminal.value = false;
      layoutEditor();
      return;
    }
    showTerminal.value = true;
    await nextTick();
    try {
      await _ensureXtermLoaded();
    } catch (e) {
      log.error("[terminal] xterm load failed:", e);
      showToast(t("terminal:errors.load_failed"), "error");
      showTerminal.value = false;
      return;
    }
    try {
      if (!(await _ensureSandboxContainerReady())) return;
    } catch (e) {
      log.error("[terminal] sandbox container check failed:", e);
    }
    if (termSessions.value.length === 0) {
      await _initTerminalPanel();
    } else {
      const st = _activeTermState();
      if (!st) {
        if (termActiveSid.value) await mountAndConnect(termActiveSid.value);
      } else {
        setTimeout(() => {
          try {
            st.fitAddon.fit();
          } catch (err) {
            log.debug("[terminal] terminal fit skipped:", err);
          }
          refs.monacoRef.instance?.layout();
          setTimeout(() => {
            try {
              st.term.focus();
              st.term.refresh(0, st.term.rows - 1);
            } catch (err) {
              log.debug("[terminal] terminal focus skipped:", err);
            }
          }, 80);
        }, 50);
      }
    }
    layoutEditor();
  }

  function fitAndFocus(sid: string | null, delay: number, refresh: boolean): void {
    setTimeout(() => {
      const st = sid ? _termStatesBySid.get(sid) : undefined;
      if (!st) return;
      try {
        st.fitAddon.fit();
      } catch (err) {
        log.debug("[terminal] terminal fit skipped:", err);
      }
      try {
        st.term.focus();
        if (refresh) st.term.refresh(0, st.term.rows - 1);
      } catch (err) {
        log.debug("[terminal] terminal focus skipped:", err);
      }
    }, delay);
  }

  async function termNewSession(): Promise<void> {
    if (!termMultiSession.value) return;
    if (termSessions.value.length >= termMaxSessions.value) {
      showToast(t("terminal:errors.limit_terminals", { max: termMaxSessions.value }), "warning");
      return;
    }
    const res = await createSession();
    if (res.error === "limit") {
      showToast(t("terminal:errors.limit_max", { max: termMaxSessions.value }), "warning");
      return;
    }
    if (res.error === "silent") return;
    if (res.error || !res.session) {
      showToast(res.message ?? withAdvice(t("terminal:errors.create_failed")), "error");
      return;
    }
    const fresh = res.session;
    termMaxSessions.value = res.max || termMaxSessions.value;
    termSessions.value = [...termSessions.value, fresh];
    termActiveSid.value = fresh.id;
    await mountAndConnect(fresh.id);
    setTimeout(() => {
      try {
        _termStatesBySid.get(fresh.id)?.term.focus();
      } catch (err) {
        log.debug("[terminal] terminal focus skipped:", err);
      }
    }, 120);
  }

  /** The tab is removed only after the server confirms (otherwise a ghost slot stays taken). */
  async function termCloseSession(sid: string): Promise<void> {
    if (!termMultiSession.value || sid === SID_LEGACY) return;
    const idx = termSessions.value.findIndex((s) => s.id === sid);
    if (idx < 0) return;
    const r = await _apiDeleteSession(sid);
    if (r.type !== "ok" && !(r.type === "rejected" && r.status === 404)) {
      const message = failureMessage(r, t("terminal:errors.close_failed"), {
        unconfirmed: t("terminal:errors.close_unconfirmed"),
      });
      if (message !== null) showToast(message, "error");
      return;
    }
    _unmountSessionPane(sid);
    const remaining = termSessions.value.filter((s) => s.id !== sid);
    termSessions.value = remaining;
    if (termActiveSid.value !== sid) return;
    const neighbor = remaining[Math.max(0, idx - 1)];
    if (neighbor) {
      termActiveSid.value = neighbor.id;
      if (!_termStatesBySid.has(neighbor.id)) await mountAndConnect(neighbor.id);
      fitAndFocus(termActiveSid.value, 80, false);
    } else {
      termActiveSid.value = null;
      showTerminal.value = false;
      layoutEditor();
    }
  }

  async function termSwitchTo(sid: string): Promise<void> {
    if (termActiveSid.value === sid) return;
    if (!termSessions.value.some((s) => s.id === sid)) return;
    termActiveSid.value = sid;
    if (!_termStatesBySid.has(sid)) await mountAndConnect(sid);
    fitAndFocus(sid, 40, true);
  }

  function termStartRename(sid: string): void {
    if (!termMultiSession.value || sid === SID_LEGACY) return;
    const s = termSessions.value.find((x) => x.id === sid);
    if (!s) return;
    termRenamingSid.value = sid;
    termRenameValue.value = s.name || "";
    void nextTick(() => {
      const el = document.querySelector<HTMLInputElement>(`[data-term-rename-sid="${escapeSelector(sid)}"]`);
      try {
        el?.focus();
        el?.select();
      } catch (err) {
        log.debug("[terminal] rename field focus skipped:", err);
      }
    });
  }

  async function termCommitRename(): Promise<void> {
    const sid = termRenamingSid.value;
    if (!sid) return;
    const name = (termRenameValue.value || "").trim().slice(0, 64);
    termRenamingSid.value = null;
    termRenameValue.value = "";
    const s = termSessions.value.find((x) => x.id === sid);
    if (!s || !name || name === s.name) return;
    const r = await renameSession(sid, name);
    if (r.type === "ok") {
      termSessions.value = termSessions.value.map((x) => (x.id === sid ? { ...x, name } : x));
      return;
    }
    const message = failureMessage(r, t("terminal:errors.rename_failed"), {
      unconfirmed: t("terminal:errors.rename_unconfirmed"),
    });
    if (message !== null) showToast(message, "error");
  }

  function termCancelRename(): void {
    termRenamingSid.value = null;
    termRenameValue.value = "";
  }

  /** Session unknown to the server (4004): tab removed with no call and no re-creation. */
  function removeLocally(sid: string): void {
    const idx = termSessions.value.findIndex((s) => s.id === sid);
    if (idx < 0) return;
    _unmountSessionPane(sid);
    const remaining = termSessions.value.filter((s) => s.id !== sid);
    termSessions.value = remaining;
    if (termActiveSid.value !== sid) return;
    const neighbor = remaining[Math.max(0, idx - 1)];
    if (neighbor) termActiveSid.value = neighbor.id;
    else {
      termActiveSid.value = null;
      showTerminal.value = false;
    }
  }

  /** Logout and release: each terminal unmounted (socket, timers, xterm), legacy session killed on a best-effort basis. */
  async function _destroyAllTerminals(opts?: { keepOpen?: boolean }): Promise<void> {
    for (const sid of Array.from(_termStatesBySid.keys())) _unmountSessionPane(sid);
    termSessions.value = [];
    termActiveSid.value = null;
    termRenamingSid.value = null;
    termRenameValue.value = "";
    termSessionStatus.value = {};
    termMultiSession.value = true;
    if (!opts?.keepOpen) showTerminal.value = false;
    const res = await http.request("/api/terminal/kill", { method: "POST" });
    if (res.type !== "ok") log.warn("[terminal] terminal kill request failed:", res.type);
  }

  return {
    applyTerminalTheme,
    showTerminal,
    terminalHeight,
    terminalInitOverlay,
    dismissTerminalInitOverlay,
    _ensureSandboxContainerReady,
    invalidateContainer,
    termSessions,
    termActiveSid,
    termMaxSessions,
    termMultiSession,
    termRenamingSid,
    termRenameValue,
    termSessionStatus,
    termSessionState,
    termSessionTitle,
    _activeTermState,
    _termStatesBySid,
    toggleTerminal,
    _ensureXtermLoaded,
    _initTerminalPanel,
    _mountSessionPane,
    _unmountSessionPane,
    _connectSessionTransport,
    _sendInputFor,
    _apiDeleteSession,
    termNewSession,
    termCloseSession,
    termSwitchTo,
    termStartRename,
    termCommitRename,
    termCancelRename,
    _destroyAllTerminals,
  };
}
