// SPDX-License-Identifier: MIT
/** apps/core/src/tools/routes.ts — wiring of the tools: MCP tools, browser sessions left by the subagents, background subagents of a stopped account. */
import type { CoreModule } from "../core-module";
import type { Base } from "@elpis/db";
import { getAllUsers } from "@elpis/auth";
import type { CycleDeVie } from "../cycle";
import type { Journal } from "../journal";
import { annulerEnFondDuCompte } from "./builtin/task/fond";
import { fermerNavigateursEnfantsOrphelins } from "./builtin/task/controles";
import { wireToolInvalidation, wireMcpTools } from "./mcp/clients";

/** Sessions de navigateur des sous-agents laissées par le process précédent fermées au démarrage de main, en arrière-plan, par le service de chaque bac ; `BROWSER_CHILD_CLEANUP=0` le coupe (tests). */
export function brancherNettoyageNavigateursEnfants(
  cycle: CycleDeVie,
  journal: Journal,
  env: NodeJS.ProcessEnv = process.env,
  base?: Base,
): void {
  if (["0", "false", "no", ""].includes((env["BROWSER_CHILD_CLEANUP"] ?? "1").trim().toLowerCase())) return;
  cycle.auDemarrage(
    "browser sessions of subagents of the previous process",
    async () => {
      const n = await fermerNavigateursEnfantsOrphelins(
        base === undefined ? {} : { comptes: async () => await getAllUsers(base) },
      );
      if (n > 0) journal.info(`${n} browser session(s) of subagents of the previous process closed`);
    },
    { modes: ["main"], arrierePlan: true },
  );
}

export const module: CoreModule = {
  name: "tools",
  wire: {
    scheduler: (ctx) => brancherNettoyageNavigateursEnfants(ctx.cycle, ctx.journal, process.env, ctx.base),
    jobs: () => {
      wireMcpTools();
      wireToolInvalidation();
    },
  },
  stopAccount: (_ctx, uid) => annulerEnFondDuCompte(uid),
};
