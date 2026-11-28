// SPDX-License-Identifier: MIT
/** apps/core/src/admin/routes-base.ts — page admin « Base de données » : état, test, enregistrement, simulation, bascule et retour à SQLite (routes/admin/database.py). */
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

import { estDict, HttpError } from "@elpis/common";
import {
  config,
  configFile,
  configView,
  parseConfigFile,
  DB_BACKENDS_RETIRED,
  dbPassword,
} from "@elpis/config";
import { schemaCorpsCibleBase } from "@elpis/contracts";
import type { CorpsCibleBase } from "@elpis/contracts";
import { infoBase } from "@elpis/db";
import type { Base } from "@elpis/db";

import type { Journal } from "../journal";
import { cibleActive, jobStatus, pendingPassword, startJob, writeDatabaseConfig } from "../ops/bascule";
import type { DependancesBascule } from "../ops/bascule";
import type { SourceGenerations } from "../ops/redemarrage";
import { checkTarget, describe, ErreurTransfert, transferer } from "../ops/transfert";
import type { Cible, CibleServeur } from "../ops/transfert";
import type { DefinitionRoute, Famille, Traitement } from "../routes";
import { utilisateur } from "../accounts/routes";
import { parseBody } from "@elpis/http";
import type { FastifyRequest } from "fastify";

type Dict = Record<string, unknown>;

export const ENV_KEYS = [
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
  const stored = configView()["database"];
  const rawPending = estDict(stored) && Object.hasOwn(stored, "pending") ? stored["pending"] : undefined;
  let pending =
    estDict(rawPending) && Object.keys(rawPending).length > 0
      ? parseConfigFile({ database: rawPending }).file.database
      : null;
  if (pending !== null && DB_BACKENDS_RETIRED.includes(pending.backend.trim().toLowerCase())) pending = null;
  const db = pending ?? configFile().database;
  const fichier = pending === null ? ".db_password" : ".db_password.pending";
  return {
    backend: db.backend,
    host: db.host,
    port: db.port || null,
    name: db.name,
    user: db.user,
    tls: db.tls,
    pending: pending !== null,
    password_present: Boolean(env["APP_DB_PASSWORD"]) || existsSync(join(dirname(config.DB_PATH), fichier)),
  };
}

/** `_target` : formulaire → cible serveur (postgres seul) ; port absent, `null` ou 0 : 5432 ; mot de passe vide : celui déjà enregistré. */
export function cibleDuFormulaire(corps: CorpsCibleBase): Cible & Dict {
  const host = corps.host.trim();
  const name = corps.name.trim();
  const user = corps.user.trim();
  if (!host || !name || !user) throw new HttpError(400, "Hôte, base et utilisateur requis");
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
function cibleDeLaRequete(req: FastifyRequest): Cible & Dict {
  return cibleDuFormulaire(parseBody(req, schemaCorpsCibleBase));
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export interface DependancesAdminBase {
  readonly base: Base;
  readonly journal: Journal;
  /** `_reloader` : rechargement de main puis de ce process. */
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
  const route = (methode: "GET" | "POST", chemin: string, traiter: Traitement): DefinitionRoute => ({
    methode,
    chemin,
    processus: ["admin"],
    acces: "admin",
    traiter,
  });
  return {
    nom: "admin-base",
    routes: [
      route("GET", "/api/admin/database", async () => {
        let info: Dict;
        try {
          info = {
            ...(await infoBase(dep.base, {
              location: describe(cibleActive()),
              ...(dep.base.dialecte === "sqlite" ? { cheminSqlite: config.DB_PATH } : {}),
              generation: config.DB_GENERATION,
            })),
          };
        } catch (e) {
          info = { error: message(e) };
        }
        return {
          active: info,
          saved: saved(env()),
          env: ENV_KEYS.filter((k) => env()[k]),
          job: jobStatus(),
        };
      }),
      route("POST", "/api/admin/database/test", async (req) => {
        const cible = cibleDeLaRequete(req);
        try {
          return await checkTarget(cible);
        } catch (e) {
          return { ok: false, error: message(e).slice(0, 500) };
        }
      }),
      route("POST", "/api/admin/database/save", async (req) => {
        const cible = cibleDeLaRequete(req);
        await writeDatabaseConfig(cible, false);
        dep.journal.info(`[database] réglages enregistrés par uid=${utilisateur(req)}`);
        return { ok: true, saved: saved(env()) };
      }),
      route("POST", "/api/admin/database/simulate", async (req) => {
        const cible = cibleDeLaRequete(req);
        try {
          return await transferer(cibleActive(), cible, { dryRun: true, journal: dep.journal });
        } catch (e) {
          if (e instanceof ErreurTransfert) return { ok: false, error: e.message };
          return { ok: false, error: message(e).slice(0, 500) };
        }
      }),
      route("POST", "/api/admin/database/migrate", async (req) => {
        const cible = cibleDeLaRequete(req);
        if (!cible["password"]) {
          const pw = pendingPassword() || dbPassword();
          if (pw) cible["password"] = pw;
        }
        if (env()["APP_DB_BACKEND"])
          throw new HttpError(409, "Moteur imposé par APP_DB_BACKEND : retirer la variable d'abord");
        dep.journal.warn(
          `[database] bascule ${config.DB_BACKEND} → ${String(cible["backend"])} demandée par uid=${utilisateur(req)}`,
        );
        return startJob("migrate", cible, bascule);
      }),
      route("POST", "/api/admin/database/sqlite", () => {
        if (config.DB_BACKEND === "sqlite") throw new HttpError(409, "Déjà sur SQLite");
        if (env()["APP_DB_BACKEND"])
          throw new HttpError(409, "Moteur imposé par APP_DB_BACKEND : retirer la variable d'abord");
        return startJob("sqlite", { backend: "sqlite" } as Cible & Dict, bascule);
      }),
      route("GET", "/api/admin/database/job", () => jobStatus()),
    ],
  };
}
