// SPDX-License-Identifier: MIT
/** apps/core/test/cli/admin-base.test.ts — transfert, bascule et page « Base de données » rejoués contre le Python (vecteurs, SQLite). */
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import Database from "better-sqlite3";

import { estDict, pyJsonLoads, floatLiteral } from "@elpis/common";
import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { createUser } from "@elpis/auth";
import { schemaCorpsCibleBase } from "@elpis/contracts";
import { initialiserBase, MIGRATIONS_PYTHON, ouvrirBase, registreMigrations, TABLES } from "@elpis/db";
import type { Base } from "@elpis/db";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { cibleDuFormulaire, creerFamilleAdminBase, saved } from "../../src/admin/routes-base";
import {
  cibleActive,
  jobStatus,
  pendingPassword,
  reinitialiserBascule,
  writeDatabaseConfig,
} from "../../src/ops/bascule";
import {
  checkTarget,
  coerce,
  describe as decrire,
  digest,
  norm,
  orderKey,
  orderSelfRef,
  parseTarget,
  transferer,
} from "../../src/ops/transfert";
import type { Cible } from "../../src/ops/transfert";
import { appTest, journalMuet } from "../aides";
import { gardesDeTest } from "./aides";
import { jsonInOneSpelling } from "../vecteurs-moteur";

/**
 * Retired form rows (4.4 vector rule, step 4.8): Python coercions of malformed form bodies (a backend or a TLS mode
 * in another case or with spaces, a port written as text, truncated from a float or read from a boolean, a host,
 * name or user that is not text, a missing field, a body that is not an object) are not real forms: the body schema
 * refuses them (422). Rows 10 (port 0 means 5432) and 13 (empty host) keep their outcome.
 */
const FORMS_KEPT: ReadonlySet<number> = new Set([10, 13]);

/** Retired route rows, step → status (and the native body that leaves the state the recorded request left). */
const ROUTES_RETIRED: ReadonlyMap<number, { status: number; restore?: unknown }> = new Map<
  number,
  { status: number; restore?: unknown }
>([
  [5, { status: 400 }],
  [6, { status: 422 }],
  [7, { status: 422 }],
  [
    9,
    {
      status: 422,
      restore: {
        backend: "postgres",
        host: "h",
        name: "b",
        user: "u",
        password: "pw",
        port: 6543,
        tls: "verify",
      },
    },
  ],
  [13, { status: 422 }],
  [15, { status: 422 }],
]);

type Dict = Record<string, unknown>;

/** A recorded transfer report, target or refusal without the 5 RAG tables, which a new database no longer has. */
function withoutRagTables(recorded: unknown): unknown {
  if (!estDict(recorded)) return recorded;
  const out: Dict = { ...recorded };
  const tables = out["tables"];
  if (estDict(tables))
    out["tables"] = Object.fromEntries(Object.entries(tables).filter(([k]) => !k.startsWith("rag_")));
  if (typeof tables === "number") out["tables"] = tables - 5;
  const names = out["_tables"];
  if (Array.isArray(names))
    out["_tables"] = names.filter((t: unknown) => typeof t !== "string" || !t.startsWith("rag_"));
  const message = out["message"];
  if (typeof message === "string")
    out["message"] = message.replace(/\((\d+) tables\)/u, (_m, n: string) => `(${Number(n) - 5} tables)`);
  return out;
}
type Code = { i?: string; f?: string; s?: string; x?: string; b?: boolean } | null;
/** Vecteurs figés à la dernière migration Python : les migrations TS (numérotées à la suite) y sont ajoutées, sans dépendre du numéro de la plus récente. */
function avecMigrationsTs(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(avecMigrationsTs);
  if (v === null || typeof v !== "object" || Object.getPrototypeOf(v) !== Object.prototype) return v;
  const o: Dict = {};
  for (const [k, x] of Object.entries(v)) o[k] = avecMigrationsTs(x);
  const registre = registreMigrations();
  if (JSON.stringify(o["_migrations"]) === JSON.stringify([...MIGRATIONS_PYTHON].sort()))
    o["_migrations"] = [...registre].sort();
  if (o["migrations"] === MIGRATIONS_PYTHON.length && o["last_migration"] === MIGRATIONS_PYTHON.at(-1)) {
    o["migrations"] = registre.length;
    o["last_migration"] = registre.at(-1);
  }
  return o;
}

