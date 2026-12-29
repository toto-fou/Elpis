// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/auth/system-sse.ts — `/api/system-events` SSE stream (`setupChatSystemSSE`): decoded by the C1 schemas, held by a single tab of the account (`leader.ts`), resources tied to the session. */
import { decoderEvenementSysteme } from "@elpis/contracts";
import type { EtatModeles, EvenementSysteme, NotificationDirecte, RestartReason } from "@elpis/contracts";
import { ref } from "vue";
import type { Ref } from "vue";

import { serverNowSeconds } from "../../platform/clock";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { log } from "../../platform/log";
import { createLeader, channelName } from "./leader";
import type { TabChannel, Leader } from "./leader";
import type { SessionManager, SessionOwner } from "./session";

/** When the server interrupts the replies in progress to restart (epoch seconds, server clock), then past until it is back; 0: no such restart. */
export const restartAt = ref(0);

/** What the banner says when the server announces its restart. */
const RESTART_TEXTS: Readonly<Record<RestartReason, TextKey>> = {
  https_on: "shell:chrome.restart.https_on",
  https_off: "shell:chrome.restart.https_off",
  listen_lan: "shell:chrome.restart.listen_lan",
  listen_local: "shell:chrome.restart.listen_local",
  database: "shell:chrome.restart.database",
};

/** What the module reads of an `EventSource` (injectable in tests). */
export interface EventSourceLike {
  readonly readyState: number;
  onopen: ((e: Event) => void) | null;
  onerror: ((e: Event) => void) | null;
  onmessage: ((e: MessageEvent<string>) => void) | null;
  close(): void;
}

interface SseRefs {
  readonly user: Ref<unknown>;
  readonly isLoadingModel: Ref<boolean>;
  readonly isStreaming?: Ref<boolean>;
}

export interface CtxSse {
  readonly systemAlert: Ref<unknown>;
  handleSessionExpired?(): void;
  checkAuth?(): Promise<unknown>;
}

export type ChatRunData = Extract<EvenementSysteme, { type: "chat_run" }>["data"];
export type ChatJobData = Extract<EvenementSysteme, { type: "chat_job" }>["data"];
export type ChatWakeData = Extract<EvenementSysteme, { type: "chat_wake" }>["data"];

interface SseCallbacks {
  onChatRun?(data: ChatRunData): void;
  onChatJob?(data: ChatJobData): void;
  onChatWake?(data: ChatWakeData): void;
  onReconnect?(): void;
  onModelStatus?(data: EtatModeles): void;
  onModelChanged?(): void;
  onNotification?(data: NotificationDirecte): void;
  pollModels?(): void;
}

interface SseDeps {
  readonly session: SessionManager;
  readonly createSource?: (url: string) => EventSourceLike;
  /** Channel between the account's tabs; `null`: one stream per tab (fallback without `BroadcastChannel`). */
  readonly createChannel?: ((name: string) => TabChannel) | null;
  readonly fetch?: (url: string, init?: RequestInit) => Promise<Response>;
  readonly reload?: () => void;
  readonly document?: Document;
}

const MAX_DELAY_MS = 30000;

const nativeChannel =
  typeof BroadcastChannel === "function" ? (name: string): TabChannel => new BroadcastChannel(name) : null;

