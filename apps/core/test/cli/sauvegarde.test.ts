// SPDX-License-Identifier: MIT
/** apps/core/test/cli/sauvegarde.test.ts — sauvegarde, restauration et envoi distant rejoués contre le Python (vecteurs, arbre semé, binaires ssh/scp/rsync factices). */
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { execFileSync } from "node:child_process";

import Database from "better-sqlite3";

import { comparePointsDeCode, ecrireZip, pyJsonDumps, pyJsonLoads } from "@elpis/common";
import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { initialiserBase, ouvrirBase } from "@elpis/db";
import type { Base } from "@elpis/db";
import { configureAudit, oublierConfigurationAudit } from "@elpis/security";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { installerMetriquesBoucle } from "../../src/loop/ports";
import { creerFamilleSauvegarde } from "../../src/admin/routes-sauvegarde";
import { restoreFromZip } from "../../src/ops/restauration";
import { makeBackupZip } from "../../src/ops/sauvegarde";
import type { Portee } from "../../src/ops/sauvegarde";
import {
  buildRsyncSendArgv,
  buildRsyncTestArgv,
  buildSendArgv,
  buildTestArgv,
  nextRunAt,
  normalizeRemoteConfig,
  reglerSauvegardeDistantePourTests,
  sshError,
  validateRemoteConfig,
} from "../../src/ops/sauvegarde-distante";
import { LecteurZip } from "../../src/ops/zip-disque";
import { jsonInOneSpelling } from "../vecteurs-moteur";
import { appTest, journalMuet } from "../aides";
import { journalDeTest } from "../audit-log/aides-journal";
import { formulaire, gardesDeTest } from "./aides";

type Dict = Record<string, unknown>;
type Entree = [string, string | { db: [number, string][] }];
const V = pyJsonLoads(readFileSync(new URL("../vecteurs/sauvegarde.json", import.meta.url), "utf-8"), {
  mode: "natif",
}) as {
  entree: {
    now: number;
    arbre: unknown[][];
    scopes: Portee[];
    restaurations: [Portee, Entree[]][];
    routes: [string, string, unknown, Record<string, string> | null][];
    binaires: Record<string, string>;
    normalisations: unknown[];
    validations: Dict[];
    echeances: Dict[];
    erreurs_ssh: string[];
  };
  sauvegardes: Record<
    string,
    { nom: string; mode: number; membres: Dict[]; textes: Dict; base: Dict | null; metriques: unknown[] }
  >;
  restaurations: Dict[];
  routes: Dict[];
  normalisations: Dict[];
  validations: [boolean, string][];
  echeances: (number | null)[];
  erreurs_ssh: string[];
  argv: string[][];
};

let racine: string;
let R: string;
let base: Base;
let restaurerConfig: () => void;
let metriques: [string, number, Dict][] = [];
const env: NodeJS.ProcessEnv = {};
const avant = {
  umask: 0,
  tz: process.env["TZ"],
  path: process.env["PATH"],
  journal: process.env["FAUX_JOURNAL"],
};

/** Archive temporaire `<tmpdir>/tmpXXXX.zip` (le dossier suit TMPDIR). */
function zipTemporaire(): RegExp {
  return new RegExp(`${tmpdir().replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}/tmp[a-z0-9_]+\\.zip`, "gu");
}

function norm(s: string): string {
  return s
    .replaceAll(R, "<R>")
    .replace(/\/proc\/self\/fd\/[0-9]+/gu, "/proc/self/fd/N")
    .replace(/backup_([a-z]+)_[0-9]+/gu, "backup_$1_<ts>")
    .replace(zipTemporaire(), "<zip>");
}

