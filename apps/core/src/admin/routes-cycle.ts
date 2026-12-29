// SPDX-License-Identifier: MIT
/** apps/core/src/admin/routes-cycle.ts — restart of main from the console and invalidation of the model caches. */
import { getUsernameById } from "@elpis/auth";
import type { Executeur } from "@elpis/db";

import type { CoreModule } from "../core-module";
import type { SystemEvents } from "../events";
import type { Journal } from "../journal";
import { auditerRequete } from "../audit-log/auditer";
import { invalidateAllModelCaches } from "../llm/modeles";
import { appelerRestartSelf, messageErreurReseau, urlMainRedemarrage } from "../ops/redemarrage";
import type { ReponseMain } from "../ops/redemarrage";
import { routesOf } from "../routes";
import type { Famille } from "../routes";
import { requestAccountId } from "../accounts/routes";
import { HttpError } from "@elpis/common";

interface DependancesAdminCycle {
  readonly base: Executeur;
  readonly journal: Journal;
  readonly systemEvents: SystemEvents;
  /** Internal token towards main. */
  readonly jetonMain?: () => string;
  readonly fetch?: typeof fetch;
  readonly env?: Record<string, string | undefined>;
  /** Pour les tests : `invalidate_all_model_caches`. */
  readonly invaliderCaches?: () => Record<string, unknown>;
}

/** `resp.json() or {}` then `.get`: a truthy JSON that is not an object throws (500). */
function corpsDeMain(texte: string): Record<string, unknown> {
  let corps: unknown;
  try {
    corps = JSON.parse(texte);
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    return {};
  }
  if (corps === null || corps === false || corps === 0 || corps === "") return {};
  if (Array.isArray(corps) && corps.length === 0) return {};
  if (typeof corps !== "object" || Array.isArray(corps))
    throw new TypeError(
      `Expected a JSON object, got ${Array.isArray(corps) ? "an array" : `a ${typeof corps}`}`,
    );
  return corps as Record<string, unknown>;
}

const adminOnly = routesOf(["admin"], "admin");

export function creerFamilleAdminCycle(dep: DependancesAdminCycle): Famille {
  const journal = dep.journal;
  return {
    nom: "admin-cycle",
    routes: [
      adminOnly("POST", "/api/admin/restart", async (req) => {
        const mainUrl = urlMainRedemarrage(dep.env);
        let r: ReponseMain;
        try {
          r = await appelerRestartSelf(mainUrl, dep.jetonMain?.() ?? "", { fetch: dep.fetch });
        } catch (e) {
          journal.warn(`[admin/restart] HTTP call to main failed: ${messageErreurReseau(e)}`);
          auditerRequete(req, "admin.restart.failed", { target: "main" });
          return { ok: false, target: "main", error: messageErreurReseau(e) };
        }
        if (r.statut !== 200) {
          journal.warn(
            `[admin/restart] main returned ${r.statut} for restart-self: ${r.texte.slice(0, 200)}`,
          );
          auditerRequete(req, "admin.restart.failed", { target: "main" });
          return { ok: false, target: "main", main_status: r.statut };
        }
        auditerRequete(req, "admin.restart", { target: "main" });
        const corps = corpsDeMain(r.texte);
        return {
          ok: true,
          target: "main",
          main_url: mainUrl,
          active_generations: Object.hasOwn(corps, "active_generations") ? corps["active_generations"] : null,
          drain_max_s: Object.hasOwn(corps, "drain_max_s") ? corps["drain_max_s"] : null,
        };
      }),
      adminOnly("POST", "/api/admin/cache/invalidate", async (req) => {
        const uid = requestAccountId(req);
        let resume: Record<string, unknown>;
        try {
          resume = (dep.invaliderCaches ?? invalidateAllModelCaches)();
        } catch (e) {
          throw new HttpError(500, `Cache invalidation error: ${e instanceof Error ? e.message : String(e)}`);
        }
        const nom = (await getUsernameById(dep.base, uid)) || `user_${uid}`;
        dep.systemEvents.broadcast({
          type: "log",
          message: `[CACHE] Global invalidation requested by ${nom}`,
          level: "INFO",
        });
        return { ok: true, cleared: resume };
      }),
    ],
  };
}

export const module: CoreModule = {
  name: "admin-cycle",
  routes: (ctx) =>
    creerFamilleAdminCycle({
      base: ctx.base,
      journal: ctx.journal.child({ domaine: "admin" }),
      systemEvents: ctx.events.systemEvents,
      ...(ctx.events.versMain ? { jetonMain: ctx.events.versMain.jeton } : {}),
    }),
};
