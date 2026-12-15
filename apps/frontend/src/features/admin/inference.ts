// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/inference.ts — console › Inference: conversation compression, shared LLM connectors with allowed providers, and the single engine selector. */
import {
  schemaCompressionConfig,
  schemaReponseConnecteursPartages,
  schemaReponseFournisseursAutorises,
  schemaReponseFournisseursEcrits,
  schemaReponseRapportMoteur,
  schemaReponseTestConnecteurLlm,
} from "@elpis/contracts";
import type { ConnecteurLlm, RapportMoteur, ReponseConnecteursPartages } from "@elpis/contracts";
import type { Ref } from "vue";

import type { ApiResult } from "../../platform/http/result";
import { reportFailure, reportReadFailure, failureText } from "./failure";
import type { BaseAdmin } from "./state";
import { focusKeeper as createFocusGuard, trapTab } from "../../utils/focus";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";

/** Why a shared connector key is unusable (`key_error`), told to the administrator. */
const KEY_REASONS: Readonly<Record<string, TextKey>> = {
  vault_unavailable: "admin:connections.key_reasons.vault_unavailable",
  undecryptable: "admin:connections.key_reasons.undecryptable",
  missing: "admin:connections.key_reasons.missing",
  legacy_unreadable: "admin:connections.key_reasons.legacy_unreadable",
  legacy_pending: "admin:connections.key_reasons.legacy_pending",
};

interface SharedConnectorForm {
  id?: number;
  provider_type: string;
  base_url: string;
  api_key: string;
  label: string;
  default_model: string;
  models_json: string;
  context_window: number | null;
}

type TestResult = {
  testing?: boolean;
  ok?: boolean;
  error?: string;
  sonde?: RapportMoteur;
  [key: string]: unknown;
};