export function setupChatSystemSSE(refs: SseRefs, ctx: CtxSse, callbacks: SseCallbacks = {}, dep: SseDeps) {
  const { user, isLoadingModel } = refs;
  const isStreaming = refs.isStreaming ?? { value: false };
  const { session } = dep;
  const doc = dep.document ?? document;
  const newSource =
    dep.createSource ?? ((url: string) => new EventSource(url, { withCredentials: true }) as EventSourceLike);
  const newChannel = dep.createChannel === undefined ? nativeChannel : dep.createChannel;
  const probe = dep.fetch ?? ((u: string, i?: RequestInit) => globalThis.fetch(u, i));
  const reload = dep.reload ?? (() => window.location.reload());

  let owner: SessionOwner | null = null;
  let source: EventSourceLike | null = null;
  let cancelReconnect: (() => void) | null = null;
  let stopModelPolling: (() => void) | null = null;
  let attempt = 0;
  let wasOpen = false;
  let probingRestart = false;
  // Coordination between the account's tabs: `null` when the tab holds its own stream (fallback) or is not signed in.
  let leader: Leader | null = null;
  // Next stream opening: resynchronize (leader role taken over from another tab).
  let catchingUp = false;
  // Page hidden (`pagehide`): the tab left the others, it rejoins them when it comes back.
  let left = false;
  let voluntary = false;

  const visible = (): boolean => doc.visibilityState === "visible";

  /** Connection resources: released by `disconnectSystemEvents`, or by the end of the session, which is then signaled to the account's tabs. */
  function ensureOwner(): SessionOwner {
    if (owner?.active) return owner;
    const p = session.owner("sse-systeme");
    p.add(() => {
      leaveTabs(!voluntary);
      closeStream();
      stopModelPolling = null;
      left = false;
    });
    p.listen(doc, "visibilitychange", onVisibility);
    if (doc.defaultView) p.listen(doc.defaultView, "pagehide", onPageHide);
    owner = p;
    return p;
  }

  function onVisibility(): void {
    if (!visible()) return;
    if (left) {
      left = false;
      join(true);
      return;
    }
    if (leader && !leader.isLeader) {
      leader.heartbeat();
      return;
    }
    if (!source || source.readyState === 2) {
      attempt = 0;
      if (cancelReconnect) cancelReconnect();
      cancelReconnect = null;
      openStream();
    }
  }

  /** Page left or cached: the leader gives up its role at once. */
  function onPageHide(): void {
    if (!leader) return;
    leaveTabs(false);
    closeStream();
    left = true;
  }

  function startModelPolling(): void {
    if (stopModelPolling) stopModelPolling();
    stopModelPolling = ensureOwner().interval(() => {
      if (user.value && !isLoadingModel.value && visible()) callbacks.pollModels?.();
    }, 60000);
  }

  /** Joins the account's tabs (a single one holds the stream), otherwise opens its own; already done: nothing. */
  function connectSystemEvents(): void {
    if (!user.value || leader) return;
    left = false;
    if (!join(false)) openStream();
  }

  function join(catchUp: boolean): boolean {
    const uid = session.account?.id;
    if (!newChannel || uid === undefined) return false;
    let channel: TabChannel;
    try {
      channel = newChannel(channelName(uid));
    } catch (err) {
      log.debug("[auth] tab channel unavailable, own stream used", err);
      return false;
    }
    const p = ensureOwner();
    startModelPolling();
    leader = createLeader({
      channel,
      id: `${Date.now().toString(36).padStart(9, "0")}-${Math.random().toString(36).slice(2, 10)}`,
      catchUp,
      timer: (fn, ms) => p.timer(fn, ms),
      interval: (fn, ms) => p.interval(fn, ms),
      now: () => Date.now(),
      startEarly: openStream,
      takeOver(r) {
        // Stream opened ahead (or reconnecting): kept as is.
        if (!r && (source || cancelReconnect)) return;
        closeStream();
        catchingUp = r;
        openStream();
      },
      release: closeStream,
      receive(text) {
        const ev = decode(text);
        if (ev && ev.type !== "worker_recycling") apply(ev, p);
      },
      resync() {
        log.info("[sse] stream of another tab taken over: resynchronizing");
        restartAt.value = 0;
        if (user.value) callbacks.onReconnect?.();
      },
      checkSession: recheckSession,
    });
    return true;
  }

  function leaveTabs(ended: boolean): void {
    const m = leader;
    leader = null;
    m?.leave(ended);
  }

  /** The stream drops: an announced restart is happening. */
  function dropped(): void {
    if (restartAt.value) restartAt.value = serverNowSeconds() - 1;
  }

  function closeStream(): void {
    restartAt.value = 0;
    if (source) source.close();
    source = null;
    if (cancelReconnect) cancelReconnect();
    cancelReconnect = null;
    attempt = 0;
    wasOpen = false;
    catchingUp = false;
  }

  /** A tab of the account lost its session (same cookie): read again here; password to change, end, or another account (purge, then sign-in of that one). */
  function recheckSession(): void {
    const { generation } = session;
    const uid = session.account?.id;
    void probe("/api/me-lite", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<unknown>) : null))
      .then((d) => {
        if (!d || typeof d !== "object" || !session.isCurrent(generation)) return;
        const me = d as { logged_in?: unknown; id?: unknown };
        if (me.logged_in && me.id === uid) return;
        disconnectSystemEvents();
        if (!me.logged_in && "must_change_password" in me) session.requirePasswordChange();
        else ctx.handleSessionExpired?.();
        if (me.logged_in)
          void ctx.checkAuth?.().catch((err: unknown) => {
            log.warn("[auth] session recheck failed", err);
          });
      })
      .catch((err: unknown) => {
        log.warn("[auth] session probe failed", err);
      });
  }

  /** Opens the tab's stream (relayed if it is the leader, except the recycling); already open or opening: nothing. */
  function openStream(): void {
    if (source && source.readyState !== 2) return;
    if (source) source.close();
    source = null;
    if (cancelReconnect) cancelReconnect();
    cancelReconnect = null;
    if (!user.value) return;
    const p = ensureOwner();
    startModelPolling();
    let s: EventSourceLike;
    try {
      s = newSource("/api/system-events");
    } catch (err) {
      log.warn("[auth] system stream could not open, retrying", err);
      scheduleReconnect();
      return;
    }
    source = s;
    s.onopen = () => {
      if (!p.active || source !== s) return;
      restartAt.value = 0;
      if (attempt > 0 || wasOpen || catchingUp) {
        log.info(`[sse] reconnected after ${attempt} attempt(s)`);
        if (user.value) callbacks.onReconnect?.();
      }
      attempt = 0;
      wasOpen = true;
      catchingUp = false;
      leader?.streamOpened();
    };
    s.onerror = () => {
      if (!p.active || source !== s) return;
      if (s.readyState === 2) {
        s.close();
        source = null;
        dropped();
        scheduleReconnect();
      }
    };
    s.onmessage = (e) => {
      if (!p.active || source !== s) return;
      const text = typeof e.data === "string" ? e.data : "";
      const ev = decode(text);
      if (ev?.type !== "worker_recycling") leader?.relay(text);
      if (ev) apply(ev, p);
    };
  }

  function decode(text: string): EvenementSysteme | null {
    const d = decoderEvenementSysteme(text);
    if (d.statut === "invalide") {
      log.warn("[sse] invalid system event ignored:", d.erreur);
      return null;
    }
    if (d.statut === "inconnu") {
      log.info("[sse] unknown system event ignored:", d.type);
      return null;
    }
    return d.evenement;
  }

  function apply(ev: EvenementSysteme, p: SessionOwner): void {
    switch (ev.type) {
      case "session_expired":
        disconnectSystemEvents();
        ctx.handleSessionExpired?.();
        return;
      case "worker_recycling":
        if (source) source.close();
        source = null;
        if (cancelReconnect) cancelReconnect();
        dropped();
        attempt = 1;
        cancelReconnect = p.timer(() => {
          cancelReconnect = null;
          openStream();
        }, 750);
        return;
      case "restart":
      case "app_restarting":
        ctx.systemAlert.value =
          ev.type === "restart" ? t(RESTART_TEXTS[ev.reason]) : t("shell:chrome.server_restarting");
        if (ev.type === "app_restarting" && ev.force_logout) {
          disconnectSystemEvents();
          ctx.handleSessionExpired?.();
        }
        probeRestart();
        return;
      case "restart_notice":
        restartAt.value = ev.at;
        return;
      case "log":
      case "log_unavailable":
      case "log_replaced":
        // The live log has its own stream (the console's Logs page): nothing to do here.
        return;
      case "model_status":
        callbacks.onModelStatus?.(ev.data);
        return;
      case "model_changed":
        callbacks.onModelChanged?.();
        return;
      case "notification":
        callbacks.onNotification?.(ev.data);
        return;
      case "chat_run":
        callbacks.onChatRun?.(ev.data);
        return;
      case "chat_job":
        callbacks.onChatJob?.(ev.data);
        return;
      case "chat_wake":
        callbacks.onChatWake?.(ev.data);
        return;
    }
  }

  /** A single chain of `/api/health` probes per restart; never a reload during a streaming, nor before a restart announced ahead. */
  function probeRestart(): void {
    if (probingRestart) return;
    probingRestart = true;
    const tryProbe = async (n: number): Promise<void> => {
      try {
        const r = await probe("/api/health", { cache: "no-store" });
        if (r.ok) {
          if (isStreaming.value || restartAt.value) {
            setTimeout(() => void tryProbe(n), 3000);
            return;
          }
          reload();
          return;
        }
      } catch (err) {
        log.debug("[auth] server still down", err);
      }
      setTimeout(() => void tryProbe(n + 1), n > 20 ? 5000 : 1000);
    };
    setTimeout(() => void tryProbe(0), 6000);
  }

  /** Reconnection with back-off; hidden tab: on return, except for the leader the other tabs depend on. */
  function scheduleReconnect(): void {
    if (cancelReconnect) return;
    const delay = Math.min(1000 * Math.pow(2, attempt), MAX_DELAY_MS);
    attempt += 1;
    log.warn(`[sse] disconnected, reconnecting in ${delay / 1000}s (attempt ${attempt})`);
    cancelReconnect = ensureOwner().timer(() => {
      cancelReconnect = null;
      if (visible() || leader) openStream();
    }, delay);
  }

  function disconnectSystemEvents(): void {
    const p = owner;
    owner = null;
    voluntary = true;
    p?.release();
    voluntary = false;
    leaveTabs(false);
    closeStream();
  }

  ensureOwner();
  startModelPolling();

  return { connectSystemEvents, disconnectSystemEvents };
}