/** Recorded lines Elpis writes otherwise: a system error reads with its Node message, without Python's class name and strerror (recorded line → line written). */
const NODE_TEXTS: Readonly<Record<string, string>> = {
  "<R>/sb/alice/illisible — PermissionError: [Errno 13] Permission denied: '/proc/self/fd/N'":
    "<R>/sb/alice/illisible — EACCES: permission denied, open '/proc/self/fd/N'",
  "<R>/user_db/illisible — PermissionError: [Errno 13] Permission denied: '<R>/user_db/illisible'":
    "<R>/user_db/illisible — EACCES: permission denied, open '<R>/user_db/illisible'",
  "<R>/user_db/fifo — OSError: fichier spécial ou lien mort":
    "<R>/user_db/fifo — fichier spécial ou lien mort",
  "<R>/user_db/lien-mort — OSError: fichier spécial ou lien mort":
    "<R>/user_db/lien-mort — fichier spécial ou lien mort",
  "<R>/user_db/lien-fichier — OSError: lien symbolique, non suivi":
    "<R>/user_db/lien-fichier — lien symbolique, non suivi",
  "user_db/secret.key/x: [Errno 17] File exists: '<R>/user_db/secret.key'":
    "user_db/secret.key/x: EEXIST: file already exists, mkdir '<R>/user_db/secret.key'",
};

/** The path refusals quote their value as JSON ("x"); the recording quoted it as a Python repr ('x'). */
const PATH_REFUSALS = /(symlink or special file refused: |symlink or non-directory on the path: )'(.*)'$/u;

/** A recorded text, its lines found in `NODE_TEXTS` replaced by the lines Elpis writes. */
function nodeTexts(text: string): string {
  return text
    .split("\n")
    .map((l) => NODE_TEXTS[l] ?? l.replace(PATH_REFUSALS, '$1"$2"'))
    .join("\n");
}

/** A recorded restoration, its errors passed through `nodeTexts`. */
function restorationAsWritten(recorded: Dict | undefined): Dict | undefined {
  const errors = recorded?.["errors"];
  return Array.isArray(errors) ? { ...recorded, errors: errors.map((x) => nodeTexts(String(x))) } : recorded;
}

/** Avertissements dans l'ordre de `readdir`, qui varie d'un arbre semé à l'autre : comparés triés, en-tête en tête. */
function lignesTriees(textes: Dict): Dict {
  const out: Dict = {};
  for (const [k, v] of Object.entries(textes)) {
    const [entete, ...reste] = String(v).split("\n");
    out[k] = [entete, ...reste.toSorted(comparePointsDeCode)];
  }
  return out;
}

function semer(arbre: unknown[][]): void {
  for (const e of arbre) {
    const p = join(R, e[1] as string);
    mkdirSync(dirname(p), { recursive: true });
    if (e[0] === "f") {
      writeFileSync(p, e[2] as string);
      chmodSync(p, e[3] as number);
      utimesSync(p, e[4] as number, e[4] as number);
    } else if (e[0] === "l") symlinkSync(e[2] as string, p);
    else if (e[0] === "d") {
      mkdirSync(p, { recursive: true });
      chmodSync(p, e[2] as number);
    } else execFileSync("mkfifo", [p]);
  }
}

async function membres(chemin: string): Promise<[Dict[], Dict, Dict | null]> {
  const zf = await LecteurZip.ouvrir(chemin);
  try {
    const out: Dict[] = [];
    const textes: Dict = {};
    let baseLue: Dict | null = null;
    for (const m of zf.membres) {
      // Journal de sécurité archivé (écart voulu à la référence Python) : vérifié par son propre test.
      if (m.nom.startsWith("audit/")) continue;
      const d: Dict = {
        nom: m.nom,
        date: [...m.dateHeure],
        attr: m.attributsExternes,
        methode: m.methode,
        crc: m.crc,
        taille: m.taille,
        drapeaux: m.drapeaux,
        systeme: m.systemeCreation,
        version: m.versionCreation,
        extraction: m.versionExtraction,
      };
      if (m.nom.startsWith("db/")) {
        Object.assign(d, { date: "<db>", crc: "<db>", taille: "<db>" });
        const p = join(R, "lu.db");
        writeFileSync(p, await zf.lire(m));
        const db = new Database(p, { readonly: true });
        baseLue = {
          users: db.prepare("SELECT id, username FROM users ORDER BY id").raw().all(),
          journal: (db.pragma("journal_mode", { simple: true }) as string).toLowerCase(),
        };
        db.close();
        rmSync(p);
      }
      if (m.nom === "backup-warnings.txt") {
        Object.assign(d, { crc: "<texte>", taille: "<texte>" });
        textes[m.nom] = norm((await zf.lire(m)).toString("utf8"));
      }
      out.push(d);
    }
    return [
      out.toSorted((a, b) => comparePointsDeCode(a["nom"] as string, b["nom"] as string)),
      textes,
      baseLue,
    ];
  } finally {
    await zf.fermer();
  }
}

