// SPDX-License-Identifier: MIT
/** packages/db/src/init.ts — database initialization (schema, migration registry, refusal of an outdated database), information and permissions. */
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, realpathSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

import { bestEffort, bitsInterdits, groupeDonnees, modePartage } from "@elpis/common";

import type { Base, Executeur, StatsPool } from "./base";
import { ErreurBase } from "./erreurs";
import { MigrationDifferee, MIGRATIONS_TS } from "./migration";
import type { ContexteMigration, Migration, NotesMigration, PortsMigration } from "./migration";
import { BASELINE_COVERS, createAll, hasTable, isFresh, MIGRATIONS_PYTHON, schemaIncomplet } from "./schema";

export class OutdatedDbError extends ErreurBase {
  override name = "ErreurBaseNonAJour";
}

export interface InitReport {
  neuve: boolean;
  tamponnees: number;
  appliquees: string[];
  echec: { name: string; message: string } | null;
  /** Left to a process that has the means (implementation absent here, or `MigrationDifferee`): neither applied nor stamped. */
  differees: { name: string; message: string }[];
  /** Notes of the applied migrations, for the caller to log. */
  infos: string[];
  /** Tables touched by the migrations applied here, to be compacted once by main (`compactAfterMigrations`). */
  aCompacter: string[];
  fts: boolean;
  unaccent: boolean;
  /** For the caller to log (degraded full text, columns that cannot be added). */
  avertissements: string[];
  colonnesAjoutees: string[];
  colonnesImpossibles: string[];
}

/** Registry order: earlier migrations (empty), then numbered TS migrations, unique names. */
export function migrationRegistry(ts: readonly string[] = MIGRATIONS_TS): string[] {
  const names = [...MIGRATIONS_PYTHON, ...ts];
  const last = MIGRATIONS_PYTHON[MIGRATIONS_PYTHON.length - 1] ?? "";
  let previous = last;
  for (const n of ts) {
    if (!/^\d{4}_[a-z0-9_]+$/u.test(n) || n <= previous) throw new Error(`migration TS mal numérotée : ${n}`);
    previous = n;
  }
  if (new Set(names).size !== names.length) throw new Error("nom de migration en double");
  return names;
}

async function appliedMigrations(x: Executeur): Promise<Set<string>> {
  if (!(await hasTable(x, "schema_migrations"))) return new Set();
  return new Set((await x.all<{ name: string }>("SELECT name FROM schema_migrations")).map((r) => r.name));
}

/** Old SQLite shapes of the AX tables that `upgrade_legacy_sqlite` upgrades (v1 `selector_json`, ids without `owner`); empty otherwise. */
async function legacyAx(x: Executeur): Promise<string[]> {
  if (x.dialecte !== "sqlite") return [];
  const sql = async (table: string): Promise<string> =>
    (
      await x.get<{ sql: string | null }>("SELECT sql FROM sqlite_master WHERE type='table' AND name=?", [
        table,
      ])
    )?.sql ?? "";
  const shapes: string[] = [];
  if ((await sql("ax_nodes")).includes("selector_json")) shapes.push("ax_nodes v1 (selector_json)");
  const credentials = await sql("ax_credentials");
  if (credentials && !credentials.includes("owner")) shapes.push("ax_credentials sans owner");
  return shapes;
}

async function stamp(x: Executeur, name: string): Promise<void> {
  await x.run("INSERT INTO schema_migrations(name, applied_at) VALUES(?, ?) ON CONFLICT(name) DO NOTHING", [
    name,
    Date.now() / 1000,
  ]);
}

/** `f` with `secure_delete` on the SQLite connection (old values erased from the pages, not only freed), previous setting restored; PostgreSQL: as is. */
export async function withSecureDelete<T>(x: Executeur, f: () => Promise<T>): Promise<T> {
  if (x.dialecte !== "sqlite") return f();
  const previous = Number(
    Object.values((await x.get<Record<string, unknown>>("PRAGMA secure_delete")) ?? {})[0],
  );
  await x.run("PRAGMA secure_delete = ON");
  try {
    return await f();
  } finally {
    await x.run(`PRAGMA secure_delete = ${previous === 2 ? "FAST" : previous === 1 ? "ON" : "OFF"}`);
  }
}

export interface InitDbOptions {
  /** Implementations of the registry migrations brought by this process (main); a pending migration with no implementation here is deferred. */
  readonly migrations?: readonly Migration[];
  /** Migration ports (vault, Fernet without key creation); absent: `null`. */
  readonly ports?: Partial<PortsMigration>;
  /** Called just before real work (schema to lay or complete, migration this process applies). */
  readonly annoncerTravail?: () => void;
}