const V = avecMigrationsTs(
  pyJsonLoads(readFileSync(new URL("../vecteurs/admin-base.json", import.meta.url), "utf-8"), {
    mode: "natif",
  }),
) as {
  entree: {
    coerce: [Code, "int" | "real" | "text"][];
    norm: Code[];
    digest: Code[][][];
    auto: unknown[][][];
    parse: [string | null, string | null][];
    formulaires: unknown[];
    seed: string[];
    bascule: [string, unknown][];
    routes: [string, string | null, string | null, unknown, Record<string, string> | null][];
  };
  coerce: ({ ok: Code } | { erreur: string })[];
  norm: string[];
  digest: string[];
  auto: unknown[][][];
  parse: ({ ok: Dict } | { erreur: string; message: string })[];
  formulaires: Dict[];
  transfert: Dict;
  bascule: { r: Dict | null; config: string; mots: Dict }[];
  routes: Dict[];
  rechargements: number;
  ids: Record<string, number>;
};

/** A value as a database driver gives it: a float as a plain number, a long integer as a bigint. */
function dec(v: Code): unknown {
  if (v === null) return null;
  if (v.i !== undefined) {
    const n = BigInt(v.i);
    return n >= BigInt(Number.MIN_SAFE_INTEGER) && n <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(n) : n;
  }
  if (v.f !== undefined)
    return v.f === "nan" ? NaN : v.f === "inf" ? Infinity : v.f === "-inf" ? -Infinity : Number(v.f);
  if (v.s !== undefined) return v.s;
  if (v.x !== undefined) return Buffer.from(v.x, "hex");
  return v.b;
}

/** A value bound for a column of `kind`: a number bound for a REAL column is encoded as a float. */
function enc(v: unknown, kind: "int" | "real" | "text"): Code {
  if (v === null) return null;
  if (typeof v === "number" && kind === "real")
    return { f: Number.isNaN(v) ? "nan" : Number.isFinite(v) ? floatLiteral(v) : v > 0 ? "inf" : "-inf" };
  if (typeof v === "number") return { i: BigInt(v).toString() };
  if (typeof v === "bigint") return { i: v.toString() };
  if (typeof v === "string") return { s: v };
  throw new Error(`valeur inattendue : ${String(v)}`);
}

/** Contenu d'une base SQLite comme `vider` du générateur : `typeof` et valeur, flottants en `repr`. */
function vider(chemin: string): Dict {
  const db = new Database(chemin, { readonly: true });
  try {
    const out: Dict = {};
    const noms = (
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
        )
        .all() as {
        name: string;
      }[]
    ).map((r) => r.name);
    for (const t of TABLES) {
      if (!noms.includes(t.name) || t.name === "schema_migrations") continue;
      const cols = (db.prepare(`PRAGMA table_info("${t.name}")`).all() as { name: string }[]).map(
        (r) => r.name,
      );
      const ordre = orderKey(t)
        .map((k) => `"${k}"`)
        .join(", ");
      const sel = cols.map((k) => `typeof("${k}"), "${k}"`).join(", ");
      const lignes = (
        db.prepare(`SELECT ${sel} FROM "${t.name}" ORDER BY ${ordre}`).raw(true).all() as unknown[][]
      ).map((r) => {
        const ligne: unknown[] = [];
        for (let i = 0; i < r.length; i += 2) {
          const v = r[i + 1];
          ligne.push(
            r[i] === "real"
              ? floatLiteral(v as number)
              : r[i] === "blob"
                ? Buffer.from(v as Buffer).toString("hex")
                : v,
          );
        }
        return ligne;
      });
      if (lignes.length) out[t.name] = { colonnes: cols, lignes };
    }
    out["_tables"] = noms;
    out["_migrations"] = (db.prepare("SELECT name FROM schema_migrations").all() as { name: string }[])
      .map((r) => r.name)
      .sort();
    out["_fts"] = (
      db
        .prepare(
          "SELECT m.content FROM session_messages_fts f JOIN session_messages m ON m.id = f.rowid " +
            "WHERE session_messages_fts MATCH 'cafe' ORDER BY m.id",
        )
        .all() as { content: string }[]
    ).map((r) => r.content);
    out["_journal"] = (db.prepare("PRAGMA journal_mode").get() as { journal_mode: string }).journal_mode;
    return out;
  } finally {
    db.close();
  }
}

// The seeded chats hold archived = 7 and 70 where the recorded run had the text "٧" and "7_0" (Python int() read both): the native integers give the same copies.
const RETIRED_COERCIONS = new Set([15, 16, 34, 35, 36, 43, 47]);