export function createInference(b: BaseAdmin) {
  const { vue, ctx, e, links, http } = b;
  const { computed, ref } = vue;
  const { showToast, openConfirm } = ctx;
  const { compressionCfg, admLlmAllowed } = e;

  // ── Built-in engine: probe of the declared profile ─────────────
  const engineReport: Ref<RapportMoteur | null> = ref(null);
  const engineReportTest = ref(false);
  async function loadEngineReport(): Promise<void> {
    const r = await http.request("/api/admin/llm/engine", {}, { schema: schemaReponseRapportMoteur });
    if (r.type === "ok") engineReport.value = r.value.rapport;
  }
  /** "Test": full probe (addresses, version, model, context, metrics, missing options). */
  async function testBuiltinEngine(): Promise<void> {
    if (engineReportTest.value) return;
    engineReportTest.value = true;
    try {
      const r = await http.request(
        "/api/admin/llm/engine/test",
        { method: "POST" },
        { schema: schemaReponseRapportMoteur },
      );
      if (r.type === "ok") engineReport.value = r.value.rapport;
      else reportFailure(ctx, r, t("admin:connections.engine_probe_failed"));
    } finally {
      engineReportTest.value = false;
    }
  }

  // ── Conversation compression ──────────────────────────────────
  const compressionSaving = ref(false);
  async function loadCompressionCfg(): Promise<void> {
    const r = await http.request("/api/admin/compression-config", {}, { schema: schemaCompressionConfig });
    if (r.type !== "ok") return;
    compressionCfg.value = r.value;
    links.markAdminStoreClean("compression");
  }
  async function saveCompressionCfg(): Promise<boolean> {
    if (!compressionCfg.value || compressionSaving.value) return false;
    compressionSaving.value = true;
    try {
      const r = await http.request(
        "/api/admin/compression-config",
        { method: "POST" },
        { json: compressionCfg.value, schema: schemaCompressionConfig },
      );
      if (r.type !== "ok") return false;
      compressionCfg.value = r.value;
      return true;
    } finally {
      compressionSaving.value = false;
    }
  }

  // ── Shared LLM connectors ────────────────────────────────────
  const admLlmConnectors: Ref<ConnecteurLlm[]> = ref([]);
  const admLlmPresets: Ref<ReponseConnecteursPartages["presets"]> = ref({});
  const admLlmAllProviders: Ref<string[]> = ref([]);
  const admLlmCloudTypes: Ref<string[]> = ref([]);
  const admLlmForm: Ref<SharedConnectorForm | null> = ref(null);
  const admLlmBusy = ref(false);
  const admLlmTest: Ref<Record<string, TestResult>> = ref({});

  async function loadAdminLlmConnectors(): Promise<void> {
    let reported = false;
    const report = (r: ApiResult<unknown>): void => {
      if (reported) return;
      reported = reportReadFailure(ctx, r, t("admin:connections.connectors_unavailable"));
    };
    const [c, a] = await Promise.all([
      http.request("/api/admin/llm/connectors", {}, { schema: schemaReponseConnecteursPartages }),
      http.request("/api/admin/llm/allowed-providers", {}, { schema: schemaReponseFournisseursAutorises }),
    ]);
    if (c.type === "ok") {
      admLlmConnectors.value = c.value.connectors;
      admLlmPresets.value = c.value.presets;
      admLlmAllProviders.value = c.value.all_provider_types;
    } else report(c);
    if (a.type === "ok") {
      admLlmAllowed.value = a.value.allowed;
      admLlmCloudTypes.value = a.value.cloud_provider_types;
      links.markAdminStoreClean("allowed");
    } else report(a);
  }
  const admLlmLabel = (pt: string): string => admLlmPresets.value[pt]?.label || pt;
  const admLlmReasonKey = (code: string | null | undefined): string =>
    (code && KEY_REASONS[code] && t(KEY_REASONS[code])) || t("admin:connections.key_unusable");
  function newAdmLlmConnector(): void {
    admLlmForm.value = {
      provider_type: "vllm",
      base_url: "",
      api_key: "",
      label: "",
      default_model: "",
      models_json: "",
      context_window: null,
    };
  }
  function editAdmLlmConnector(c: ConnecteurLlm): void {
    admLlmForm.value = {
      id: c.id,
      provider_type: c.provider_type,
      base_url: c.base_url || "",
      api_key: "",
      label: c.label || "",
      default_model: c.default_model || "",
      models_json: c.models_json || "",
      context_window: c.context_window || null,
    };
  }

  // ── Single engine selector ──────────────────────────────────
  const engineSel = e.engineSel;
  const engineConnector = computed(
    () => admLlmConnectors.value.find((c) => String(c.id) === String(engineSel.value)) ?? null,
  );
  const engineDrawer: Ref<HTMLElement | null> = ref(null);
  const focusGuard = createFocusGuard();

  function onEngineSelect(): void {
    const v = engineSel.value;
    if (v === "__local__") {
      closeEngineDrawer();
      return;
    }
    if (!admLlmForm.value) focusGuard.remember();
    if (v === "__new__") newAdmLlmConnector();
    else {
      const c = admLlmConnectors.value.find((x) => String(x.id) === String(v));
      if (c) editAdmLlmConnector(c);
      else {
        closeEngineDrawer();
        return;
      }
    }
    void ctx.nextTick().then(() => {
      const el = engineDrawer.value;
      const first = el?.querySelector<HTMLElement>("select, input, textarea");
      (first ?? el)?.focus();
    });
  }
  function closeEngineDrawer(): void {
    const wasOpen = !!admLlmForm.value;
    engineSel.value = "__local__";
    admLlmForm.value = null;
    if (wasOpen) focusGuard.restore();
  }
  function onEngineDrawerKey(ev: KeyboardEvent): void {
    trapTab(ev, engineDrawer.value);
  }

  async function saveAdmLlmConnector(): Promise<void> {
    const f = admLlmForm.value;
    if (!f) return;
    admLlmBusy.value = true;
    try {
      const editing = !!f.id;
      const url = editing ? "/api/admin/llm/connectors/" + f.id : "/api/admin/llm/connectors";
      const body: Record<string, unknown> = {
        base_url: (f.base_url || "").trim(),
        label: (f.label || "").trim(),
        default_model: (f.default_model || "").trim(),
        models_json: (f.models_json || "").trim(),
      };
      if (!editing) body["provider_type"] = f.provider_type;
      if ((f.api_key || "").trim()) body["api_key"] = f.api_key.trim();
      // Window of a llama.cpp server: empty means read on the server (null on the server side).
      if (f.provider_type === "llamacpp") {
        const v = f.context_window;
        body["context_window"] = typeof v === "number" && v > 0 ? Math.round(v) : null;
      }
      const r = await http.request(url, { method: editing ? "PUT" : "POST" }, { json: body });
      if (r.type === "ok") {
        await loadAdminLlmConnectors();
        closeEngineDrawer();
        showToast(
          editing ? t("admin:connections.connector_updated") : t("admin:connections.connector_added"),
          "success",
        );
      } else
        reportFailure(ctx, r, t("admin:connections.failed"), {
          detail: true,
          ambigu: t("admin:connections.connector_unconfirmed"),
        });
    } finally {
      admLlmBusy.value = false;
    }
  }
  async function deleteAdmLlmConnector(c: ConnecteurLlm): Promise<void> {
    const ok = await openConfirm(
      t("admin:connections.connector_delete_title"),
      admLlmLabel(c.provider_type) + (c.label ? " · " + c.label : ""),
      true,
    );
    if (!ok) return;
    const r = await http.request("/api/admin/llm/connectors/" + c.id, { method: "DELETE" });
    if (r.type === "ok") {
      closeEngineDrawer();
      await loadAdminLlmConnectors();
      showToast(t("admin:connections.deleted"), "success");
    } else
      reportFailure(ctx, r, t("admin:connections.delete_failed"), {
        detail: true,
        ambigu: t("admin:connections.delete_unconfirmed"),
      });
  }
  async function testAdmLlmConnector(c: ConnecteurLlm): Promise<void> {
    admLlmTest.value = { ...admLlmTest.value, [c.id]: { testing: true } };
    const r = await http.request(
      "/api/admin/llm/connectors/" + c.id + "/test?sonde=1",
      { method: "POST" },
      { schema: schemaReponseTestConnecteurLlm },
    );
    if (r.type === "ok") {
      admLlmTest.value = { ...admLlmTest.value, [c.id]: { ...r.value } };
      return;
    }
    const error = failureText(r);
    const { [c.id]: _abandoned, ...others } = admLlmTest.value;
    admLlmTest.value = error === null ? others : { ...others, [c.id]: { ok: false, error } };
  }
  function toggleAdmAllowed(pt: string): void {
    const current = admLlmAllowed.value.slice();
    const i = current.indexOf(pt);
    if (i >= 0) current.splice(i, 1);
    else current.push(pt);
    admLlmAllowed.value = current;
  }
  async function saveAdmAllowed(): Promise<boolean> {
    const r = await http.request(
      "/api/admin/llm/allowed-providers",
      { method: "PUT" },
      { json: { allowed: admLlmAllowed.value }, schema: schemaReponseFournisseursEcrits },
    );
    if (r.type !== "ok") return false;
    admLlmAllowed.value = r.value.allowed;
    return true;
  }

  return {
    engineReport,
    engineReportTest,
    loadEngineReport,
    testBuiltinEngine,
    compressionCfg,
    compressionSaving,
    loadCompressionCfg,
    saveCompressionCfg,
    admLlmConnectors,
    admLlmPresets,
    admLlmAllProviders,
    admLlmCloudTypes,
    admLlmAllowed,
    admLlmForm,
    admLlmBusy,
    admLlmTest,
    admLlmLabel,
    admLlmReasonKey,
    loadAdminLlmConnectors,
    newAdmLlmConnector,
    editAdmLlmConnector,
    saveAdmLlmConnector,
    deleteAdmLlmConnector,
    testAdmLlmConnector,
    toggleAdmAllowed,
    saveAdmAllowed,
    engineSel,
    engineConnector,
    onEngineSelect,
    engineDrawer,
    closeEngineDrawer,
    onEngineDrawerKey,
  };
}
