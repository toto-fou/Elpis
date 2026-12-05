// SPDX-License-Identifier: MIT
/** apps/core/test/apparence.test.ts — moteur des skins et routes /api/skins rejoués (vecteurs), verrou de config.json, ordre des gardes. */
import { createHash } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createUser } from "@elpis/auth";
import { ArchiveZip, HttpError, isErrno, parseJsonLongInts } from "@elpis/common";
import { surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { cheminVerrou, VerrouFichier } from "@elpis/locks";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { deleteSkin, exportZip, importZip, saveFromEditor, setState } from "../src/appearance/ecritures";
import {
  ASSET_RE,
  assetPath,
  assetType,
  blocJetons,
  builtinSkins,
  checkTokenValue,
  defaultSkin,
  detectImage,
  listSkins,
  mascotIds,
  mascotsCatalogue,
  normalizeManifest,
  pluginSkins,
  reecrireCss,
  renderCss,
  resolveUserSkin,
  SkinError,
  skinDetail,
  validateCss,
  validateManifest,
  viderCachesSkins,
} from "../src/appearance/skins";
import { creerFamilleApparence } from "../src/appearance/routes";
import { appTest } from "./aides";

type Resultat = { resultat?: unknown; erreur?: string; message?: string };

/** Read with `parseJsonLongInts`: a recorded input may hold an integer beyond 2^53. */
const V = parseJsonLongInts(readFileSync(new URL("./vecteurs/skins.json", import.meta.url), "utf-8")) as {
  noms_images: { nom: string; valide: boolean; type: string | null }[];
  jetons: ({ valeur: unknown } & Resultat)[];
  css: ({ texte: unknown; images: string[] | null; reecrit?: string } & Resultat)[];
  manifestes: ({ donnees: unknown; has_css: boolean } & Resultat)[];
  images: { tete: string; type: string | null }[];
  blocs: string[];
  operations: [string, unknown[]][];
  ids: Record<string, number>;
  sortie: (Resultat & { config: string; arbre: [string, string][] })[];
};

function sha1(octets: Buffer | string): string {
  return createHash("sha1").update(octets).digest("hex");
}

function texteDe(v: unknown): unknown {
  if (v !== null && typeof v === "object" && "repeter" in v) {
    const { repeter, fois } = v as { repeter: string; fois: number };
    return repeter.repeat(fois);
  }
  return v;
}

/** The value as JSON data, each revision `?v=<10 hex>` (it follows the real date of the files) replaced by a marker. */
function sansRevision(v: unknown): unknown {
  const texte = JSON.stringify(v ?? null).replace(/\?v=[0-9a-f]{10}/gu, "?v=<rev>");
  return JSON.parse(texte) as unknown;
}

/** Résultat (en JSON) ou refus (nom et message de l'erreur). */
async function capturer(f: () => unknown): Promise<Resultat> {
  try {
    return { resultat: sansRevision(await f()) };
  } catch (e) {
    if (e instanceof SkinError) return { erreur: e.name, message: e.message };
    throw e;
  }
}

/** The ids of the built-in skins: their entries, files and sheets belong to the registry, not to these rows. */
const idsIntegres = (): Set<string> => new Set(builtinSkins().map((e) => e.id));

/** The value without the list entries that are built-in skins (an object with a built-in `id`). */
function sansIntegres(v: unknown): unknown {
  if (Array.isArray(v))
    return v
      .filter(
        (x) =>
          !(x !== null && typeof x === "object" && idsIntegres().has(String((x as { id?: unknown }).id))),
      )
      .map(sansIntegres);
  if (v !== null && typeof v === "object")
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, sansIntegres(x)]));
  return v;
}

