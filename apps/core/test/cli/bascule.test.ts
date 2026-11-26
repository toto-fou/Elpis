// SPDX-License-Identifier: MIT
/** apps/core/test/cli/bascule.test.ts — transfert vers et depuis PostgreSQL (bases jetables), échecs à chaque étape sans perte, bascule complète et 503 de maintenance. */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import Database from "better-sqlite3";

import { pyJsonLoads } from "@elpis/common";
import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { initialiserBase, ouvrirBase, tableNames, TABLES } from "@elpis/db";
import { PG_DE_TEST } from "@elpis/db/test";
import Fastify from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  cheminDrapeau,
  cheminJob,
  echangerFichiers,
  installerMaintenance,
  jobStatus,
  maintenanceActive,
  reinitialiserBascule,
  startJob,
} from "../../src/ops/bascule";
import { connecter, transferer } from "../../src/ops/transfert";
import type { Cible, CibleServeur } from "../../src/ops/transfert";
import { journalMuet } from "../aides";
import { creerBasePg, supprimerBasePg } from "./pg";

type Dict = Record<string, unknown>;

/** Base sans orphelin ni cycle : passe aussi vers PostgreSQL, dont les clés étrangères sont vérifiées. */
const SEED_PROPRE = [
  "INSERT INTO users(id, username, pass_salt, pass_hash, created_at, is_admin, settings_json) VALUES " +
    "(1,'admin','s','h',1.5,1,'{\"theme\":\"clair\"}'),(2,'alice','s','h',2.0,0,'{}'),(3,'Émile','s','h',3.25,0,NULL)",
  "INSERT INTO groups(id, name, description, created_at) VALUES (1,'équipe','',1.0)",
  "INSERT INTO user_groups(user_id, group_id) VALUES (1,1),(2,1)",
  "INSERT INTO chats(id, user_id, title, messages_json, updated_at, archived) VALUES " +
    "('c1',1,'Bonjour','[]',10.0,0),('c4',3,'Ünïcödé 😀','[{\"role\":\"user\"}]',0.1,1),('C0',2,'z','[]',1e20,0)",
  "INSERT INTO session_messages(id, user_id, app, session_id, role, content, ts) VALUES " +
    "(1,1,'chat','s1','user','Un café noir',100.0),(2,2,'chat','s2','assistant','Crème brûlée',101.5)",
  "INSERT INTO ax_nodes(id, site, path, parent_id, node_type, role, name, node_key) VALUES " +
    "(3,'s','/',1,'n','r','c','k3'),(1,'s','/',NULL,'n','r','a','k1'),(2,'s','/',3,'n','r','b','k2')",
  "INSERT INTO metric_events(id, event_type, value, tags_json, created_at, user_id) VALUES " +
    "(1,'x',0.1,'{}',5.0,1),(2,'y',1e20,NULL,6.0,NULL),(3,'z',-2.5,NULL,7.0,2)",
  "INSERT INTO notifications(id, owner_user_id, kind, title, created_at) VALUES (10,1,'k','t',1.0)",
];

async function semer(chemin: string, seed: readonly string[]): Promise<void> {
  const b = ouvrirBase({ backend: "sqlite", path: chemin });
  try {
    await initialiserBase(b);
    await b.exec("PRAGMA foreign_keys=OFF");
    for (const sql of seed) await b.exec(sql);
  } finally {
    await b.fermer();
  }
}

/** Lignes de chaque table semée, relues par l'API commune (même forme pour SQLite et PostgreSQL). */
async function lignes(cible: Cible): Promise<Dict> {
  const b = connecter(cible);
  try {
    const out: Dict = {};
    for (const t of [
      "users",
      "groups",
      "user_groups",
      "chats",
      "session_messages",
      "ax_nodes",
      "metric_events",
      "notifications",
    ]) {
      const cols = (TABLES.find((x) => x.name === t)?.cols ?? []).map((c) => `"${c.name}"`).join(", ");
      const vues = (await b.all(`SELECT ${cols} FROM "${t}"`)).map((l) => JSON.stringify(l));
      out[t] = vues.sort();
    }
    return out;
  } finally {
    await b.fermer();
  }
}

