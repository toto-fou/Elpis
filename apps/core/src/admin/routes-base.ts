// SPDX-License-Identifier: MIT
/** apps/core/src/admin/routes-base.ts — admin page "Database": state, test, save, simulation, switch and return to SQLite. */
import { existsSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

import { errorMessage, HttpError } from "@elpis/common";
import { besideDatabase, config, configFile, DB_BACKENDS_RETIRED, dbPassword } from "@elpis/config";
import { schemaCorpsCibleBase } from "@elpis/contracts";
import type { CorpsCibleBase } from "@elpis/contracts";
import { dbInfo } from "@elpis/db";
import type { Base } from "@elpis/db";

import type { CoreModule } from "../core-module";
import type { Journal } from "../journal";
import { cibleActive, jobStatus, pendingPassword, startJob, writeDatabaseConfig } from "../ops/bascule";
import type { DependancesBascule } from "../ops/bascule";
import { knownGenerations, redemarrerMainPuisSoi } from "../ops/redemarrage";
import type { SourceGenerations } from "../ops/redemarrage";
import { checkTarget, describe, ErreurTransfert, transferer } from "../ops/transfert";
import type { Cible, CibleServeur } from "../ops/transfert";
import { routesOf } from "../routes";
import type { Famille } from "../routes";
import { requestAccountId } from "../accounts/routes";
import { parseBody } from "@elpis/http";
import type { FastifyRequest } from "fastify";

type Dict = Record<string, unknown>;

const ENV_KEYS = [
  "APP_DB_BACKEND",
  "APP_DB_HOST",
  "APP_DB_PORT",
  "APP_DB_NAME",
  "APP_DB_USER",
  "APP_DB_PASSWORD",
  "APP_DB_TLS",
];

/** The target saved without a switch (`database.pending`), else the active database, both read through the config schema; never the password. */
export function saved(env: NodeJS.ProcessEnv = process.env): Dict {
  const database = configFile().database;
  const target = database.pending;
  const pending =
    target !== null && !DB_BACKENDS_RETIRED.includes(target.backend.trim().toLowerCase()) ? target : null;
  const db = pending ?? database;
  const fichier = pending === null ? ".db_password" : ".db_password.pending";
  return {
    backend: db.backend,
    host: db.host,
    port: db.port || null,
    name: db.name,
    user: db.user,
    tls: db.tls,
    pending: pending !== null,
    password_present: Boolean(env["APP_DB_PASSWORD"]) || existsSync(besideDatabase(fichier)),
  };
}

/** The form's server target (postgres only); port absent, `null` or 0 is 5432; an empty password keeps the saved one. */
export function cibleDuFormulaire(corps: CorpsCibleBase): Cible & Dict {
  const host = corps.host.trim();
  const name = corps.name.trim();
  const user = corps.user.trim();
  if (!host || !name || !user) throw new HttpError(400, "Host, database and user required");
  const port = corps.port === undefined || corps.port === null || corps.port === 0 ? 5432 : corps.port;
  const out: CibleServeur & Dict = {
    backend: "postgres",
    host,
    port,
    name,
    user,
    tls: corps.tls ?? "off",
    timeout: 30,
    schema: null,
  };
  if (corps.password) out.password = corps.password;
  return out;
}

/** The target of a database form body (parsed by its contract schema). */
function targetOfRequest(req: FastifyRequest): Cible & Dict {
  return cibleDuFormulaire(parseBody(req, schemaCorpsCibleBase));
}

const serverOf = (c: { host?: unknown; port?: unknown; user?: unknown }) => [c.host, c.port, c.user];
const sameServer = (a: object, b: object | null): boolean =>
  b !== null && isDeepStrictEqual(serverOf(a), serverOf(b));

/** The same, to connect to: without a typed password, the one kept for this very server, else none. */
function serverOfRequest(req: FastifyRequest): Cible & Dict {
  const cible = targetOfRequest(req);
  if (!cible["password"]) {
    const kept = sameServer(cible, configFile().database.pending) ? pendingPassword() : "";
    cible["password"] = kept || (sameServer(cible, cibleActive()) ? dbPassword() : "");
  }
  return cible;
}

interface DependancesAdminBase {
  readonly base: Base;
  readonly journal: Journal;
  /** Reload of main then of this process. */
  recharger(): unknown;
  readonly env?: NodeJS.ProcessEnv;
  readonly generations?: SourceGenerations;
  readonly pauseGenerationsMs?: number;
}

export function creerFamilleAdminBase(dep: DependancesAdminBase): Famille {
  const env = (): NodeJS.ProcessEnv => dep.env ?? process.env;
  const bascule: DependancesBascule = {
    journal: dep.journal,
    recharger: () => dep.recharger(),
    ...(dep.generations === undefined ? {} : { generations: dep.generations }),
    ...(dep.pauseGenerationsMs === undefined ? {} : { pauseGenerationsMs: dep.pauseGenerationsMs }),
  };
  const route = routesOf(["admin"], "admin");
  return {
    nom: "admin-base",
    routes: [
      route("GET", "/api/admin/database", async () => {
        let info: Dict;
        try {
          info = {
            ...(await dbInfo(dep.base, {
              location: describe(cibleActive()),
              ...(dep.base.dialecte === "sqlite" ? { cheminSqlite: config.DB_PATH } : {}),
              generation: config.DB_GENERATION,
            })),
          };
        } catch (e) {
          info = { error: errorMessage(e) };
        }
        return {
          active: info,
          saved: saved(env()),
          env: ENV_KEYS.filter((k) => env()[k]),
          job: jobStatus(),
        };
      }),
      route("POST", "/api/admin/database/test", async (req) => {
        const cible = serverOfRequest(req);
        try {
          return await checkTarget(cible);
        } catch (e) {
          return { ok: false, error: errorMessage(e).slice(0, 500) };
        }
      }),
      route("POST", "/api/admin/database/save", async (req) => {
        const cible = targetOfRequest(req);
        await writeDatabaseConfig(cible, false);
        dep.journal.info(`[database] settings saved by uid=${requestAccountId(req)}`);
        return { ok: true, saved: saved(env()) };
      }),
      route("POST", "/api/admin/database/simulate", async (req) => {
        const cible = serverOfRequest(req);
        try {
          return await transferer(cibleActive(), cible, { dryRun: true, journal: dep.journal });
        } catch (e) {
          if (e instanceof ErreurTransfert) return { ok: false, error: e.message };
          return { ok: false, error: errorMessage(e).slice(0, 500) };
        }
      }),
      route("POST", "/api/admin/database/migrate", async (req) => {
        const cible = serverOfRequest(req);
        if (env()["APP_DB_BACKEND"])
          throw new HttpError(409, "Engine forced by APP_DB_BACKEND: remove the variable first");
        dep.journal.warn(
          `[database] switch ${config.DB_BACKEND} → ${String(cible["backend"])} requested by uid=${requestAccountId(req)}`,
        );
        return startJob("migrate", cible, bascule);
      }),
      route("POST", "/api/admin/database/sqlite", () => {
        if (config.DB_BACKEND === "sqlite") throw new HttpError(409, "Already on SQLite");
        if (env()["APP_DB_BACKEND"])
          throw new HttpError(409, "Engine forced by APP_DB_BACKEND: remove the variable first");
        return startJob("sqlite", { backend: "sqlite" } as Cible & Dict, bascule);
      }),
      route("GET", "/api/admin/database/job", () => jobStatus()),
    ],
  };
}

export const module: CoreModule = {
  name: "admin-database",
  routes: (ctx) => {
    const journal = ctx.journal.child({ domaine: "admin" });
    const { versMain } = ctx.events;
    const restart = {
      cycle: ctx.cycle,
      journal,
      diffuserPartout: (m: Dict) => ctx.events.diffuserPartout(m),
      ...(versMain ? { jetonMain: versMain.jeton } : {}),
    };
    return creerFamilleAdminBase({
      base: ctx.base,
      journal,
      generations: knownGenerations(versMain),
      recharger: () => redemarrerMainPuisSoi(restart, "database"),
    });
  },
};
