// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/logging.ts — console › Security log settings: its state, how long it is kept, the hold of its purge and the test of its forwarding. */
import { schemaEtatJournal, schemaReglagesJournal, schemaTestJournal } from "@elpis/contracts";
import type { EtatJournal } from "@elpis/contracts";
import { computed, ref, shallowRef } from "vue";

import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { saveBlock, send, whileBusy } from "./failure";
import { trackLoading } from "./load-tracking";
import type { BaseAdmin, Saved } from "./state";

const URL_SETTINGS = "/api/admin/audit/settings";
const MIN_DAYS = 180;
const MAX_DAYS = 1095;
/** The server writes one test event every ten seconds. */
const TEST_PAUSE_MS = 10_000;
const inBounds = (days: number): number => Math.min(MAX_DAYS, Math.max(MIN_DAYS, days));

export function createLogging(b: BaseAdmin) {
  const { ctx, e, links, http } = b;
  const { showToast } = ctx;
  const auditState = shallowRef<EtatJournal | null>(null);
  const auditBusy = ref(false);
  const auditTest = shallowRef<{ nonce: string; ts: number } | null>(null);
  const auditTestBusy = ref(false);
  let sequence = 0;

  /** Files the next purge would delete because of a shorter duration, not saved yet (the server keeps one more day). */
  const auditDeleted = computed(() => {
    const days = e.auditForm.value?.retention_days ?? 0;
    const state = auditState.value;
    if (!state || days !== inBounds(days) || days >= state.retention.retention_days) return 0;
    return Math.max(0, state.files - days - 1);
  });

  /** State and settings, read in one request: the last call wins, and what is being edited stays. */
  async function loadAuditStatus(): Promise<void> {
    const me = ++sequence;
    await trackLoading(
      "loadAuditStatus",
      async () => {
        const r = await http.get("/api/admin/audit/status", schemaEtatJournal);
        if (me !== sequence) return true;
        if (r.type !== "ok") return false;
        auditState.value = r.value;
        if (links.storeSnapshot("audit") === e.adminPristine.value.audit) {
          const { retention_days, forwarding_expected } = r.value.retention;
          e.auditForm.value = { retention_days: inBounds(retention_days), forwarding_expected };
          links.markAdminStoreClean("audit");
        }
        return true;
      },
      loadAuditStatus,
    );
  }

  const saveAuditSettings = (): Promise<Saved> =>
    saveBlock(
      b,
      "audit",
      { method: "PUT", url: URL_SETTINGS, json: e.auditForm.value, schema: schemaReglagesJournal },
      () => void loadAuditStatus(),
    );

  /** Writes the values on screen to config.json, where they were missing, unreadable or out of bounds. */
  async function rewriteAudit(): Promise<void> {
    await whileBusy(auditBusy, async () => {
      const outcome = await saveAuditSettings();
      if ("held" in outcome) {
        e.adminPristine.value.audit = outcome.held;
        showToast(t("admin:logging.toast.rewritten"), "success");
      } else if (outcome.refusal) showToast(outcome.refusal, "error");
    });
  }

  /** Suspends or resumes the purge at once, outside the save bar. */
  function setHold(json: Record<string, unknown>, done: TextKey): Promise<boolean> {
    return whileBusy(auditBusy, async () => {
      const r = await send(b, "PUT", URL_SETTINGS, "admin:logging.save_refused", {
        json,
        schema: schemaReglagesJournal,
        detail: true,
      });
      if (!r) return false;
      showToast(t(done), "success");
      await loadAuditStatus();
      return true;
    });
  }
  const freezePurge = (reason: string): Promise<boolean> =>
    setHold({ hold: true, hold_reason: reason }, "admin:logging.toast.frozen");
  async function resumePurge(): Promise<void> {
    const sure = await ctx.openTypedConfirm(
      t("admin:logging.lift.title"),
      t("admin:logging.lift.text"),
      t("admin:logging.lift.word"),
      t("admin:logging.lift.title"),
    );
    if (sure) await setHold({ hold: false }, "admin:logging.toast.lifted");
  }

  /** Writes one test event, whose code is to be looked for at the collector. */
  async function writeTestAudit(): Promise<void> {
    await whileBusy(auditTestBusy, async () => {
      const r = await send(b, "POST", "/api/admin/audit/test", "admin:logging.test_refused", {
        schema: schemaTestJournal,
        detail: true,
      });
      if (!r) return;
      auditTest.value = r.value;
      await new Promise((done) => setTimeout(done, TEST_PAUSE_MS));
    });
  }

  return {
    auditForm: e.auditForm,
    auditState,
    auditBusy,
    auditDeleted,
    auditTest,
    auditTestBusy,
    loadAuditStatus,
    saveAuditSettings,
    rewriteAudit,
    freezePurge,
    resumePurge,
    writeTestAudit,
  };
}
