// SPDX-License-Identifier: MIT
/** apps/core/test/cli/admin-base.test.ts — transfert, bascule et page « Base de données » rejoués contre le Python (vecteurs, SQLite). */
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import Database from "better-sqlite3";

import { floatLiteral } from "@elpis/common";
import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { createUser } from "@elpis/auth";
import { schemaCorpsCibleBase } from "@elpis/contracts";
import { initialiserBase, ouvrirBase, TABLES } from "@elpis/db";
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

type Dict = Record<string, unknown>;


type Code = { i?: string; f?: string; s?: string; x?: string; b?: boolean } | null;
const V = JSON.parse(readFileSync(new URL("../vecteurs/admin-base.json", import.meta.url), "utf-8")) as {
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

const REGEN: Record<string, unknown> = {};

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

describe("fonctions pures du transfert (vecteurs)", () => {
  it("_coerce : entiers, réels et textes, refus compris", () => {
    const vus = V.entree.coerce.map(([v, kind]) => {
      try {
        return { ok: enc(coerce(dec(v), kind), kind) };
      } catch (e) {
        return { erreur: (e as Error).message };
      }
    });
    if (process.env["REGEN"]) REGEN["coerce"] = vus;
    else expect(vus).toEqual(V.coerce);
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
    const vus = V.entree.parse.map(([texte, pw]) => {
      try {
        const c = parseTarget(texte, pw ?? undefined);
        return { ok: { ...c, description: decrire(c) } };
      } catch (e) {
        return { erreur: (e as Error).name, message: (e as Error).message };
      }
    });
    if (process.env["REGEN"]) REGEN["parse"] = vus;
    else expect(vus).toEqual(V.parse);
  });

  it("_target : formulaire de la page Base", () => {
    const vus = V.entree.formulaires.map((corps) => {
      const parsed = schemaCorpsCibleBase.safeParse(corps);
      if (!parsed.success) return { refuse: parsed.error.issues.map(({ code, path }) => ({ code, path })) };
      try {
        return { ok: cibleDuFormulaire(parsed.data) };
      } catch (e) {
        const h = e as { statusCode?: number; detail?: unknown };
        return { statut: h.statusCode, detail: h.detail };
      }
    });
    if (process.env["REGEN"]) REGEN["formulaires"] = vus;
    else expect(vus).toEqual(V.formulaires);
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
    const T: Dict = {};
    const cible: Cible = { backend: "sqlite", path: join(dossier, "cible.db") };
    T["dry_run"] = norm(await transferer(cibleActive(), cible, { dryRun: true }));
    unlinkSync(cible.path);
    const avancement: unknown[] = [];
    const rapport = await transferer(cibleActive(), cible, {
      freeze: true,
      progress: (t, d, n) => avancement.push([t, d, n]),
    });
    T["rapport"] = norm(rapport);
    T["avancement"] = avancement;
    T["cible"] = vider(cible.path);
    expect(existsSync(`${cible.path}-wal`)).toBe(false);
    const refus = async (f: () => Promise<unknown>): Promise<Dict> => {
      try {
        return { ok: await f() };
      } catch (e) {
        return { erreur: (e as Error).name, message: (e as Error).message };
      }
    };
    T["non_vide"] = await refus(() => transferer(cibleActive(), cible));
    T["identiques"] = await refus(() => transferer(cibleActive(), cibleActive()));
    const db = new Database(cible.path);
    db.exec('CREATE TABLE "elpis_transfer_partiel" (n INTEGER)');
    db.close();
    const verif = await checkTarget(cible);
    const { connect_ms: _c, query_ms: _q, version: _v, ...reste } = verif;
    T["partielle_check"] = { ...reste, target: String(reste["target"]).replace(dossier, "<d>") };
    T["reprise"] = norm(await transferer(cibleActive(), cible));
    T["reprise_cible"] = vider(cible.path);
    const vide = join(dossier, "vide.db");
    const v = new Database(vide);
    v.exec("CREATE TABLE schema_migrations(id INTEGER PRIMARY KEY, name TEXT, applied_at REAL)");
    v.close();
    T["source_pas_a_jour"] = await refus(() =>
      transferer({ backend: "sqlite", path: vide }, { backend: "sqlite", path: join(dossier, "x.db") }),
    );
    if (process.env["REGEN"]) REGEN["transfert"] = JSON.parse(JSON.stringify(T));
    else expect(JSON.parse(JSON.stringify(T))).toEqual(V.transfert);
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
          erreur: (e as Error).name,
          message: (e as Error).message,
        };
      }
    };
    const vus: unknown[] = [];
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
      const vu = { r, config: readFileSync(conf, "utf-8"), mots: mots() };
      vus.push(JSON.parse(JSON.stringify(vu)));
      if (!process.env["REGEN"])
        expect(JSON.parse(JSON.stringify(vu)), `step ${i}: ${op} ${JSON.stringify(arg)}`).toEqual(V.bascule[i]);
    }
    if (process.env["REGEN"]) REGEN["bascule"] = vus;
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
    const vus: unknown[] = [];
    for (const [i, [qui, methode, chemin, corps, envEtape]] of V.entree.routes.entries()) {
      if (qui === "attendre") {
        for (let n = 0; n < 600 && jobStatus()["state"] === "running"; n++)
          await new Promise((r) => setTimeout(r, 50));
        vus[i] = { drapeau: existsSync(join(dossier, "user_db", ".db_maintenance")) };
        if (!process.env["REGEN"]) expect(vus[i], `request ${i}`).toEqual(V.routes[i]);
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
      for (const k of Object.keys(envEtape ?? {})) delete env[k];
      const json = String(r.headers["content-type"] ?? "").startsWith("application/json");
      vus[i] = {
        statut: r.statusCode,
        corps: normaliser(json ? JSON.parse(r.body) : r.body),
        config: readFileSync(conf, "utf-8"),
        mots: mots(),
      };
      if (!process.env["REGEN"])
        expect(vus[i], `request ${i}: ${qui} ${methode} ${chemin} ${JSON.stringify(corps)}`).toEqual(V.routes[i]);
    }
    if (process.env["REGEN"]) {
      REGEN["routes"] = vus;
      REGEN["rechargements"] = rechargements;
      writeFileSync(process.env["REGEN"], JSON.stringify(REGEN));
    }
    if (!process.env["REGEN"]) expect(rechargements).toBe(V.rechargements);
    reinitialiserBascule();
  });
});
