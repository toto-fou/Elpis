// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/remote-backup.ts — backups sent to another server: where, written as one address, how often and what they hold; their test, a send at once, the key or the password the server keeps. */
import {
  schemaReponseCleSauvegarde,
  schemaReponseEnregistrementSauvegarde,
  schemaReponseEssaiSauvegarde,
  schemaReponseMotDePasseSauvegarde,
  schemaReponseSauvegardeDistante,
} from "@elpis/contracts";
import { computed, ref, shallowRef, watch } from "vue";
import type { z } from "zod";

import { t } from "../../platform/i18n";
import { asString } from "../../utils/json-read";
import { declareDraft } from "./drafts";
import { failureText, reportFailure, send, whileBusy } from "./failure";
import { momentText } from "./figures";
import { pageReader } from "./load-tracking";
import { says } from "./status";
import type { Status } from "./status";
import { probed } from "./state";
import type { BaseAdmin, Probe, Secret } from "./state";

type Remote = z.infer<typeof schemaReponseSauvegardeDistante>;
type Place = Pick<Remote, "connector" | "host" | "port" | "user" | "remote_path" | "dest_path">;

const URL_REMOTE = "/api/admin/backup/remote";
const ADDRESS = /^(sftp|rsync):\/\/([^@:/\s]+)@([^:/\s]+)(?::(\d{1,5}))?(\/\S*)$/u;
const SSH_PORT = 22;
const NOWHERE: Place = {
  connector: "sftp",
  host: "",
  port: SSH_PORT,
  user: "",
  remote_path: "",
  dest_path: "",
};

/** Where the backups go: `sftp://account@server/folder`, `rsync://…`, or the path of a folder mounted on the server; `/./folder` is in the home of the account. */
export function addressOf(r: Place): string {
  if (r.connector === "mounted") return r.dest_path;
  if (!r.host) return "";
  const port = r.port === SSH_PORT ? "" : `:${r.port}`;
  const folder = r.remote_path.startsWith("/") ? r.remote_path : `/./${r.remote_path.replace(/^\.\//u, "")}`;
  return `${r.connector}://${r.user}@${r.host}${port}${folder}`;
}

/** The same, read back; `null` when it is not written as an address. */
export function placeAt(address: string): Place | null {
  const typed = address.trim();
  if (!typed) return NOWHERE;
  if (typed.startsWith("/")) return { ...NOWHERE, connector: "mounted", dest_path: typed };
  const [, connector, user = "", host = "", port, folder = ""] = ADDRESS.exec(typed) ?? [];
  if (!connector) return null;
  const remote_path = folder.startsWith("/./") ? folder.slice(1) : folder;
  return { ...NOWHERE, connector, user, host, port: Number(port ?? SSH_PORT), remote_path };
}

const formOf = (r: Remote) => ({
  enabled: r.enabled,
  address: addressOf(r),
  /** "7 days"; empty: only when asked. */
  rhythm: r.schedule_enabled || !addressOf(r) ? `${r.schedule_every} ${r.schedule_unit}` : "",
  scope: r.scope,
});

