// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/agents.ts — console › Assistant › Subagents: the `agents` section of config.json (`/api/admin/agents`). */
import { schemaReponseReglagesAgents, schemaReponseReglagesAgentsEcrits } from "@elpis/contracts";
import type { CorpsReglagesAgents } from "@elpis/contracts";

import { saveBlock } from "./failure";
import { pageReader } from "./load-tracking";
import { takeBlock } from "./state";
import type { BaseAdmin, Saved } from "./state";

export function createAgentsAdmin(b: BaseAdmin) {
  const { e, http } = b;

  const loadAgentsConfig = pageReader(
    http,
    "loadAgentsConfig",
    "/api/admin/agents",
    schemaReponseReglagesAgents,
    (reply) => {
      takeBlock(e, "agents", e.agentsConfig, reply.config);
    },
  );

  const saveAgentsConfig = (): Promise<Saved> =>
    saveBlock(
      b,
      "agents",
      {
        url: "/api/admin/agents",
        json: { agents: e.agentsConfig.value } satisfies CorpsReglagesAgents,
        schema: schemaReponseReglagesAgentsEcrits,
      },
      (reply, untouched) => {
        if (untouched) e.agentsConfig.value = reply.config;
      },
    );

  return {
    agentsConfig: e.agentsConfig,
    loadAgentsConfig,
    saveAgentsConfig,
  };
}
