// SPDX-License-Identifier: MIT
/** apps/core/test/cli/cli-base.test.ts — ./elpis db en TS : info, check, transfer (rapport, progression, refus) et use (config.json, mot de passe saisi ou d'une variable). */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { initialiserBase, ouvrirBase } from "@elpis/db";
import { PG_DE_TEST } from "@elpis/db/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { commandeBase, SaisieInterrompue } from "../../src/cli/base";
import type { DependancesBase } from "../../src/cli/base";
import { creerBasePg, supprimerBasePg } from "./pg";

let racine: string;
let restaurer: () => void;

async function db(argv: string[], dep: Omit<DependancesBase, "sorties"> = {}) {
  const r = { code: 0, sortie: "", erreur: "" };
  r.code = await commandeBase(argv, {
    entreeTerminal: false,
    erreurTerminal: false,
    ...dep,
    sorties: { sortie: (t) => void (r.sortie += t), erreur: (t) => void (r.erreur += t) },
  });
  return r;
}

function config(contenu: unknown): void {
  writeFileSync(join(racine, "config.json"), JSON.stringify(contenu));
  invalidateConfigCache();
}

beforeAll(async () => {
  racine = mkdtempSync(join(tmpdir(), "elpis-cli-db-"));
  mkdirSync(join(racine, "user_db"));
  writeFileSync(join(racine, "config.json"), "{}");
  restaurer = surchargerConfig({
    CONFIG_JSON_PATH: join(racine, "config.json"),
    DB_PATH: join(racine, "user_db", "app.db"),
    DB_BACKEND: "sqlite",
    PROJECT_ROOT: racine,
  });
  invalidateConfigCache();
  const b = ouvrirBase({ backend: "sqlite", path: join(racine, "user_db", "app.db") });
  await initialiserBase(b);
  await b.exec(
    "INSERT INTO users(id, username, pass_salt, pass_hash, created_at, is_admin) VALUES (1,'alice','s','h',0,0)",
  );
  await b.fermer();
});

afterAll(() => {
  restaurer();
  invalidateConfigCache();
  rmSync(racine, { recursive: true, force: true });
});

describe("./elpis db", () => {
  it("info : base active, migrations, JSON indenté", async () => {
    const r = await db(["info"]);
    expect(r.code).toBe(0);
    const d = JSON.parse(r.sortie) as Record<string, unknown>;
    expect(d["backend"]).toBe("sqlite");
    expect(d["location"]).toBe(`sqlite:${join(racine, "user_db", "app.db")}`);
    expect(d["pending_migrations"]).toEqual([]);
    expect(d["pool"]).toBeNull();
    expect(r.sortie.startsWith('{\n  "backend": "sqlite",\n')).toBe(true);
  });

  it("check: durations as JSON numbers, an unreadable target as one compact JSON line and code 1", async () => {
    const ok = await db(["check", `sqlite:${join(racine, "neuve.db")}`]);
    expect(ok.code).toBe(0);
    expect(ok.sortie).toMatch(/"connect_ms": \d+(\.\d+)?,\n {2}"query_ms": \d+(\.\d+)?\n\}\n$/u);
    const ko = await db(["check", "x"]);
    expect(ko).toEqual({
      code: 1,
      sortie: `{"ok":false,"error":"cible illisible : \\"x\\" (attendu sqlite:/… ou postgres://…)"}\n`,
      erreur: "",
    });
  });

  it("transfer : rapport écrit, progression sur un terminal, cible pleine refusée (code 2)", async () => {
    const cible = join(racine, "copie.db");
    const rapport = join(racine, "r.json");
    const retenu: unknown[] = [];
    const r = await db(["transfer", "--to", `sqlite:${cible}`, "--report", rapport], {
      erreurTerminal: true,
      retenirAudit: (d, a) => void retenu.push([a, d]),
    });
    expect(r.code).toBe(0);
    // Détails de la ligne `cli.db.transfer` : moteur cible, jamais l'adresse ni le mot de passe.
    expect(retenu).toEqual([["cli.db.transfer", { to_backend: "sqlite", dry_run: false }]]);
    expect(readFileSync(rapport, "utf-8") + "\n").toBe(r.sortie);
    expect(r.erreur).toMatch(/^\r\S+ +\d+\/\d+/u);
    expect(r.erreur.endsWith("\n")).toBe(true);
    expect(JSON.parse(r.sortie)).toMatchObject({ ok: true, dry_run: false });
    const refus = await db(["transfer", "--to", `sqlite:${cible}`]);
    expect(refus.code).toBe(2);
    expect(refus.sortie).toBe("");
    expect(refus.erreur).toMatch(/^\nrefusé : .+\n$/u);
  });

  it("use sqlite : section database réécrite, rien d'autre ; avertissement si APP_DB_BACKEND", async () => {
    config({ database: { backend: "postgres", host: "h", generation: 3 }, autre: ["é"] });
    const retenu: Record<string, unknown>[] = [];
    const r = await db(["use", "sqlite"], {
      env: { APP_DB_BACKEND: "postgres" },
      retenirAudit: (d) => void retenu.push(d),
    });
    expect(r.code).toBe(0);
    expect(retenu).toEqual([{ backend: "sqlite" }]);
    expect(r.sortie).toBe(
      "database.backend = sqlite — redémarrer l'application.\n" +
        "attention : APP_DB_BACKEND est posé dans l'environnement et prime sur config.json.\n",
    );
    expect(readFileSync(join(racine, "config.json"), "utf-8")).toBe(
      '{\n  "database": {\n    "backend": "sqlite",\n    "host": "h",\n    "generation": 3\n  },\n  "autre": [\n    "é"\n  ]\n}\n',
    );
  });

  it("use sqlite depuis un moteur retiré : refusé sans --force", async () => {
    config({});
    const r2 = surchargerConfig({ DB_BACKEND: "mysql" });
    try {
      const retenu: unknown[] = [];
      const r = await db(["use", "sqlite"], { retenirAudit: (d, a) => void retenu.push([a, d]) });
      expect(r.code).toBe(2);
      // Retenu avant les contrôles : le refus est écrit en échec.
      expect(retenu).toEqual([["cli.db.use", { backend: "sqlite" }]]);
      expect(r.erreur).toMatch(
        /^refusé : .*MariaDB.* \(--force : repartir quand même sur le fichier SQLite\)\n$/su,
      );
      expect((await db(["use", "sqlite", "--force"])).code).toBe(0);
    } finally {
      r2();
    }
  });

  it("action du journal tirée de la sous-commande, même après l'option globale --password-env", async () => {
    const retenu: unknown[] = [];
    const retenirAudit: DependancesBase["retenirAudit"] = (d, a) => void retenu.push([a, d]);
    const env = { PGPASS: "Secret-Pg-1" };
    const url = "postgres://u@127.0.0.1:1/b";
    const t = await db(["--password-env", "PGPASS", "transfer", "--to", url, "--dry-run"], {
      env,
      retenirAudit,
    });
    expect(t.code).toBe(1);
    const u = await db(["--password-env", "PGPASS", "use", url], { env, retenirAudit });
    expect(u.code).toBe(1);
    await db(["--password-env", "PGPASS", "check", url], { env, retenirAudit });
    expect(retenu).toEqual([
      ["cli.db.transfer", { to_backend: "postgres", dry_run: true }],
      ["cli.db.use", { backend: "postgres" }],
    ]);
    expect(JSON.stringify(retenu)).not.toContain("Secret-Pg-1");
  });

  it("use d'une cible SQLite non vide : KeyError comme le Python (code 1)", async () => {
    const r = await db(["use", `sqlite:${join(racine, "user_db", "app.db")}`]);
    expect(r).toEqual({ code: 1, sortie: "", erreur: "KeyError: 'host'\n" });
  });
});

