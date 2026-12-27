// SPDX-License-Identifier: MIT
/** apps/core/src/appearance/ecritures.ts — skin writes: state in config.json under lock, folders put in place by rename, zip import and export, form, deletion (shared_infra/appearance/skins.py). */
import { randomBytes } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

import {
  ArchiveZip,
  dateHeureLocale,
  decoderUtf8,
  ecrireZip,
  encodeUtf8Strict,
  ErreurZip,
  estDict,
  estErreurValeur,
  safeSlice,
  statIfPresent,
} from "@elpis/common";
import type { Dict, EntreeZipEcrite, MembreZip } from "@elpis/common";
import { mettreAJourConfigJson, writeTextAtomic } from "@elpis/config";
import { SHIPPED_SKIN_TEXTS } from "@elpis/contracts";

import { journal } from "../journal";
import { t } from "../language";
import { estErreurOs, rmtree } from "../skills/chemins";
import { ownValue } from "./skin-schema";
import {
  ASSET_RE,
  assetNames,
  assetType,
  defautDe,
  defaultSkin,
  detectImage,
  dossierCssIntegres,
  dossierIntegre,
  EDITEUR_CSS,
  EXTRA_FILES,
  listSkins,
  MAX_ASSET_BYTES,
  MAX_ASSETS,
  MAX_CSS_BYTES,
  MAX_EXTRA_BYTES,
  MAX_JSON_BYTES,
  MAX_ZIP_BYTES,
  MAX_ZIP_FILES,
  MAX_ZIP_UNCOMPRESSED,
  oublierPlugin,
  readSheet,
  SELF_CLASS,
  SkinError,
  SkinExistsError,
  SkinNotFoundError,
  skinsDir,
  toutesLesSkins,
  validateCss,
  validateManifest,
} from "./skins";

const log = journal("skins");

/** config.json updated under lock; unreadable JSON: `SkinError`. */
function majConfig(mutateur: (cfg: Dict) => void): Promise<void> {
  return mettreAJourConfigJson(mutateur, (message) => new SkinError(message));
}

/** The `skins` section of the raw file (created when absent or null) with its `enabled` object; a value of another kind is refused rather than replaced. */
function sectionSkins(cfg: Dict): Dict {
  const existing = ownValue(cfg, "skins");
  if (existing !== undefined && existing !== null && !estDict(existing))
    throw new SkinError('config.json: the "skins" section is not an object: fix it before saving.');
  const sk: Dict = estDict(existing) ? existing : {};
  if (sk !== existing) cfg["skins"] = sk;
  const enabled = ownValue(sk, "enabled");
  if (enabled !== undefined && enabled !== null && !estDict(enabled))
    throw new SkinError('config.json: "skins.enabled" is not an object: fix it before saving.');
  if (!estDict(enabled)) sk["enabled"] = {};
  return sk;
}

/** Applies `enabled` (merged), `default` and `enforced`, each left as it is when null; the default skin is always on, turning it off is refused. */
export async function setState(
  enabled: unknown = null,
  defaut: unknown = null,
  enforced: boolean | null = null,
): Promise<void> {
  const connus = toutesLesSkins();
  const choix = enabled ?? null;
  const demande = defaut ?? null;
  if (choix !== null && !estDict(choix)) throw new SkinError("enabled: object {id: boolean} expected.");
  if (demande !== null && (typeof demande !== "string" || !connus.has(demande)))
    throw new SkinError("Unknown default skin.");
  const ids = choix === null ? [] : Object.keys(choix);
  for (const sid of ids) if (!connus.has(sid)) throw new SkinError(`Unknown skin: ${sid}.`);
  await majConfig((cfg) => {
    const sk = sectionSkins(cfg);
    const actuel = ownValue(sk, "default");
    const effectif = demande ?? defautDe(connus, typeof actuel === "string" ? actuel : null);
    const en = sk["enabled"] as Dict;
    for (const sid of ids) {
      if (sid === "") continue;
      const v = (choix as Dict)[sid] === true;
      if (!v && sid === effectif) throw new SkinError("The default skin cannot be turned off.");
      en[sid] = v;
    }
    if (demande !== null) {
      sk["default"] = demande;
      if (demande) en[demande as string] = true;
    }
    if (enforced !== null) sk["enforced"] = enforced;
  });
}

