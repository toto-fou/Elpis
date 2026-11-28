// SPDX-License-Identifier: MIT
/** apps/core/test/cli/admin-skins-runs.test.ts — /api/admin/skins et /api/admin/runs rejouées contre le routeur admin Python (vecteurs) ; SQLite et PostgreSQL pour les agrégats. */
import { createHash } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ArchiveZip, comparePointsDeCode, pyJsonLoads } from "@elpis/common";
import { surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest, PG_DE_TEST } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { viderCachesSkins } from "../../src/appearance/skins";
import { creerFamilleAdminRuns } from "../../src/admin/routes-runs";
import { creerFamilleAdminSkins } from "../../src/admin/routes-skins";
import { appTest } from "../aides";
import { journalDeTest } from "../audit-log/aides-journal";
import { sansFusion } from "../ecart-fusion-skins";
import { sansEnteteSpdx } from "../ecart-spdx-css";
import { comptesDeTest, formulaire, gardesDeTest } from "./aides";
import { jsonInOneSpelling } from "../vecteurs-moteur";

type Dict = Record<string, unknown>;
interface Vue {
  statut: number;
  entetes: Record<string, string>;
  corps: { json?: unknown; texte?: string | null; zip?: [string, string][] };
  config?: string;
  arbre?: [string, string][];
}
type OpSkin = [string, string, string, Dict | null] | [string, string, string] | [string];
type GraineRun = [
  string,
  string,
  number,
  string,
  number,
  string,
  number,
  number,
  number,
  number,
  number | null,
  number | null,
];
/** Run requests whose parameter is not ASCII digits: not replayed; admin/http-inputs-characterization.test.ts pins the native 422. */
const RETIRED_RUN_REQUESTS: ReadonlyMap<number, string> = new Map([
  [8, "`hours=abc`: a 422 in the native shape"],
  [9, "`hours=2.5`: a 422 in the native shape"],
  [12, "empty `hours`: a 422 in the native shape"],
  [32, "`user_id=abc`: a 422 in the native shape"],
  [33, "empty `user_id`: a 422 in the native shape"],
  [39, "`limit=x`: a 422 in the native shape"],
  [43, "`hours=abc&limit=x`: a 422 in the native shape"],
]);

/** Run requests whose parameter Python read as an integer: replayed with the digits a client sends. */
const NATIVE_RUN_URLS: ReadonlyMap<number, string> = new Map([
  [11, "/api/admin/runs/accounts?hours=2"],
  [13, "/api/admin/runs/accounts?hours=3"],
  [14, "/api/admin/runs/accounts?hours=2"],
  [15, "/api/admin/runs/accounts?hours=10"],
]);

const TEXTE = readFileSync(new URL("../vecteurs/admin-skins-runs.json", import.meta.url), "utf-8");
const V = pyJsonLoads(TEXTE, { mode: "natif" }) as {
  skins_ops: OpSkin[];
  skins: (Vue | null)[];
  graines_runs: GraineRun[];
  req_runs: [string, string][];
  runs: Vue[];
  now: number;
  ids: Record<string, number>;
};

const T0 = 1_700_000_000;

function sha1(octets: Buffer | string): string {
  return createHash("sha1").update(octets).digest("hex");
}

/** A system error (it carries an errno code), as opposed to a bug in the test. */
function isOsError(e: unknown): boolean {
  return e instanceof Error && "code" in e && typeof e.code === "string";
}

/** `Path.is_file()` sur un lien exclu : une boucle ou une erreur d'E/S rend faux. */
function estFichierSansLien(p: string): boolean {
  try {
    return lstatSync(p).isFile();
  } catch (e) {
    if (!isOsError(e)) throw e;
    return false;
  }
}

function estDossier(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch (e) {
    if (!isOsError(e)) throw e;
    return false;
  }
}

function figer(racine: string): void {
  if (!estDossier(racine)) return;
  for (const d of readdirSync(racine)) {
    for (const nom of ["skin.json", "skin.css"]) {
      const p = join(racine, d, nom);
      if (estFichierSansLien(p)) utimesSync(p, T0, T0);
    }
  }
}

