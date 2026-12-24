// SPDX-License-Identifier: MIT
/** apps/core/src/admin/routes-cycle.ts — redémarrage de main depuis la console, `restart-self` (canal interne) et invalidation des caches de modèles (routes/admin/lifecycle.py). */
import { getUsernameById } from "@elpis/auth";
import type { Executeur } from "@elpis/db";

import type { CycleDeVie } from "../cycle";
import type { SystemEvents } from "../events";
import type { Journal } from "../journal";
import { auditerRequete } from "../audit-log/auditer";
import { invalidateAllModelCaches } from "../llm/modeles";
import {
  activeGenerations,
  appelerRestartSelf,
  CHEMIN_GENERATIONS,
  DELAI_RECHARGEMENT_MS,
  gracefulDrainSeconds,
  messageErreurReseau,
  planifierRechargement,
  urlMainRedemarrage,
} from "../ops/redemarrage";
import type { ReponseMain, SourceGenerations } from "../ops/redemarrage";
import type { Famille } from "../routes";
import { requestAccountId } from "../accounts/routes";
import { HttpError, warnThrottled } from "@elpis/common";

interface DependancesAdminCycle {
  readonly base: Executeur;
  readonly cycle: CycleDeVie;
  readonly journal: Journal;
  readonly systemEvents: SystemEvents;
  /** Jeton interne vers main (process admin) ; absent dans main. */
  readonly jetonMain?: () => string;
  readonly fetch?: typeof fetch;
  readonly env?: Record<string, string | undefined>;
  /** Générations en cours vues par ce process (admin : celles de main) ; défaut : celles de ce process. */
  readonly generations?: SourceGenerations;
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

export function creerFamilleAdminCycle(dep: DependancesAdminCycle): Famille {
  const journal = dep.journal;
  const generations = dep.generations ?? activeGenerations;
  return {
    nom: "admin-cycle",
    routes: [
      {
        methode: "POST",
        chemin: "/api/admin/restart",
        processus: ["admin"],
        acces: "admin",
        traiter: async (req) => {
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
            active_generations: Object.hasOwn(corps, "active_generations")
              ? corps["active_generations"]
              : null,
            drain_max_s: Object.hasOwn(corps, "drain_max_s") ? corps["drain_max_s"] : null,
          };
        },
      },
      {
        methode: "POST",
        chemin: "/api/admin/internal/restart-self",
        processus: ["main", "admin"],
        acces: "interne",
        traiter: async () => {
          planifierRechargement(dep.cycle, journal, DELAI_RECHARGEMENT_MS, generations);
          let actives: number | null = null;
          try {
            actives = (await generations()) ?? 0;
          } catch (e) {
            warnThrottled("[admin/restart-self] generations unreadable", e);
          }
          return {
            ok: true,
            scheduled_in_sec: 5,
            pid: process.pid,
            method: "sighup",
            active_generations: actives,
            drain_max_s: gracefulDrainSeconds(),
          };
        },
      },
      {
        methode: "GET",
        chemin: CHEMIN_GENERATIONS,
        processus: ["main"],
        acces: "interne",
        traiter: async () => ({ active_generations: await activeGenerations() }),
      },
      {
        methode: "POST",
        chemin: "/api/admin/cache/invalidate",
        processus: ["admin"],
        acces: "admin",
        traiter: async (req) => {
          const uid = requestAccountId(req);
          let resume: Record<string, unknown>;
          try {
            resume = (dep.invaliderCaches ?? invalidateAllModelCaches)();
          } catch (e) {
            throw new HttpError(
              500,
              `Erreur invalidation cache : ${e instanceof Error ? e.message : String(e)}`,
            );
          }
          const nom = (await getUsernameById(dep.base, uid)) || `user_${uid}`;
          dep.systemEvents.broadcast({
            type: "log",
            message: `[CACHE] Invalidation globale demandée par ${nom}`,
            level: "INFO",
          });
          return { ok: true, cleared: resume };
        },
      },
    ],
  };
}
