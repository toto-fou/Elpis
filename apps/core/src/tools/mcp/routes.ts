// SPDX-License-Identifier: MIT
/** apps/core/src/tools/mcp/routes.ts — tool categories and servers of the manifest as the accounts see them, tools warmed up at start, in-process server of the account tools. */
import type { Dict } from "@elpis/common";
import type { Base } from "@elpis/db";
import { load as loadManifest } from "@elpis/mcp";
import type { FastifyRequest } from "fastify";

import { requestAccountId } from "../../accounts/routes";
import type { CoreModule } from "../../core-module";
import type { CycleDeVie } from "../../cycle";
import { comptesMemoire } from "../../memory";
import { outilsMemoire } from "../../memory/mcp";
import { routesOf } from "../../routes";
import { getCategories, toolInfo } from "../categories";
import { dependancesTodo } from "../todo";
import { outilsTodo } from "../todo/mcp";
import { prewarmMcpTools } from "./clients";
import {
  creerServeurEnProcessus,
  enregistrerFamillesEnProcessus,
  oublierServeurEnProcessus,
  serveurEnProcessus,
  serviceEnProcessus,
} from "./en-processus";
import { familleChart } from "./famille-chart";
import { outilsSkill } from "./famille-skill";

function categories(req: FastifyRequest): Dict {
  requestAccountId(req);
  return {
    ok: true,
    categories: getCategories().map(({ tools, ...c }) => ({
      ...c,
      tools: tools.map((name) => toolInfo(name)),
    })),
  };
}

function manifestServers(req: FastifyRequest): Dict {
  requestAccountId(req);
  const servers = loadManifest()
    .externals()
    .map((e) => ({
      name: e.name,
      description: e.description,
      type: e.type,
      default_on: e.default_on_self,
    }));
  return { ok: true, servers };
}

/** MCP tools warmed up in the background when main starts; `MCP_PREWARM=0` turns it off. */
function brancherPrechauffageMcp(cycle: CycleDeVie, env: NodeJS.ProcessEnv = process.env): void {
  if (["0", "false", "no", ""].includes((env["MCP_PREWARM"] ?? "1").trim().toLowerCase())) return;
  cycle.auDemarrage(
    "warm-up of the MCP tools",
    async () => {
      try {
        await prewarmMcpTools({ signal: cycle.signalArret });
      } catch (e) {
        if (!cycle.signalArret.aborted) throw e;
      }
    },
    { arrierePlan: true },
  );
}

const session = routesOf(["main"], "session");

export const module: CoreModule = {
  name: "mcp",
  wire: { scheduler: (ctx) => brancherPrechauffageMcp(ctx.cycle) },
  routes: () => ({
    nom: "mcp",
    routes: [
      session("GET", "/api/mcp/categories", categories),
      session("GET", "/api/mcp/manifest-servers", manifestServers),
    ],
  }),
};

/** Families of the account (chart, memory, skill, todo) registered on the in-process MCP server, which serves the `inprocess` entries of the manifest (default); an entry with a URL is served by that remote server. */
export function brancherFamillesDuCompte(base: Base): void {
  const comptes = { idUtilisateur: (nom: string) => comptesMemoire().idUtilisateur(nom) };
  enregistrerFamillesEnProcessus([
    familleChart(),
    ["memory", outilsMemoire({ base, comptes })],
    ["skill", outilsSkill()],
    ["todo", outilsTodo(dependancesTodo(base, comptes))],
  ]);
}

/** In-process MCP server of the account tools, created once and closed at stop. */
export const inProcess: CoreModule = {
  name: "mcp-in-process",
  wire: {
    jobs: (ctx) => {
      if (serveurEnProcessus() !== null) return;
      creerServeurEnProcessus();
      brancherFamillesDuCompte(ctx.base);
      ctx.cycle.alArret("in-process MCP server", async () => {
        await serviceEnProcessus()?.fermer();
        oublierServeurEnProcessus();
      });
    },
  },
};
