// SPDX-License-Identifier: MIT
/** apps/frontend/src/app/root/notifications.ts — notification center (bell): paged list, read and unread, live events, system notification, tab-title badge, end-of-chat signals from background chats. */
import { computed, ref, watch } from "vue";
import type { Ref } from "vue";

import {
  schemaReponseNonLues,
  schemaReponseNotificationModifiee,
  schemaReponseNotifications,
  schemaReponseToutEffacer,
  schemaReponseToutLu,
} from "@elpis/contracts";

import { captureSession } from "../../features/auth/session-guard";
import type { HttpClient } from "../../platform/http/client";
import type { ApiResult } from "../../platform/http/result";
import { serverNowSeconds } from "../../platform/clock";
import { formatRelative } from "../../platform/format";
import { t } from "../../platform/i18n";
import { log } from "../../platform/log";
import type { ToastOptions } from "./chrome";

export interface Notification {
  id: number | string;
  kind: string;
  title: string;
  body: string;
  ref_type: string;
  ref_id: number | string | null;
  read_at: number | null;
  created_at: number;
  _onClick?: () => void;
}

interface NotificationGroup {
  label: string;
  items: Notification[];
}

/** Routines, for the deep link of a routine notification. */
interface NotificationRoutines {
  openRoutinesPage(): Promise<unknown> | unknown;
  readonly routines: Ref<readonly { id?: unknown }[]>;
  openRoutine(r: never, tab: "runs"): unknown;
}

interface NotificationsDeps {
  readonly http: HttpClient;
  readonly user: Ref<{ id?: unknown; user_id?: unknown } | null>;
  showToast(message: string, type?: string, opts?: ToastOptions): unknown;
  announce(message: string): void;
  openChatById(id: unknown): void;
  routines(): NotificationRoutines | null;
}

const PAGE_SIZE = 50;

export function notifTimeAgo(ts: number | null | undefined, _tick?: number): string {
  if (!ts) return "";
  const s = Math.max(0, Math.floor(serverNowSeconds() - ts));
  if (s < 60) return t("shell:notifications.just_now");
  if (s < 3600) return formatRelative(-Math.floor(s / 60), "minute", { style: "short" });
  if (s < 86400) return formatRelative(-Math.floor(s / 3600), "hour", { style: "short" });
  return formatRelative(-Math.floor(s / 86400), "day", { style: "short" });
}

export function notifIcon(kind: string): string {
  switch (kind) {
    case "routine_error":
    case "scenario_failed":
    case "tool_error":
    case "compression_failed":
    case "model_load_error":
      return "ph-warning-circle";
    case "chat_done":
      return "ph-chat-circle-dots";
    case "sandbox_quota":
      return "ph-hard-drives";
    case "system_restart":
      return "ph-arrows-clockwise";
    default:
      return "ph-check-circle";
  }
}

export function notifColor(kind: string): string {
  if (/error|failed/.test(kind || "")) return "text-red-500";
  if (kind === "sandbox_quota") return "text-amber-500";
  if (kind === "system_restart") return "text-slate-400";
  if (kind === "chat_done") return "text-blue-500";
  return "text-emerald-500";
}

function dayBucket(ts: number): string {
  const now = new Date();
  const d = new Date((ts || 0) * 1000);
  const sameDay = (a: Date, b: Date): boolean =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(d, now)) return t("common:time.today");
  if (sameDay(d, yesterday)) return t("common:time.yesterday");
  if (serverNowSeconds() - (ts || 0) < 7 * 86400) return t("shell:notifications.this_week");
  return t("common:time.older");
}

