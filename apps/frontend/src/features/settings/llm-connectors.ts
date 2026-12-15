// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/llm-connectors.ts — Settings › LLM connectors: the account's cloud providers (`/api/llm/connectors*`), key written only. */
import {
  schemaOk,
  schemaReponseConnecteurCree,
  schemaReponseConnecteursLlm,
  schemaReponseTestConnecteurLlm,
} from "@elpis/contracts";
import type { ConnecteurLlm, ReponseConnecteursLlm } from "@elpis/contracts";
import { ref } from "vue";
import type { Ref } from "vue";

import type { HttpClient } from "../../platform/http/client";
import { valueOrNull } from "../../platform/http/result";
import { t } from "../../platform/i18n";
import type { ApiResult } from "../../platform/http/result";

type Connector = ReponseConnecteursLlm["connectors"][number] | ConnecteurLlm;
type Presets = ReponseConnecteursLlm["presets"];

interface LlmConnectorForm {
  id?: number;
  provider_type: string;
  api_key: string;
  label: string;
  default_model: string;
}

interface LlmTestResult {
  testing?: boolean;
  ok?: boolean;
  models_count?: number;
  error?: string;
  hint?: string;
}

interface LlmConnectorsContext {
  showToast?(message: string, type?: string): void;
  openConfirm?(title: string, message: string, danger: boolean): Promise<boolean>;
}

function detail(r: ApiResult<unknown>): string | undefined {
  if (r.type === "rejected" || r.type === "forbidden" || r.type === "server" || r.type === "conflict") {
    return r.error.detail ?? undefined;
  }
  return undefined;
}

export function setupLlmConnectors(ctx: LlmConnectorsContext | null | undefined, http: HttpClient) {
  const toast = (m: string, type?: string): void => ctx?.showToast?.(m, type);
  const llmConnectors: Ref<Connector[]> = ref([]);
  const llmConnShared: Ref<ConnecteurLlm[]> = ref([]);
  const llmConnPresets: Ref<Presets> = ref({});
  const llmConnAllowed: Ref<string[]> = ref([]);
  const llmConnForm: Ref<LlmConnectorForm | null> = ref(null);
  const llmConnBusy = ref(false);
  const llmConnTest: Ref<Record<string, LlmTestResult>> = ref({});
  const setTest = (id: number, result: LlmTestResult): void => {
    llmConnTest.value = { ...llmConnTest.value, [id]: result };
  };

  async function loadLlmConnectors(): Promise<void> {
    const d = valueOrNull(
      await http.request("/api/llm/connectors", {}, { schema: schemaReponseConnecteursLlm }),
    );
    if (!d) return;
    llmConnectors.value = d.connectors;
    llmConnShared.value = d.shared;
    llmConnPresets.value = d.presets;
    llmConnAllowed.value = d.allowed_provider_types;
  }

  const llmPresetLabel = (providerType: string): string =>
    llmConnPresets.value[providerType]?.label || providerType;

  function newLlmConnector(): void {
    const first = llmConnAllowed.value[0] || "anthropic";
    llmConnForm.value = { provider_type: first, api_key: "", label: "", default_model: "" };
  }

  function editLlmConnector(c: Connector): void {
    llmConnForm.value = {
      id: c.id,
      provider_type: c.provider_type,
      api_key: "",
      label: c.label || "",
      default_model: c.default_model || "",
    };
  }

  const cancelLlmConnector = (): void => {
    llmConnForm.value = null;
  };

  async function saveLlmConnector(): Promise<void> {
    const f = llmConnForm.value;
    if (!f) return;
    if (!f.id && !(f.api_key || "").trim()) {
      toast(t("settings:models.errors.key_required"), "error");
      return;
    }
    llmConnBusy.value = true;
    try {
      const editing = !!f.id;
      const body: Record<string, string> = {
        label: (f.label || "").trim(),
        default_model: (f.default_model || "").trim(),
      };
      if (!editing) body.provider_type = f.provider_type;
      if ((f.api_key || "").trim()) body.api_key = f.api_key.trim();
      const init: RequestInit = {
        method: editing ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      };
      const r = editing
        ? await http.request(`/api/llm/connectors/${f.id}`, init, { schema: schemaOk })
        : await http.request("/api/llm/connectors", init, { schema: schemaReponseConnecteurCree });
      if (r.type === "ok") {
        llmConnForm.value = null;
        await loadLlmConnectors();
        toast(editing ? t("settings:models.updated") : t("settings:models.added"), "success");
      } else {
        toast(detail(r) || t("settings:models.errors.save_failed"), "error");
      }
    } finally {
      llmConnBusy.value = false;
    }
  }

  async function deleteLlmConnector(c: Connector): Promise<void> {
    const ok = await ctx?.openConfirm?.(
      t("settings:models.delete_title"),
      llmPresetLabel(c.provider_type) + (c.label ? " · " + c.label : ""),
      true,
    );
    if (!ok) return;
    const r = await http.request(`/api/llm/connectors/${c.id}`, { method: "DELETE" });
    if (r.type === "ok") {
      await loadLlmConnectors();
      toast(t("settings:models.deleted"), "success");
    }
  }

  async function testLlmConnector(c: Connector): Promise<void> {
    setTest(c.id, { testing: true });
    const r = await http.request(
      `/api/llm/connectors/${c.id}/test`,
      { method: "POST" },
      { schema: schemaReponseTestConnecteurLlm },
    );
    if (r.type === "ok") setTest(c.id, r.value);
    else if (r.type === "invalid") setTest(c.id, { ok: false, error: "parse" });
    else setTest(c.id, { ok: false, error: detail(r) ?? "network" });
  }

  return {
    llmConnectors,
    llmConnShared,
    llmConnPresets,
    llmConnAllowed,
    llmConnForm,
    llmConnBusy,
    llmConnTest,
    llmPresetLabel,
    loadLlmConnectors,
    newLlmConnector,
    editLlmConnector,
    cancelLlmConnector,
    saveLlmConnector,
    deleteLlmConnector,
    testLlmConnector,
  };
}