async function oublierEtat(skinId: string): Promise<void> {
  await majConfig((cfg) => {
    delete (sectionSkins(cfg)["enabled"] as Dict)[skinId];
  });
}

async function marquerDesactive(skinId: string): Promise<void> {
  await majConfig((cfg) => {
    (sectionSkins(cfg)["enabled"] as Dict)[skinId] = false;
  });
}

function manifesteJson(norm: Dict): string {
  return `${JSON.stringify(norm, null, 2)}\n`;
}

const suffixe = (): string => randomBytes(4).toString("hex");

/** Complete folder written aside then put in place by rename; true if a skin existed (overwritten). */
export async function ecrireNouveauDossier(
  norm: Dict,
  css: string | null,
  images: ReadonlyMap<string, Buffer>,
  annexes: ReadonlyMap<string, Buffer>,
  ecraser: boolean,
  racine: string = skinsDir(),
): Promise<boolean> {
  mkdirSync(racine, { recursive: true });
  const id = norm["id"] as string;
  const dest = path.posix.join(racine, id);
  const existait = statIfPresent(dest) !== undefined;
  if (existait && !ecraser) throw new SkinExistsError(`A skin "${id}" already exists.`);
  let tmp: string | null = path.posix.join(racine, `.tmp-${id}-${suffixe()}`);
  try {
    mkdirSync(tmp);
    writeFileSync(path.posix.join(tmp, "skin.json"), encodeUtf8Strict(manifesteJson(norm)));
    if (css) writeFileSync(path.posix.join(tmp, "skin.css"), encodeUtf8Strict(css));
    if (images.size > 0) {
      mkdirSync(path.posix.join(tmp, "assets"));
      for (const [nom, octets] of images) writeFileSync(path.posix.join(tmp, "assets", nom), octets);
    }
    for (const [nom, octets] of annexes) writeFileSync(path.posix.join(tmp, nom), octets);
    if (existait) {
      const ancien = path.posix.join(racine, `.old-${id}-${suffixe()}`);
      renameSync(dest, ancien);
      renameSync(tmp, dest);
      await rmtree(ancien, true);
    } else {
      renameSync(tmp, dest);
    }
    tmp = null;
  } finally {
    if (tmp !== null) await rmtree(tmp, true);
  }
  return existait;
}

function vueAdmin(skinId: string): Dict {
  for (const s of listSkins(true)) if (s["id"] === skinId) return s;
  throw new SkinNotFoundError("Unknown skin.");
}

/** Members kept from the archive, by normalised path; dangerous paths, links and encrypted archives refused. */
function membresRetenus(zf: ArchiveZip): Map<string, MembreZip> {
  const infos = zf.membres.filter((i) => !i.nom.endsWith("/"));
  if (infos.length === 0) throw new SkinError("Empty archive.");
  if (infos.length > MAX_ZIP_FILES)
    throw new SkinError(`Too many files (${infos.length} > ${MAX_ZIP_FILES}).`);
  if (infos.reduce((s, i) => s + Math.max(0, i.taille), 0) > MAX_ZIP_UNCOMPRESSED)
    throw new SkinError("Uncompressed content too large.");
  const membres = new Map<string, MembreZip>();
  for (const i of infos) {
    const arc = i.nom.replaceAll("\\", "/");
    if (arc.includes("\0") || arc.startsWith("/") || /^[A-Za-z]:/.test(arc))
      throw new SkinError(`Unsafe archive path: ${JSON.stringify(safeSlice(arc, 0, 80))}.`);
    const parties = arc.split("/").filter((p) => p !== "" && p !== ".");
    if (parties.length === 0) continue;
    if (parties.includes(".."))
      throw new SkinError(`Unsafe archive path (zip-slip): ${safeSlice(arc, 0, 80)}.`);
    if (parties[0] === "__MACOSX" || parties.some((p) => p.startsWith("."))) continue;
    if (((i.attributsExternes >>> 16) & 0o170000) === 0o120000)
      throw new SkinError(`Symbolic link refused: ${safeSlice(arc, 0, 80)}.`);
    if (i.drapeaux & 0x1) throw new SkinError("Encrypted archive refused.");
    membres.set(parties.join("/"), i);
  }
  return membres;
}