function fabriquer(entrees: Entree[]): Buffer {
  return ecrireZip(
    entrees.map(([nom, contenu]) => {
      let donnees: Buffer;
      if (typeof contenu === "string") donnees = Buffer.from(contenu, "utf8");
      else {
        const p = join(R, "fabrique.db");
        rmSync(p, { force: true });
        const db = new Database(p);
        db.exec("CREATE TABLE users(id INTEGER PRIMARY KEY, username TEXT)");
        const ins = db.prepare("INSERT INTO users VALUES (?, ?)");
        for (const [id, u] of contenu.db) ins.run(id, u);
        db.close();
        donnees = readFileSync(p);
        rmSync(p);
      }
      return { nom, donnees, dateHeure: [2020, 1, 1, 0, 0, 0], attributsExternes: 0o600 << 16 };
    }),
  );
}

/** Arbre restauré comme `arbre()` du générateur : dossiers triés, fichiers triés, liens et fichiers spéciaux à part. */
function arbre(): unknown[] {
  const out: unknown[] = [];
  const parcourir = (d: string): void => {
    const noms = readdirSync(d).toSorted(comparePointsDeCode);
    const dossiers = noms.filter((n) => {
      try {
        return statSync(join(d, n)).isDirectory() && !lstatSync(join(d, n)).isSymbolicLink();
      } catch (e) {
        if (!isOsError(e)) throw e;
        return false;
      }
    });
    for (const n of noms.filter((x) => !dossiers.includes(x) && !isDirLink(join(d, x)))) {
      const p = join(d, n);
      const rel = p.slice(R.length + 1);
      if (rel.startsWith("user_db/app.db") || rel === "user_db/.session_secret") continue;
      const st = lstatSync(p);
      if (st.isSymbolicLink()) out.push([rel, "l", readlinkSync(p)]);
      else if (st.isFile())
        out.push([rel, "f", st.mode & 0o777, st.mode & 0o400 ? readFileSync(p, "utf8") : null]);
      else out.push([rel, "s"]);
    }
    for (const n of dossiers) parcourir(join(d, n));
  };
  for (const r of ["user_db", "sb", "mcp", "skins", "skills", "cible/generated_images"])
    if (existsSync(join(R, r))) parcourir(join(R, r));
  return out;
}

/** A system error (it carries an errno code), as opposed to a bug in the test. */
function isOsError(e: unknown): boolean {
  return e instanceof Error && "code" in e && typeof e.code === "string";
}

/** `os.walk` range un lien vers un dossier dans `dirs` sans le descendre : il n'apparaît pas dans les fichiers. */
function isDirLink(p: string): boolean {
  try {
    return lstatSync(p).isSymbolicLink() && statSync(p).isDirectory();
  } catch (e) {
    if (!isOsError(e)) throw e;
    return false;
  }
}

beforeAll(async () => {
  avant.umask = process.umask(0o022);
  process.env["TZ"] = "UTC";
  racine = mkdtempSync(join(tmpdir(), "elpis-sauvegarde-"));
  R = join(racine, "R");
  mkdirSync(join(R, "user_db"), { recursive: true });
  writeFileSync(join(racine, "config.json"), "{}");
  const bin = join(racine, "bin");
  mkdirSync(bin);
  for (const [nom, texte] of Object.entries(V.entree.binaires)) {
    writeFileSync(join(bin, nom), texte);
    chmodSync(join(bin, nom), 0o755);
  }
  process.env["PATH"] = `${bin}:${avant.path ?? ""}`;
  process.env["FAUX_JOURNAL"] = join(R, "faux.log");
  restaurerConfig = surchargerConfig({
    CONFIG_JSON_PATH: join(racine, "config.json"),
    DB_PATH: join(R, "user_db", "app.db"),
    DB_BACKEND: "sqlite",
    PROJECT_ROOT: R,
    SANDBOX_DIR: join(R, "sb"),
    MCP_SERVERS_DIR: join(R, "mcp"),
    SKINS_DIR: join(R, "skins"),
    USER_SKILLS_DIR: join(R, "skills"),
  });
  invalidateConfigCache();
  base = ouvrirBase({ backend: "sqlite", path: join(R, "user_db", "app.db") });
  await initialiserBase(base);
  await base.exec(
    "INSERT INTO users(id, username, pass_salt, pass_hash, created_at, is_admin) VALUES (1,'alice','s','h',0,0)," +
      "(2,'root','s','h',0,1)",
  );
  semer(V.entree.arbre);
  installerMetriquesBoucle((type, valeur, tags) => void metriques.push([type, valeur, tags]));
  reglerSauvegardeDistantePourTests({ horloge: () => V.entree.now });
});