describe.skipIf(!PG_DE_TEST)("./elpis db sur PostgreSQL", () => {
  it("use : mot de passe saisi sur un terminal, gardé dans .db_password (0600)", async () => {
    const cible = await creerBasePg();
    try {
      const b = ouvrirBase({ ...cible, backend: "postgres", tls: "off", timeout: 20, poolMax: 2 });
      await initialiserBase(b);
      await b.fermer();
      config({});
      const invites: string[] = [];
      const url = `postgres://${cible.user}@${cible.host}:${cible.port}/${cible.name}`;
      const r = await db(["use", url], {
        entreeTerminal: true,
        demanderMotDePasse: (invite) => {
          invites.push(invite);
          return Promise.resolve(cible.password);
        },
      });
      expect(r.code).toBe(0);
      expect(invites).toEqual([`Mot de passe de ${cible.user}@${cible.host} : `]);
      const fichier = join(racine, "user_db", ".db_password");
      expect(readFileSync(fichier, "utf-8")).toBe(cible.password);
      expect(statSync(fichier).mode & 0o777).toBe(0o600);
      expect(JSON.parse(readFileSync(join(racine, "config.json"), "utf-8"))).toEqual({
        database: {
          backend: "postgres",
          host: cible.host,
          port: cible.port,
          name: cible.name,
          user: cible.user,
          tls: "off",
        },
      });
    } finally {
      rmSync(join(racine, "user_db", ".db_password"), { force: true });
      await supprimerBasePg(cible.name);
    }
  });
});

it("sans terminal ni variable : aucun mot de passe demandé", async () => {
  let demande = false;
  const r = await db(["check", "postgres://u@127.0.0.1:1/b"], {
    demanderMotDePasse: () => {
      demande = true;
      return Promise.resolve("");
    },
  });
  expect(demande).toBe(false);
  expect(r.code).toBe(1);
  expect(existsSync(join(racine, "user_db", ".db_password"))).toBe(false);
});

it("saisie du mot de passe : Ctrl+C sort en 130 sans rien écrire, Ctrl+D en EOFError", async () => {
  config({});
  const avant = readFileSync(join(racine, "config.json"), "utf-8");
  const interrompu = () => Promise.reject(new SaisieInterrompue());
  const eof = () => Promise.reject(Object.assign(new Error(""), { name: "EOFError" }));
  const url = "postgres://u@127.0.0.1:1/b";
  expect(await db(["check", url], { entreeTerminal: true, demanderMotDePasse: interrompu })).toEqual({
    code: 130,
    sortie: "",
    erreur: "",
  });
  expect((await db(["use", url], { entreeTerminal: true, demanderMotDePasse: interrompu })).code).toBe(130);
  expect(await db(["check", url], { entreeTerminal: true, demanderMotDePasse: eof })).toEqual({
    code: 1,
    sortie: '{"ok":false,"error":""}\n',
    erreur: "",
  });
  expect(await db(["use", url], { entreeTerminal: true, demanderMotDePasse: eof })).toEqual({
    code: 1,
    sortie: "",
    erreur: "EOFError: \n",
  });
  expect(readFileSync(join(racine, "config.json"), "utf-8")).toBe(avant);
});