describe("manifest refusals", () => {
  it("objects without a prototype (as the JSON reader of a request gives) read like any object", () => {
    const tokens = Object.setPrototypeOf({ light: Object.setPrototypeOf({ "--a": "1" }, null) }, null);
    expect(
      normalizeManifest({ id: "brume", label: "Brume", swatch: ["#1", "#2", "#3"], tokens }).tokens,
    ).toEqual({
      light: { "--a": "1" },
      dark: {},
    });
  });

  const base = { id: "brume", label: "Brume", swatch: ["#1", "#2", "#3"] };
  it("the first refused token in object order is the one named", () => {
    const light = { "--a": "}", "--b": "url(x)" };
    expect(() => normalizeManifest({ ...base, tokens: { light } })).toThrow("Jetons clairs --a");
  });
});

describe("validations pures (vecteurs)", () => {
  it("noms d'images : ASCII seulement, extension et type", () => {
    for (const c of V.noms_images) {
      expect(ASSET_RE.test(c.nom), JSON.stringify(c.nom)).toBe(c.valide);
      if (c.valide) expect(assetType(c.nom)).toBe(c.type);
    }
  });

  it("valeurs de jetons", async () => {
    for (const c of V.jetons) {
      const { valeur, ...attendu } = c;
      const vu = await capturer(() => checkTokenValue(valeur, "Jeton"));
      expect(vu, JSON.stringify(valeur)).toEqual(attendu);
    }
  });

  it("feuilles : refus, messages et réécriture des url()", async () => {
    for (const c of V.css) {
      const { texte, images, reecrit, ...attendu } = c;
      const t = texteDe(texte);
      const vu = await capturer(() => validateCss(t, images === null ? null : new Set(images)));
      if (typeof texte === "object" && texte !== null && vu.resultat !== undefined)
        vu.resultat = sha1(reecrireCss(t as string, "brume"));
      expect(vu, JSON.stringify(texte).slice(0, 120)).toEqual(attendu);
      if (reecrit !== undefined) {
        const r = reecrireCss(t as string, "brume");
        expect(typeof texte === "object" ? sha1(r) : r).toBe(reecrit);
      }
    }
  });

  it("manifestes normalisés (ordre des clés compris) ou refusés", async () => {
    for (const c of V.manifestes) {
      const { donnees, has_css, ...attendu } = c;
      const vu = await capturer(() => validateManifest(donnees, { hasCss: has_css }));
      expect(vu, JSON.stringify(donnees)).toEqual(attendu);
    }
  });

  it("a stored skin whose label is 40 emoji still loads; a new import of it is refused", () => {
    const astralCase = V.manifestes.find((c) => /[\u{10000}-\u{10FFFF}]/u.test(JSON.stringify(c.donnees)));
    if (astralCase === undefined) throw new Error("vector with an astral manifest not found");
    const { donnees, has_css } = astralCase;
    const label = (donnees as { label: string }).label;
    expect(normalizeManifest(donnees, { hasCss: has_css }).label).toBe(label);
    expect(() => validateManifest(donnees, { hasCss: has_css })).toThrow("Nom : 40 caractères au plus.");
    const dossier = mkdtempSync(join(tmpdir(), "elpis-skin-stocke-"));
    const restaurer = surchargerConfig({ SKINS_DIR: dossier });
    try {
      viderCachesSkins();
      mkdirSync(join(dossier, "brume"));
      writeFileSync(join(dossier, "brume", "skin.json"), JSON.stringify(donnees));
      expect(pluginSkins().map((e) => e["label"])).toEqual([label]);
    } finally {
      restaurer();
      viderCachesSkins();
      rmSync(dossier, { recursive: true, force: true });
    }
  });

  it("types d'images d'après les octets, blocs de jetons", () => {
    for (const c of V.images) expect(detectImage(Buffer.from(c.tete, "hex")), c.tete).toBe(c.type);
    expect([
      blocJetons("body.x", { "--a": "1", "--radius": "2px" }),
      blocJetons("body.x", { "--radius": "2px", "--radius-md": "3px" }),
      blocJetons("body.x", { "--b": "c" }),
    ]).toEqual(V.blocs);
  });
});