function compter(chemin: string, table: string): number {
  const db = new Database(chemin, { readonly: true });
  try {
    return (db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get() as { n: number }).n;
  } finally {
    db.close();
  }
}

async function attendreFin(): Promise<Dict> {
  for (let i = 0; i < 1200 && jobStatus()["state"] === "running"; i++)
    await new Promise((r) => setTimeout(r, 25));
  return jobStatus();
}

let dossier: string;
let restaurer: () => void;

beforeEach(() => {
  dossier = mkdtempSync(join(tmpdir(), "elpis-bascule-"));
  mkdirSync(join(dossier, "user_db"));
  writeFileSync(join(dossier, "config.json"), "{}");
  restaurer = surchargerConfig({
    CONFIG_JSON_PATH: join(dossier, "config.json"),
    DB_PATH: join(dossier, "user_db", "app.db"),
    DB_BACKEND: "sqlite",
    DB_GENERATION: 0,
  });
  invalidateConfigCache();
});

afterEach(() => {
  reinitialiserBascule();
  restaurer();
  invalidateConfigCache();
  rmSync(dossier, { recursive: true, force: true });
});

describe("échecs pendant le transfert : la source reste intacte, la cible est vidée", () => {
  it("panne au milieu de la copie (après les utilisateurs) : exception, cible sans table, source inchangée", async () => {
    const source = join(dossier, "user_db", "app.db");
    await semer(source, SEED_PROPRE);
    const cible: Cible = { backend: "sqlite", path: join(dossier, "cible.db") };
    await expect(
      transferer({ backend: "sqlite", path: source }, cible, {
        progress: (t) => {
          if (t === "chats") throw new Error("panne simulée");
        },
      }),
    ).rejects.toThrow("panne simulée");
    const b = connecter(cible);
    expect(await tableNames(b)).toEqual([]);
    await b.fermer();
    expect([compter(source, "users"), compter(source, "chats"), compter(source, "session_messages")]).toEqual(
      [3, 3, 2],
    );
  });

  it("échange de fichiers raté (copie neuve absente) : l'ancienne base et son WAL reprennent leur nom", () => {
    const live = join(dossier, "user_db", "app.db");
    writeFileSync(live, "base");
    writeFileSync(`${live}-wal`, "wal");
    expect(() => echangerFichiers({ live, fresh: `${live}.new-x`, bak: `${live}.bak-x` })).toThrow();
    expect([
      readFileSync(live, "utf-8"),
      readFileSync(`${live}-wal`, "utf-8"),
      existsSync(`${live}.bak-x`),
    ]).toEqual(["base", "wal", false]);
    writeFileSync(`${live}.new-x`, "neuve");
    echangerFichiers({ live, fresh: `${live}.new-x`, bak: `${live}.bak-x` });
    expect([
      readFileSync(live, "utf-8"),
      readFileSync(`${live}.bak-x`, "utf-8"),
      readFileSync(`${live}.bak-x-wal`, "utf-8"),
    ]).toEqual(["neuve", "base", "wal"]);
  });

  it("tâche : refus d'une seconde bascule, tâche orpheline (PID mort) rendue en erreur, drapeau orphelin ignoré", () => {
    writeFileSync(
      cheminJob(),
      JSON.stringify({ state: "running", kind: "migrate", pid: process.pid, updated_at: Date.now() / 1000 }),
    );
    expect(
      startJob("sqlite", { backend: "sqlite" } as Cible & Dict, { journal: journalMuet, recharger: () => 0 }),
    ).toEqual({
      ok: false,
      error: "une bascule est déjà en cours",
    });
    writeFileSync(cheminDrapeau(), JSON.stringify({ generation: 1, since: 0 }));
    expect(maintenanceActive()).toBe(true);
    writeFileSync(
      cheminJob(),
      JSON.stringify({ state: "running", pid: 2 ** 22 + 7, updated_at: Date.now() / 1000 }),
    );
    expect(jobStatus()).toMatchObject({
      state: "error",
      error: "bascule interrompue : le process qui la menait s'est arrêté ; la base active n'a pas changé",
    });
    expect(maintenanceActive()).toBe(false);
    writeFileSync(
      cheminJob(),
      JSON.stringify({ state: "running", pid: process.pid, updated_at: Date.now() / 1000 - 601 }),
    );
    expect(jobStatus()["state"]).toBe("error");
    writeFileSync(cheminDrapeau(), JSON.stringify({ generation: 1, published: true }));
    expect(maintenanceActive()).toBe(true);
    writeFileSync(cheminDrapeau(), "{illisible");
    expect(maintenanceActive()).toBe(false);
    writeFileSync(
      cheminJob(),
      JSON.stringify({ state: "running", pid: process.pid, updated_at: Date.now() / 1000 }),
    );
    expect(maintenanceActive()).toBe(true);
    const restaurerGen = surchargerConfig({ DB_GENERATION: 1 });
    writeFileSync(cheminDrapeau(), JSON.stringify({ generation: 1, published: true }));
    expect(maintenanceActive()).toBe(false);
    restaurerGen();
  });
});

