// SPDX-License-Identifier: MIT
/** apps/core/src/admin/routes-view.ts — console: overview, settings awaiting a restart, recent logs and terminals. */
import { ligneUtilisateur } from "@elpis/auth";
import { HttpError, warnThrottled } from "@elpis/common";
import type { Dict } from "@elpis/common";
import type { Base } from "@elpis/db";
import type { FastifyReply, FastifyRequest } from "fastify";

import { lireEvenementsRecents } from "./journaux";
import { alertesPourModerateur, CACHE_TTL, collecter } from "./vue";
import type { Faits, Sondes } from "./vue";
import { sharedLogPath } from "../events/shared-log";
import type { EntreeHistorique } from "../events/systeme";
import type { Journal } from "../journal";
import { currentLanguage } from "../language";
import type { Acces, DefinitionRoute, Famille, Traitement } from "../routes";
import { requestAccountId } from "../accounts/routes";
import { intParam, numberParam, parseParams, textParam } from "@elpis/http";
import type { CoreModule } from "../core-module";
import type { CoreContext } from "../core-module";
import { lireStatutMain, restartPaths, SOURCE_REDEMARRAGE } from "../events";
import { securityLogState } from "../audit-log/state";
import { faitsParDefaut, sondesParDefaut } from "./vue";

/** Idle timeout of a terminal and maximum number of sessions per account (tool host). */
const PTY_IDLE_TIMEOUT_SEC = 1800;
const MAX_SESSIONS_PER_USER = 4;

interface AdminOverviewDependencies {
  readonly base: Base;
  readonly journal: Journal;
  readonly sondes: Sondes;
  readonly faits: Faits;
  /** Paths of config.json read once at startup. */
  readonly cheminsRedemarrage: () => string[];
  /** Buffer of the last log lines of this process. */
  readonly journalRecent: () => readonly EntreeHistorique[];
  readonly maintenant?: () => number;
}

function route(methode: "GET", chemin: string, acces: Acces, traiter: Traitement): DefinitionRoute {
  return { methode, chemin, processus: ["admin"], acces, traiter };
}

/** Comma-separated values of a parameter, `null` if it is missing or empty. */
function csvValues(v: string | undefined): string[] | null {
  if (!v) return null;
  return v
    .split(",")
    .map((x) => x.trim())
    .filter((x) => x);
}

export function createAdminOverviewFamily(deps: AdminOverviewDependencies): Famille {
  const now = deps.maintenant ?? (() => Date.now() / 1000);
  /** Last overview of each language, its lines being texts; `at`: when it ended, null while it runs. */
  const rounds = new Map<string, { at: number | null; data: Promise<Dict> }>();

  async function role(request: FastifyRequest): Promise<number> {
    const me = await ligneUtilisateur(deps.base, requestAccountId(request));
    return Number(me?.is_admin ?? 0);
  }

  /** The round of this language, shared from its start: collected again when forced, stale or failed, never beside the one in progress. */
  function freshOverview(force: boolean): Promise<Dict> {
    const lang = currentLanguage();
    const last = rounds.get(lang);
    if (last && !force && (last.at === null || now() - last.at < CACHE_TTL)) return last.data;
    const collect = (): Promise<Dict> => collecter(deps.sondes, deps.faits, deps.journal, now);
    const round = {
      at: null as number | null,
      data: last?.at === null ? last.data.then(collect, collect) : collect(),
    };
    rounds.set(lang, round);
    round.data.then(
      () => {
        round.at = now();
      },
      () => {
        if (rounds.get(lang) === round) rounds.delete(lang);
      },
    );
    return round.data;
  }

  async function overview(req: FastifyRequest): Promise<Dict> {
    const r = await role(req);
    const { refresh } = parseParams(req, { query: { refresh: intParam().default(0) } }).query;
    const data: Dict = { ...(await freshOverview(Boolean(refresh) && r === 1)) };
    data["role"] = r === 1 ? "admin" : "moderator";
    if (r !== 1) data["alerts"] = alertesPourModerateur(data["alerts"] as Dict[]);
    return data;
  }

  async function restartStatus(req: FastifyRequest): Promise<Dict> {
    if ((await role(req)) !== 1) throw new HttpError(403, "Admin required");
    const [paths, pending] = await Promise.all([
      Promise.resolve(deps.cheminsRedemarrage()),
      deps.faits.enAttente(),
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
    let events: unknown[] = [];
    try {
      events = await lireEvenementsRecents(sharedLogPath(), {
        limit,
        services,
        levels,
        categories,
        sinceTs: since,
      });
    } catch (e) {
      deps.journal.warn(
        `[admin/logs] read_recent_events failed: ${e instanceof Error ? e.message : String(e)}`,
      );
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
      filters_applied: {
        limit,
        services,
        levels,
        categories,
        since_ts: since,
      },
      available_services: ["main", "admin"],
      available_levels: ["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"],
      available_categories: ["http", "auth", "admin", "security", "system", "app"],
    };
  }

  /** Terminals of this process: the admin process hosts none (they live in main and the tool host). */
  function terminals(): Dict {
    return {
      worker_pid: process.pid,
      count: 0,
      idle_timeout_sec: PTY_IDLE_TIMEOUT_SEC,
      max_sessions_per_user: MAX_SESSIONS_PER_USER,
      sessions: [],
    };
  }

  return {
    nom: "admin-vue",
    routes: [
      route("GET", "/api/admin/overview", "staff", overview),
      route("GET", "/api/admin/restart-status", "staff", restartStatus),
      route("GET", "/api/admin/logs/recent", "staff", recentLogs),
      route("GET", "/api/admin/terminal/stats", "admin", terminals),
    ],
  };
}

/** Console overview: real probes and facts, pending settings read from main. */
function adminOverview(ctx: CoreContext): AdminOverviewDependencies {
  const journal = ctx.journal.child({ domaine: "admin" });
  const { base, auth, events } = ctx;
  const now = (): number => (auth.maintenant ? auth.maintenant() : Date.now() / 1000);
  const enAttente = async (): Promise<string[]> =>
    events.empreinte
      ? events.empreinte.pending()
      : events.versMain
        ? ((await lireStatutMain(events.versMain))?.pending ?? [])
        : [];
  return {
    base,
    journal,
    sondes: sondesParDefaut({ base, journal }),
    faits: {
      ...faitsParDefaut({ base, journal, maintenant: now, enAttente }),
      journalSecurite: async () => (await securityLogState()).alerts,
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
