// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/transfers.ts — console transfer modal: backup followed on the server, restore and exports, with real progress. */
import {
  schemaReponseAnnulationSauvegarde,
  schemaReponseDebutSauvegarde,
  schemaReponseTacheSauvegarde,
} from "@elpis/contracts";
import type { BackupStep } from "@elpis/contracts";
import type { z } from "zod";

import { formatNumber } from "../../platform/format";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { downloadBlob } from "../../utils/download";
import { asNumber, asObject, asString } from "../../utils/json-read";
import { failureText } from "./failure";
import type { BaseAdmin } from "./state";
import { formatBytes } from "./formats";
import { safely } from "../../platform/log";
import { failureMessage, legacyErrorMessage } from "../../platform/http/result";
import type { ApiResult } from "../../platform/http/result";

/** What a backup holds. */
export type BackupScope = "full" | "db" | "sandboxes";

const BACKUP_TITLES: Readonly<Record<BackupScope, TextKey>> = Object.freeze({
  full: "admin:transfers.backup.title_full",
  db: "admin:transfers.backup.title_db",
  sandboxes: "admin:transfers.backup.title_sandboxes",
});
const RESTORE_TITLES: Readonly<Record<BackupScope, TextKey>> = Object.freeze({
  full: "admin:transfers.restore.title_full",
  db: "admin:transfers.restore.title_db",
  sandboxes: "admin:transfers.restore.title_sandboxes",
});

const emptyTransfer = () => ({
  active: false,
  mode: "download",
  title: "",
  filename: "",
  loaded: 0,
  total: 0,
  percent: 0,
  indeterminate: false,
  error: null as string | null,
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
    size: formatBytes(task.bytes),
  });
}

export function createTransfers(b: BaseAdmin) {
  const { vue, ctx, http, links } = b;
  const { ref } = vue;
  const { showToast } = ctx;
  const transferModal = ref(emptyTransfer());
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
    safely("[admin-transferts] cancel failed, already canceled", () => cancel?.());
    cancel = null;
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
      downloadBlob(blob, transferModal.value.filename || fallback || "export.bin");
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

  /** Backup built by the server and followed every second (part, files, bytes read), then downloaded; "Cancel" stops it there; one already running is followed, and said so if it was cancelled elsewhere. */
  async function downloadBackup(scope: BackupScope): Promise<void> {
    const title = t(BACKUP_TITLES[scope]);
    const file = `backup-${scope}.zip`;
    openTransfer("download", title, file);
    wait(t("admin:transfers.preparing_wait"));
    let stopped = false;
    cancel = () => {
      stopped = true;
      void http.post("/api/admin/backup/job/cancel", {}, schemaReponseAnnulationSauvegarde);
    };
    const start = await http.post("/api/admin/backup/job", { scope }, schemaReponseDebutSauvegarde);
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
      const r = await http.get("/api/admin/backup/job", schemaReponseTacheSauvegarde);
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
    void links.loadOverview(true);
  }

  /** Asks for the word, then for the archive, and puts it back in place of the data. */
  async function triggerRestore(scope: BackupScope): Promise<void> {
    const restoreTitle = t(RESTORE_TITLES[scope]);
    const base = scope === "db" || scope === "full";
    const warning =
      t("admin:transfers.restore.warning") + (base ? " " + t("admin:transfers.restore.warning_base") : "");
    const confirmed = await ctx.openTypedConfirm(
      restoreTitle,
      warning,
      t("admin:transfers.restore.word"),
      t("admin:transfers.restore.choose"),
    );
    if (!confirmed) return;
    const entry = document.createElement("input");
    entry.type = "file";
    entry.accept = ".zip,application/zip";
    entry.onchange = async () => {
      const file = entry.files?.[0];
      if (!file) return;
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

  return {
    transferModal,
    closeTransferModal,
    downloadWithModal,
    downloadBackup,
    triggerRestore,
  };
}
