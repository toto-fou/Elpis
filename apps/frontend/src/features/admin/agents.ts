// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/agents.ts — console › Sandbox › Subagents: read-only and thinking per type, thinking budget, per-turn and background caps, the `agents` section of config.json (`/api/admin/agents`). */
import {
  BORNES_BUDGET_REFLEXION_AGENTS,
  BORNES_DELAI_FOND_AGENTS,
  BORNES_JETONS_ENFANTS_AGENTS,
  BORNES_TACHES_PAR_TOUR_AGENTS,
  schemaReponseReglagesAgents,
  schemaReponseReglagesAgentsEcrits,
} from "@elpis/contracts";
import type { CorpsReglagesAgents } from "@elpis/contracts";
import type { Ref } from "vue";

import { reportFailure } from "./failure";
import type { BaseAdmin } from "./state";
import { t } from "../../platform/i18n";

export function createAgentsAdmin(b: BaseAdmin) {
  const { vue, ctx, e, links, http } = b;
  const { ref } = vue;
  const agentsBoundsThinking: Ref<readonly [number, number]> = ref([...BORNES_BUDGET_REFLEXION_AGENTS]);
  const agentsBoundsTasks: Ref<readonly [number, number]> = ref([...BORNES_TACHES_PAR_TOUR_AGENTS]);
  const agentsBoundsTokens: Ref<readonly [number, number]> = ref([...BORNES_JETONS_ENFANTS_AGENTS]);
  const agentsBoundsBackgroundDelay: Ref<readonly [number, number]> = ref([...BORNES_DELAI_FOND_AGENTS]);
  const agentsSaving = ref(false);

  async function loadAgentsConfig(): Promise<void> {
    const r = await http.request("/api/admin/agents", {}, { schema: schemaReponseReglagesAgents });
    if (r.type !== "ok") return;
    const d = r.value;
    e.agentsConfig.value = d.config;
    agentsBoundsThinking.value = d.bounds.thinking_budget_tokens;
    agentsBoundsTasks.value = d.bounds.max_tasks_per_turn;
    agentsBoundsTokens.value = d.bounds.max_child_tokens_per_turn;
    agentsBoundsBackgroundDelay.value = d.bounds.background_timeout_s;
    links.markAdminStoreClean("agents");
  }

  /** Whole section sent; an unknown type or mode, or a number out of bounds, is refused by the core (400). */
  async function saveAgentsConfig(): Promise<boolean> {
    if (agentsSaving.value) return false;
    agentsSaving.value = true;
    try {
      const body: CorpsReglagesAgents = { agents: e.agentsConfig.value };
      const r = await http.request(
        "/api/admin/agents",
        { method: "POST" },
        { json: body, schema: schemaReponseReglagesAgentsEcrits },
      );
      if (r.type === "ok") {
        e.agentsConfig.value = r.value.config;
        return true;
      }
      const detail =
        r.type === "rejected" || r.type === "forbidden" || r.type === "conflict" ? r.error.detail : null;
      if (detail !== null) ctx.showToast(t("admin:subagents.save_refused", { detail }), "error");
      else
        reportFailure(
          ctx,
          r,
          r.type === "invalid" ? t("admin:subagents.save_unconfirmed") : t("admin:subagents.save_failed"),
          { network: t("admin:subagents.save_unreachable") },
        );
      return false;
    } finally {
      agentsSaving.value = false;
    }
  }

  return {
    agentsConfig: e.agentsConfig,
    agentsBoundsThinking,
    agentsBoundsTasks,
    agentsBoundsTokens,
    agentsBoundsBackgroundDelay,
    agentsSaving,
    loadAgentsConfig,
    saveAgentsConfig,
  };
}