/** Arbre de SKINS_DIR trié composant par composant, liens non suivis, fichiers par leur empreinte. */
function arbre(racine: string): [string, string][] {
  const out: [string[], string][] = [];
  const parcourir = (dossier: string, parties: string[]): void => {
    for (const nom of readdirSync(dossier)) {
      const chemin = join(dossier, nom);
      const st = lstatSync(chemin);
      const rel = [...parties, nom];
      if (st.isSymbolicLink()) out.push([rel, `-> ${readlinkSync(chemin)}`]);
      else if (st.isFile()) out.push([rel, sha1(readFileSync(chemin))]);
      else if (st.isDirectory()) parcourir(chemin, rel);
    }
  };
  try {
    parcourir(racine, []);
  } catch (e) {
    if (!isErrno(e, "ENOENT")) throw e;
    return [];
  }
  out.sort(([a], [b]) => {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      const [x, y] = [a[i] ?? "", b[i] ?? ""];
      if (x !== y) return x < y ? -1 : 1;
    }
    return a.length - b.length;
  });
  return out.map(([p, v]) => [p.join("/"), v]);
}

/** Dates de skin.json et skin.css figées (la révision `rev` en dépend). */
function figer(racine: string): void {
  let dossiers: string[];
  try {
    dossiers = readdirSync(racine);
  } catch (e) {
    if (!isErrno(e, "ENOENT")) throw e;
    return;
  }
  for (const d of dossiers)
    for (const nom of ["skin.json", "skin.css"]) {
      const p = join(racine, d, nom);
      try {
        if (lstatSync(p).isFile()) utimesSync(p, 1_700_000_000, 1_700_000_000);
      } catch (e) {
        if (!isErrno(e, "ENOENT")) throw e;
      }
    }
}

interface RouteVue {
  statut: number;
  entetes: Record<string, string>;
  corps: string | null;
  taille: number;
  sha1: string;
}

/** Réponse au format des vecteurs : statut, en-têtes de contenu et de sécurité, corps lisible, taille et empreinte. */
function vueRoute(statut: number, entetes: Record<string, unknown>, corps: Buffer): RouteVue {
  const garde: Record<string, string> = {};
  for (const k of [
    "content-type",
    "etag",
    "cache-control",
    "x-content-type-options",
    "content-security-policy",
  ]) {
    const v = entetes[k];
    if (v !== undefined) garde[k] = String(v);
  }
  const type = String(garde["content-type"] ?? "");
  const image =
    corps.subarray(0, 4).equals(Buffer.from("89504e47", "hex")) ||
    corps.subarray(0, 3).equals(Buffer.from("GIF"));
  const lisible = type.startsWith("application/json") || (corps.length < 512 && !image);
  return {
    statut,
    entetes: garde,
    corps: lisible ? corps.toString("utf-8") : null,
    taille: corps.length,
    sha1: sha1(corps),
  };
}

const gardes = {
  session: (req: { headers: Record<string, unknown>; utilisateur?: unknown }) => {
    const uid = req.headers["x-uid"];
    if (!uid) throw new HttpError(401, "not logged in");
    req.utilisateur = { id: Number(uid), username: null };
  },
};