/** Installs a skin from a zip (skin.json at the root or in a single folder); a new skin arrives disabled. */
export async function importZip(octets: Uint8Array, overwrite = false): Promise<Dict> {
  if (octets.length === 0) throw new SkinError("Empty file.");
  if (octets.length > MAX_ZIP_BYTES)
    throw new SkinError(`Archive too large (${Math.floor(MAX_ZIP_BYTES / 1048576)} MB at most).`);
  let zf: ArchiveZip;
  try {
    zf = new ArchiveZip(octets);
  } catch (e) {
    if (e instanceof ErreurZip && e.type === "BadZipFile")
      throw new SkinError("This file is not a .zip archive.");
    throw e;
  }
  const membres = membresRetenus(zf);
  let prefixe: string;
  if (membres.has("skin.json")) prefixe = "";
  else {
    const racines = new Set([...membres.keys()].map((k) => k.split("/")[0] ?? ""));
    const [seule] = racines;
    if (racines.size === 1 && seule !== undefined && membres.has(`${seule}/skin.json`)) prefixe = `${seule}/`;
    else throw new SkinError("skin.json not found (at the root or in a single folder).");
  }
  let manifesteBrut: Buffer | null = null;
  let cssBrut: Buffer | null = null;
  let editeurBrut: Buffer | null = null;
  const images = new Map<string, Buffer>();
  const annexes = new Map<string, Buffer>();
  for (const [k, info] of membres) {
    if (!k.startsWith(prefixe)) throw new SkinError(`File outside the skin folder: ${safeSlice(k, 0, 80)}.`);
    const rel = k.slice(prefixe.length);
    const parties = rel.split("/");
    let plafond: number;
    if (rel === "skin.json") plafond = MAX_JSON_BYTES;
    else if (rel === "skin.css" || rel === EDITEUR_CSS) plafond = MAX_CSS_BYTES;
    else if (EXTRA_FILES.includes(rel)) plafond = MAX_EXTRA_BYTES;
    else if (parties.length === 2 && parties[0] === "assets") {
      if (!ASSET_RE.test(parties[1] ?? ""))
        throw new SkinError(`Image refused: ${safeSlice(rel, 0, 80)} (png, jpg, webp or gif; no SVG).`);
      plafond = MAX_ASSET_BYTES;
    } else {
      throw new SkinError(
        `File not allowed: ${safeSlice(rel, 0, 80)} (allowed: skin.json, skin.css, editeur.css, ` +
          "assets/*.png|jpg|webp|gif, README, LICENSE).",
      );
    }
    const trop = `${rel}: too large (${Math.floor(plafond / 1024)} KB at most).`;
    if (info.taille > plafond) throw new SkinError(trop);
    const blob = zf.lire(info);
    if (blob.length > plafond) throw new SkinError(trop);
    if (rel === "skin.json") manifesteBrut = blob;
    else if (rel === "skin.css") cssBrut = blob;
    else if (rel === EDITEUR_CSS) editeurBrut = blob;
    else if (EXTRA_FILES.includes(rel)) annexes.set(rel, blob);
    else images.set(parties[1] ?? "", blob);
  }
  if (images.size > MAX_ASSETS) throw new SkinError(`Too many images (${images.size} > ${MAX_ASSETS}).`);
  for (const [nom, blob] of images)
    if (detectImage(blob.subarray(0, 16)) !== assetType(nom))
      throw new SkinError(`assets/${nom}: content does not match the extension.`);
  let manifeste: unknown;
  try {
    manifeste = JSON.parse(decoderUtf8(manifesteBrut ?? Buffer.alloc(0)));
  } catch (e) {
    if (e instanceof SyntaxError || estErreurValeur(e)) throw new SkinError("skin.json: invalid JSON.");
    throw e;
  }
  let cssTexte: string | null = null;
  if (cssBrut !== null) {
    try {
      cssTexte = decoderUtf8(cssBrut);
    } catch (e) {
      if (estErreurValeur(e)) throw new SkinError("skin.css: UTF-8 expected.");
      throw e;
    }
    if (estDict(manifeste)) {
      const announced = ownValue(manifeste, "css");
      if (announced === undefined || announced === null || announced === "") manifeste["css"] = "skin.css";
    }
    validateCss(cssTexte, new Set(images.keys()));
  }
  if (editeurBrut !== null) {
    let editeurTexte: string;
    try {
      editeurTexte = decoderUtf8(editeurBrut);
    } catch (e) {
      if (estErreurValeur(e)) throw new SkinError(`${EDITEUR_CSS}: UTF-8 expected.`);
      throw e;
    }
    validateCss(editeurTexte, new Set(images.keys()), EDITEUR_CSS);
    annexes.set(EDITEUR_CSS, editeurBrut);
  }
  const norm = validateManifest(manifeste, { hasCss: cssTexte !== null });
  const id = norm["id"] as string;
  const existait = await ecrireNouveauDossier(norm, cssTexte, images, annexes, overwrite);
  if (!existait) await marquerDesactive(id);
  log.info(`[skins] skin ${id} imported (${images.size} image(s))`);
  return vueAdmin(id);
}

