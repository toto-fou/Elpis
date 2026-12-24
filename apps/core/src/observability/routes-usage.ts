// SPDX-License-Identifier: MIT
/** apps/core/src/observability/routes-usage.ts — `GET /api/usage/me` : usage du compte connecté seul, fenêtre ramenée à 1, 7, 30 ou 90 jours (shared_infra/observability/routes_usage.py). */
import type { Base } from "@elpis/db";

import { fenetreJours, usageDuCompte } from "./usage-compte";
import type { Famille } from "../routes";
import { requestAccountId } from "../accounts/routes";
import { parseParams, textParam } from "@elpis/http";
import type { CoreModule } from "../core-module";

interface DependancesUsage {
  readonly base: Base;
}

export function creerFamilleUsage(dep: DependancesUsage): Famille {
  return {
    nom: "usage",
    routes: [
      {
        methode: "GET",
        chemin: "/api/usage/me",
        processus: ["main"],
        acces: "session",
        traiter: async (req, rep) => {
          const uid = requestAccountId(req);
          const { query } = parseParams(req, { query: { days: textParam().default("30") } });
          const corps = await usageDuCompte(dep.base, uid, fenetreJours(query.days));
          void rep.header("cache-control", "no-cache");
          return corps;
        },
      },
    ],
  };
}

export const module: CoreModule = {
  name: "usage",
  routes: (ctx) => creerFamilleUsage({ base: ctx.base }),
};
