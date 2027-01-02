// SPDX-License-Identifier: MIT
/** apps/core/src/admin/routes-view.ts — console: overview, settings awaiting a restart and recent logs. */
import { ligneUtilisateur } from "@elpis/auth";
import { errorMessage, HttpError, warnThrottled } from "@elpis/common";
import type { Dict } from "@elpis/common";
import type { Overview } from "@elpis/contracts";
import type { Base } from "@elpis/db";
import type { FastifyReply, FastifyRequest } from "fastify";

import { lireEvenementsRecents } from "./journaux";
import { sharedLogPath } from "../events/shared-log";
import type { EntreeHistorique } from "../events/systeme";
import type { Journal } from "../journal";
import { currentLanguage } from "../language";
import { routesOf } from "../routes";
import type { Famille } from "../routes";
import { requestAccountId } from "../accounts/routes";
import { intParam, numberParam, parseParams, textParam } from "@elpis/http";
import type { CoreModule } from "../core-module";
import type { CoreContext } from "../core-module";
import { lireStatutMain, restartPaths, SOURCE_REDEMARRAGE } from "../events";
import { securityLogState } from "../audit-log/state";
import { CACHE_TTL, collectOverview, defaultFacts, defaultProbes, moderatorView } from "./overview";
import type { Facts, Probes } from "./overview";

interface AdminOverviewDependencies {
  readonly base: Base;
  readonly journal: Journal;
  readonly probes: Probes;
  readonly facts: Facts;
  /** Paths of config.json read once at startup. */
  readonly cheminsRedemarrage: () => string[];
  /** Buffer of the last log lines of this process. */
  readonly journalRecent: () => readonly EntreeHistorique[];
  readonly maintenant?: () => number;
}

const adminStaff = routesOf(["admin"], "staff");

/** Comma-separated values of a parameter, `null` if it is missing or empty. */
function csvValues(v: string | undefined): string[] | null {
  if (!v) return null;
  return v
    .split(",")
    .map((x) => x.trim())
    .filter((x) => x);
}

/** Age (s) from which an overview is too old to be shown while the next one is collected. */
const STALE_LIMIT = 300;

export function createAdminOverviewFamily(deps: AdminOverviewDependencies): Famille {
  const now = deps.maintenant ?? (() => Date.now() / 1000);
  /** Overview of each language, its lines being texts: the last one known, and the round in progress. */
  const rounds = new Map<string, { known?: { at: number; data: Overview }; running?: Promise<Overview> }>();

  async function role(request: FastifyRequest): Promise<number> {
    const me = await ligneUtilisateur(deps.base, requestAccountId(request));
    return Number(me?.is_admin ?? 0);
  }

  /** The last overview known, collected again behind it once stale; a forced, first or long overdue one waits for a round of its own, never beside the one in progress. */
  function freshOverview(force: boolean): Promise<Overview> {
    const lang = currentLanguage();
    const kept = rounds.get(lang) ?? {};
    rounds.set(lang, kept);
    const age = kept.known ? now() - kept.known.at : Infinity;
    if (kept.known && !force && age < CACHE_TTL) return Promise.resolve(kept.known.data);
    const collect = async (): Promise<Overview> => {
      const data = await collectOverview(deps.probes, deps.facts, deps.journal, now);
      kept.known = { at: now(), data };
      return data;
    };
    if (!kept.running || force) {
      const running = kept.running ? kept.running.then(collect, collect) : collect();
      kept.running = running;
      const ended = (): void => {
        if (kept.running === running) delete kept.running;
      };
      running.then(ended, (e: unknown) => {
        ended();
        warnThrottled("[overview] not collected", e);
      });
    }
    return kept.known && !force && age < STALE_LIMIT ? Promise.resolve(kept.known.data) : kept.running;
  }

  async function overview(req: FastifyRequest): Promise<Overview> {
    const isAdmin = (await role(req)) === 1;
    const { refresh } = parseParams(req, { query: { refresh: intParam().default(0) } }).query;
    const view = await freshOverview(Boolean(refresh) && isAdmin);
    return isAdmin ? view : moderatorView(view);
  }

  async function restartStatus(req: FastifyRequest): Promise<Dict> {
    if ((await role(req)) !== 1) throw new HttpError(403, "Admin required");
    const [paths, pending] = await Promise.all([
      Promise.resolve(deps.cheminsRedemarrage()),
      deps.facts.pending(),
    ]);
    return { paths, pending };
  }

  async function recentLogs(req: FastifyRequest, rep: FastifyReply): Promise<Dict> {
    const { query } = parseParams(req, {
      query: {
        limit: intParam().default(500),
        services: textParam().optional(),
        levels: textParam().optional(),
        categories: textParam().optional(),
        since_ts: numberParam().optional(),
      },
    });
    const limit = Math.max(1, Math.min(query.limit, 5000));
    const services = csvValues(query.services);
    const levels = csvValues(query.levels);
    const categories = csvValues(query.categories);
    const since = query.since_ts ?? null;
    let events: unknown[];
    try {
      events = await lireEvenementsRecents(sharedLogPath(), {
        limit,
        services,
        levels,
        categories,
        sinceTs: since,
      });
    } catch (e) {
      deps.journal.warn(`[admin/logs] read_recent_events failed: ${errorMessage(e)}`);
      throw new HttpError(503, "The technical log cannot be read.");
    }
    let buffered: Dict[];
    try {
      buffered = deps.journalRecent().map((l) => ({ id: l.id, message: l.message, level: l.level }));
    } catch (e) {
      warnThrottled("[admin] recent log buffer unreadable", e);
      buffered = [];
    }
    void rep.headers({ "Cache-Control": "no-cache" });
    return {
      logs: buffered,
      events,
      available_services: ["main", "admin"],
      available_levels: ["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"],
      available_categories: ["http", "auth", "admin", "security", "system", "app"],
    };
  }

  return {
    nom: "admin-overview",
    routes: [
      adminStaff("GET", "/api/admin/overview", overview),
      adminStaff("GET", "/api/admin/restart-status", restartStatus),
      adminStaff("GET", "/api/admin/logs/recent", recentLogs),
    ],
  };
}

/** Console overview: real probes and facts, pending settings read from main. */
function adminOverview(ctx: CoreContext): AdminOverviewDependencies {
  const journal = ctx.journal.child({ domaine: "admin" });
  const { base, auth, events } = ctx;
  const now = (): number => (auth.maintenant ? auth.maintenant() : Date.now() / 1000);
  const pending = async (): Promise<string[]> =>
    events.empreinte
      ? events.empreinte.pending()
      : events.versMain
        ? ((await lireStatutMain(events.versMain))?.pending ?? [])
        : [];
  return {
    base,
    journal,
    probes: defaultProbes(base, journal),
    facts: {
      ...defaultFacts(base, now, pending),
      securityLog: async () => (await securityLogState()).alerts,
    },
    cheminsRedemarrage: () =>
      restartPaths(
        SOURCE_REDEMARRAGE.lectures,
        SOURCE_REDEMARRAGE.prefixesChauds,
        SOURCE_REDEMARRAGE.cheminsChauds,
      ),
    journalRecent: () => events.systemEvents.getRecentLogs(),
    maintenant: now,
  };
}

export const module: CoreModule = {
  name: "admin-overview",
  routes: (ctx) => createAdminOverviewFamily(adminOverview(ctx)),
};
