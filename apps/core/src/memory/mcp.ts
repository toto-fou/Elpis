// SPDX-License-Identifier: MIT
/** apps/core/src/memory/mcp.ts — outils MCP `memory` et `session_search` (famille memory) : définitions figées par les goldens, signatures pydantic lax, identité et dépendances de l'appel. */
import { resolve } from "node:path";

import { config } from "@elpis/config";
import type { Executeur } from "@elpis/db";
import golden from "./memory.golden.json" with { type: "json" };
import { getChatId, getUsername, typedToolFromGolden } from "@elpis/mcp-tools";
import type { Golden, ToolDefinition } from "@elpis/mcp-tools";

import { memoryArgumentsSchema, sessionSearchArgumentsSchema } from "./memory-arguments-schema";
import { memory, sessionSearch } from "./outil";
import type { PortComptesMemoire } from "./ports";

/** `_memory_root` : `MCP_MEMORY_ROOT` s'il est posé, sinon `MEMORY_DIR` de la configuration (relu à chaque appel, comme les routes). */
export function racineMemoire(): string {
  const env = process.env["MCP_MEMORY_ROOT"];
  return env ? resolve(env) : config.MEMORY_DIR;
}

export interface DependancesOutilsMemoire {
  /** Base lue par `session_search` (hors transaction : repli LIKE sous PostgreSQL). */
  base: Executeur;
  comptes: PortComptesMemoire;
  /** Racine des magasins ; absent : `racineMemoire()`. */
  racine?: () => string;
}

/** Outils de la famille `memory` (`memory`, `session_search`) ; seul le compte du jeton ou du `_meta` est lu, jamais les arguments. */
export function outilsMemoire(dep: DependancesOutilsMemoire): ToolDefinition[] {
  const g = golden as unknown as Golden;
  const identite = (ctx: Parameters<typeof getUsername>[0]): { username: string; chatId: string } => ({
    username: getUsername(ctx),
    chatId: getChatId(ctx),
  });
  return [
    typedToolFromGolden(g, "memory", {
      arguments: memoryArgumentsSchema,
      traiter: (args, ctx) =>
        memory({ racine: (dep.racine ?? racineMemoire)(), info: (m) => ctx.info(m) }, identite(ctx), args),
    }),
    typedToolFromGolden(g, "session_search", {
      arguments: sessionSearchArgumentsSchema,
      traiter: (args, ctx) =>
        sessionSearch(
          { base: dep.base, idUtilisateur: (nom) => dep.comptes.idUtilisateur(nom) },
          identite(ctx),
          args,
        ),
    }),
  ];
}
