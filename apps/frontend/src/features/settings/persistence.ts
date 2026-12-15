// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/persistence.ts — persistence of the `settings` document: "unsaved" snapshot, automatic saving, targeted key writes and immediate toggles. */
import type { Ref } from "vue";

import { legacyErrorMessage } from "../../platform/http/result";
import type { ApiResult } from "../../platform/http/result";
import { t } from "../../platform/i18n";
import { asObject } from "../../utils/json-read";
import { cloneValue } from "./types";
import type { SettingsContext, PersistenceOptions, AppSettings, VueApi } from "./types";
import { log } from "../../platform/log";

/** UI message for a failed save; `null` when the end of session is already announced. */
function settingsErrorMessage(r: ApiResult<unknown>): string | null {
  switch (r.type) {
    case "ok":
    case "expired":
    case "stale":
    case "aborted":
      return null;
    case "network":
      return t("settings:persistence.network");
    case "forbidden":
      return t("settings:persistence.session_expired");
    case "server":
      return t("settings:persistence.server_error");
    case "invalid":
      return legacyErrorMessage(r);
    case "conflict":
    case "rejected": {
      if (r.status === 413) return t("settings:persistence.too_large");
      const d = r.error.detail;
      return d && d.length < 120 ? d : t("settings:persistence.check_values");
    }
  }
}

/** Keys whose value differs between two states of the document. */
export function differingKeys(before: Record<string, unknown>, after: Record<string, unknown>): string[] {
  const all = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...all].filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
}