/** Creation (`update` absent) or update of a skin imported from the console; existing images are kept. */
export async function saveFromEditor(payload: unknown): Promise<Dict> {
  if (!estDict(payload)) throw new SkinError("JSON object expected.");
  const miseAJour = payload["update"] === true || payload["update"] === 1;
  const cssTexte = payload["css"] ?? "";
  if (typeof cssTexte !== "string") throw new SkinError("Advanced CSS: text expected.");
  const hasCss = cssTexte.trim() !== "";
  // Absent from the body: the editor sheet stays as it is; empty: removed.
  const editeurTexte: unknown = payload["editeur_css"] ?? null;
  if (editeurTexte !== null && typeof editeurTexte !== "string")
    throw new SkinError("Editor CSS: text expected.");
  const hasEditeur = typeof editeurTexte === "string" && editeurTexte.trim() !== "";
  const manifeste: Dict = {};
  for (const k of [
    "id",
    "label",
    "description",
    "version",
    "author",
    "license",
    "darkBase",
    "swatch",
    "tokens",
    "brand",
  ])
    manifeste[k] = payload[k] ?? null;
  if (hasCss) manifeste["css"] = "skin.css";
  const norm = validateManifest(manifeste, { hasCss });
  const id = norm["id"] as string;
  const dest = path.posix.join(skinsDir(), id);
  if (miseAJour && statIfPresent(dest)?.isDirectory() !== true)
    throw new SkinNotFoundError("Skin to edit not found.");
  if (!miseAJour) {
    if (statIfPresent(dest) !== undefined) throw new SkinExistsError(`A skin "${id}" already exists.`);
    if (hasCss) validateCss(cssTexte, new Set());
    const annexes = new Map<string, Buffer>();
    if (hasEditeur) {
      validateCss(editeurTexte, new Set(), EDITEUR_CSS);
      annexes.set(EDITEUR_CSS, encodeUtf8Strict(editeurTexte));
    }
    await ecrireNouveauDossier(norm, hasCss ? cssTexte : null, new Map(), annexes, false);
    await marquerDesactive(id);
  } else {
    if (hasCss) validateCss(cssTexte, new Set(assetNames(dest)));
    if (hasEditeur) validateCss(editeurTexte, new Set(assetNames(dest)), EDITEUR_CSS);
    writeTextAtomic(path.posix.join(dest, "skin.json"), manifesteJson(norm));
    if (hasCss) writeTextAtomic(path.posix.join(dest, "skin.css"), cssTexte);
    else {
      try {
        unlinkSync(path.posix.join(dest, "skin.css"));
      } catch (e) {
        if ((e as { code?: unknown }).code !== "ENOENT") throw e;
      }
    }
    if (hasEditeur) writeTextAtomic(path.posix.join(dest, EDITEUR_CSS), editeurTexte);
    else if (editeurTexte !== null) {
      try {
        unlinkSync(path.posix.join(dest, EDITEUR_CSS));
      } catch (e) {
        if ((e as { code?: unknown }).code !== "ENOENT") throw e;
      }
    }
  }
  return vueAdmin(id);
}

/** Deletes an imported skin (never a built-in one, never the default skin). */
export async function deleteSkin(skinId: string): Promise<void> {
  const e = toutesLesSkins().get(skinId);
  if (e === undefined) throw new SkinNotFoundError("Unknown skin.");
  if (e.builtin) throw new SkinError("A built-in skin cannot be deleted: turn it off.");
  if (skinId === defaultSkin()) throw new SkinError("This is the default skin: choose another one first.");
  const racine = skinsDir();
  const dest = path.posix.join(racine, skinId);
  const ancien = path.posix.join(racine, `.old-${skinId}-${suffixe()}`);
  renameSync(dest, ancien);
  await rmtree(ancien, true);
  oublierPlugin(dest);
  await oublierEtat(skinId);
  log.info(`[skins] skin ${skinId} deleted`);
}

