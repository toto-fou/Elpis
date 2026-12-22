// SPDX-License-Identifier: MIT
/** apps/core/src/memory/mcp.ts — `memory` and `session_search` MCP tools (memory family): definitions frozen by the goldens, lax signatures, call identity and dependencies. */
import { resolve } from "node:path";

import { config } from "@elpis/config";
import type { Executeur } from "@elpis/db";
import golden from "./memory.golden.json" with { type: "json" };
import { getChatId, getUsername, readMetaField, typedToolFromGolden } from "@elpis/mcp-tools";
import type { Golden, ToolDefinition } from "@elpis/mcp-tools";

import { memoryArgumentsSchema, sessionSearchArgumentsSchema } from "./memory-arguments-schema";
import { memory, sessionSearch } from "./outil";
import { projectScope, storeFor } from "./portee";
import type { PortComptesMemoire } from "./ports";
import { folderCommit } from "../projects/folder";
import { getProject, projectOfChat } from "../projects/store";
import { conversationRacine } from "../secrets/attache";

/** `_memory_root` : `MCP_MEMORY_ROOT` s'il est posé, sinon `MEMORY_DIR` de la configuration (relu à chaque appel, comme les routes). */
function racineMemoire(): string {
  const env = process.env["MCP_MEMORY_ROOT"];
  return env ? resolve(env) : config.MEMORY_DIR;
}

interface DependancesOutilsMemoire {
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
  // A subagent (`root#task-…`) works in the project of its root chat.
  const project = (ctx: Parameters<typeof getUsername>[0], uid: number): Promise<number | null> =>
    projectOfChat(dep.base, uid, conversationRacine(readMetaField(ctx, "chat_id")));
  return [
    typedToolFromGolden(g, "memory", {
      arguments: memoryArgumentsSchema,
      traiter: (args, ctx) => {
        let found: Promise<{ uid: number; id: number } | null> | undefined;
        // Account and project of the call, read once.
        const of = () =>
          (found ??= (async () => {
            const uid = await dep.comptes.idUtilisateur(getUsername(ctx));
            const id = uid === null ? null : await project(ctx, uid);
            return uid === null || id === null ? null : { uid, id };
          })());
        return memory(
          {
            racine: (dep.racine ?? racineMemoire)(),
            info: (m) => ctx.info(m),
            scope: async () => {
              const id = (await of())?.id;
              return id === undefined ? "user" : projectScope(id);
            },
            commit: async () => {
              const p = await of();
              const folder = p && (await getProject(dep.base, p.uid, p.id))?.folder;
              return folder ? folderCommit(p.uid, getUsername(ctx), folder) : null;
            },
          },
          identite(ctx),
          args,
        );
      },
    }),
    typedToolFromGolden(g, "session_search", {
      arguments: sessionSearchArgumentsSchema,
      traiter: (args, ctx) =>
        sessionSearch(
          {
            base: dep.base,
            idUtilisateur: (nom) => dep.comptes.idUtilisateur(nom),
            project: (uid) => project(ctx, uid),
            notes: (id) =>
              storeFor("memory", getUsername(ctx), projectScope(id), (dep.racine ?? racineMemoire)()),
          },
          identite(ctx),
          args,
        ),
    }),
  ];
}
