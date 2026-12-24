// SPDX-License-Identifier: MIT
/** packages/db/src/startup.ts — database startup of a process (`init_db`): config settings, permissions, schema lock, schema and migrations, locked cleanup; shared by the core and the tool host. */
import { readFileSync } from "node:fs";

import { isErrno, journalDe, warnThrottled } from "@elpis/common";
import type { FabriqueJournal } from "@elpis/common";
import {
  besideDatabase,
  config,
  configFile,
  DB_BACKENDS_RETIRED,
  dbPassword,
  retiredBackendMessage,
} from "@elpis/config";
import { VerrouFichier, VerrouOccupe } from "@elpis/locks";

import type { Base } from "./base";
import { parseMaintenanceFlag } from "./maintenance-flag-schema";
import { ErreurOperation } from "./erreurs";
import { hardenPermissions, initDb } from "./init";
import type { InitReport } from "./init";
import type { Migration, PortsMigration } from "./migration";
import { ouvrirBase } from "./ouvrir";
import type { ReglagesBase } from "./ouvrir";

/** Migrations included, laying the schema can take long: the heartbeat keeps the staleness short (`_SCHEMA_PEREMPTION_S`). */
const SCHEMA_STALE_MS = 120_000;

/** Connection settings; a removed engine (MariaDB/MySQL) stops startup with the message of `db()`. */
export function dbSettings(): ReglagesBase {
  if (DB_BACKENDS_RETIRED.includes(config.DB_BACKEND))
    throw new Error(retiredBackendMessage(config.DB_BACKEND));
  if (config.DB_BACKEND === "sqlite") return { backend: "sqlite", path: config.DB_PATH };
  if (config.DB_BACKEND !== "postgres")
    throw new Error(`moteur serveur inconnu : ${JSON.stringify(config.DB_BACKEND)}`);
  return {
    backend: "postgres",
    host: config.DB_HOST,
    port: config.DB_PORT,
    name: config.DB_NAME,
    user: config.DB_USER,
    password: dbPassword(),
    tls: config.DB_TLS,
    timeout: config.DB_TIMEOUT,
    poolMax: config.DB_POOL_MAX,
  };
}

/** Published generation: `database.generation` of config.json, or the switchover flag's generation when the flag is published. */
export function publishedGeneration(): number {
  const fromConfig = configFile().database.generation;
  let fromFlag = 0;
  try {
    const flag = parseMaintenanceFlag(
      JSON.parse(readFileSync(besideDatabase(".db_maintenance"), "utf-8")) as unknown,
    );
    if (flag.published) fromFlag = flag.generation;
  } catch (e) {
    if (isErrno(e, "ENOENT")) return fromConfig;
    if (!(e instanceof SyntaxError) && !(e instanceof Error && "code" in e)) throw e;
    warnThrottled("db: switchover flag unreadable, using config.json generation", e);
    return fromConfig;
  }
  return Math.max(fromConfig, fromFlag);
}

/** `_generation_guard` (every process, tool host included): reread at most once a second; database switched → every borrow refused until restart. */
export function createGenerationGuard(
  o: { maintenant?: () => number; journal?: FabriqueJournal } = {},
): () => void {
  const now = o.maintenant ?? (() => performance.now());
  let checkedAt = Number.NEGATIVE_INFINITY;
  let stale = false;
  const refusal = () => new ErreurOperation("base de données basculée : ce processus doit être rechargé");
  return () => {
    if (stale) throw refusal();
    const t = now();
    if (t - checkedAt < 1_000) return;
    checkedAt = t;
    const published = publishedGeneration();
    if (published > config.DB_GENERATION) {
      stale = true;
      (o.journal ?? journalDe)("db").error(
        `base basculée (génération ${published} > ${config.DB_GENERATION}) : emprunts refusés jusqu'au rechargement de ce processus.`,
      );
      throw refusal();
    }
  };
}

function databaseLock(name: string, timeoutMs: number | null): VerrouFichier {
  return new VerrouFichier(besideDatabase(name), {
    delaiMs: timeoutMs,
    peremptionMs: SCHEMA_STALE_MS,
    battement: true,
  });
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** `_schema_lock`: a single process lays the schema (`.init_db.lock`, no time limit); lock unavailable → without lock. */
export async function takeSchemaLock(logFactory: FabriqueJournal = journalDe): Promise<VerrouFichier | null> {
  const lock = databaseLock(".init_db.lock", null);
  try {
    await lock.acquerir();
    return lock;
  } catch (e) {
    if (typeof (e as { code?: unknown }).code !== "string") throw e;
    logFactory("init_db").warn(`verrou de schéma indisponible : ${message(e)}`);
    return null;
  }
}

/** `_run_startup_cleanup`: `cleanup` run by a single process (`.startup_cleanup.lock`, zero wait); already taken → skipped (false). */
export async function cleanUpUnderLock(
  b: Base,
  cleanup: (b: Base) => Promise<void>,
  logFactory: FabriqueJournal = journalDe,
): Promise<boolean> {
  const lock = databaseLock(".startup_cleanup.lock", 0);
  try {
    try {
      await lock.acquerir();
    } catch (e) {
      if (e instanceof VerrouOccupe) return false;
      throw e;
    }
    try {
      await cleanup(b);
    } finally {
      await lock.rendre();
    }
  } catch (e) {
    logFactory("startup").warn(
      `_run_startup_cleanup: verrou inaccessible (${message(e)}), nettoyage exécuté quand même en fallback.`,
    );
    await cleanup(b);
  }
  return true;
}

export interface StartupOptions {
  /** Guard of each borrow (`_generation_guard` of the core). */
  readonly garde?: () => void;
  /** After the schema, before handing over the database (startup cleanup); an error closes the database. */
  readonly apres?: (b: Base) => Promise<unknown>;
  readonly journal?: FabriqueJournal;
  /** Implementations of the registry migrations this process applies (main), with their ports; elsewhere, a pending migration is left to main. */
  readonly migrations?: readonly Migration[];
  readonly ports?: Partial<PortsMigration>;
}

/** `init_db`: permissions of the SQLite files, schema and migrations under lock (report logged), then `apres`. */
export async function startDb(o: StartupOptions = {}): Promise<{ base: Base; rapport: InitReport }> {
  const logFactory = o.journal ?? journalDe;
  const log = logFactory("db");
  const settings = dbSettings();
  if (settings.backend === "sqlite") {
    for (const fixed of hardenPermissions(settings.path, config.DATA_DIR))
      log.info(`droits resserrés : ${fixed}`);
  }
  const opened = ouvrirBase(settings, o.garde ? { garde: o.garde } : {});
  try {
    const lock = await takeSchemaLock(logFactory);
    let report: InitReport;
    try {
      report = await initDb(opened, { migrations: o.migrations ?? [], ports: o.ports ?? {} });
    } finally {
      await lock?.rendre();
    }
    for (const info of report.infos) log.info(info);
    for (const warning of report.avertissements) log.warn(warning);
    if (report.appliquees.length) log.info(`migrations appliquées : ${report.appliquees.join(", ")}`);
    for (const d of report.differees) log.info(`migration ${d.name} différée : ${d.message}`);
    if (report.echec) log.error(`migration ${report.echec.name} en échec : ${report.echec.message}`);
    await o.apres?.(opened);
    return { base: opened, rapport: report };
  } catch (e) {
    await opened.fermer();
    throw e;
  }
}