function arbre(racine: string): [string, string][] {
  const sortie: [string, string][] = [];
  if (!estDossier(racine)) return sortie;
  const parcourir = (rel: string): void => {
    for (const nom of readdirSync(join(racine, rel))) {
      const r = rel ? `${rel}/${nom}` : nom;
      const p = join(racine, r);
      const l = lstatSync(p);
      if (l.isSymbolicLink()) sortie.push([r, `-> ${readlinkSync(p)}`]);
      else if (l.isDirectory()) {
        sortie.push([r, "<dossier>"]);
        parcourir(r);
      } else if (l.isFile() && nom !== "editeur.css") sortie.push([r, sha1(readFileSync(p))]);
    }
  };
  parcourir("");
  return sortie.filter(([, v]) => v !== "<dossier>").sort((a, b) => comparePointsDeCode(a[0], b[0]));
}

function vue(r: { statusCode: number; headers: Dict; rawPayload: Buffer; body: string }): Vue {
  const entetes: Record<string, string> = {};
  for (const k of ["content-type", "cache-control", "content-disposition"]) {
    const v = r.headers[k];
    if (v !== undefined)
      entetes[k] = String(v).replace("application/json; charset=utf-8", "application/json");
  }
  const type = entetes["content-type"] ?? "";
  let corps: Vue["corps"];
  if (type.startsWith("application/zip")) {
    const z = new ArchiveZip(r.rawPayload);
    corps = {
      // Écart voulu avec le Python : un modèle exporté emporte aussi la feuille d'éditeur.
      zip: z.membres
        .filter((m) => !m.nom.endsWith("/editeur.css"))
        .map((m) => [m.nom, sha1(m.nom.endsWith(".css") ? sansEnteteSpdx(z.lire(m)) : z.lire(m))]),
    };
  } else if (type.startsWith("application/json")) {
    // Écart voulu avec le Python : le lien vers la feuille d'éditeur d'un skin lui est inconnu.
    const sans = r.body
      .replace(/,\s*"editor_css_url":\s*"[^"]*"/gu, "")
      // Écart voulu avec le Python : la liste des exécutions renvoie aussi son total et sa fenêtre.
      .replace(/,"total":\d+,"offset":\d+,"limit":\d+\}$/u, "}");
    corps = { json: JSON.parse(sans), texte: "content-disposition" in entetes ? r.body : null };
  } else {
    corps = { texte: r.body };
  }
  return { statut: r.statusCode, entetes, corps };
}

/** The recorded export is Python's two-space JSON (whole floats spelled `1.0`); the console writes the same document as native two-space JSON. */
function nativeExport(v: Vue | undefined): Vue | undefined {
  const texte = v?.corps.texte;
  if (v === undefined || v.corps.json === undefined || typeof texte !== "string") return v;
  return { ...v, corps: { ...v.corps, texte: JSON.stringify(JSON.parse(texte), null, 2) } };
}

function sansRevision(v: unknown): unknown {
  return JSON.parse(JSON.stringify(v).replace(/\?v=[0-9a-f]{10}/gu, "?v=<rev>"));
}

/** 422 (D1): the recording's Pydantic items for an absent file ("missing") or a text sent as a file ("value_error") are the native items on the same field. */
function enChampRequis(valeur: unknown): unknown {
  if (Array.isArray(valeur)) return valeur.map(enChampRequis);
  if (valeur === null || typeof valeur !== "object") return valeur;
  const o = valeur as Record<string, unknown>;
  if (o["type"] === "missing" && o["msg"] === "Field required")
    return { ...o, type: "invalid_type", msg: "champ requis" };
  if (o["type"] === "value_error" && String(o["msg"]).startsWith("Value error, Expected UploadFile"))
    return { loc: o["loc"], type: "invalid_type", msg: "type invalide (objet attendu)", input: null };
  return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, enChampRequis(v)]));
}