export function createNotifications(dep: NotificationsDeps) {
  const notifications = ref<Notification[]>([]);
  const notifUnread = ref(0);
  const showNotifPanel = ref(false);
  // Per-device preference (the browser's permission belongs to the device, not the account).
  const notifyOSSupported = typeof window !== "undefined" && "Notification" in window;
  // System notifications require a secure context (HTTPS or localhost).
  const notifyOSSecure = typeof window === "undefined" || window.isSecureContext !== false;
  const notifyOSEnabled = ref(false);
  try {
    notifyOSEnabled.value =
      typeof localStorage !== "undefined" && localStorage.getItem("elpis.notifyOS") === "1";
  } catch (err) {
    log.debug("[app] system notification preference unreadable", err);
  }
  const notifLoading = ref(false);
  const notifError = ref(false);
  const notifHasMore = ref(false);
  const notifNowTick = ref(0);
  // "New" marker of the current visit, independent of read_at (settled on opening).
  const notifNewIds = ref<Set<Notification["id"]>>(new Set());

  const isNotifNew = (n: Notification | null | undefined): boolean => !!n && notifNewIds.value.has(n.id);

  const groupedNotifications = computed(() => {
    const out: NotificationGroup[] = [];
    let cur: NotificationGroup | null = null;
    for (const n of notifications.value) {
      const bucket = dayBucket(n.created_at);
      if (!cur || cur.label !== bucket) {
        cur = { label: bucket, items: [] };
        out.push(cur);
      }
      cur.items.push(n);
    }
    return out;
  });

  async function loadNotifications(): Promise<void> {
    notifLoading.value = true;
    notifError.value = false;
    try {
      const r = await dep.http.request(
        "/api/notifications?limit=" + String(PAGE_SIZE),
        {},
        { schema: schemaReponseNotifications },
      );
      if (r.type === "ok") {
        notifications.value = r.value.items;
        notifHasMore.value = notifications.value.length >= PAGE_SIZE;
        notifUnread.value = r.value.unread;
      } else {
        log.warn("[app] notification list unavailable");
        notifError.value = true;
      }
    } catch (err) {
      log.warn("[app] notification list load failed", err);
      notifError.value = true;
    } finally {
      notifLoading.value = false;
    }
  }

  function reportNextPageFailed(cause: unknown): void {
    log.warn("[app] next notifications load failed", cause);
    dep.showToast(t("shell:notifications.load_more_failed"), "error");
  }

  /** "See more": next batch through the id cursor. */
  async function loadMoreNotifs(): Promise<void> {
    const last = notifications.value[notifications.value.length - 1];
    if (!last) return;
    notifLoading.value = true;
    try {
      const r = await dep.http.request(
        "/api/notifications?limit=" + String(PAGE_SIZE) + "&before=" + String(last.id),
        {},
        { schema: schemaReponseNotifications },
      );
      if (r.type === "ok") {
        notifications.value = notifications.value.concat(r.value.items);
        notifHasMore.value = r.value.items.length >= PAGE_SIZE;
      } else if (r.type !== "expired" && r.type !== "stale") {
        reportNextPageFailed(r.type);
      }
    } catch (err) {
      reportNextPageFailed(err);
    } finally {
      notifLoading.value = false;
    }
  }

  async function refreshNotifUnread(): Promise<void> {
    const r = await dep.http.request("/api/notifications/unread-count", {}, { schema: schemaReponseNonLues });
    if (r.type === "ok") notifUnread.value = r.value.count;
  }

  function readUnread(r: ApiResult<{ unread: number }>): void {
    if (r.type === "ok") notifUnread.value = r.value.unread;
  }

  async function markNotifRead(id: Notification["id"]): Promise<void> {
    const n = notifications.value.find((x) => x.id === id);
    if (n && !n.read_at) n.read_at = serverNowSeconds();
    readUnread(
      await dep.http.request(
        "/api/notifications/" + String(id) + "/read",
        { method: "PATCH" },
        { schema: schemaReponseNotificationModifiee },
      ),
    );
  }

  /** Toggles a notification between read and unread ("to handle later"). */
  async function toggleNotifReadState(n: Notification | null | undefined): Promise<void> {
    if (!n) return;
    const wasRead = !!n.read_at;
    n.read_at = wasRead ? null : serverNowSeconds();
    const next = new Set(notifNewIds.value);
    if (wasRead) next.add(n.id);
    else next.delete(n.id);
    notifNewIds.value = next;
    const path = "/api/notifications/" + String(n.id) + (wasRead ? "/unread" : "/read");
    readUnread(
      await dep.http.request(path, { method: "PATCH" }, { schema: schemaReponseNotificationModifiee }),
    );
  }

  async function markAllNotifsRead(): Promise<void> {
    const now = serverNowSeconds();
    for (const n of notifications.value) if (!n.read_at) n.read_at = now;
    notifUnread.value = 0;
    notifNewIds.value = new Set();
    await dep.http.request(
      "/api/notifications/read-all",
      { method: "POST" },
      { schema: schemaReponseToutLu },
    );
  }

  async function deleteNotif(id: Notification["id"]): Promise<void> {
    notifications.value = notifications.value.filter((n) => n.id !== id);
    readUnread(
      await dep.http.request(
        "/api/notifications/" + String(id),
        { method: "DELETE" },
        { schema: schemaReponseNotificationModifiee },
      ),
    );
  }

  // Deferred clearing: the list disappears at once, the server is emptied only when the "Cancel" toast ends.
  function clearNotifs(): void {
    const before = { list: notifications.value, unread: notifUnread.value, fresh: notifNewIds.value };
    if (!before.list.length) return;
    notifications.value = [];
    notifUnread.value = 0;
    notifNewIds.value = new Set();
    let undone = false;
    const sessionAlive = captureSession(dep.http.session);
    const clearOnServer = (): void => {
      void dep.http.request(
        "/api/notifications/clear",
        { method: "POST" },
        { schema: schemaReponseToutEffacer },
      );
    };
    dep.showToast(t("shell:notifications.cleared", { count: before.list.length }), "success", {
      duration: 6000,
      actionLabel: t("common:actions.cancel"),
      onAction: () => {
        undone = true;
        if (!sessionAlive()) return;
        notifications.value = before.list;
        notifUnread.value = before.unread;
        notifNewIds.value = before.fresh;
        dep.showToast(t("shell:notifications.restored"));
      },
      onExpire: () => {
        if (!undone && sessionAlive()) clearOnServer();
      },
    });
  }

  // Opening the panel counts as "seen": counter settled and read_at set locally.
  async function settleUnread(): Promise<void> {
    if (!notifUnread.value) return;
    const now = serverNowSeconds();
    for (const n of notifications.value) if (!n.read_at) n.read_at = now;
    notifUnread.value = 0;
    await dep.http.request(
      "/api/notifications/read-all",
      { method: "POST" },
      { schema: schemaReponseToutLu },
    );
  }

  // Clock of the "… ago" labels: runs only while the panel is open (one-minute granularity).
  let clock: ReturnType<typeof setInterval> | null = null;
  function startClock(): void {
    clock ??= setInterval(() => {
      notifNowTick.value++;
    }, 60000);
  }
  function stopClock(): void {
    if (clock) clearInterval(clock);
    clock = null;
  }

  function openNotifPanel(): void {
    showNotifPanel.value = true;
    startClock();
    void loadNotifications().then(() => {
      notifNewIds.value = new Set(notifications.value.filter((n) => !n.read_at).map((n) => n.id));
      void settleUnread();
    });
  }
  function closeNotifPanel(): void {
    showNotifPanel.value = false;
    stopClock();
  }
  function toggleNotifPanel(): void {
    if (showNotifPanel.value) closeNotifPanel();
    else openNotifPanel();
  }

  /** Opens the Routines page and the run log of routine `rid`; a toast if it no longer exists. */
  async function openRoutine(rid: unknown): Promise<void> {
    const routines = dep.routines();
    if (!routines) return;
    await routines.openRoutinesPage();
    const found = rid != null ? (routines.routines.value || []).find((r) => r.id === rid) : null;
    if (found) routines.openRoutine(found as never, "runs");
    else if (rid != null) dep.showToast(t("shell:notifications.routine_missing"), "info");
  }

  /** Click on a notification: marked read, then a link to its source while it still exists. */
  async function openNotifItem(n: Notification | null | undefined): Promise<void> {
    if (!n) return;
    if (!n.read_at) void markNotifRead(n.id);
    const rt = n.ref_type || "";
    const rid = n.ref_id != null ? n.ref_id : null;
    try {
      if (rt === "routine" && dep.routines()) {
        showNotifPanel.value = false;
        await openRoutine(rid);
      } else if (rt === "chat" && rid != null) {
        dep.openChatById(rid);
      }
    } catch (err) {
      log.warn("[app] notification link failed", err);
      dep.showToast(t("shell:notifications.open_failed"), "error");
    }
  }

  /** System notification, only if turned on and the tab is in the background. */
  function notifySystem(n: Notification | null): void {
    if (!n || !notifyOSEnabled.value || !notifyOSSupported) return;
    try {
      if (Notification.permission !== "granted") return;
      if (document.visibilityState !== "hidden") return;
      const osn = new Notification(n.title || t("shell:notifications.default_title"), {
        body: n.body || "",
        tag: "elpis-notif-" + String(n.id),
      });
      osn.onclick = () => {
        try {
          window.focus();
        } catch (err) {
          log.debug("[app] window focus refused", err);
        }
        if (typeof n._onClick === "function") n._onClick();
        else void openNotifItem(n);
        try {
          osn.close();
        } catch (err) {
          log.debug("[app] system notification already closed", err);
        }
      };
    } catch (err) {
      log.debug("[app] system notification unavailable", err);
    }
  }

  /** `notification` event of the system stream: enriched payload (inserted without a round trip), recipient filtered. */
  function onNotificationEvent(raw: unknown): void {
    if (!raw || typeof raw !== "object") return;
    const data = raw as Record<string, unknown>;
    const u = dep.user.value;
    if (u && data["user_id"] != null) {
      const me = u.id ?? u.user_id;
      if (me != null && String(data["user_id"]) !== String(me)) return;
    }
    if (typeof data["unread"] === "number") notifUnread.value = data["unread"];
    else notifUnread.value = (notifUnread.value || 0) + 1;

    const notif: Notification | null =
      data["id"] != null
        ? {
            id: data["id"] as Notification["id"],
            kind: String(data["kind"] || ""),
            title: String(data["title"] || ""),
            body: String(data["body"] || ""),
            ref_type: String(data["ref_type"] || ""),
            ref_id: data["ref_id"] != null ? (data["ref_id"] as Notification["ref_id"]) : null,
            read_at: null,
            created_at: serverNowSeconds(),
          }
        : null;
    if (notif && !notifications.value.some((n) => n.id === notif.id)) {
      notifications.value.unshift(notif);
      // Local cap: the full history stays in the database, the panel pages.
      if (notifications.value.length > 200) notifications.value.length = 200;
    }
    // Panel open: already seen, highlighted and settled, with no toast or system notification.
    if (showNotifPanel.value) {
      if (notif) {
        const s = new Set(notifNewIds.value);
        s.add(notif.id);
        notifNewIds.value = s;
      }
      void settleUnread();
      return;
    }
    if (notif?.title) dep.announce(t("shell:notifications.new_announce", { title: notif.title }));
    if (notif) {
      dep.showToast(
        notif.title || t("shell:notifications.new_title"),
        /error|failed/.test(notif.kind) ? "error" : "success",
        {
          actionLabel: t("shell:notifications.view"),
          onAction: () => void openNotifItem(notif),
        },
      );
    }
    notifySystem(notif);
  }

  /** Turns the system notification on or off (permission asked when needed). */
  async function toggleNotifyOS(): Promise<void> {
    if (notifyOSEnabled.value) {
      notifyOSEnabled.value = false;
      try {
        localStorage.setItem("elpis.notifyOS", "0");
      } catch (err) {
        log.debug("[app] system notification preference not stored", err);
      }
      return;
    }
    if (!notifyOSSupported) {
      dep.showToast(t("shell:notifications.os_unsupported"), "error");
      return;
    }
    if (!notifyOSSecure) {
      dep.showToast(t("shell:notifications.os_insecure"), "error", { duration: 8000 });
      return;
    }
    const blocked = t("shell:notifications.os_blocked");
    let perm = Notification.permission;
    if (perm === "denied") {
      dep.showToast(blocked, "error", { duration: 8000 });
      return;
    }
    if (perm === "default") {
      try {
        perm = await Notification.requestPermission();
      } catch (err) {
        log.warn("[app] notification permission request failed", err);
        perm = "denied";
      }
    }
    if (perm === "granted") {
      notifyOSEnabled.value = true;
      try {
        localStorage.setItem("elpis.notifyOS", "1");
      } catch (err) {
        log.debug("[app] system notification preference not stored", err);
      }
      dep.showToast(t("shell:notifications.os_enabled"), "success");
    } else {
      notifyOSEnabled.value = false;
      dep.showToast(blocked, "error", { duration: 8000 });
    }
  }

  /** Response ready for a chat started in the background: clickable toast, system notification, announcement. */
  function notifyChatDone(chatId: string, title?: string): void {
    const name = title || t("shell:notifications.chat_fallback");
    dep.announce(t("shell:notifications.chat_ready_announce", { title: name }));
    dep.showToast(t("shell:notifications.chat_ready_toast", { title: name }), "success", {
      actionLabel: t("common:actions.open"),
      onAction: () => dep.openChatById(chatId),
    });
    notifySystem({
      id: "chat-" + chatId,
      kind: "chat_done",
      title: name,
      body: t("shell:notifications.chat_ready_body"),
      ref_type: "",
      ref_id: null,
      read_at: null,
      created_at: 0,
      _onClick: () => dep.openChatById(chatId),
    });
  }

  function notifyChatError(chatId: string, title?: string, detail?: unknown): void {
    const name = title || t("shell:notifications.chat_fallback");
    dep.announce(t("shell:notifications.chat_error_announce", { title: name }));
    const toast = detail
      ? t("shell:notifications.chat_error_toast_detail", { title: name, detail: String(detail).slice(0, 80) })
      : t("shell:notifications.chat_error_toast", { title: name });
    dep.showToast(toast, "error", {
      actionLabel: t("common:actions.open"),
      onAction: () => dep.openChatById(chatId),
    });
    notifySystem({
      id: "chaterr-" + chatId,
      kind: "tool_error",
      title: name,
      body: detail ? String(detail) : t("shell:notifications.chat_error_body"),
      ref_type: "",
      ref_id: null,
      read_at: null,
      created_at: 0,
      _onClick: () => dep.openChatById(chatId),
    });
  }

  // "(N) Elpis" badge in the background tab's title, removed on return or at zero.
  const baseTitle = typeof document !== "undefined" ? document.title || "Elpis" : "Elpis";
  function applyTitleBadge(): void {
    if (typeof document === "undefined") return;
    const n = notifUnread.value || 0;
    document.title =
      n > 0 && document.visibilityState === "hidden"
        ? "(" + (n > 99 ? "99+" : String(n)) + ") " + baseTitle
        : baseTitle;
  }
  watch(notifUnread, applyTitleBadge);
  watch(showNotifPanel, (open) => {
    if (open) startClock();
    else stopClock();
  });

  /** Sign-out: list and counter emptied, panel closed. */
  function resetNotifications(): void {
    notifications.value = [];
    notifUnread.value = 0;
    showNotifPanel.value = false;
  }

  return {
    notifications,
    notifUnread,
    showNotifPanel,
    toggleNotifPanel,
    closeNotifPanel,
    loadNotifications,
    loadMoreNotifs,
    refreshNotifUnread,
    markNotifRead,
    markAllNotifsRead,
    deleteNotif,
    clearNotifs,
    openNotifItem,
    openRoutine,
    toggleNotifReadState,
    notifTimeAgo,
    notifIcon,
    notifColor,
    isNotifNew,
    groupedNotifications,
    notifyOSEnabled,
    notifyOSSupported,
    notifyOSSecure,
    toggleNotifyOS,
    notifLoading,
    notifError,
    notifHasMore,
    notifNowTick,
    onNotificationEvent,
    notifyChatDone,
    notifyChatError,
    applyTitleBadge,
    resetNotifications,
  };
}