/** `init_db` under the write lock: new database created at once and stamped (whole registry); existing database required up to date by the earlier migrations, else nothing is modified; `annoncerTravail` just before real work; pending TS migrations run in registry order with `secure_delete`, up to the first deferred one (implementation absent from this process, `MigrationDifferee`) or failing one; their security log goes out after commit (`apresValidation`). */
export async function initDb(base: Base, o: InitDbOptions = {}): Promise<InitReport> {
  const ctx: ContexteMigration = { coffre: o.ports?.coffre ?? null, fernet: o.ports?.fernet ?? null };
  const implementations = new Map((o.migrations ?? []).map((m) => [m.name, m]));
  for (const name of implementations.keys())
    if (!MIGRATIONS_TS.includes(name)) throw new Error(`migration hors du registre : ${name}`);
  migrationRegistry();
  return base.ecriture(async (x) => {
    const isNew = await isFresh(x);
    if (!isNew) {
      const done = await appliedMigrations(x);
      const missing = MIGRATIONS_PYTHON.filter((n) => !done.has(n));
      if (missing.length) {
        throw new OutdatedDbError(
          `base antérieure à la version Python finale (migrations absentes : ${missing.join(", ")}) : ` +
            "démarrer une fois la dernière version Python d'Elpis pour la mettre à jour, puis relancer Elpis",
        );
      }
      const ax = await legacyAx(x);
      if (ax.length) {
        throw new OutdatedDbError(
          `base antérieure à la version Python finale (tables AX de forme ancienne : ${ax.join(", ")}) : ` +
            "démarrer une fois la dernière version Python d'Elpis pour la mettre à jour, puis relancer Elpis",
        );
      }
    }
    const alreadyDone = await appliedMigrations(x);
    if (
      isNew ||
      MIGRATIONS_TS.some((n) => !alreadyDone.has(n) && implementations.has(n)) ||
      (await schemaIncomplet(x))
    )
      o.annoncerTravail?.();
    const schema = await createAll(base);
    const previous = await appliedMigrations(x);
    const covered = [...BASELINE_COVERS, ...MIGRATIONS_TS];
    if (isNew) for (const n of covered) await stamp(x, n);
    const report: InitReport = {
      neuve: isNew,
      tamponnees: isNew ? covered.filter((n) => !previous.has(n)).length : 0,
      appliquees: [],
      echec: null,
      differees: [],
      infos: [],
      aCompacter: [],
      fts: schema.fts,
      unaccent: schema.unaccent,
      avertissements: [
        ...schema.avertissements,
        ...schema.impossibles.map(
          (c) => `${c} manque et ne peut pas être ajoutée (clé, unicité ou NOT NULL sans défaut)`,
        ),
      ],
      colonnesAjoutees: schema.ajoutees,
      colonnesImpossibles: schema.impossibles,
    };
    const done = await appliedMigrations(x);
    for (const name of MIGRATIONS_TS) {
      if (done.has(name)) continue;
      const m = implementations.get(name);
      if (m === undefined) {
        report.differees.push({
          name,
          message: "laissée à main (implémentation absente de ce process)",
        });
        break;
      }
      let notes: void | NotesMigration;
      try {
        notes = await base.transaction(async (y) => {
          const n = await withSecureDelete(y, () => m.migrer(y, base, ctx));
          await stamp(y, name);
          return n;
        });
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        if (e instanceof MigrationDifferee) report.differees.push({ name, message });
        else report.echec = { name, message };
        break;
      }
      report.appliquees.push(name);
      for (const t of m.tables) if (!report.aCompacter.includes(t)) report.aCompacter.push(t);
      report.infos.push(...(notes?.infos ?? []).map((n) => `migration ${name} : ${n}`));
      report.avertissements.push(...(notes?.avertissements ?? []).map((n) => `migration ${name} : ${n}`));
    }
    return report;
  });
}

export interface DbInfo {
  backend: string;
  location: string;
  generation: number;
  version: string;
  size_bytes: number | null;
  migrations: number;
  last_migration: string | null;
  pending_migrations: string[];
  pool: StatsPool | null;
}

export interface DbInfoOptions {
  location: string;
  /** Required with SQLite: the size is that of the file and its WAL journal. */
  cheminSqlite?: string;
  generation?: number;
}

/** Readable location without password (`describe` of transfer.py). */
export function describeLocation(r: {
  backend: string;
  path?: string;
  user?: string;
  host?: string;
  port?: number;
  name?: string;
  schema?: string | null;
}): string {
  if (r.backend === "sqlite") return `sqlite:${r.path ?? ""}`;
  return `${r.backend}://${r.user ?? ""}@${r.host ?? ""}:${r.port ?? ""}/${r.name ?? ""}${r.schema ? `#${r.schema}` : ""}`;
}

