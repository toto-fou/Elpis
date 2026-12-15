// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/logging.ts — console › System › Logging: state of the security log, retention (save bar), purge freeze and test event. */
import { schemaEtatJournal, schemaReglagesJournal, schemaTestJournal } from "@elpis/contracts";
import type { EtatJournal, ReglagesJournal } from "@elpis/contracts";
import type { Ref } from "vue";

import { formatNumber } from "../../platform/format";
import { t } from "../../platform/i18n";
import { copyText } from "../../utils/dom";
import { declareDraft } from "./drafts";
import { confirmByWord } from "./confirmation";
import { reportReadFailure, failureText } from "./failure";
import type { BaseAdmin } from "./state";
import { trackLoading } from "./load-tracking";
const LOADER_NAME = "loadAuditStatus";
const MIN_DURATION = 180;
const MAX_DURATION = 1095;
const MIN_REASON = 5;
const TEST_PAUSE_MS = 10_000;

interface WrittenAuditTest {
  nonce: string;
  ts: number;
}

/** Duration in days told in years or months (365 days = 1 year). */
export function inMonths(days: number): string {
  if (days % 365 === 0) return t("admin:logging.years", { count: days / 365, n: formatNumber(days / 365) });
  return t("admin:logging.months_approx", { n: formatNumber(Math.round(days / 30.4)) });
}

const validDuration = (v: unknown): boolean =>
  typeof v === "number" && Number.isInteger(v) && v >= MIN_DURATION && v <= MAX_DURATION;

/** Badge of a certificate: unknown, expired, close to expiry (under 30 days) or valid. */
export function certificateState(remainingDays: number | null): "unknown" | "down" | "warn" | "ok" {
  if (remainingDays === null) return "unknown";
  return remainingDays < 0 ? "down" : remainingDays < 30 ? "warn" : "ok";
}