export function createRemoteBackup(b: BaseAdmin) {
  const { ctx, http, links } = b;
  const kept = shallowRef<Remote | null>(null);
  const remoteForm = ref({ enabled: false, address: "", rhythm: "", scope: "full" });
  const remoteProbe = shallowRef<Probe | null>(null);
  const remoteBusy = ref(false);
  const remoteKeyPrint = ref("");
  const passwordTyped = ref<string | null>(null);
  // A verdict holds for the address it was given for.
  watch(
    () => remoteForm.value.address,
    () => (remoteProbe.value = null),
    { flush: "sync" },
  );

  const place = computed(() => placeAt(remoteForm.value.address));
  /** What is needed to enter: a key, a password or nothing. */
  const remoteEntry = computed(() =>
    place.value?.connector === "mounted" ? null : place.value?.connector === "rsync" ? "password" : "key",
  );
  const remotePassword = computed<Secret>(() => ({
    saved: kept.value?.password_present === true,
    draft: passwordTyped.value,
  }));
  const remoteKeySaved = computed(() => kept.value?.key_present === true);
  const newPassword = (): string | null => (remoteEntry.value === "password" ? passwordTyped.value : null);
  const remoteChanged = computed(
    () =>
      kept.value !== null &&
      (newPassword() !== null || JSON.stringify(remoteForm.value) !== JSON.stringify(formOf(kept.value))),
  );

  /** The whole configuration, as the page now has it. */
  function body(): Record<string, unknown> {
    const { enabled, rhythm, scope } = remoteForm.value;
    const [every, unit] = rhythm.split(" ");
    const schedule = rhythm ? { schedule_every: Number(every), schedule_unit: unit } : {};
    return { ...kept.value, ...place.value, enabled, scope, schedule_enabled: !!rhythm, ...schedule };
  }
  /** Why nothing can be sent there, `""` when it can be tried. */
  function unusable(): string {
    if (!place.value) return t("admin:backup.unreadable");
    return place.value === NOWHERE ? t("admin:status.no_address") : "";
  }

  const loadRemoteBackup = pageReader(
    http,
    "loadRemoteBackup",
    URL_REMOTE,
    schemaReponseSauvegardeDistante,
    (reply) => {
      const edited = remoteChanged.value;
      kept.value = reply;
      if (!edited) remoteForm.value = formOf(reply);
    },
  );
  async function saveRemote(): Promise<boolean> {
    const problem = remoteForm.value.enabled || !place.value ? unusable() : "";
    if (problem) {
      remoteProbe.value = probed("down", problem);
      ctx.showToast(problem, "error");
      return false;
    }
    const sent = JSON.stringify(remoteForm.value);
    const r = await send(b, "POST", URL_REMOTE, "admin:transfers.remote.save_failed", {
      json: body(),
      schema: schemaReponseEnregistrementSauvegarde,
      detail: true,
      unconfirmed: "admin:transfers.remote.save_unconfirmed",
    });
    if (!r) return false;
    kept.value = { ...r.value.config, next_run_at: null };
    if (JSON.stringify(remoteForm.value) === sent) remoteForm.value = formOf(kept.value);
    const password = newPassword();
    if (password !== null) {
      const stored = await send(
        b,
        "POST",
        `${URL_REMOTE}/password`,
        "admin:transfers.remote.password_refused",
        {
          json: { password },
          schema: schemaReponseMotDePasseSauvegarde,
          detail: true,
        },
      );
      if (!stored) return false;
      passwordTyped.value = null;
    }
    await loadRemoteBackup();
    return true;
  }
  declareDraft({
    id: "remote-backup",
    page: "backup",
    get label() {
      return t("admin:data.remote.title");
    },
    inProgress: () => remoteChanged.value,
    save: saveRemote,
    discard: () => {
      passwordTyped.value = null;
      if (kept.value) remoteForm.value = formOf(kept.value);
    },
  });

  /** Tries the destination as it is on screen, without saving it. */
  async function testRemote(): Promise<void> {
    const problem = unusable();
    if (problem) {
      remoteProbe.value = probed("down", problem);
      return;
    }
    if (remoteEntry.value === "key" && !remoteKeySaved.value) {
      remoteProbe.value = probed("warn", t("admin:backup.key_first"));
      return;
    }
    const { address } = remoteForm.value;
    remoteProbe.value = probed("busy");
    const tried = { ...body(), password: newPassword() || undefined };
    const r = await http.post(`${URL_REMOTE}/test`, tried, schemaReponseEssaiSauvegarde);
    if (address !== remoteForm.value.address) return;
    if (r.type === "ok" && r.value.ok) {
      remoteProbe.value = probed("ok", t("admin:backup.reachable"));
      return;
    }
    const error = r.type === "ok" ? r.value.error : failureText(r);
    remoteProbe.value = error === null ? null : probed("down", error || t("admin:probes.no_answer"));
  }
  async function sendRemote(): Promise<void> {
    await whileBusy(remoteBusy, async () => {
      const r = await http.post(`${URL_REMOTE}/send`, {}, schemaReponseEssaiSauvegarde);
      if (r.type !== "ok") reportFailure(ctx, r, t("admin:common.failure_see_log"), { detail: true });
      else if (!r.value.ok) ctx.showToast(r.value.error || t("admin:common.failure_see_log"), "error");
      await loadRemoteBackup();
      void links.loadOverview(true);
    });
  }
  async function uploadRemoteKey(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    const key = await file.text();
    input.value = "";
    if (kept.value?.key_present) {
      const title = t("admin:transfers.remote.key_replace_title");
      const body = t("admin:transfers.remote.key_replace_text");
      if (!(await ctx.openConfirm(title, body, true, t("admin:transfers.remote.key_replace")))) return;
    }
    await whileBusy(remoteBusy, async () => {
      const r = await send(b, "POST", `${URL_REMOTE}/key`, "admin:transfers.remote.key_refused", {
        json: { key },
        schema: schemaReponseCleSauvegarde,
        detail: true,
      });
      if (!r || !kept.value) return;
      kept.value = { ...kept.value, key_present: true };
      remoteKeyPrint.value = asString(r.value.fingerprint);
      if (remoteForm.value.address) void testRemote();
    });
  }

  /** What became of the last copy, and when the next one leaves. */
  const remoteOutcome = computed<Status | null>(() => {
    if (!kept.value) return null;
    const { last_send: last, next_run_at: next } = kept.value;
    const coming = next
      ? next * 1000 < Date.now() + 60_000
        ? t("admin:backup.next_soon")
        : t("admin:backup.next_at", { date: momentText(next, undefined) })
      : "";
    if (!last.at) return coming ? says(coming) : null;
    const date = momentText(last.at, undefined);
    const done = last.ok
      ? t("admin:backup.sent_at", { date })
      : t("admin:backup.failed_at", { date, error: last.error });
    return says([done, coming].filter(Boolean).join(" "), last.ok ? "ok" : "down");
  });

  return {
    remoteForm,
    remoteProbe,
    remoteBusy,
    remoteEntry,
    remotePassword,
    remoteKeySaved,
    remoteKeyPrint,
    remoteChanged,
    remoteOutcome,
    writeRemotePassword: (draft: string | null): void => {
      passwordTyped.value = draft;
    },
    loadRemoteBackup,
    testRemote,
    sendRemote,
    uploadRemoteKey,
  };
}