/** `db_info` : moteur, version, emplacement, taille, migrations, pool. */
export async function dbInfo(base: Base, options: DbInfoOptions): Promise<DbInfo> {
  const sqlitePath = options.cheminSqlite;
  if (base.dialecte === "sqlite" && !sqlitePath) throw new Error("infoBase : cheminSqlite requis en SQLite");
  let version: string;
  try {
    version =
      base.dialecte === "sqlite"
        ? `SQLite ${(await base.get<{ v: string }>("SELECT sqlite_version() AS v"))?.v ?? "?"}`
        : (((await base.get<{ v: string }>("SELECT version() AS v"))?.v ?? "?").split(" on ")[0] ?? "?");
  } catch (e) {
    version = `? (${e instanceof Error ? e.message : String(e)})`;
  }
  let size: number | null;
  try {
    if (base.dialecte === "postgres") {
      const r = await base.get<{ n: number }>(
        "SELECT COALESCE(SUM(pg_total_relation_size(c.oid)), 0) AS n FROM pg_class c " +
          "JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = current_schema() AND c.relkind = 'r'",
      );
      size = Number(r?.n ?? 0);
    } else {
      size = [sqlitePath, sqlitePath && `${sqlitePath}-wal`]
        .filter((p): p is string => Boolean(p) && existsSync(p as string))
        .reduce((s, p) => s + statSync(p).size, 0);
    }
  } catch {
    size = null;
  }
  const done = await appliedMigrations(base);
  const last = (await hasTable(base, "schema_migrations"))
    ? ((await base.get<{ m: string | null }>("SELECT MAX(name) AS m FROM schema_migrations"))?.m ?? null)
    : null;
  const known = migrationRegistry();
  return {
    backend: base.dialecte,
    location: options.location,
    generation: options.generation ?? 0,
    version,
    size_bytes: size,
    migrations: done.size,
    last_migration: last,
    pending_migrations: known.filter((n) => !done.has(n)),
    pool: base.stats(),
  };
}

/** SQLite files before the base opens: the file and its companions in 0600 (0660 under the data group), the folder in 0700 when it is `<dataDir>/user_db` (left to the installation under the group). */
export function hardenPermissions(filePath: string, dataDir: string): string[] {
  if (filePath === ":memory:") return [];
  const fixed: string[] = [];
  const dir = dirname(filePath);
  const mode = modePartage(0o600);
  mkdirSync(dir, { recursive: true });
  if (!existsSync(filePath)) closeSync(openSync(filePath, "a", mode));
  const targets: [string, number][] = ["", "-wal", "-shm", "-journal"].map((s) => [`${filePath}${s}`, mode]);
  try {
    if (groupeDonnees() === null && realpathSync(dir) === realpathSync(join(dataDir, "user_db")))
      targets.push([dir, 0o700]);
  } catch {
    targets.length = 4;
  }
  for (const [p, wanted] of targets) {
    try {
      if (statSync(p).mode & bitsInterdits()) {
        chmodSync(p, wanted);
        fixed.push(p);
      }
    } catch {
      continue;
    }
  }
  return fixed;
}

/** Deletions whose content does not stay in the file: `secure_delete` for the time of `supprimer` (SQLite, setting restored) then truncated WAL; in PostgreSQL, `VACUUM FULL` of the `table` only; true if the file is clean (WAL truncated or table rewritten). */
export async function deleteWithoutTrace(
  base: Base,
  table: string,
  remove: (x: Executeur) => Promise<number>,
): Promise<{ supprimees: number; propre: boolean }> {
  const deleted = await base.ecriture((x) => withSecureDelete(x, () => remove(x)));
  if (deleted === 0) return { supprimees: deleted, propre: true };
  if (base.dialecte !== "sqlite") {
    await base.exec(`VACUUM FULL ${table}`);
    return { supprimees: deleted, propre: true };
  }
  const r = await base.get<Record<string, unknown>>("PRAGMA wal_checkpoint(TRUNCATE)");
  return { supprimees: deleted, propre: Number(r?.["busy"] ?? 0) === 0 };
}

/** One-off compaction after the migrations applied by main: SQLite `VACUUM` then truncated WAL, PostgreSQL `VACUUM FULL` of the touched `tables`; each lock wait is bounded by the database timeout; false if the WAL could not be truncated. */
export async function compactAfterMigrations(base: Base, tables: readonly string[]): Promise<boolean> {
  if (base.dialecte !== "sqlite") {
    for (const t of tables) {
      if (!/^[a-z_][a-z0-9_]*$/u.test(t)) throw new Error(`nom de table invalide : ${t}`);
      await base.exec(`VACUUM FULL ${t}`);
    }
    return true;
  }
  await base.exec("VACUUM");
  const r = await base.get<Record<string, unknown>>("PRAGMA wal_checkpoint(TRUNCATE)");
  return Number(r?.["busy"] ?? 0) === 0;
}

/** `wal_checkpoint`: compacts the WAL journal (SQLite only), once at startup among the processes. */
export async function walCheckpoint(base: Base): Promise<void> {
  if (base.dialecte === "sqlite")
    await bestEffort("db: WAL checkpoint", async () => base.exec("PRAGMA wal_checkpoint(TRUNCATE)"));
}