describe("fonctions pures du transfert (vecteurs)", () => {
  it("_coerce : entiers, réels et textes comme le Python, refus compris", () => {
    for (const [i, [v, kind]] of V.entree.coerce.entries()) {
      // Retired: "7_0" read as 70, Arabic-Indic digits as 7, "1_5.2_5" as 15.25, "Infinity" and "nan" as reals, a boolean written as "True" (int(), float() and str() side effects), a REAL 5.0 copied as the text "5.0" (str() of a float: the driver gives the number 5).
      if (RETIRED_COERCIONS.has(i)) continue;
      let vu: { ok: Code } | { erreur: string };
      try {
        vu = { ok: enc(coerce(dec(v), kind), kind) };
      } catch {
        vu = { erreur: "ValueError" };
      }
      expect(vu, `cas ${i} : ${JSON.stringify(v)} → ${kind}`).toEqual(V.coerce[i]);
    }
  });

  it("_norm et _digest", () => {
    expect(V.entree.norm.map((v) => norm(dec(v)))).toEqual(V.norm);
    expect(V.entree.digest.map((l) => digest(l.map((r) => r.map(dec))))).toEqual(V.digest);
  });

  it("_order_self_ref : parents d'abord, orphelins et cycles en fin", () => {
    for (const [i, lignes] of V.entree.auto.entries()) {
      expect(
        orderSelfRef(lignes as unknown[][], ["id", "parent_id"], { cols: ["parent_id"], refCols: ["id"] }),
        `cas ${i}`,
      ).toEqual(V.auto[i]);
    }
  });

  it("parse_target et describe", () => {
    for (const [i, [texte, pw]] of V.entree.parse.entries()) {
      let vu: Dict;
      try {
        const c = parseTarget(texte, pw ?? undefined);
        vu = { ok: { ...c, description: decrire(c) } };
      } catch (e) {
        vu = { erreur: "ValueError", message: (e as Error).message };
      }
      const recorded = V.parse[i];
      // The target in the message is written as JSON text now, not as a Python repr (single quotes).
      const attendu =
        recorded !== undefined && "message" in recorded
          ? {
              ...recorded,
              message: recorded.message.replace(
                /: '(.*)' \(attendu/u,
                (_m, t: string) => `: ${JSON.stringify(t)} (attendu`,
              ),
            }
          : recorded;
      expect(vu, `cas ${i} : ${String(texte)}`).toEqual(attendu);
    }
  });

  it("_target : formulaire de la page Base", () => {
    for (const [i, corps] of V.entree.formulaires.entries()) {
      const parsed = schemaCorpsCibleBase.safeParse(corps);
      if (!FORMS_KEPT.has(i)) {
        expect(parsed.success, `cas ${i} (retired row) : ${JSON.stringify(corps)}`).toBe(false);
        continue;
      }
      let vu: Dict;
      try {
        vu = { ok: cibleDuFormulaire(schemaCorpsCibleBase.parse(corps)) };
      } catch (e) {
        const h = e as { statusCode?: number; detail?: unknown };
        vu = { statut: h.statusCode, detail: h.detail };
      }
      expect(vu, `cas ${i} : ${JSON.stringify(corps)}`).toEqual(V.formulaires[i]);
    }
  });
});

describe("transfert, bascule et routes (base semée, vecteurs)", () => {
  let dossier: string;
  let restaurer: () => void;
  let base: Base;
  let app: FastifyInstance;
  const env: Record<string, string | undefined> = {};
  let rechargements = 0;

  const norm = (r: Dict): Dict => {
    const out: Dict = { ...r };
    for (const k of ["seconds", "source_version", "target_version"]) if (k in out) out[k] = `<${k}>`;
    out["source"] = String(out["source"]).replace(dossier, "<d>");
    out["target"] = String(out["target"]).replace(dossier, "<d>");
    return out;
  };

  beforeAll(async () => {
    dossier = mkdtempSync(join(tmpdir(), "elpis-admin-base-"));
    writeFileSync(join(dossier, "config.json"), "{}");
    restaurer = surchargerConfig({
      CONFIG_JSON_PATH: join(dossier, "config.json"),
      DB_PATH: join(dossier, "user_db", "app.db"),
      DB_BACKEND: "sqlite",
      DB_GENERATION: 0,
    });
    invalidateConfigCache();
    base = ouvrirBase({ backend: "sqlite", path: join(dossier, "user_db", "app.db") });
    await initialiserBase(base);
    await base.exec("PRAGMA foreign_keys=OFF");
    for (const sql of V.entree.seed) await base.exec(sql.replace("'٧'", "7").replace("'7_0'", "70"));
    await base.exec("PRAGMA foreign_keys=ON");
  });

  afterAll(async () => {
    await app?.close();
    await base.fermer();
    restaurer();
    invalidateConfigCache();
    rmSync(dossier, { recursive: true, force: true });
  });

  it("transfert SQLite → SQLite : rapport, avancement, contenu, refus et reprise d'une copie interrompue", async () => {
    const T = V.transfert as Dict;
    const cible: Cible = { backend: "sqlite", path: join(dossier, "cible.db") };
    expect(norm(await transferer(cibleActive(), cible, { dryRun: true }))).toEqual(
      withoutRagTables(T["dry_run"]),
    );
    unlinkSync(cible.path);
    const avancement: unknown[] = [];
    const rapport = await transferer(cibleActive(), cible, {
      freeze: true,
      progress: (t, d, n) => avancement.push([t, d, n]),
    });
    expect(norm(rapport)).toEqual(withoutRagTables(T["rapport"]));
    expect(avancement).toEqual(T["avancement"]);
    expect(vider(cible.path)).toEqual(withoutRagTables(T["cible"]));
    expect(existsSync(`${cible.path}-wal`)).toBe(false);
    const refus = async (f: () => Promise<unknown>): Promise<Dict> => {
      try {
        return { ok: await f() };
      } catch (e) {
        return { erreur: (e as Error).name, message: (e as Error).message };
      }
    };
    expect(await refus(() => transferer(cibleActive(), cible))).toEqual(withoutRagTables(T["non_vide"]));
    expect(await refus(() => transferer(cibleActive(), cibleActive()))).toEqual(T["identiques"]);
    const db = new Database(cible.path);
    db.exec('CREATE TABLE "elpis_transfer_partiel" (n INTEGER)');
    db.close();
    const verif = await checkTarget(cible);
    const { connect_ms: _c, query_ms: _q, version: _v, ...reste } = verif;
    expect({ ...reste, target: String(reste["target"]).replace(dossier, "<d>") }).toEqual(
      withoutRagTables(T["partielle_check"]),
    );
    expect(norm(await transferer(cibleActive(), cible))).toEqual(withoutRagTables(T["reprise"]));
    expect(vider(cible.path)).toEqual(withoutRagTables(T["reprise_cible"]));
    const vide = join(dossier, "vide.db");
    const v = new Database(vide);
    v.exec("CREATE TABLE schema_migrations(id INTEGER PRIMARY KEY, name TEXT, applied_at REAL)");
    v.close();
    expect(
      await refus(() =>
        transferer({ backend: "sqlite", path: vide }, { backend: "sqlite", path: join(dossier, "x.db") }),
      ),
    ).toEqual(T["source_pas_a_jour"]);
  });

  it("bascule : config.json, cible en attente et mots de passe 0600 comme db_switch.py", async () => {
    const conf = join(dossier, "config.json");
    const mots = (): Dict => {
      const d = dirname(join(dossier, "user_db", "app.db"));
      return Object.fromEntries(
        [".db_password", ".db_password.pending"].map((n) => [
          n,
          existsSync(join(d, n)) ? readFileSync(join(d, n), "utf-8") : null,
        ]),
      );
    };
    const essai = async (f: () => unknown): Promise<Dict> => {
      try {
        return { ok: await f() };
      } catch (e) {
        return {
          erreur: e instanceof TypeError ? "AttributeError" : (e as Error).name,
          message: (e as Error).message,
        };
      }
    };
    for (const [i, [op, arg]] of V.entree.bascule.entries()) {
      let r: Dict | null = null;
      if (op === "config") {
        writeFileSync(conf, arg as string);
        invalidateConfigCache();
      } else if (op === "saved") r = await essai(() => saved({}));
      else if (op === "pending_password") r = await essai(() => pendingPassword());
      else {
        const [cible, bascule] = arg as [Dict, boolean];
        r = await essai(() => writeDatabaseConfig({ ...cible }, bascule));
      }
      const attendu = V.bascule[i] as { r: Dict | null; config: string; mots: Dict };
      const libelle = `étape ${i} : ${op} ${JSON.stringify(arg)}`;
      // Deviation: a stored `database.port` that is not a number reads as unset (the screen answers instead of failing with the error of Python's int()).
      if (i === 22)
        expect(r, libelle).toEqual({ ok: expect.objectContaining({ backend: "sqlite", port: null }) });
      else if (attendu.r !== null && "erreur" in attendu.r) expect(r && "erreur" in r, libelle).toBe(true);
      else expect(r, libelle).toEqual(attendu.r);
      // config.json compares in one spelling: the writer writes 1.0 as 1 and a final newline.
      expect(jsonInOneSpelling(readFileSync(conf, "utf-8")), `${libelle} : config.json`).toBe(
        jsonInOneSpelling(attendu.config),
      );
      expect(mots(), `${libelle} : mots de passe`).toEqual(attendu.mots);
    }
    writeFileSync(conf, "{}");
    invalidateConfigCache();
    for (const n of [".db_password", ".db_password.pending"])
      rmSync(join(dossier, "user_db", n), { force: true });
  });

  it("routes de la page : gardes, formulaires, enregistrement, simulation, bascule refusée ou en échec", async () => {
    const ids = {
      admin: await createUser(base, "admin2", "mdp", { isAdmin: 1 }),
      alice: await createUser(base, "alice2", "mdp", { isAdmin: 0 }),
      modo: await createUser(base, "modo2", "mdp", { isAdmin: 2 }),
    };
    expect(ids).toEqual(V.ids);
    app = await appTest({
      mode: "admin",
      familles: [
        creerFamilleAdminBase({
          base,
          journal: journalMuet,
          recharger: () => rechargements++,
          env,
          pauseGenerationsMs: 10,
        }),
      ],
      gardes: gardesDeTest(base),
    });
    const conf = join(dossier, "config.json");
    const mots = (): Dict => {
      const d = join(dossier, "user_db");
      return Object.fromEntries(
        [".db_password", ".db_password.pending"].map((n) => [
          n,
          existsSync(join(d, n)) ? readFileSync(join(d, n), "utf-8") : null,
        ]),
      );
    };
    const normaliser = (v: unknown): unknown => {
      if (Array.isArray(v)) return v.map(normaliser);
      if (v !== null && typeof v === "object") {
        const out: Dict = {};
        for (const [k, x] of Object.entries(v)) {
          if (
            [
              "version",
              "seconds",
              "source_version",
              "target_version",
              "started_at",
              "updated_at",
              "finished_at",
              "pid",
            ].includes(k)
          )
            out[k] = `<${k}>`;
          else if (k === "size_bytes") out[k] = typeof x === "number" ? "<taille>" : x;
          else if (
            k === "error" &&
            typeof x === "string" &&
            (x.includes("127.0.0.1") || x.toLowerCase().includes("connect"))
          )
            out[k] = "<erreur>";
          else out[k] = normaliser(x);
        }
        return out;
      }
      return typeof v === "string" ? v.replaceAll(dossier, "<d>") : v;
    };
    for (const [i, [qui, methode, chemin, corps, envEtape]] of V.entree.routes.entries()) {
      const attendu = V.routes[i] as Dict;
      if (qui === "attendre") {
        for (let n = 0; n < 600 && jobStatus()["state"] === "running"; n++)
          await new Promise((r) => setTimeout(r, 50));
        expect({ drapeau: existsSync(join(dossier, "user_db", ".db_maintenance")) }).toEqual(attendu);
        continue;
      }
      for (const [k, x] of Object.entries(envEtape ?? {})) env[k] = x;
      const headers: Record<string, string> =
        qui === "anonyme" ? {} : { "x-uid": String(ids[qui as keyof typeof ids]) };
      let payload: string | undefined;
      if (corps !== null) {
        payload = typeof corps === "string" ? corps : JSON.stringify(corps);
        headers["content-type"] = "application/json";
      }
      const r = await app.inject({
        method: methode as "GET",
        url: chemin as string,
        headers,
        ...(payload === undefined ? {} : { payload }),
      });
      const retired = ROUTES_RETIRED.get(i);
      if (retired !== undefined) {
        expect(r.statusCode, `requête ${i} (retired row) : ${r.body.slice(0, 200)}`).toBe(retired.status);
        if (retired.restore !== undefined) {
          const native = await app.inject({
            method: methode as "POST",
            url: chemin as string,
            headers: { ...headers, "content-type": "application/json" },
            payload: JSON.stringify(retired.restore),
          });
          expect(native.statusCode, `requête ${i} (native body)`).toBe(200);
        }
        for (const k of Object.keys(envEtape ?? {})) delete env[k];
        continue;
      }
      for (const k of Object.keys(envEtape ?? {})) delete env[k];
      const json = String(r.headers["content-type"] ?? "").startsWith("application/json");
      const vu = {
        statut: r.statusCode,
        corps: normaliser(json ? JSON.parse(r.body) : r.body),
        config: jsonInOneSpelling(readFileSync(conf, "utf-8")),
        mots: mots(),
      };
      expect(vu, `requête ${i} : ${qui} ${methode} ${chemin} ${JSON.stringify(corps)}`).toEqual({
        ...attendu,
        config: jsonInOneSpelling(String(attendu["config"])),
      });
    }
    expect(rechargements).toBe(V.rechargements);
    reinitialiserBascule();
  });
});
