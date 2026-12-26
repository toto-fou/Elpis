// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/transfers.ts — console transfer modal (backup followed on the server, restore, exports) with real progress, and remote backup (SFTP, mounted folder, rsync). */
import {
  schemaReponseAnnulationSauvegarde,
  schemaReponseCleSauvegarde,
  schemaReponseDebutSauvegarde,
  schemaReponseMotDePasseSauvegarde,
  schemaReponseSauvegardeDistante,
  schemaReponseTacheSauvegarde,
} from "@elpis/contracts";
import type { BackupStep } from "@elpis/contracts";
import type { z } from "zod";
import type { Ref } from "vue";

import { formatNumber } from "../../platform/format";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { asNumber, asObject, asString } from "../../utils/json-read";
import { declareDraft } from "./drafts";
import { objectSchema, reportFailure, reportReadFailure, failureText } from "./failure";
import type { BaseAdmin } from "./state";
import { dateFormatter } from "./timestamps";
import { fmtBytes } from "./prompts";
import { log } from "../../platform/log";
import { failureMessage, legacyErrorMessage } from "../../platform/http/result";
import type { ApiResult } from "../../platform/http/result";

const dayHour = dateFormatter({ day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

interface TransferState {
  active: boolean;
  mode: string;
  title: string;
  filename: string;
  loaded: number;
  total: number;
  percent: number;
  indeterminate: boolean;
  error: string | null;
  done: boolean;
  waiting: boolean;
  waitLabel: string;
  elapsed: number;
}

interface RemoteBackupConfig {
  enabled: boolean;
  connector: string;
  scope: string;
  host: string;
  port: number;
  user: string;
  remote_path: string;
  dest_path: string;
  strict_host_key_checking: boolean;
  key_present: boolean;
  last_send: { at?: number; filename?: string; [key: string]: unknown } | null;
  password_present: boolean;
  schedule_enabled: boolean;
  schedule_every: number;
  schedule_unit: string;
  next_run_at: number | null;
  [key: string]: unknown;
}

const BACKUP_TITLES: Readonly<Record<string, TextKey>> = Object.freeze({
  full: "admin:transfers.backup.title_full",
  db: "admin:transfers.backup.title_db",
  sandboxes: "admin:transfers.backup.title_sandboxes",
});
const RESTORE_TITLES: Readonly<Record<string, TextKey>> = Object.freeze({
  full: "admin:transfers.restore.title_full",
  db: "admin:transfers.restore.title_db",
  sandboxes: "admin:transfers.restore.title_sandboxes",
});

const emptyTransfer = (): TransferState => ({
  active: false,
  mode: "download",
  title: "",
  filename: "",
  loaded: 0,
  total: 0,
  percent: 0,
  indeterminate: false,
  error: null,
  done: false,
  waiting: false,
  waitLabel: "",
  elapsed: 0,
});

export interface DownloadOptions {
  method?: "GET" | "POST";
  /** Message shown instead of the server detail for a given error status. */
  errors?: Readonly<Record<number, string>>;
}

/** Text of the modal for a failed download: the status's own text, the server's detail, else the referral to the administrator; `null` when the session guard has said it all. */
function downloadMessage(r: ApiResult<Response>, errors: DownloadOptions["errors"]): string | null {
  if ("status" in r && errors?.[r.status]) return errors[r.status] as string;
  if (r.type === "server") return legacyErrorMessage(r);
  return failureMessage(r, t("admin:transfers.download_refused"), { detail: true });
}

interface SendResponse {
  status: number;
  data: Record<string, unknown>;
}

type BackupTask = NonNullable<z.infer<typeof schemaReponseTacheSauvegarde>["job"]>;

const BACKUP_STEPS: Readonly<Record<BackupStep, TextKey>> = {
  database: "admin:transfers.step.database",
  user_db: "admin:transfers.step.user_db",
  images: "admin:transfers.step.images",
  sandboxes: "admin:transfers.step.sandboxes",
  work: "admin:transfers.step.work",
  skins: "admin:transfers.step.skins",
  skills: "admin:transfers.step.skills",
  security_log: "admin:transfers.step.security_log",
  end: "admin:transfers.step.end",
};

/** Wait line of a backup being built: part, members written, bytes read. */
export function backupProgressLabel(task: BackupTask): string {
  if (task.cancelling) return t("admin:transfers.cancelling");
  return t("admin:transfers.compression", {
    step: t(task.step ? BACKUP_STEPS[task.step] : "admin:transfers.preparing", {
      account: task.account ?? "",
    }),
    files: t("admin:transfers.files", { count: task.files, n: formatNumber(task.files) }),
    size: fmtBytes(task.bytes),
  });
}

/** Readable waiting time: "8 s", "1 min 05 s". */
export function formatElapsed(sec: unknown): string {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  if (s < 60) return s + " s";
  return Math.floor(s / 60) + " min " + String(s % 60).padStart(2, "0") + " s";
}

export function createTransfers(b: BaseAdmin) {
  const { vue, ctx, http } = b;
  const { computed, ref } = vue;
  const { showToast, openConfirm } = ctx;
  const transferModal: Ref<TransferState> = ref(emptyTransfer());
  let cancel: (() => void) | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;

  /** The server is working and no byte flows: wheel, label and elapsed time rather than a frozen "0 B". */
  function wait(label: string): void {
    const t = transferModal.value;
    t.waiting = true;
    t.waitLabel = label;
    t.indeterminate = true;
    t.elapsed = 0;
    const t0 = Date.now();
    if (timer) clearInterval(timer);
    timer = setInterval(() => {
      transferModal.value.elapsed = Math.floor((Date.now() - t0) / 1000);
    }, 1000);
  }
  function finishPending(): void {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    transferModal.value.waiting = false;
  }
  function closeTransferModal(): void {
    if (cancel) {
      try {
        cancel();
      } catch (err) {
        log.debug("[admin-transferts] cancel failed, already canceled", err);
      }
      cancel = null;
    }
    finishPending();
    transferModal.value.active = false;
  }
  function openTransfer(mode: string, title: string, file: string): void {
    finishPending();
    transferModal.value = { ...emptyTransfer(), active: true, mode, title, filename: file || "" };
  }
  function progression(loaded: number, total: number): void {
    const t = transferModal.value;
    t.loaded = loaded;
    if (total > 0) {
      t.total = total;
      t.indeterminate = false;
      t.percent = Math.min(100, (loaded / total) * 100);
    } else t.indeterminate = true;
  }
  function failWith(err: unknown): void {
    finishPending();
    if (!transferModal.value.active) return;
    const abandon = err instanceof Error && err.name === "AbortError";
    transferModal.value.error = abandon
      ? t("admin:transfers.canceled")
      : t("admin:transfers.failed", { detail: err instanceof Error ? err.message : String(err) });
  }

  /** Streamed download with progress (body read in chunks on the typed client's response); `options`: POST method and messages specific to some statuses. */
  async function downloadWithModal(
    url: string,
    title: string,
    fallback: string,
    pendingLabel = t("admin:transfers.preparing_wait"),
    options: DownloadOptions = {},
  ): Promise<void> {
    openTransfer("download", title, fallback);
    wait(pendingLabel);
    const ac = new AbortController();
    cancel = () => ac.abort();
    try {
      const r = await http.response(url, {
        // The console's traced reads require this header (harmless elsewhere, same-origin fetch).
        headers: { "X-Elpis-Console": "1" },
        signal: ac.signal,
        ...(options.method ? { method: options.method } : {}),
      });
      finishPending();
      if (r.type === "aborted") throw new DOMException("Canceled", "AbortError");
      if (r.type !== "ok") {
        const message = downloadMessage(r, options.errors);
        if (message === null) {
          transferModal.value.active = false;
          return;
        }
        throw new Error(message);
      }
      const res = r.value;
      const m = /filename="?([^";]+)"?/i.exec(res.headers.get("content-disposition") || "");
      if (m?.[1]) transferModal.value.filename = m[1];
      const total = Number(res.headers.get("content-length") || 0);
      let blob: Blob;
      if (res.body?.getReader) {
        const reader = res.body.getReader();
        const chunks: BlobPart[] = [];
        let loaded = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          loaded += value.byteLength;
          progression(loaded, total);
        }
        blob = new Blob(chunks);
      } else {
        transferModal.value.indeterminate = true;
        blob = await res.blob();
      }
      progression(blob.size, blob.size);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = transferModal.value.filename || fallback || "export.bin";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      transferModal.value.done = true;
    } catch (err) {
      failWith(err);
    } finally {
      cancel = null;
      finishPending();
    }
  }

  /** Upload by XMLHttpRequest (fetch does not report upload progress); `null` if cancelled or on a network error. */
  function uploadWithModal(
    url: string,
    formData: FormData,
    title: string,
    file: string,
    pendingLabel = t("admin:transfers.server_processing"),
  ): Promise<SendResponse | null> {
    openTransfer("upload", title, file);
    return new Promise((resolve) => {
      const xhr = new XMLHttpRequest();
      cancel = () => xhr.abort();
      xhr.open("POST", url);
      xhr.responseType = "json";
      xhr.upload.onprogress = (ev) => progression(ev.loaded, ev.lengthComputable ? ev.total : 0);
      xhr.upload.onload = () => {
        if (transferModal.value.active) wait(pendingLabel);
      };
      xhr.onload = () => {
        cancel = null;
        finishPending();
        if (xhr.status === 401) {
          transferModal.value.active = false;
          ctx.handleSessionExpired?.();
          resolve(null);
          return;
        }
        resolve({ status: xhr.status, data: asObject(xhr.response) });
      };
      xhr.onerror = () => {
        cancel = null;
        failWith(new Error(t("admin:common.network_error_short")));
        resolve(null);
      };
      xhr.onabort = () => {
        cancel = null;
        finishPending();
        resolve(null);
      };
      xhr.send(formData);
    });
  }

  const exportMetrics = (days = 7): Promise<void> =>
    downloadWithModal(
      `/api/admin/export-metrics?days=${days}`,
      t("admin:transfers.metrics_export"),
      `metrics-${days}j.csv`,
    );

  /** Backup built by the server and followed every second (part, files, bytes read), then downloaded; "Cancel" stops it there; one already running is followed, and said so if it was cancelled elsewhere. */
  async function downloadBackup(scope = "full"): Promise<void> {
    const title = BACKUP_TITLES[scope]
      ? t(BACKUP_TITLES[scope])
      : t("admin:transfers.backup.title_unknown_scope", { scope });
    const file = `backup-${scope}.zip`;
    openTransfer("download", title, file);
    wait(t("admin:transfers.preparing_wait"));
    let stopped = false;
    cancel = () => {
      stopped = true;
      void http.request(
        "/api/admin/backup/job/cancel",
        { method: "POST" },
        { json: {}, schema: schemaReponseAnnulationSauvegarde },
      );
    };
    const start = await http.request(
      "/api/admin/backup/job",
      { method: "POST" },
      { json: { scope }, schema: schemaReponseDebutSauvegarde },
    );
    if (start.type !== "ok" && !("status" in start && start.status === 409)) {
      cancel = null;
      const message = failureText(start);
      if (message === null) transferModal.value.active = false;
      else failWith(new Error(message));
      return;
    }
    for (;;) {
      await new Promise((r) => setTimeout(r, 1000));
      if (stopped || !transferModal.value.active) return;
      const r = await http.request("/api/admin/backup/job", {}, { schema: schemaReponseTacheSauvegarde });
      if (stopped) return;
      if (r.type !== "ok") {
        cancel = null;
        const message = failureText(r);
        if (message === null) transferModal.value.active = false;
        else failWith(new Error(message));
        return;
      }
      const task = r.value.job;
      if (task?.state === "running" && !task.cancelling) {
        transferModal.value.waitLabel = backupProgressLabel(task);
        continue;
      }
      cancel = null;
      if (task?.state === "done") break;
      const cancelled = task?.state === "cancelled" || task?.cancelling;
      failWith(
        new Error(
          cancelled
            ? t("admin:transfers.backup_canceled")
            : task?.error || t("admin:transfers.backup_interrupted"),
        ),
      );
      return;
    }
    await downloadWithModal("/api/admin/backup/job/archive", title, file);
  }

  // ── Restauration ─────────────────────────────────────────────────────────
  const restoreScope = ref("full");
  async function triggerRestore(scope: string): Promise<void> {
    const entry = document.getElementById("restore-file-input");
    if (!(entry instanceof HTMLInputElement)) return;
    entry.value = "";
    const restoreTitle = RESTORE_TITLES[scope]
      ? t(RESTORE_TITLES[scope])
      : t("admin:transfers.restore.title_unknown_scope", { scope });
    const base = scope === "db" || scope === "full";
    const warning =
      t("admin:transfers.restore.warning") + (base ? " " + t("admin:transfers.restore.warning_base") : "");
    const confirmed = ctx.openTypedConfirm
      ? await ctx.openTypedConfirm(
          restoreTitle,
          warning,
          t("admin:transfers.restore.word"),
          t("admin:transfers.restore.choose"),
        )
      : await openConfirm(restoreTitle, warning, true, t("admin:transfers.restore.choose"));
    if (!confirmed) return;
    entry.onchange = async (ev: Event) => {
      const file = ev.target instanceof HTMLInputElement ? ev.target.files?.[0] : undefined;
      if (!file) return;
      entry.onchange = null;
      const formData = new FormData();
      formData.append("file", file);
      formData.append("scope", scope);
      const r = await uploadWithModal(
        "/api/admin/restore",
        formData,
        restoreTitle,
        file.name,
        t("admin:transfers.restore.running"),
      );
      if (!r) return;
      if (r.status >= 200 && r.status < 300) {
        const data = r.data;
        transferModal.value.done = true;
        const errors = Array.isArray(data["errors"]) ? data["errors"].length : 0;
        // Database replaced: all sessions are cut, the page reload (or the next action) leads to the sign-in.
        const reconnection =
          data["sessions_closed"] === true ? " " + t("admin:transfers.restore.sessions_closed") : "";
        const restored = asNumber(data["restored"]);
        if (errors > 0) {
          const message =
            t("admin:transfers.restore.done_errors", { files: restored, errors }) + reconnection;
          showToast(message, "error");
        } else {
          const message = data["restart_required"]
            ? t("admin:transfers.restore.done_restart", { files: restored }) + reconnection
            : t("admin:transfers.restore.done", { files: restored });
          showToast(message);
          if (scope === "db" || scope === "full") setTimeout(() => window.location.reload(), 1500);
        }
      } else {
        transferModal.value.error =
          r.status >= 500
            ? t("admin:transfers.restore.unconfirmed")
            : asString(r.data["detail"]) || t("admin:transfers.restore.error");
      }
    };
    entry.click();
  }

  // ── Sauvegarde distante ──────────────────────────────────────────────────
  const remoteBackup: Ref<RemoteBackupConfig> = ref({
    enabled: false,
    connector: "sftp",
    scope: "full",
    host: "",
    port: 22,
    user: "",
    remote_path: "",
    dest_path: "",
    strict_host_key_checking: true,
    key_present: false,
    last_send: null,
    password_present: false,
    schedule_enabled: false,
    schedule_every: 1,
    schedule_unit: "days",
    next_run_at: null,
  });
  const remoteKeyFp = ref("");
  const remoteBackupBusy = ref(false);
  const remoteRsyncPassword = ref("");

  function remoteDateLabel(ts: unknown): string {
    if (!ts) return "";
    try {
      return dayHour(Number(ts) * 1000);
    } catch (err) {
      log.debug("[admin-transferts] date label failed", err);
      return "";
    }
  }
  const remoteNextRunLabel = computed(() => {
    const r = remoteBackup.value;
    if (!r.schedule_enabled) return t("admin:transfers.remote.schedule_off");
    if (!r.enabled) return t("admin:transfers.remote.enable_first");
    if (!r.next_run_at) return t("admin:transfers.remote.save_first");
    if (r.next_run_at * 1000 <= Date.now() + 60000) return t("admin:transfers.remote.next_soon");
    return t("admin:transfers.remote.next_at", { date: remoteDateLabel(r.next_run_at) });
  });

  let ownRemoteBackup = "";
  async function loadRemoteBackup(): Promise<void> {
    const r = await http.request("/api/admin/backup/remote", {}, { schema: schemaReponseSauvegardeDistante });
    if (r.type !== "ok") {
      reportReadFailure(ctx, r, t("admin:transfers.remote.unavailable"));
      return;
    }
    remoteBackup.value = r.value as unknown as RemoteBackupConfig;
    remoteKeyFp.value = remoteBackup.value.key_present ? t("admin:data.remote.key_installed") : "";
    ownRemoteBackup = JSON.stringify(remoteBackup.value);
  }
  declareDraft({
    id: "sauvegarde-distante",
    page: "data",
    get label() {
      return t("admin:data.remote.title");
    },
    inProgress: () =>
      !!remoteRsyncPassword.value ||
      (ownRemoteBackup !== "" && JSON.stringify(remoteBackup.value) !== ownRemoteBackup),
    save: async () => {
      await saveRemoteBackup();
      return !remoteRsyncPassword.value && JSON.stringify(remoteBackup.value) === ownRemoteBackup;
    },
    discard: () => {
      remoteRsyncPassword.value = "";
      if (ownRemoteBackup) remoteBackup.value = JSON.parse(ownRemoteBackup) as typeof remoteBackup.value;
    },
  });
  async function storeRsyncPassword(password: string): Promise<boolean> {
    const r = await http.request(
      "/api/admin/backup/remote/password",
      { method: "POST" },
      { json: { password }, schema: schemaReponseMotDePasseSauvegarde },
    );
    if (r.type === "ok") {
      remoteBackup.value.password_present = !!r.value.password_present;
      return true;
    }
    reportFailure(ctx, r, t("admin:transfers.remote.password_refused"), { detail: true });
    return false;
  }
  async function saveRemoteBackup(): Promise<void> {
    remoteBackupBusy.value = true;
    try {
      const r = await http.request(
        "/api/admin/backup/remote",
        { method: "POST" },
        { json: remoteBackup.value },
      );
      if (r.type === "ok") {
        if (remoteBackup.value.connector === "rsync" && remoteRsyncPassword.value) {
          if (!(await storeRsyncPassword(remoteRsyncPassword.value))) return;
          remoteRsyncPassword.value = "";
        }
        showToast(t("admin:transfers.remote.config_saved"), "success");
        await loadRemoteBackup();
      } else
        reportFailure(ctx, r, t("admin:transfers.remote.save_failed"), {
          detail: true,
          ambigu: t("admin:transfers.remote.save_unconfirmed"),
        });
    } finally {
      remoteBackupBusy.value = false;
    }
  }
  async function clearRsyncPassword(): Promise<void> {
    remoteBackupBusy.value = true;
    try {
      if (await storeRsyncPassword("")) showToast(t("admin:transfers.remote.password_removed"), "success");
    } finally {
      remoteBackupBusy.value = false;
    }
  }
  async function uploadBackupKey(ev: Event): Promise<void> {
    const target = ev.target instanceof HTMLInputElement ? ev.target : null;
    const file = target?.files?.[0];
    if (!target || !file) return;
    target.value = "";
    const key = await file.text();
    remoteBackupBusy.value = true;
    try {
      const r = await http.request(
        "/api/admin/backup/remote/key",
        { method: "POST" },
        { json: { key }, schema: schemaReponseCleSauvegarde },
      );
      if (r.type === "ok") {
        const d = r.value;
        remoteKeyFp.value =
          typeof d.fingerprint === "string" && d.fingerprint
            ? d.fingerprint
            : t("admin:data.remote.key_installed");
        remoteBackup.value.key_present = true;
        showToast(t("admin:transfers.remote.key_installed"), "success");
      } else reportFailure(ctx, r, t("admin:transfers.remote.key_refused"), { detail: true });
    } finally {
      remoteBackupBusy.value = false;
    }
  }
  async function testRemoteBackup(): Promise<void> {
    remoteBackupBusy.value = true;
    try {
      await saveRemoteBackup();
      const r = await http.request(
        "/api/admin/backup/remote/test",
        { method: "POST" },
        { schema: objectSchema },
      );
      if (r.type !== "ok") {
        const failure = failureText(r, t("admin:common.ask_admin"));
        if (failure !== null) showToast(t("admin:transfers.failed", { detail: failure }), "error");
        return;
      }
      const d = r.value;
      const ok = !!d["ok"];
      const message = ok
        ? t("admin:transfers.remote.connection_ok")
        : t("admin:transfers.failed", { detail: asString(d["error"]) });
      showToast(message, ok ? "success" : "error");
    } finally {
      remoteBackupBusy.value = false;
    }
  }
  async function sendRemoteBackup(): Promise<void> {
    remoteBackupBusy.value = true;
    try {
      await saveRemoteBackup();
      showToast(t("admin:transfers.remote.sending"), "info");
      const r = await http.request(
        "/api/admin/backup/remote/send",
        { method: "POST" },
        { json: { scope: remoteBackup.value.scope }, schema: objectSchema },
      );
      if (r.type !== "ok") {
        const failure = failureText(r, t("admin:common.ask_admin"));
        if (failure === null) return;
        showToast(t("admin:transfers.failed", { detail: failure }), "error");
      } else {
        const d = r.value;
        const ok = !!d["ok"];
        const message = ok
          ? t("admin:transfers.remote.sent", { name: asString(d["filename"]) })
          : t("admin:transfers.failed", { detail: asString(d["error"]) });
        showToast(message, ok ? "success" : "error");
      }
      await loadRemoteBackup();
    } finally {
      remoteBackupBusy.value = false;
    }
  }

  return {
    transferModal,
    closeTransferModal,
    formatElapsed,
    downloadWithModal,
    uploadWithModal,
    exportMetrics,
    downloadBackup,
    restoreScope,
    triggerRestore,
    remoteBackup,
    remoteKeyFp,
    remoteBackupBusy,
    remoteRsyncPassword,
    clearRsyncPassword,
    remoteNextRunLabel,
    remoteDateLabel,
    loadRemoteBackup,
    saveRemoteBackup,
    uploadBackupKey,
    testRemoteBackup,
    sendRemoteBackup,
  };
}