describe("attente des générations de main avant la copie", () => {
  it("la tâche attend que main n'ait plus de génération en cours (étape « attente de N génération(s) »)", async () => {
    await semer(join(dossier, "user_db", "app.db"), SEED_PROPRE);
    const vues: number[] = [];
    const etapes: unknown[] = [];
    let n = 2;
    const generations = (): Promise<number> => {
      vues.push(n);
      etapes.push(jobStatus()["step"]);
      return Promise.resolve(n > 0 ? n-- : 0);
    };
    const cible = { backend: "sqlite", path: join(dossier, "copie.db") } as Cible & Dict;
    expect(
      startJob("migrate", cible, {
        journal: journalMuet,
        recharger: () => 0,
        generations,
        pauseGenerationsMs: 5,
      }),
    ).toEqual({
      ok: true,
    });
    const fin = await attendreFin();
    expect(vues).toEqual([2, 1, 0]);
    expect(etapes).toEqual(["préparation", "attente de 2 génération(s)", "attente de 1 génération(s)"]);
    expect(fin["state"]).toBe("done");
  });
});

describe("503 de maintenance (MaintenanceASGI)", () => {
  it("écritures refusées pendant une bascule vivante, hors base, authentification et canal interne ; lectures servies", async () => {
    let t = 0;
    const app = Fastify();
    installerMaintenance(app, () => t);
    for (const chemin of [
      "/api/chats",
      "/api/admin/database/job",
      "/api/auth/login",
      "/api/admin/internal/restart-self",
      "/api/admin/databasex",
    ]) {
      app.post(chemin, () => ({ ok: true }));
      app.get(chemin, () => ({ ok: true }));
    }
    await app.ready();
    try {
      expect((await app.inject({ method: "POST", url: "/api/chats" })).statusCode).toBe(200);
      writeFileSync(cheminDrapeau(), JSON.stringify({ generation: 1, since: 0 }));
      writeFileSync(
        cheminJob(),
        JSON.stringify({ state: "running", pid: process.pid, updated_at: Date.now() / 1000 }),
      );
      expect((await app.inject({ method: "POST", url: "/api/chats" })).statusCode).toBe(200);
      t += 1_001;
      const r = await app.inject({ method: "POST", url: "/api/chats?x=1" });
      expect([r.statusCode, r.headers["retry-after"], r.headers["content-type"], r.body]).toEqual([
        503,
        "30",
        "application/json; charset=utf-8",
        '{"detail": "Base de donn\\u00e9es en cours de bascule \\u2014 r\\u00e9essayer dans un instant."}',
      ]);
      for (const m of ["PUT", "PATCH", "DELETE"] as const)
        expect((await app.inject({ method: m, url: "/api/chats" })).statusCode).toBe(503);
      expect((await app.inject({ method: "GET", url: "/api/chats" })).statusCode).toBe(200);
      for (const u of [
        "/api/admin/database/job",
        "/api/auth/login",
        "/api/admin/internal/restart-self",
        "/api/admin/databasex",
        "/api/admin/datab%61se/job",
      ])
        expect((await app.inject({ method: "POST", url: u })).statusCode, u).not.toBe(503);
      rmSync(cheminDrapeau());
      expect((await app.inject({ method: "POST", url: "/api/chats" })).statusCode).toBe(503);
      t += 1_001;
      expect((await app.inject({ method: "POST", url: "/api/chats" })).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });
});

describe.skipIf(!PG_DE_TEST)("PostgreSQL : bases jetables", () => {
  const crees: string[] = [];
  let pgA: CibleServeur & { password: string };

  beforeAll(async () => {
    pgA = await creerBasePg();
    crees.push(pgA.name);
  });

  afterAll(async () => {
    const echecs: unknown[] = [];
    for (const nom of crees) await supprimerBasePg(nom).catch((e: unknown) => echecs.push(e));
    expect(echecs).toEqual([]);
  }, 60_000);

  it("aller SQLite → PostgreSQL puis retour : mêmes lignes qu'une copie SQLite directe, identités recalées, cible autonome", async () => {
    const source = join(dossier, "source.db");
    await semer(source, SEED_PROPRE);
    const pg = await creerBasePg();
    crees.push(pg.name);
    const aller = await transferer({ backend: "sqlite", path: source }, pg, { freeze: true });
    expect([aller["ok"], aller["orphans"], aller["rejected"], aller["mismatches"]]).toEqual([true, 0, 0, []]);
    const retour = join(dossier, "retour.db");
    const r2 = await transferer(pg, { backend: "sqlite", path: retour }, { freeze: true });
    expect(r2["ok"]).toBe(true);
    const db = new Database(retour, { readonly: true });
    expect((db.prepare("PRAGMA journal_mode").get() as { journal_mode: string }).journal_mode).toBe("delete");
    db.close();
    expect(existsSync(`${retour}-wal`)).toBe(false);
    const direct = join(dossier, "direct.db");
    expect(
      (await transferer({ backend: "sqlite", path: source }, { backend: "sqlite", path: direct }))["ok"],
    ).toBe(true);
    expect(await lignes({ backend: "sqlite", path: retour })).toEqual(
      await lignes({ backend: "sqlite", path: direct }),
    );
    expect(await lignes(pg)).toEqual(await lignes({ backend: "sqlite", path: direct }));
    const b = connecter(pg);
    try {
      expect(
        await b.insertId(
          "INSERT INTO users(username, pass_salt, pass_hash, created_at) VALUES ('neuf','s','h',0)",
        ),
      ).toBe(4);
      const fts = await b.all(
        "SELECT content FROM session_messages WHERE content_tsv @@ plainto_tsquery('elpis_simple', 'cafe')",
      );
      expect(fts).toEqual([{ content: "Un café noir" }]);
    } finally {
      await b.fermer();
    }
  });

  it("clé étrangère refusée par le serveur (enfant d'un orphelin écarté) : exception, base PostgreSQL vidée, source intacte", async () => {
    const source = join(dossier, "source.db");
    await semer(source, [
      ...SEED_PROPRE,
      "INSERT INTO ax_nodes(id, site, path, parent_id, node_type, role, name, node_key) VALUES " +
        "(4,'s','/',99,'n','r','o','k4'),(7,'s','/',4,'n','r','z','k7')",
    ]);
    const pg = await creerBasePg();
    crees.push(pg.name);
    await expect(transferer({ backend: "sqlite", path: source }, pg)).rejects.toThrow();
    const b = connecter(pg);
    expect(await tableNames(b)).toEqual([]);
    await b.fermer();
    expect(compter(source, "ax_nodes")).toBe(5);
    expect((await transferer({ backend: "sqlite", path: source }, pg, { dryRun: true }))["ok"]).toBe(true);
  });

  it("bascule complète SQLite → PostgreSQL puis retour à SQLite : config, mots de passe, drapeau publié, rechargement", async () => {
    const live = join(dossier, "user_db", "app.db");
    await semer(live, SEED_PROPRE);
    let recharges = 0;
    const dep = { journal: journalMuet, recharger: () => recharges++, pauseGenerationsMs: 5 };
    expect(startJob("migrate", { ...pgA } as Cible & Dict, dep)).toEqual({ ok: true });
    const fin = await attendreFin();
    expect([fin["state"], fin["step"], (fin["report"] as Dict)["ok"], recharges]).toEqual([
      "done",
      "rechargement",
      true,
      1,
    ]);
    const cfg = pyJsonLoads(readFileSync(join(dossier, "config.json"), "utf-8"), { mode: "natif" }) as Dict;
    expect(cfg["database"]).toEqual({
      host: pgA.host,
      port: pgA.port,
      name: pgA.name,
      user: pgA.user,
      tls: "off",
      backend: "postgres",
      generation: 1,
    });
    expect(readFileSync(join(dossier, "user_db", ".db_password"), "utf-8")).toBe(pgA.password);
    expect(statSync(join(dossier, "user_db", ".db_password")).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(cheminDrapeau(), "utf-8"))).toMatchObject({
      generation: 1,
      published: true,
    });
    expect(maintenanceActive()).toBe(true);
    expect(compter(live, "users")).toBe(3);

    rmSync(cheminJob());
    restaurer();
    restaurer = surchargerConfig({
      CONFIG_JSON_PATH: join(dossier, "config.json"),
      DB_PATH: live,
      DB_BACKEND: "postgres",
      DB_HOST: pgA.host,
      DB_PORT: pgA.port,
      DB_NAME: pgA.name,
      DB_USER: pgA.user,
      DB_TLS: "off",
      DB_TIMEOUT: 20,
      DB_GENERATION: 1,
    });
    invalidateConfigCache();
    expect(maintenanceActive()).toBe(false);
    const b = connecter({ ...pgA, password: "" });
    await b.run(
      "INSERT INTO chats(id, user_id, title, messages_json, updated_at) VALUES ('pg', 1, 'écrit sur PG', '[]', 5)",
    );
    await b.fermer();
    expect(startJob("sqlite", { backend: "sqlite" } as Cible & Dict, dep)).toEqual({ ok: true });
    const fin2 = await attendreFin();
    expect([fin2["state"], (fin2["report"] as Dict)["ok"], recharges]).toEqual(["done", true, 2]);
    const cfg2 = pyJsonLoads(readFileSync(join(dossier, "config.json"), "utf-8"), { mode: "natif" }) as Dict;
    expect((cfg2["database"] as Dict)["backend"]).toBe("sqlite");
    expect((cfg2["database"] as Dict)["generation"]).toBe(2);
    expect(compter(live, "chats")).toBe(4);
    const restes = readdirSync(join(dossier, "user_db"));
    expect(restes.filter((n) => n.startsWith("app.db.bak-")).length).toBeGreaterThanOrEqual(1);
    expect(restes.filter((n) => n.startsWith("app.db.new-"))).toEqual([]);
    const ancienne = restes.find(
      (n) => n.startsWith("app.db.bak-") && !n.endsWith("-wal") && !n.endsWith("-shm"),
    ) as string;
    expect(compter(join(dossier, "user_db", ancienne), "chats")).toBe(3);
  });

  it("retour à SQLite en échec (serveur injoignable) : drapeau effacé, aucune copie neuve, app.db intacte", async () => {
    const live = join(dossier, "user_db", "app.db");
    await semer(live, SEED_PROPRE);
    restaurer();
    restaurer = surchargerConfig({
      CONFIG_JSON_PATH: join(dossier, "config.json"),
      DB_PATH: live,
      DB_BACKEND: "postgres",
      DB_HOST: "127.0.0.1",
      DB_PORT: 1,
      DB_NAME: "x",
      DB_USER: "x",
      DB_TIMEOUT: 5,
      DB_GENERATION: 0,
    });
    invalidateConfigCache();
    let recharges = 0;
    expect(
      startJob("sqlite", { backend: "sqlite" } as Cible & Dict, {
        journal: journalMuet,
        recharger: () => recharges++,
      }),
    ).toEqual({
      ok: true,
    });
    const fin = await attendreFin();
    expect([fin["state"], recharges, existsSync(cheminDrapeau())]).toEqual(["error", 0, false]);
    expect(
      readdirSync(join(dossier, "user_db")).filter((n) => n.includes(".new-") || n.includes(".bak-")),
    ).toEqual([]);
    expect(compter(live, "users")).toBe(3);
    expect(readFileSync(join(dossier, "config.json"), "utf-8")).toBe("{}");
  });
});