describe("routes /api/admin/skins (vecteurs du routeur admin Python)", () => {
  let dossier: string;
  let racine: string;
  let config: string;
  let t: BaseDeTest;
  let app: FastifyInstance;
  let restaurer: () => void;

  beforeAll(async () => {
    dossier = mkdtempSync(join(tmpdir(), "elpis-admin-skins-"));
    racine = join(dossier, "user_skins");
    config = join(dossier, "config.json");
    writeFileSync(config, "{}");
    restaurer = surchargerConfig({ CONFIG_JSON_PATH: config, SKINS_DIR: racine });
    viderCachesSkins();
    t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    expect(await comptesDeTest(t.base)).toEqual(V.ids);
    app = await appTest({
      mode: "admin",
      familles: [creerFamilleAdminSkins()],
      gardes: gardesDeTest(t.base),
    });
  });

  afterAll(async () => {
    restaurer();
    viderCachesSkins();
    await app.close();
    await t.fermer();
    rmSync(dossier, { recursive: true, force: true });
  });

  /**
   * Retired rows (4.4 vector rule, step 4.8), operation → status (and the native body leaving the recorded state):
   * a body that is not an object, a state that is not `{id: boolean}`, an editor body without its tokens are the
   * body schema's 422; an unreadable body is the one 400; the import's `overwrite` word refusals keep the 422 with
   * the shared French message.
   */
  const RETIRED: ReadonlyMap<number, { status: number; restore?: unknown }> = new Map<
    number,
    { status: number; restore?: unknown }
  >([
    [4, { status: 400 }],
    [5, { status: 422 }],
    [6, { status: 422 }],
    [7, { status: 422 }],
    [11, { status: 422, restore: { enabled: { kiki: false, elpis: true }, default: "elpis" } }],
    [13, { status: 422 }],
    [14, { status: 422 }],
    [23, { status: 400 }],
    [27, { status: 422 }],
    [28, { status: 422 }],
  ]);

  it("chaque requête rend le même statut, les mêmes en-têtes et corps, le même config.json et les mêmes fichiers", async () => {
    for (const [i, op] of V.skins_ops.entries()) {
      const attendu = V.skins[i];
      if (op[0] === "racine-boucle") {
        renameSync(racine, join(dossier, "user_skins.bak"));
        symlinkSync("user_skins", racine);
        continue;
      }
      if (op[0] === "lien") {
        const p = join(racine, op[1] as string);
        mkdirSync(join(p, ".."), { recursive: true });
        symlinkSync(op[2] as string, p);
        continue;
      }
      const [qui, methode, chemin, corps] = op as [string, string, string, Dict | null];
      const headers: Record<string, string> = qui === "anonyme" ? {} : { "x-uid": String(V.ids[qui]) };
      let payload: Buffer | undefined;
      if (corps && "json" in corps) {
        payload = Buffer.from(JSON.stringify(corps["json"]));
        headers["content-type"] = "application/json";
      } else if (corps && "brut" in corps) {
        payload = Buffer.from(corps["brut"] as string);
        headers["content-type"] = "application/json";
      } else if (corps && "form" in corps) {
        const champs = corps["form"] as Record<string, string>;
        const fichiers: Record<string, [string, Buffer, string]> = {};
        if (corps["fichier"] !== null)
          fichiers["file"] = [
            "skin.zip",
            Buffer.from(corps["fichier"] as string, "base64"),
            "application/zip",
          ];
        else if (Object.keys(champs).length === 0)
          fichiers["autre"] = ["x.txt", Buffer.from("x"), "text/plain"];
        const f = formulaire(champs, fichiers);
        payload = f.payload;
        Object.assign(headers, f.headers);
      }
      const r = await app.inject({
        method: methode as "GET",
        url: chemin,
        headers,
        ...(payload ? { payload } : {}),
      });
      const retired = RETIRED.get(i);
      if (retired !== undefined) {
        expect(r.statusCode, `opération ${i} (retired row) : ${r.body.slice(0, 200)}`).toBe(retired.status);
        if (retired.restore !== undefined) {
          const native = await app.inject({
            method: methode as "PUT",
            url: chemin,
            headers: { ...headers, "content-type": "application/json" },
            payload: JSON.stringify(retired.restore),
          });
          expect(native.statusCode, `opération ${i} (native body)`).toBe(200);
        }
        figer(racine);
        continue;
      }
      const v = sansRevision(vue(r)) as Vue;
      figer(racine);
      const libelle = `opération ${i} : ${methode} ${chemin.slice(0, 60)} ${JSON.stringify(corps).slice(0, 60)}`;
      const { config: configAttendue, arbre: arbreAttendu, ...reponse } = attendu as Vue;
      expect(sansFusion(v), libelle).toEqual(sansFusion(enChampRequis(reponse) as Vue));
      expect(jsonInOneSpelling(readFileSync(config, "utf-8")), `${libelle} : config.json`).toBe(
        configAttendue === undefined ? undefined : jsonInOneSpelling(configAttendue),
      );
      expect(arbre(racine), `${libelle} : fichiers`).toEqual(arbreAttendu);
    }
  });
});