function entreeEcrite(nom: string, texte: string): EntreeZipEcrite {
  return {
    nom,
    donnees: encodeUtf8Strict(texte),
    dateHeure: dateHeureLocale(Date.now()),
    attributsExternes: (0o600 << 16) >>> 0,
  };
}

/** Regular file (symbolic link excluded) put in the archive with its date and permissions. */
function entreeFichier(chemin: string, nom: string): EntreeZipEcrite {
  const st = statSync(chemin);
  return {
    nom,
    donnees: readFileSync(chemin),
    dateHeure: dateHeureLocale(st.mtimeMs),
    attributsExternes: ((st.mode & 0xffff) << 16) >>> 0,
  };
}

/** `Path.is_symlink()`: false if absent, other OS errors throw. */
function estLien(chemin: string): boolean {
  try {
    return lstatSync(chemin).isSymbolicLink();
  } catch (e) {
    if (["ENOENT", "ENOTDIR", "EBADF", "ELOOP"].includes(String((e as { code?: unknown }).code)))
      return false;
    throw e;
  }
}

/** Editor sheet of a built-in skin for its template: its selectors target the skin itself; empty if it has none. */
function feuilleEditeurModele(skinId: string): string {
  let css: string;
  try {
    css = readSheet(path.posix.join(dossierIntegre(skinId), EDITEUR_CSS));
  } catch (x) {
    if (estErreurOs(x)) return "";
    throw x;
  }
  return skinId
    ? css.replaceAll(`.elpis-skin-${skinId}`, () => SELF_CLASS)
    : css.replaceAll('body:not([class*="elpis-skin-"])', () => `body${SELF_CLASS}`);
}

/** (file name, bytes) of a skin's zip in the import format; a built-in one is exported as the `<id>-perso` template. */
export function exportZip(skinId: string): [string, Buffer] {
  const e = toutesLesSkins().get(skinId);
  if (e === undefined) throw new SkinNotFoundError("Unknown skin.");
  if (e.builtin) {
    const nouveau = `${skinId || "ardoise"}-perso`;
    let css = "";
    if (skinId) {
      try {
        css = readSheet(path.posix.join(dossierCssIntegres(), skinId, "skin.css"));
      } catch (x) {
        if (!estErreurOs(x)) throw x;
      }
      css = css.replaceAll(`.elpis-skin-${skinId}`, () => SELF_CLASS);
    }
    const texts = SHIPPED_SKIN_TEXTS.get(skinId);
    const name = texts?.label ? t(texts.label) : e.label || nouveau;
    const man: Dict = {
      id: nouveau,
      label: t("server:skins.copy_name", { name: safeSlice(name, 0, 32) }),
      description: safeSlice(texts ? t(texts.desc) : e.desc, 0, 200),
      version: "1.0.0",
      author: "",
      license: "MIT",
      darkBase: e.darkBase,
      swatch: e.sw.length > 0 ? [...e.sw] : ["#0f172a", "#f8fafc", "#2563eb"],
      tokens: { light: {}, dark: {} },
    };
    if (css) man["css"] = "skin.css";
    if (e.brand !== undefined) man["brand"] = { ...e.brand };
    const entrees = [entreeEcrite(`${nouveau}/skin.json`, manifesteJson(man))];
    if (css) entrees.push(entreeEcrite(`${nouveau}/skin.css`, css));
    const editeur = feuilleEditeurModele(skinId);
    if (editeur) entrees.push(entreeEcrite(`${nouveau}/${EDITEUR_CSS}`, editeur));
    return [`skin-${nouveau}.zip`, ecrireZip(entrees)];
  }
  const d = path.posix.join(skinsDir(), skinId);
  const entrees: EntreeZipEcrite[] = [];
  for (const nom of ["skin.json", "skin.css", EDITEUR_CSS, ...EXTRA_FILES]) {
    const p = path.posix.join(d, nom);
    if (statIfPresent(p)?.isFile() === true && !estLien(p))
      entrees.push(entreeFichier(p, `${skinId}/${nom}`));
  }
  for (const nom of assetNames(d)) {
    const p = path.posix.join(d, "assets", nom);
    if (!estLien(p)) entrees.push(entreeFichier(p, `${skinId}/assets/${nom}`));
  }
  return [`skin-${skinId}.zip`, ecrireZip(entrees)];
}