describe("scénario du moteur et routes /api/skins (vecteurs)", () => {
  let dossier: string;
  let racine: string;
  let config: string;
  let t: BaseDeTest;
  let app: FastifyInstance;
  let restaurer: () => void;

  beforeAll(async () => {
    dossier = mkdtempSync(join(tmpdir(), "elpis-skins-"));
    racine = join(dossier, "user_skins");
    config = join(dossier, "config.json");
    writeFileSync(config, "{}");
    restaurer = surchargerConfig({ CONFIG_JSON_PATH: config, SKINS_DIR: racine });
    viderCachesSkins();
    t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    await createUser(t.base, "admin", "mdp-admin", { isAdmin: 1 });
    await createUser(t.base, "alice", "mdp-alice", { isAdmin: 0 });
    app = await appTest({ familles: [creerFamilleApparence({ base: t.base, mode: "admin" })], gardes });
  });

  afterAll(async () => {
    restaurer();
    viderCachesSkins();
    await app.close();
    await t.fermer();
    rmSync(dossier, { recursive: true, force: true });
  });

  it("chaque opération rend le même résultat, le même config.json et les mêmes fichiers", async () => {
    let etag: string | undefined;
    const exportsTs = new Map<string, Buffer>();
    for (const [i, [nom, args]] of V.operations.entries()) {
      const attendu = V.sortie[i];
      if (!attendu) throw new Error(`sortie ${i} absente`);
      let vu: Resultat;
      switch (nom) {
        case "import_zip":
          vu = await capturer(() => importZip(Buffer.from(args[0] as string, "base64"), args[1] as boolean));
          break;
        case "reimporter":
          vu = await capturer(() => importZip(exportsTs.get(args[0] as string) ?? Buffer.alloc(0)));
          break;
        case "delete":
          vu = await capturer(() => deleteSkin(args[0] as string));
          break;
        case "export_zip":
          vu = await capturer(() => {
            const [n, octets] = exportZip(args[0] as string);
            exportsTs.set(args[0] as string, octets);
            const zf = new ArchiveZip(octets);
            const entrees = zf.membres.map((m) => [m.nom, sha1(zf.lire(m))]);
            // The built-in skin's own files belong to the registry: only its names are recorded.
            return { nom: n, entrees: args[0] === "elpis" ? entrees.map(([f]) => f) : entrees };
          });
          break;
        case "asset_path":
          vu = await capturer(() => {
            const p = assetPath(args[0], args[1]);
            return p === null ? null : p.slice(realpathSync(racine).length + 1);
          });
          break;
        case "fichier":
          mkdirSync(join(racine, args[0] as string, ".."), { recursive: true });
          writeFileSync(join(racine, args[0] as string), Buffer.from(args[1] as string, "hex"));
          vu = { resultat: null };
          break;
        case "lien":
          symlinkSync(args[1] as string, join(racine, args[0] as string));
          vu = { resultat: null };
          break;
        case "route": {
          const [qui, chemin, inm] = args as [string | null, string, string | null];
          const entetes: Record<string, string> = qui ? { "x-uid": String(V.ids[qui]) } : {};
          if (inm !== null) entetes["if-none-match"] = inm === "@etag" ? (etag ?? "") : inm;
          const r = await app.inject({ method: "GET", url: chemin, headers: entetes });
          if (r.headers.etag) etag = String(r.headers.etag);
          if (chemin === "/api/skins/elpis/skin.css") {
            // The built-in sheet is covered by the registry tests: only the status is recorded.
            vu = { resultat: { statut: r.statusCode } };
          } else if (chemin === "/api/skins" && r.statusCode === 200) {
            // The list holds the built-in entries and its etag follows them: both are left out.
            const corps = Buffer.from(JSON.stringify(sansIntegres(r.json())));
            const { etag: _etag, ...entetesVue } = vueRoute(r.statusCode, r.headers, corps).entetes;
            vu = { resultat: { ...vueRoute(r.statusCode, r.headers, corps), entetes: entetesVue } };
          } else vu = { resultat: vueRoute(r.statusCode, r.headers, r.rawPayload) };
          break;
        }
        default: {
          const fonctions: Record<string, (...a: unknown[]) => unknown> = {
            list_skins: (inclure) => sansIntegres(listSkins(inclure as boolean)),
            default_skin: () => defaultSkin(),
            mascots_catalogue: () => mascotsCatalogue(),
            resolve_user_skin: (v) => resolveUserSkin(v),
            render_css: (id) => renderCss(id as string),
            skin_detail: (id) => skinDetail(id as string),
            set_state: (en, d) => setState(en, d),
            save_from_editor: (p) => saveFromEditor(p),
          };
          const f = fonctions[nom];
          if (!f) throw new Error(`opération inconnue : ${nom}`);
          vu = await capturer(() => f(...args));
        }
      }
      figer(racine);
      const libelle = `opération ${i} : ${nom} ${JSON.stringify(args).slice(0, 80)}`;
      const obtenu = {
        ...vu,
        config: readFileSync(config, "utf-8"),
        arbre: arbre(racine),
      };
      expect(obtenu, libelle).toEqual(attendu);
    }
  });
});