for (const moteur of ["sqlite", "postgres"] as const) {
  describe.skipIf(moteur === "postgres" && !PG_DE_TEST)(`routes /api/admin/runs (${moteur})`, () => {
    let t: BaseDeTest;
    let app: FastifyInstance;

    beforeAll(async () => {
      t = ouvrirBaseDeTest(moteur);
      await initialiserBase(t.base);
      expect(await comptesDeTest(t.base)).toEqual(V.ids);
      for (const [rid, kind, uid, parent, age, statut, i, o, pf, dc, cpu, mem] of V.graines_runs) {
        await t.base.run(
          "INSERT INTO runs(id, kind, user_id, parent_id, started_at, ended_at, status, input_tokens, " +
            "output_tokens, prefill_ms, decode_ms, sandbox_cpu_peak, sandbox_mem_peak_mb, chat_id, model, " +
            "tool_families) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
          [
            rid,
            kind,
            uid,
            parent,
            V.now - age,
            V.now - age + 1.5,
            statut,
            i,
            o,
            pf,
            dc,
            cpu,
            mem,
            `c-${rid}`,
            "m",
            '{"fs": 2}',
          ],
        );
      }
      app = await appTest({
        mode: "admin",
        familles: [creerFamilleAdminRuns({ base: t.base, maintenant: () => V.now })],
        gardes: gardesDeTest(t.base),
      });
    });

    afterAll(async () => {
      await app.close();
      await t.fermer();
    });

    it("agrégats, liste filtrée, chronologie et export (chronologie de B1-20b) comme le Python", async () => {
      const jDeTest = journalDeTest("admin");
      for (const [i, [qui, recorded]] of V.req_runs.entries()) {
        if (RETIRED_RUN_REQUESTS.has(i)) continue;
        const chemin = NATIVE_RUN_URLS.get(i) ?? recorded;
        const headers: Record<string, string> = qui === "anonyme" ? {} : { "x-uid": String(V.ids[qui]) };
        // Écart voulu : les lectures tracées de la console exigent son en-tête (jamais envoyé par la référence Python).
        if (/^\/api\/admin\/runs\/[^/]+\/export/u.test(chemin)) headers["x-elpis-console"] = "1";
        const r = await app.inject({ method: "GET", url: chemin, headers });
        expect(vue(r), `requête ${i} : ${qui} ${chemin}`).toEqual(nativeExport(V.runs[i]));
      }
      // Journal de sécurité : seul l'export réussi (admin, exécution connue) laisse une ligne.
      expect(jDeTest.de("admin.runs.export").map((l) => l.details)).toEqual([{ run_id: "chat-aaa" }]);
      expect(jDeTest.derniere("admin.runs.export").ip).not.toBeNull();
      jDeTest.fermer();
    });
  });
}