export function createPersistence(vue: VueApi, settings: Ref<AppSettings>, ctx: SettingsContext) {
  const { computed, ref, watch } = vue;
  const passwordSaving = ref(false);
  const snapshot = ref("");
  const settingsDirty = computed(() => !!snapshot.value && JSON.stringify(settings.value) !== snapshot.value);

  /** Snapshot re-read, changed by `update`, then written back (best effort: an unreadable snapshot is left as is). */
  function updateSnapshot(update: (s: Record<string, unknown>) => void): void {
    try {
      const s = asObject(JSON.parse(snapshot.value || "{}"));
      update(s);
      snapshot.value = JSON.stringify(s);
    } catch (err) {
      log.warn("[settings] snapshot not updated", err);
    }
  }

  const inFlight = new Set<Promise<unknown>>();
  let timer: ReturnType<typeof setTimeout> | null = null;

  function track<T>(p: Promise<T>): Promise<T> {
    const q = p.finally(() => {
      inFlight.delete(q);
    });
    inFlight.add(q);
    return q;
  }

  /** Snapshot values for these keys (copies), before their write. */
  function snapshotValues(keys: readonly string[]): Record<string, unknown> {
    try {
      const s = asObject(JSON.parse(snapshot.value || "{}"));
      const res: Record<string, unknown> = {};
      for (const k of keys) res[k] = cloneValue(s[k]);
      return res;
    } catch (err) {
      log.warn("[settings] snapshot values unreadable", err);
      return {};
    }
  }

  function restore(keys: readonly string[], values: Record<string, unknown>): void {
    const target = settings.value as Record<string, unknown>;
    for (const k of keys) {
      const v = cloneValue(values[k]);
      if (v === undefined) delete target[k];
      else target[k] = v;
    }
  }

  /** Restores these keys to their `before` values and writes them back (current values taken again if the write fails). */
  function cancelTo(keys: readonly string[], before: Record<string, unknown>): void {
    const current = snapshotValues(keys);
    restore(keys, before);
    void persistKeys(keys, { rollback: () => restore(keys, current), silent: true });
  }

  const modified = (keys: readonly string[], before: Record<string, unknown>): boolean =>
    keys.some((k) => JSON.stringify(before[k]) !== JSON.stringify(settings.value[k]));

  /** Confirmation toast whose « Cancel » restores the previous values and writes them back. */
  function cancellableToast(message: string, keys: readonly string[], before: Record<string, unknown>): void {
    if (!modified(keys, before)) {
      ctx.showToast(message);
      return;
    }
    ctx.showToast(message, "success", {
      duration: 6000,
      actionLabel: t("common:actions.cancel"),
      onAction: () => cancelTo(keys, before),
    });
  }

  const BURST_TOAST_KEY = "reglages-rafale";

  // Values from before the burst of automatic saves, while its toast is shown.
  let burst: Record<string, unknown> | null = null;

  /** One toast for the burst, updated at each write; « Cancel » brings each key back to its value from before the burst. */
  function burstToast(keys: readonly string[], before: Record<string, unknown>): void {
    const r = (burst ??= {});
    for (const k of keys) if (!(k in r)) r[k] = before[k];
    const burstKeys = Object.keys(r);
    const cancellable = modified(burstKeys, r);
    ctx.showToast(t("common:states.saved"), "success", {
      key: BURST_TOAST_KEY,
      duration: 6000,
      actionLabel: cancellable ? t("common:actions.cancel") : undefined,
      onAction: cancellable
        ? () => {
            burst = null;
            cancelTo(burstKeys, r);
          }
        : undefined,
      onExpire: () => {
        burst = null;
      },
    });
  }

  /** Keys of the document that differ from the snapshot. */
  function changedKeysNow(): string[] {
    try {
      return differingKeys(asObject(JSON.parse(snapshot.value || "{}")), settings.value);
    } catch (err) {
      log.warn("[settings] snapshot unreadable, no changed keys", err);
      return [];
    }
  }

  /** Saves right away the keys changed since the snapshot (value restored if the write fails). */
  async function saveChanges(): Promise<void> {
    await Promise.allSettled([...inFlight]);
    const keys = changedKeysNow();
    if (!keys.length || !snapshot.value) return;
    const before = snapshotValues(keys);
    if (await persistKeys(keys, { rollback: () => restore(keys, before), silent: true }))
      burstToast(keys, before);
  }

  /** Waits for the write in progress, then saves what is still pending (window closing). */
  async function flushPending(): Promise<void> {
    if (timer) clearTimeout(timer);
    timer = null;
    await saveChanges();
  }

  /** Saves each changed setting after a short typing pause, as long as `active` is true. */
  function enableAutosave(active: Ref<boolean>, delayMs = 800): void {
    watch(
      settings,
      () => {
        if (!active.value || !snapshot.value) return;
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          timer = null;
          void saveChanges();
        }, delayMs);
      },
      { deep: true },
    );
  }

  /** Writes only the given keys (the server merges); `rollback` is replayed if the PUT fails. */
  function persistKeys(keys: readonly string[], opts: PersistenceOptions = {}): Promise<boolean> {
    return track(writeKeys(keys, opts));
  }

  async function writeKeys(keys: readonly string[], opts: PersistenceOptions): Promise<boolean> {
    const before = snapshotValues(keys);
    const body: Record<string, unknown> = {};
    for (const k of keys) body[k] = settings.value[k];
    const r = await ctx.http.request("/api/settings", { method: "PUT" }, { json: body });
    const ok = r.type === "ok";
    if (!ok) {
      const message = settingsErrorMessage(r);
      if (message !== null) ctx.showToast(message, "error");
    }
    if (!ok) {
      try {
        opts.rollback?.();
      } catch (err) {
        log.warn("[settings] rollback failed", err);
      }
      return false;
    }
    updateSnapshot((s) => {
      for (const k of keys) {
        const v = cloneValue(settings.value[k]);
        if (v === undefined) delete s[k];
        else s[k] = v;
      }
    });
    if (!opts.silent) cancellableToast(opts.okMsg ?? t("common:states.saved"), keys, before);
    return true;
  }

  /** Toggle that must hold from the click: PUT of the given keys, then snapshot updated; `succes` provides the toast, failure restores the values. */
  function persistNow(
    body: Record<string, unknown>,
    messages: { failure: string; network: string; success?: string },
  ): Promise<void> {
    return track(writeImmediate(body, messages));
  }

  async function writeImmediate(
    body: Record<string, unknown>,
    messages: { failure: string; network: string; success?: string },
  ): Promise<void> {
    const keys = Object.keys(body);
    const before = snapshotValues(keys);
    const undo = (): void => restore(keys, before);
    const r = await ctx.http.request("/api/settings", { method: "PUT" }, { json: body });
    if (r.type !== "ok") {
      undo();
      if (r.type === "network") ctx.showToast(messages.network, "error");
      else if (r.type !== "expired" && r.type !== "stale" && r.type !== "aborted")
        ctx.showToast(messages.failure, "error");
      return;
    }
    updateSnapshot((s) => Object.assign(s, body));
    cancellableToast(messages.success ?? t("common:states.saved"), keys, before);
  }

  return {
    passwordSaving,
    snapshot,
    settingsDirty,
    flushPending,
    enableAutosave,
    persistKeys,
    persistNow,
    updateSnapshot,
  };
}

export type Persistence = ReturnType<typeof createPersistence>;