afterAll(async () => {
  installerMetriquesBoucle(null);
  reglerSauvegardeDistantePourTests({ horloge: null });
  await base.fermer();
  restaurerConfig();
  invalidateConfigCache();
  process.umask(avant.umask);
  for (const [k, v] of [
    ["TZ", avant.tz],
    ["PATH", avant.path],
    ["FAUX_JOURNAL", avant.journal],
  ] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  rmSync(racine, { recursive: true, force: true });
});

const RETIRED_NORMALISATIONS = new Set([5, 6]);

/** Console routes whose recorded outcome the native HTTP layer refuses (D1, D3): reason, new status and reply, and the empty form a client sends to leave the state the recording left. */
const REFUS_NATIFS: Readonly<
  Record<number, { raison: string; attendu: [number, unknown]; rejoue?: string }>
> = {
  3: {
    raison: "restore without a file field: the 422 list (was a Pydantic 'missing')",
    attendu: [
      422,
      { detail: [{ type: "invalid_type", loc: ["body", "file"], msg: "champ requis", input: null }] },
    ],
  },
  14: {
    raison: "body that is not an object: 422 (Python read [] as an empty form and reset the settings)",
    attendu: [
      422,
      {
        detail: [{ type: "invalid_type", loc: ["body"], msg: "type invalide (objet attendu)", input: null }],
      },
    ],
    rejoue: "{}",
  },
  15: {
    raison: "unreadable body: the one 400 text",
    attendu: [400, { detail: "Corps JSON invalide." }],
  },
  17: {
    raison: "key body that is not an object: 422 (was 500)",
    attendu: [
      422,
      {
        detail: [{ type: "invalid_type", loc: ["body"], msg: "type invalide (objet attendu)", input: null }],
      },
    ],
  },
  19: {
    raison: "password is a text: the 422 list (was a 400 text)",
    attendu: [
      422,
      {
        detail: [
          {
            type: "invalid_type",
            loc: ["body", "password"],
            msg: "type invalide (texte attendu)",
            input: null,
          },
        ],
      },
    ],
  },
  33: {
    raison: "unreadable body: the one 400 text (was swallowed and sent the default scope)",
    attendu: [400, { detail: "Corps JSON invalide." }],
    rejoue: "{}",
  },
};

describe("sauvegarde, restauration et envoi distant (vecteurs du Python)", () => {
  it("archives des quatre périmètres : mêmes membres, dates, droits, avertissements, base, nom et traces", async () => {
    for (const scope of V.entree.scopes) {
      metriques = [];
      const { chemin, nom } = await makeBackupZip(base, scope, { maintenant: () => V.entree.now });
      const attendu = V.sauvegardes[scope];
      const [m, textes, baseLue] = await membres(chemin);
      const mode = statSync(chemin).mode & 0o777;
      rmSync(chemin);
      expect(
        {
          nom,
          mode,
          membres: m,
          textes: lignesTriees(textes),
          base: baseLue,
          metriques: metriques.map(([t, v, tags]) => [
            t,
            v,
            "bytes" in tags ? { ...tags, bytes: "<octets>" } : tags,
          ]),
        },
        scope,
      ).toEqual({
        ...attendu,
        textes: lignesTriees(
          Object.fromEntries(
            Object.entries(attendu?.textes ?? {}).map(([k, v]) => [k, nodeTexts(String(v))]),
          ),
        ),
      });
    }
  });

  it("restaurations : entrées écrites ou refusées, base remplacée par l'API de sauvegarde, arbre résultant", async () => {
    const cible = join(R, "cible", "app.db");
    mkdirSync(dirname(cible));
    for (const [i, [scope, entrees]] of V.entree.restaurations.entries()) {
      rmSync(cible, { force: true });
      const db = new Database(cible);
      db.exec("CREATE TABLE avant(x)");
      db.close();
      const z = join(R, "restore.zip");
      writeFileSync(z, fabriquer(entrees));
      const r = await restoreFromZip(
        z,
        scope,
        {
          dbPath: cible,
          userDbDir: join(R, "user_db"),
          sandboxDir: join(R, "sb"),
          memoryDir: join(R, "memoire"),
          mcpDir: join(R, "mcp"),
          skinsDir: join(R, "skins"),
          skillsDir: join(R, "skills"),
        },
        base,
        journalMuet,
      );
      // Écart voulu : une base remplacée coupe toutes les sessions (coupure globale de config.json), ce que la référence Python ne faisait pas.
      const cfg = JSON.parse(readFileSync(join(racine, "config.json"), "utf8")) as {
        security?: { session?: { global_min_ts?: number } };
      };
      expect(cfg.security?.session?.global_min_ts !== undefined, `restauration ${i}`).toBe(r.dbReplaced);
      writeFileSync(join(racine, "config.json"), "{}");
      const lu = new Database(cible, { readonly: true });
      const tables = lu
        .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
        .pluck()
        .all();
      const users = tables.includes("users")
        ? lu.prepare("SELECT id, username FROM users ORDER BY id").raw().all()
        : null;
      lu.close();
      expect(
        {
          restored: r.restored,
          errors: r.errors.map(norm),
          remplacee: r.dbReplaced,
          tables,
          users,
          arbre: arbre(),
        },
        `restauration ${i}`,
      ).toEqual(restorationAsWritten(V.restaurations[i]));
      rmSync(z);
    }
    rmSync(cible);
  });

  it("routes de la console : téléchargement, restauration, configuration, clé, mot de passe, test et envoi", async () => {
    const jDeTest = journalDeTest("admin");
    const app: FastifyInstance = await appTest({
      mode: "admin",
      familles: [creerFamilleSauvegarde({ base, journal: journalMuet, env })],
      gardes: gardesDeTest(base),
    });
    const journal = join(R, "faux.log");
    const lireJournal = (): string[] => {
      if (!existsSync(journal)) return [];
      const lignes = readFileSync(journal, "utf8").split("\n").filter(Boolean).map(norm);
      rmSync(journal);
      return lignes;
    };
    try {
      for (const [i, [methode, chemin, corps, envEtape]] of V.entree.routes.entries()) {
        for (const k of Object.keys(env)) delete env[k];
        Object.assign(env, envEtape ?? {});
        const headers: Record<string, string> = { "x-uid": "2" };
        // Écart voulu : les lectures tracées de la console exigent son en-tête (jamais envoyé par la référence Python).
        if (methode === "GET" && /^\/api\/admin\/backup(\?|$)/u.test(chemin))
          headers["x-elpis-console"] = "1";
        let payload: Buffer | string | undefined;
        if (corps !== null && typeof corps === "object" && !Array.isArray(corps) && "form" in corps) {
          const c = corps as {
            form: Record<string, string>;
            fichiers: [string, string, string | { zip: Entree[] }][];
          };
          const fichiers: Record<string, [string, Buffer, string]> = {};
          for (const [champ, nom, contenu] of c.fichiers)
            fichiers[champ] = [
              nom,
              typeof contenu === "string" ? Buffer.from(contenu) : fabriquer(contenu.zip),
              "application/zip",
            ];
          const f = formulaire(c.form, fichiers);
          payload = f.payload;
          Object.assign(headers, f.headers);
        } else if (corps !== null) {
          payload = typeof corps === "string" ? corps : pyJsonDumps(corps).replaceAll("<R>", R);
          headers["content-type"] = "application/json";
        }
        const configAvant = readFileSync(join(racine, "config.json"), "utf8");
        const debut = Date.now() / 1000;
        let r = await app.inject({
          method: methode as "GET",
          url: chemin,
          headers,
          ...(payload === undefined ? {} : { payload }),
        });
        const refus = REFUS_NATIFS[i];
        if (refus !== undefined) {
          expect([r.statusCode, r.json()], `route ${i} : ${refus.raison}`).toEqual(refus.attendu);
          expect(readFileSync(join(racine, "config.json"), "utf8"), `route ${i} : config intacte`).toBe(
            configAvant,
          );
          if (refus.rejoue === undefined) continue;
          r = await app.inject({ method: methode as "GET", url: chemin, headers, payload: refus.rejoue });
        }
        const entetes: Record<string, string> = {};
        for (const k of ["content-type", "content-disposition", "x-backup-incomplete", "cache-control"]) {
          const v = r.headers[k];
          if (v !== undefined)
            entetes[k] = norm(String(v).replace("application/json; charset=utf-8", "application/json"));
        }
        let corpsLu: unknown;
        if (r.headers["content-type"] === "application/zip") {
          const z = join(R, "telecharge.zip");
          writeFileSync(z, r.rawPayload);
          const zf = await LecteurZip.ouvrir(z);
          corpsLu = {
            membres: zf
              .noms()
              .filter((n) => !n.startsWith("audit/"))
              .toSorted(comparePointsDeCode),
          };
          await zf.fermer();
          rmSync(z);
        } else {
          try {
            corpsLu = JSON.parse(norm(r.body));
          } catch (e) {
            if (!(e instanceof SyntaxError)) throw e;
            corpsLu = norm(r.body);
          }
        }
        // Écart voulu : une base remplacée coupe toutes les sessions (`sessions_closed`, coupure globale de config.json), ce que la référence Python ne faisait pas.
        if (
          chemin === "/api/admin/restore" &&
          r.statusCode === 200 &&
          corpsLu !== null &&
          typeof corpsLu === "object"
        ) {
          const c = corpsLu as Dict;
          const coupees = c["sessions_closed"];
          delete c["sessions_closed"];
          expect(typeof coupees, `route ${i}`).toBe("boolean");
          if (coupees === true) {
            const apres = JSON.parse(readFileSync(join(racine, "config.json"), "utf8")) as {
              security: { session: { global_min_ts: number } };
            };
            expect(apres.security.session.global_min_ts).toBeGreaterThanOrEqual(debut);
            writeFileSync(join(racine, "config.json"), configAvant);
          }
        }
        const fichiers: Dict = {};
        for (const n of [".backup_ssh_key", ".backup_rsync_password"]) {
          const p = join(R, "user_db", n);
          if (existsSync(p)) fichiers[n] = [statSync(p).mode & 0o777, readFileSync(p, "utf8")];
        }
        const vu = {
          statut: r.statusCode,
          entetes,
          corps: corpsLu,
          faux: lireJournal(),
          depot: [...new Set(readdirSync(join(R, "dest")).map(norm))].toSorted(comparePointsDeCode),
          fichiers,
          config: jsonInOneSpelling(norm(readFileSync(join(racine, "config.json"), "utf8"))),
        };
        // Deviation: APP_MAX_RESTORE_MB that is not an integer is no override (the default ceiling applies, warned): the upload is read, and this one is not a ZIP.
        const enregistres = V.routes[i]?.["entetes"];
        const entetesEnregistres = typeof enregistres === "object" && enregistres !== null ? enregistres : {};
        const attendu =
          envEtape?.["APP_MAX_RESTORE_MB"] === "abc"
            ? {
                ...V.routes[i],
                statut: 400,
                entetes: { ...entetesEnregistres, "content-type": "application/json" },
                corps: { detail: "Fichier ZIP invalide" },
              }
            : V.routes[i];
        expect(vu, `route ${i} : ${methode} ${chemin}`).toEqual({
          ...attendu,
          config: jsonInOneSpelling(String(attendu?.["config"])),
        });
      }
      // Journal de sécurité : une ligne par action, aucun secret saisi (mot de passe rsync, clé privée).
      const vus = new Set(jDeTest.lignes().map((l) => l.action));
      for (const action of [
        "admin.backup.download",
        "admin.restore",
        "admin.restore.failed",
        "admin.backup.remote.update",
        "admin.backup.remote.key",
        "admin.backup.remote.password",
        "admin.backup.remote.test",
        "admin.backup.remote.send",
      ])
        expect(vus.has(action), action).toBe(true);
      expect(jDeTest.derniere("admin.backup.download")).toMatchObject({
        user_id: 2,
        details: { scope: "sandboxes" },
      });
      expect(jDeTest.derniere("admin.restore.failed").details).toMatchObject({ size: expect.any(Number) });
      expect(jDeTest.derniere("admin.backup.remote.update").details).toEqual({
        changed: expect.arrayContaining(["connector"]),
      });
      expect(jDeTest.derniere("admin.backup.remote.send").details).toEqual({ ok: expect.any(Boolean) });
      expect(jDeTest.lignes().every((l) => l.ip !== null)).toBe(true);
      const brut = jDeTest.brut();
      for (const secret of ["s3cret", "BEGIN OPENSSH PRIVATE KEY"]) expect(brut).not.toContain(secret);
    } finally {
      jDeTest.fermer();
      await app.close();
    }
  });

  it("sauvegarde complète : journal de sécurité archivé sous audit/, sauf backup.include_audit à faux", async () => {
    const audit = join(racine, "audit-sauvegarde");
    oublierConfigurationAudit();
    configureAudit({ service: "admin", auditDir: audit, hmacKeyPath: join(racine, "sans-cle") });
    try {
      writeFileSync(join(audit, "audit-2026-11-07.jsonl"), "{}\n");
      const noms = async (): Promise<string[]> => {
        const { chemin } = await makeBackupZip(base, "full", { maintenant: () => V.entree.now });
        const zf = await LecteurZip.ouvrir(chemin);
        const n = zf.noms().filter((x) => x.startsWith("audit/"));
        await zf.fermer();
        rmSync(chemin);
        return n;
      };
      expect(await noms()).toEqual(["audit/audit-2026-11-07.jsonl"]);
      writeFileSync(join(racine, "config.json"), JSON.stringify({ backup: { include_audit: false } }));
      invalidateConfigCache();
      expect(await noms()).toEqual([]);
    } finally {
      writeFileSync(join(racine, "config.json"), "{}");
      invalidateConfigCache();
      oublierConfigurationAudit();
    }
  });

  it("timeout_sec non numérique : retombe sur 300 sans lever", () => {
    expect(normalizeRemoteConfig({ timeout_sec: "abc" })["timeout_sec"]).toBe(300);
  });

  it("configuration distante : normalisation, validation, échéances, messages ssh et commandes", () => {
    V.entree.normalisations.forEach((brut, i) => {
      // Retired: a setting written with another type than its own (a number for a path or an address, a boolean for a user: Python str()).
      if (RETIRED_NORMALISATIONS.has(i)) return;
      let vu: Dict;
      try {
        vu = { ok: JSON.parse(norm(JSON.stringify(normalizeRemoteConfig(brut)))) as unknown };
      } catch (e) {
        vu = { erreur: (e as Error).name };
      }
      expect(vu, `normalisation ${i}`).toEqual(V.normalisations[i]);
    });
    expect(V.entree.validations.map((c) => validateRemoteConfig(normalizeRemoteConfig(c)))).toEqual(
      V.validations,
    );
    // Retired: 5 (`incomplete`, dropped by the normalization every caller applies) and 6 (a text number and 0 for false: Python side effects).
    const echeances = V.entree.echeances.map((c) => nextRunAt(normalizeRemoteConfig(c), V.entree.now));
    expect(echeances.slice(0, 5)).toEqual(V.echeances.slice(0, 5));
    expect(V.entree.erreurs_ssh.map(sshError)).toEqual(V.erreurs_ssh);
    const cfg = normalizeRemoteConfig({ host: "h", user: "u", remote_path: "/srv/b/", port: 2200 });
    expect(
      [
        buildTestArgv(cfg),
        buildSendArgv(cfg, "/tmp/x.zip", "b.zip"),
        buildRsyncTestArgv(cfg),
        buildRsyncSendArgv(cfg, "/tmp/x.zip", "b.zip"),
      ].map((a) => a.map(norm)),
    ).toEqual(V.argv);
  });
});