export function createLogging(b: BaseAdmin) {
  const { vue, ctx, e, links, http } = b;
  const { computed, ref } = vue;
  const { showToast } = ctx;

  const auditState: Ref<EtatJournal | null> = ref(null);
  const auditSettings: Ref<ReglagesJournal | null> = ref(null);
  /** Server error when saving the retention, shown under the field. */
  const auditSaveError = ref("");
  const auditReason = ref("");
  const auditFreezeInProgress = ref(false);
  const auditFreezeError = ref("");
  const auditTest: Ref<WrittenAuditTest | null> = ref(null);
  const auditTestInProgress = ref(false);
  const auditTestPending = ref(false);
  const auditTestError = ref("");
  let sequence = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const auditValidDuration = computed(() => validDuration(e.auditForm.value?.retention_days));
  /** Files a duration shorter than the saved one would delete (the server keeps duration + 1 days), 0 otherwise. */
  const auditDeleted = computed(() => {
    const f = e.auditForm.value;
    const s = auditState.value;
    const current = auditSettings.value?.retention_days;
    if (!f || !s || current === undefined || !validDuration(f.retention_days)) return 0;
    return f.retention_days < current ? Math.max(0, s.files - (f.retention_days + 1)) : 0;
  });

  vue.watch(
    e.auditForm,
    () => {
      auditSaveError.value = "";
    },
    { deep: true },
  );

  /** Form changed and not yet saved: a reload must not overwrite it. */
  const formChanged = (): boolean =>
    e.auditForm.value !== null &&
    e.adminPristine.value.audit !== null &&
    JSON.stringify(e.auditForm.value) !== e.adminPristine.value.audit;

  /** Response of a PUT copied into the state card, without waiting for a new read. */
  function applyRetention(r: ReglagesJournal): void {
    const state = auditState.value;
    if (!state) return;
    const { bounds: _bounds, ...fields } = r;
    auditState.value = {
      ...state,
      forwarding: { ...state.forwarding, expected: r.forwarding_expected },
      retention: { ...state.retention, ...fields },
    };
  }

  function applySettings(r: ReglagesJournal): void {
    auditSettings.value = r;
    // Duration written out of bounds: the form offers the bounded value, which "Rewrite" saves.
    const duration = Math.min(MAX_DURATION, Math.max(MIN_DURATION, r.retention_days));
    e.auditForm.value = { retention_days: duration, forwarding_expected: r.forwarding_expected };
    links.markAdminStoreClean("audit");
  }

  /** Settings read in the log state (`retention` carries the same fields; the bounds are constants). */
  const settingsFromState = (r: EtatJournal["retention"]): ReglagesJournal => {
    const { eligible_files: _eligibles, ...fields } = r;
    return { ...fields, bounds: { min: MIN_DURATION, max: MAX_DURATION, default: 365 } };
  };

  /** Log state and settings, read in a single request; the last call wins. */
  async function loadAuditStatus(): Promise<void> {
    const me = ++sequence;
    await trackLoading(
      LOADER_NAME,
      async () => {
        const r = await http.request("/api/admin/audit/status", {}, { schema: schemaEtatJournal });
        if (me !== sequence) return true;
        if (r.type !== "ok") return false;
        const state = r.value;
        const settings = settingsFromState(state.retention);
        auditState.value = state;
        auditSettings.value = settings;
        if (!formChanged()) {
          applySettings(settings);
          auditSaveError.value = "";
        }
        return true;
      },
      loadAuditStatus,
    );
  }

  /** Reads the state alone again (after a freeze or a lift) without touching the form; the retention of the PUT response wins over an older state read. */
  async function refreshState(afterPut?: ReglagesJournal): Promise<void> {
    const r = await http.request("/api/admin/audit/status", {}, { schema: schemaEtatJournal });
    if (r.type === "ok") {
      auditState.value = r.value;
      if (afterPut) applyRetention(afterPut);
    } else reportReadFailure(ctx, r, t("admin:logging.status_unavailable"));
  }

  async function writeSettings(
    body: Record<string, unknown>,
  ): Promise<{ r?: ReglagesJournal; erreur?: string }> {
    const r = await http.request(
      "/api/admin/audit/settings",
      { method: "PUT" },
      { json: body, schema: schemaReglagesJournal },
    );
    if (r.type === "ok") return { r: r.value };
    return { erreur: failureText(r, t("admin:logging.save_refused")) ?? "" };
  }

  /** Saves the duration and the expected forwarding (bar); the server error stays shown inline. */
  async function saveAuditSettings(all = false): Promise<boolean> {
    const f = e.auditForm.value;
    if (!f) return false;
    auditSaveError.value = "";
    if (!validDuration(f.retention_days)) {
      auditSaveError.value = t("admin:logging.retention.out_of_range");
      return false;
    }
    const current = auditSettings.value;
    const body: Record<string, unknown> = {};
    if (all || !current || current.invalid || f.retention_days !== current.retention_days)
      body["retention_days"] = f.retention_days;
    if (all || !current || f.forwarding_expected !== current.forwarding_expected)
      body["forwarding_expected"] = f.forwarding_expected;
    const { r, erreur: error } = await writeSettings(body);
    if (!r) {
      auditSaveError.value = error ?? "";
      return false;
    }
    auditSettings.value = r;
    applyRetention(r);
    void refreshState(r);
    return true;
  }

  /** "Rewrite in config.json": saves the displayed values (unreadable duration, taking over the witness) outside the bar. */
  async function rewriteAudit(): Promise<boolean> {
    const ok = await saveAuditSettings(true);
    if (ok) {
      links.markAdminStoreClean("audit");
      showToast(t("admin:logging.toast.rewritten"), "success");
    }
    return ok;
  }

  /** Focus on the control that replaces the one just used. */
  function focus(id: string): void {
    void ctx.nextTick().then(() => document.getElementById(id)?.focus());
  }

  /** Freeze or lift: immediate write, outside the bar. */
  async function toggleFreeze(body: Record<string, unknown>, success: string): Promise<boolean> {
    auditFreezeInProgress.value = true;
    auditFreezeError.value = "";
    try {
      const { r, erreur: error } = await writeSettings(body);
      if (!r) {
        auditFreezeError.value = error ?? "";
        return false;
      }
      auditSettings.value = r;
      applyRetention(r);
      auditReason.value = "";
      showToast(success, "success");
      focus(r.hold ? "jnl-lever" : "jnl-motif");
      await refreshState(r);
      return true;
    } finally {
      auditFreezeInProgress.value = false;
    }
  }

  /** Freezes the purge: reason required, then the word "GELER" to type. */
  async function geler(): Promise<boolean> {
    const reason = auditReason.value.trim();
    if (auditFreezeInProgress.value) return false;
    if (reason.length < MIN_REASON) {
      auditFreezeError.value = t("admin:logging.reason_required", { min: MIN_REASON });
      return false;
    }
    auditFreezeError.value = "";
    const ok = await confirmByWord(
      ctx,
      t("admin:logging.freeze.title"),
      t("admin:logging.freeze_confirm_text", { reason }),
      t("admin:logging.freeze.word"),
      t("admin:logging.freeze.confirm"),
    );
    if (!ok) return false;
    return toggleFreeze({ hold: true, hold_reason: reason }, t("admin:logging.toast.frozen"));
  }

  /** Lifts the freeze after the word "LEVER". */
  async function liftFreeze(): Promise<boolean> {
    if (auditFreezeInProgress.value) return false;
    const ok = await confirmByWord(
      ctx,
      t("admin:logging.lift.title"),
      t("admin:logging.lift.text"),
      t("admin:logging.lift.word"),
      t("admin:logging.lift.title"),
    );
    if (!ok) return false;
    return toggleFreeze({ hold: false }, t("admin:logging.toast.lifted"));
  }

  declareDraft({
    id: "audit-gel",
    page: "audit-logging",
    get label() {
      return t("admin:logging.hold.draft_label");
    },
    inProgress: () => auditReason.value.trim() !== "",
    save: geler,
    discard: () => {
      auditReason.value = "";
    },
  });

  /** Writes `audit.test`; the server accepts one every 10 s (429 otherwise). */
  async function writeTestAudit(): Promise<void> {
    if (auditTestInProgress.value || auditTestPending.value) return;
    auditTestInProgress.value = true;
    auditTestError.value = "";
    try {
      const r = await http.request(
        "/api/admin/audit/test",
        { method: "POST" },
        { schema: schemaTestJournal },
      );
      if (r.type === "ok") auditTest.value = { nonce: r.value.nonce, ts: r.value.ts };
      else auditTestError.value = failureText(r, t("admin:logging.test_refused")) ?? "";
      if (r.type === "ok" || (r.type === "rejected" && r.status === 429)) {
        auditTestPending.value = true;
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          auditTestPending.value = false;
          auditTestError.value = "";
        }, TEST_PAUSE_MS);
      }
    } finally {
      auditTestInProgress.value = false;
    }
  }

  async function copyNonce(): Promise<void> {
    const n = auditTest.value?.nonce;
    if (!n) return;
    try {
      await copyText(n);
      showToast(t("admin:logging.toast.code_copied"), "success");
    } catch {
      showToast(t("admin:logging.toast.copy_failed"), "error");
    }
  }

  vue.onUnmounted(() => {
    if (timer) clearTimeout(timer);
  });

  return {
    auditForm: e.auditForm,
    auditState,
    auditSettings,
    auditSaveError,
    auditReason,
    auditFreezeInProgress,
    auditFreezeError,
    auditTest,
    auditTestInProgress,
    auditTestPending,
    auditTestError,
    auditValidDuration,
    auditDeleted,
    rewriteAudit,
    loadAuditStatus,
    saveAuditSettings,
    geler,
    liftFreeze,
    writeTestAudit,
    copyNonce,
  };
}