describe("état, verrou de config.json et replis", () => {
  let dossier: string;
  let config: string;
  let restaurer: () => void;

  beforeEach(() => {
    dossier = mkdtempSync(join(tmpdir(), "elpis-skins-etat-"));
    config = join(dossier, "config.json");
    writeFileSync(config, JSON.stringify({ autre: { garde: 1.0 } }));
    restaurer = surchargerConfig({ CONFIG_JSON_PATH: config, SKINS_DIR: join(dossier, "user_skins") });
    viderCachesSkins();
  });

  afterEach(() => {
    restaurer();
    viderCachesSkins();
    rmSync(dossier, { recursive: true, force: true });
  });

  it("deux écritures simultanées : aucune perdue, le reste de config.json intact, verrou rendu", async () => {
    await Promise.all([setState({ kiki: true }), setState({ pingouins: false }), setState(null, "emeraude")]);
    const disque = JSON.parse(readFileSync(config, "utf-8")) as Record<string, unknown>;
    expect(disque).toEqual({
      autre: { garde: 1 },
      skins: { enabled: { kiki: true, pingouins: false, emeraude: true }, default: "emeraude" },
    });
    expect(() => lstatSync(cheminVerrou(config))).toThrow();
  });

  it("verrou tenu ailleurs : l'écriture attend qu'il soit rendu", async () => {
    const verrou = new VerrouFichier(cheminVerrou(config));
    await verrou.acquerir();
    let fini = false;
    const ecriture = setState({ kiki: true }).then(() => {
      fini = true;
    });
    await new Promise((r) => setTimeout(r, 150));
    expect(fini).toBe(false);
    await verrou.rendre();
    await ecriture;
    expect(resolveUserSkin("kiki")).toBe("kiki");
  });

  it("verrou vide hérité de flock : repris, l'écriture passe", async () => {
    writeFileSync(cheminVerrou(config), "");
    utimesSync(cheminVerrou(config), 1_600_000_000, 1_600_000_000);
    await setState({ kiki: true });
    expect(resolveUserSkin("kiki")).toBe("kiki");
  });

  it("config.json illisible : refus lisible, fichier inchangé", async () => {
    writeFileSync(config, "{ pas du json");
    await expect(setState({ kiki: true })).rejects.toThrow("config.json est illisible");
    expect(readFileSync(config, "utf-8")).toBe("{ pas du json");
  });

  it("registres illisibles : repli Elpis + Ardoise et mascottes d'origine", () => {
    const r = surchargerConfig({ PROJECT_ROOT: dossier });
    try {
      viderCachesSkins();
      expect(builtinSkins().map((s) => s["id"])).toEqual(["elpis", ""]);
      expect(mascotIds()).toEqual(["boite_or", "flamme", "flamme_bleue", "fantome", "elpis"]);
    } finally {
      r();
    }
  });
});

describe("gardes avant validation (écart E15)", () => {
  it("anonyme : 401 avant le refus de l'identifiant ou du nom d'image", async () => {
    const t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    const app = await appTest({ familles: [creerFamilleApparence({ base: t.base, mode: "admin" })], gardes });
    try {
      for (const url of ["/api/skins/Brume/skin.css", "/api/skins/brume/assets/x.svg"])
        expect((await app.inject({ method: "GET", url })).statusCode, url).toBe(401);
    } finally {
      await app.close();
      await t.fermer();
    }
  });
});
