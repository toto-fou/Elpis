// SPDX-License-Identifier: MIT
/** apps/core/src/appearance/skins.ts — registre des skins intégrés et importés : validation, état d'instance, feuille rendue, images servies (shared_infra/appearance/skins.py). */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import type { Stats } from "node:fs";

import {
  BLANC_PY,
  comparePointsDeCode,
  copieProfondePy,
  decoderUtf8,
  encoderUtf8Py,
  ErreurDecodage,
  estAlnumPy,
  estDict,
  estErreurValeur,
  lireTextePy,
  pyJsonLoads,
  reprPy,
  warnThrottled,
  safeSlice,
} from "@elpis/common";
import type { Dict } from "@elpis/common";
import { config, configFile, pyJoin, realpathPy } from "@elpis/config";

import { journal } from "../journal";
import { estErreurOs } from "../skills/chemins";
import {
  ownValue,
  parseAliasTable,
  parseBuiltinRegistry,
  parseMascotRegistry,
  traceUnreadable,
} from "./skin-schema";
import type { AliasSkin, MascotEntry, SkinEntry } from "./skin-schema";

export type { AliasSkin, MascotEntry, SkinEntry } from "./skin-schema";

const log = journal("skins");

/** Refus lisible, rendu tel quel à l'administrateur. */
export class SkinError extends Error {
  override name = "SkinError";
}

export class SkinExistsError extends SkinError {
  override name = "SkinExistsError";
}

export class SkinNotFoundError extends SkinError {
  override name = "SkinNotFoundError";
}

export const ID_RE = /^[a-z][a-z0-9_-]{1,31}$/;
export const TOKEN_RE = /^--[a-z0-9-]{1,48}$/;
/** `re.I | re.A` : casse ASCII seulement (Phase 0, 676e766). */
export const ASSET_RE =
  /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}\.(?:[Pp][Nn][Gg]|[Jj][Pp][Ee]?[Gg]|[Ww][Ee][Bb][Pp]|[Gg][Ii][Ff])$/;
const VERSION_RE = /^[0-9A-Za-z.+-]{1,20}$/;
const LICENSE_RE = /^[A-Za-z0-9.+ ()-]{1,40}$/;

export const MAX_TOKEN_VALUE = 200;
export const MAX_TOKENS_PER_MODE = 300;
export const MAX_CSS_BYTES = 256 * 1024;
export const MAX_ASSET_BYTES = 2 * 1024 * 1024;
export const MAX_ASSETS = 50;
export const MAX_JSON_BYTES = 256 * 1024;
export const MAX_EXTRA_BYTES = 64 * 1024;
export const MAX_ZIP_BYTES = 50 * 1024 * 1024;
export const MAX_ZIP_UNCOMPRESSED =
  MAX_ASSETS * MAX_ASSET_BYTES + 2 * MAX_CSS_BYTES + MAX_JSON_BYTES + 4 * MAX_EXTRA_BYTES;
export const MAX_ZIP_FILES = MAX_ASSETS + 8;
export const EXTRA_FILES: readonly string[] = ["README.md", "LICENSE", "LICENSE.txt", "LICENSE.md"];
/** Feuille de l'éditeur lié au skin : facultative, sa présence suffit ; sans elle, éditeur classique. */
export const EDITEUR_CSS = "editeur.css";

/** `.elpis-skin-self` désigne le skin lui-même dans sa feuille (réécrit au rendu). */
export const SELF_ID = "self";
export const SELF_CLASS = `.elpis-skin-${SELF_ID}`;
/** Classe des habillages personnels : un skin importé ne peut pas la prendre. */
export const ID_PERSO = "perso";

const AT_RULES_OK: ReadonlySet<string> = new Set([
  "media",
  "supports",
  "keyframes",
  "-webkit-keyframes",
  "layer",
  "container",
]);
const AT_RULES_ADMIS = [...AT_RULES_OK]
  .sort(comparePointsDeCode)
  .map((a) => `@${a}`)
  .join(", ");

const RADIUS_DERIVES: readonly (readonly [string, string])[] = [
  ["--radius-sm", "calc(var(--radius) - 4px)"],
  ["--radius-md", "calc(var(--radius) - 2px)"],
  ["--radius-lg", "var(--radius)"],
  ["--radius-xl", "calc(var(--radius) + 4px)"],
];

const IMAGE_EXT_TYPE: Readonly<Record<string, string>> = {
  png: "png",
  jpg: "jpeg",
  jpeg: "jpeg",
  webp: "webp",
  gif: "gif",
};
export const IMAGE_MIME: Readonly<Record<string, string>> = {
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};

/** The two skins served when the built-in registry cannot be read. */
function builtinRepli(): SkinEntry[] {
  return [
    {
      id: "elpis",
      label: "Elpis",
      desc: "",
      darkBase: false,
      sw: ["#f3efe8", "#fcfbf9", "#b88a3d"],
      builtin: true,
      enabled_by_default: true,
    },
    {
      id: "",
      label: "Ardoise",
      desc: "",
      darkBase: false,
      sw: ["#0f172a", "#f8fafc", "#2563eb"],
      builtin: true,
      enabled_by_default: true,
    },
  ];
}

/** The five mascots served when the mascot registry cannot be read. */
function mascottesRepli(): MascotEntry[] {
  return [
    { id: "boite_or", label: "Coffre" },
    { id: "flamme", label: "Flamme" },
    { id: "flamme_bleue", label: "Flamme bleue", apercu: false },
    { id: "fantome", label: "Fantôme" },
    { id: "elpis", label: "Elpis" },
  ];
}

export function manifesteIntegres(): string {
  return pyJoin(config.PROJECT_ROOT, "frontend/css/skins/skins.json");
}

export function dossierCssIntegres(): string {
  return pyJoin(config.PROJECT_ROOT, "frontend/css/skins");
}

export function registreMascottes(): string {
  return pyJoin(config.PROJECT_ROOT, "frontend/assets/mascotte/mascottes.json");
}

/** Dossier des skins importés, relu à chaque appel. */
export function skinsDir(): string {
  return config.SKINS_DIR;
}

const IGNORES = new Set(["ENOENT", "ENOTDIR", "EBADF", "ELOOP"]);

/** `Path.stat()` des tests `is_file`/`is_dir`/`exists` : `null` si absent, les autres erreurs d'OS lèvent. */
function statPy(chemin: string): Stats | null {
  try {
    return statSync(chemin);
  } catch (e) {
    if (IGNORES.has(String((e as { code?: unknown }).code))) return null;
    throw e;
  }
}

export function estFichierPy(chemin: string): boolean {
  return statPy(chemin)?.isFile() ?? false;
}

export function estDossierPy(chemin: string): boolean {
  return statPy(chemin)?.isDirectory() ?? false;
}

export function existePy(chemin: string): boolean {
  return statPy(chemin) !== null;
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

const cacheJson = new Map<string, [string, unknown]>();
const cachePlugins = new Map<string, [string, SkinEntry]>();

/** Aide de test : caches remis à zéro, comme `_PLUGIN_CACHE.clear()`. */
export function viderCachesSkins(): void {
  cacheJson.clear();
  cachePlugins.clear();
}

/** JSON relu seulement si le fichier a changé (mtime en ns, taille) ; rendu en copie. */
function lireJsonEnCache(chemin: string): unknown {
  const st = statSync(chemin, { bigint: true });
  const cle = `${st.mtimeNs}:${st.size}`;
  const vu = cacheJson.get(chemin);
  if (vu && vu[0] === cle) return copieProfondePy(vu[1]);
  const donnees = pyJsonLoads(lireTextePy(chemin));
  cacheJson.set(chemin, [cle, donnees]);
  return copieProfondePy(donnees);
}

function estControle(c: string): boolean {
  const p = c.codePointAt(0) ?? 0;
  return p < 32 || p === 127;
}

/** Trimmed text without control characters; its length is checked apart (`checkManifestLimits`). */
function texteNettoye(v: unknown, ou: string, requis = false): string {
  const brut = v ?? "";
  if (typeof brut !== "string") throw new SkinError(`${ou} : texte attendu.`);
  const t = brut.trim();
  if (requis && !t) throw new SkinError(`${ou} : obligatoire.`);
  if (Array.from(t).some(estControle)) throw new SkinError(`${ou} : caractère de contrôle interdit.`);
  return t;
}

/** Refuses a manifest text longer than `maxlen` UTF-16 units. */
function borner(t: string, ou: string, maxlen: number): void {
  if (t.length > maxlen) throw new SkinError(`${ou} : ${maxlen} caractères au plus.`);
}

/** `_detect_image` : type d'image d'après les premiers octets. */
export function detectImage(tete: Uint8Array): string | null {
  const t = Buffer.from(tete.buffer, tete.byteOffset, tete.byteLength);
  const debut = (octets: string): boolean =>
    t.subarray(0, octets.length / 2).equals(Buffer.from(octets, "hex"));
  if (debut("ffd8ff")) return "jpeg";
  if (debut("89504e470d0a1a0a")) return "png";
  if (debut("474946383761") || debut("474946383961")) return "gif";
  if (
    t.length >= 12 &&
    t.subarray(0, 4).toString("latin1") === "RIFF" &&
    t.subarray(8, 12).toString("latin1") === "WEBP"
  )
    return "webp";
  return null;
}

/** `png` / `jpeg` / `webp` / `gif` d'après l'extension d'un nom déjà validé par `ASSET_RE`. */
export function assetType(nom: string): string {
  const extension = (nom.split(".").at(-1) ?? "").toLowerCase();
  const type = Object.hasOwn(IMAGE_EXT_TYPE, extension) ? IMAGE_EXT_TYPE[extension] : undefined;
  if (type === undefined) throw new Error(`extension d'image inconnue : ${nom}`);
  return type;
}

const CARACTERES_INTERDITS = new Set([";", "{", "}", "<", ">", "\\"]);
const MOTS_INTERDITS = [
  "url(",
  "@",
  "expression",
  "/*",
  "*/",
  "image-set",
  "image(",
  "src(",
  "javascript:",
  "element(",
  "cross-fade",
];

/** Trimmed, non-empty token value; its length is checked apart. */
function valeurRognee(value: unknown, ou: string): string {
  if (typeof value !== "string") throw new SkinError(`${ou} : valeur texte attendue.`);
  const v = value.trim();
  if (!v) throw new SkinError(`${ou} : valeur vide.`);
  return v;
}

/** CSS token value that cannot leave its declaration or load a resource; no length cap. */
function jetonSansLimite(v: string, ou: string): string {
  if (Array.from(v).some((c) => CARACTERES_INTERDITS.has(c) || estControle(c)))
    throw new SkinError(`${ou} : caractère interdit (; { } < > \\).`);
  const bas = v.toLowerCase();
  for (const mot of MOTS_INTERDITS)
    if (bas.includes(mot)) throw new SkinError(`${ou} : « ${mot} » interdit dans une valeur.`);
  return v;
}

/** A CSS token value being created or edited: capped at `MAX_TOKEN_VALUE` UTF-16 units, then checked. */
export function checkTokenValue(value: unknown, ou: string): string {
  const v = valeurRognee(value, ou);
  borner(v, ou, MAX_TOKEN_VALUE);
  return jetonSansLimite(v, ou);
}

/** One token of a manifest: a valid name and a checked value, or `SkinError`. */
function jetonVerifie(nom: string, valeur: unknown, ou: string): string {
  if (!TOKEN_RE.test(nom))
    throw new SkinError(
      `${ou} : nom de jeton invalide ${reprPy(safeSlice(nom, 0, 60))} (--minuscules-chiffres-tirets).`,
    );
  return jetonSansLimite(valeurRognee(valeur, `${ou} ${nom}`), `${ou} ${nom}`);
}

/** Tokens of one mode of a manifest being created or imported: all valid, or `SkinError`. */
function jetonsVerifies(brut: unknown, ou: string): Record<string, string> {
  if (brut === null || brut === undefined) return {};
  if (!estDict(brut)) throw new SkinError(`${ou} : objet {"--jeton": "valeur"} attendu.`);
  const noms = Object.keys(brut);
  if (noms.length > MAX_TOKENS_PER_MODE)
    throw new SkinError(`${ou} : ${MAX_TOKENS_PER_MODE} jetons au plus.`);
  const out: Record<string, string> = {};
  for (const nom of noms) out[nom] = jetonVerifie(nom, brut[nom], ou);
  return out;
}

/** Tokens of one mode of a stored manifest: a token that does not read is left out, traced; the count is not capped. */
function jetonsLus(brut: unknown, ou: string, skinId: string): Record<string, string> {
  if (brut === null || brut === undefined) return {};
  if (!estDict(brut)) {
    traceUnreadable(`skin ${skinId}`, `tokens ${ou}`);
    return {};
  }
  const out: Record<string, string> = {};
  for (const nom of Object.keys(brut)) {
    try {
      out[nom] = jetonVerifie(nom, brut[nom], ou);
    } catch (e) {
      if (!(e instanceof SkinError)) throw e;
      traceUnreadable(`skin ${skinId}`, `a token of ${ou}`);
    }
  }
  return out;
}

// Échappement CSS : seulement vers une ponctuation (`\72` = « r » écrirait `url(` sans l'écrire).
const ECHAPPEMENT = new RegExp(`\\\\(?:([0-9a-fA-F]{1,6})${BLANC_PY}?|(.)|$)`, "gsu");
const COMMENTAIRE = /\/\*.*?\*\//gsu;
const URL_CSS = new RegExp(`url\\(${BLANC_PY}*(['"]?)(.*?)\\1${BLANC_PY}*\\)`, "gisu");
// `re.I` Unicode de Python : i ↔ U+0130 U+0131, s ↔ U+017F, k ↔ U+212A, comme dans `_DATA_IMG_RE`.
const DATA_IMG =
  /^[dD][aA][tT][aA]:[iI\u0130\u0131][mM][aA][gG][eE]\/(?:[pP][nN][gG]|[jJ][pP][eE][gG]|[wW][eE][bB][pP]|[gG][iI\u0130\u0131][fF])(?:;[bB][aA][sS\u017f][eE]64)?,[A-Za-z0-9+/=%._\-\u0130\u0131\u017f\u212a]*$/u;
const REF_ASSET = /^(?:\.\/)?assets\/([^/\\?#]+)$/u;
const AT_RULE = /@(-?[a-zA-Z][a-zA-Z-]*)/g;
const BEHAVIOR = new RegExp(`behavior${BLANC_PY}*:`, "u");
const INTERDITS_CSS: readonly (readonly [string, string])[] = [
  ["</", "« </ » interdit"],
  ["@import", "@import interdit"],
  ["expression(", "expression() interdit"],
  ["-moz-binding", "-moz-binding interdit"],
  ["javascript:", "javascript: interdit"],
  ["vbscript:", "vbscript: interdit"],
  ["image-set(", "image-set() interdit"],
  ["image(", "image() interdit"],
  ["src(", "src() interdit"],
  ["element(", "element() interdit"],
  ["cross-fade(", "cross-fade() interdit"],
];

/** Feuille d'un skin validée et rendue telle quelle ; `assetNames` : images disponibles (`null` : non vérifié) ; `fichier` : nom cité dans les refus. */
export function validateCss(
  texte: unknown,
  assetNames: ReadonlySet<string> | null = null,
  fichier = "skin.css",
): string {
  if (texte === null || texte === undefined) return "";
  if (typeof texte !== "string") throw new SkinError(`${fichier} : texte attendu.`);
  if (encoderUtf8Py(texte).length > MAX_CSS_BYTES)
    throw new SkinError(`${fichier} : ${Math.floor(MAX_CSS_BYTES / 1024)} Ko au plus.`);
  if (texte.includes("\0")) throw new SkinError(`${fichier} : octet nul interdit.`);
  for (const m of texte.matchAll(ECHAPPEMENT)) {
    let c = m[2] ?? "";
    if (m[1]) {
      const point = parseInt(m[1], 16);
      c = point <= 0x10ffff ? String.fromCodePoint(point) : "";
    }
    if (!c || estAlnumPy(c) || c === "\r" || c === "\n" || c === "\0")
      throw new SkinError(`${fichier} : échappement « \\ » autorisé seulement pour une ponctuation.`);
  }
  const sansCommentaires = texte.replace(COMMENTAIRE, " ");
  if (sansCommentaires.includes("/*")) throw new SkinError(`${fichier} : commentaire non refermé.`);
  for (const source of [texte.toLowerCase(), sansCommentaires.toLowerCase()]) {
    for (const [mot, motif] of INTERDITS_CSS)
      if (source.includes(mot)) throw new SkinError(`${fichier} : ${motif}.`);
    if (BEHAVIOR.test(source)) throw new SkinError(`${fichier} : behavior interdit.`);
  }
  for (const m of sansCommentaires.matchAll(AT_RULE)) {
    const regle = m[1] ?? "";
    if (!AT_RULES_OK.has(regle.toLowerCase()))
      throw new SkinError(`${fichier} : @${regle} interdit (admis : ${AT_RULES_ADMIS}).`);
  }
  const urls = [...texte.matchAll(URL_CSS)];
  if (urls.length !== texte.toLowerCase().split("url(").length - 1)
    throw new SkinError(`${fichier} : url() mal formée.`);
  for (const m of urls) {
    const arg = (m[2] ?? "").trim();
    if (DATA_IMG.test(arg)) continue;
    const a = REF_ASSET.exec(arg);
    const nom = a?.[1];
    if (nom !== undefined && ASSET_RE.test(nom)) {
      if (assetNames !== null && !assetNames.has(nom))
        throw new SkinError(`${fichier} : image absente du paquet : assets/${nom}.`);
      continue;
    }
    throw new SkinError(
      `${fichier} : url() refusée (${reprPy(safeSlice(arg, 0, 60))}) — seules assets/<image> ` +
        "et data:image/(png|jpeg|webp|gif) sont admises.",
    );
  }
  return texte;
}

/** `url(assets/…)` vers l'URL servie, `.elpis-skin-self` vers la classe du skin. */
export function reecrireCss(texte: string, skinId: string): string {
  const sortie = texte.replace(URL_CSS, (tout: string, _q: string, arg: string) => {
    const a = REF_ASSET.exec(arg.trim());
    return a ? `url("/api/skins/${skinId}/assets/${a[1]}")` : tout;
  });
  return sortie.replaceAll(SELF_CLASS, () => `.elpis-skin-${skinId}`);
}

/** Ids réservés : skins intégrés et anciens skins fusionnés. */
function idsIntegres(): Set<string> {
  return new Set([...builtinSkins().map((s) => s.id), ...aliasIntegres().keys()]);
}

export const MAX_LABEL_SKIN = 40;
export const MAX_DESC_SKIN = 200;

/** The id of a manifest: a valid, free one, or `SkinError`. */
function idField(data: Dict): string {
  const sid = ownValue(data, "id");
  if (typeof sid !== "string" || !ID_RE.test(sid))
    throw new SkinError(
      "Identifiant invalide : 2 à 32 caractères, minuscule en tête, puis minuscules, chiffres, - ou _.",
    );
  if (sid === SELF_ID) throw new SkinError("Identifiant réservé : self.");
  if (sid === ID_PERSO) throw new SkinError("Identifiant réservé : perso.");
  if (idsIntegres().has(sid)) throw new SkinError(`Identifiant déjà pris par un skin intégré : ${sid}.`);
  return sid;
}

function descriptionField(data: Dict): string {
  const desc = Object.hasOwn(data, "description") ? data["description"] : ownValue(data, "desc");
  return texteNettoye(desc, "Description");
}

function versionField(data: Dict): string {
  const version = texteNettoye(ownValue(data, "version"), "Version");
  borner(version, "Version", 20);
  if (version && !VERSION_RE.test(version))
    throw new SkinError("Version : chiffres, lettres, . + - seulement.");
  return version || "1.0.0";
}

function licenseField(data: Dict): string {
  const licence = texteNettoye(ownValue(data, "license"), "Licence");
  borner(licence, "Licence", 40);
  if (licence && !LICENSE_RE.test(licence))
    throw new SkinError("Licence : identifiant SPDX attendu (ex. MIT, CC-BY-4.0).");
  return licence;
}

/** A boolean, 0 or 1; absent or null is false. */
function darkBaseField(data: Dict): boolean {
  const v = ownValue(data, "darkBase");
  if (v === undefined || v === null) return false;
  if (typeof v === "boolean") return v;
  if (v === 0 || v === 1) return v === 1;
  throw new SkinError("darkBase : booléen attendu.");
}

function swatchField(data: Dict): string[] {
  const sw = Object.hasOwn(data, "swatch") ? data["swatch"] : ownValue(data, "sw");
  if (!Array.isArray(sw) || sw.length !== 3)
    throw new SkinError("Pastilles : trois couleurs attendues [rail, fond, accent].");
  return sw.map((c: unknown, i) =>
    jetonSansLimite(valeurRognee(c, `Pastille ${i + 1}`), `Pastille ${i + 1}`),
  );
}

/** The `tokens` object of a manifest; absent, null or an empty list (how a writer that spells an empty map `[]` says no tokens) is an empty object. */
function tokensObject(data: Dict): Dict {
  const jetons = ownValue(data, "tokens");
  if (jetons === undefined || jetons === null || (Array.isArray(jetons) && jetons.length === 0)) return {};
  if (!estDict(jetons)) throw new SkinError("tokens : objet {light, dark} attendu.");
  return jetons;
}

function tokensField(data: Dict): { light: Record<string, string>; dark: Record<string, string> } {
  const jetons = tokensObject(data);
  if (Object.keys(jetons).some((k) => k !== "light" && k !== "dark"))
    throw new SkinError("tokens : seules les clés light et dark sont admises.");
  return {
    light: jetonsVerifies(ownValue(jetons, "light"), "Jetons clairs"),
    dark: jetonsVerifies(ownValue(jetons, "dark"), "Jetons sombres"),
  };
}

/** `css` announces `skin.css` or nothing; the file must be there when announced. */
function cssField(data: Dict, hasCss: boolean): void {
  const css = ownValue(data, "css") ?? null;
  if (!(css === null || css === "" || css === "skin.css"))
    throw new SkinError("css : seule la valeur « skin.css » est admise.");
  if (css === "skin.css" && !hasCss) throw new SkinError("skin.json annonce skin.css, absent du paquet.");
}

function brandField(data: Dict): { name: string } | undefined {
  const marque = ownValue(data, "brand") ?? null;
  if (marque === null || marque === "" || (estDict(marque) && Object.keys(marque).length === 0))
    return undefined;
  if (!estDict(marque)) throw new SkinError("brand : objet {name} attendu.");
  const nom = texteNettoye(ownValue(marque, "name"), "Nom de marque");
  return nom ? { name: nom } : undefined;
}

/** Normalised manifest (known fields only) without the editor's length caps, for a skin being created, imported or edited. */
export function normalizeManifest(data: unknown, options: { hasCss?: boolean } = {}): Dict {
  const hasCss = options.hasCss ?? false;
  if (!estDict(data)) throw new SkinError("skin.json : objet JSON attendu.");
  const out: Dict = { id: idField(data) };
  out["label"] = texteNettoye(ownValue(data, "label"), "Nom", true);
  out["description"] = descriptionField(data);
  out["version"] = versionField(data);
  out["author"] = texteNettoye(ownValue(data, "author"), "Auteur");
  out["license"] = licenseField(data);
  out["darkBase"] = darkBaseField(data);
  out["swatch"] = swatchField(data);
  out["tokens"] = tokensField(data);
  cssField(data, hasCss);
  if (hasCss) out["css"] = "skin.css";
  const marque = brandField(data);
  if (marque !== undefined) out["brand"] = marque;
  return out;
}

/** What a stored skin's `skin.json` gives: the id, name, swatch and the announced stylesheet must read (else `SkinError`); every other field that does not read is absent, traced. */
interface StoredManifest {
  id: string;
  label: string;
  description: string;
  version: string;
  author: string;
  license: string;
  darkBase: boolean;
  swatch: string[];
  tokens: { light: Record<string, string>; dark: Record<string, string> };
  brand?: { name: string };
}

function readStoredManifest(data: unknown, hasCss: boolean): StoredManifest {
  if (!estDict(data)) throw new SkinError("skin.json : objet JSON attendu.");
  const id = idField(data);
  const label = texteNettoye(ownValue(data, "label"), "Nom", true);
  const swatch = swatchField(data);
  const optional = <T>(champ: string, lire: () => T, absent: T): T => {
    try {
      return lire();
    } catch (e) {
      if (!(e instanceof SkinError)) throw e;
      traceUnreadable(`skin ${id}`, `field ${champ}`);
      return absent;
    }
  };
  const tokens = ((): StoredManifest["tokens"] => {
    try {
      const jetons = tokensObject(data);
      return {
        light: jetonsLus(ownValue(jetons, "light"), "Jetons clairs", id),
        dark: jetonsLus(ownValue(jetons, "dark"), "Jetons sombres", id),
      };
    } catch (e) {
      if (!(e instanceof SkinError)) throw e;
      traceUnreadable(`skin ${id}`, "field tokens");
      return { light: {}, dark: {} };
    }
  })();
  cssField(data, hasCss);
  const marque = optional("brand", () => brandField(data), undefined);
  return {
    id,
    label,
    description: optional("description", () => descriptionField(data), ""),
    version: optional("version", () => versionField(data), "1.0.0"),
    author: optional("author", () => texteNettoye(ownValue(data, "author"), "Auteur"), ""),
    license: optional("license", () => licenseField(data), ""),
    darkBase: optional("darkBase", () => darkBaseField(data), false),
    swatch,
    tokens,
    ...(marque === undefined ? {} : { brand: marque }),
  };
}

/** The editor's and importer's length caps (UTF-16 units) on a normalised manifest: applied when a skin is created, imported or edited, never when a stored one is loaded. */
export function checkManifestLimits(norm: Dict): void {
  borner(norm["label"] as string, "Nom", MAX_LABEL_SKIN);
  borner(norm["description"] as string, "Description", MAX_DESC_SKIN);
  borner(norm["author"] as string, "Auteur", 80);
  const marque = norm["brand"];
  if (estDict(marque)) borner(marque["name"] as string, "Nom de marque", 40);
  const pastilles = norm["swatch"] as string[];
  pastilles.forEach((c, i) => {
    borner(c, `Pastille ${i + 1}`, MAX_TOKEN_VALUE);
    if (c.length > 60) throw new SkinError("Pastilles : 60 caractères au plus.");
  });
  const jetons = norm["tokens"] as Record<"light" | "dark", Dict>;
  for (const [mode, ou] of [
    ["light", "Jetons clairs"],
    ["dark", "Jetons sombres"],
  ] as const)
    for (const [k, v] of Object.entries(jetons[mode])) borner(v as string, `${ou} ${k}`, MAX_TOKEN_VALUE);
}

/** Manifest of a skin being created, imported or edited: normalised then capped, or `SkinError`. */
export function validateManifest(data: unknown, options: { hasCss?: boolean } = {}): Dict {
  const norm = normalizeManifest(data, options);
  checkManifestLimits(norm);
  return norm;
}

/** Skins intégrés dans l'ordre du manifeste ; repli Elpis + Ardoise si le registre est illisible. */
export function builtinSkins(): SkinEntry[] {
  try {
    const out = parseBuiltinRegistry(lireJsonEnCache(manifesteIntegres()));
    if (out.some((e) => e.id === "")) return out;
  } catch (e) {
    log.warn({ err: e }, `[skins] ${manifesteIntegres()} illisible : repli Elpis + Ardoise`);
  }
  return builtinRepli();
}

/** Anciens skins intégrés fusionnés (`alias` du manifeste) : id → skin et palette qui le remplacent. */
function aliasIntegres(): ReadonlyMap<string, AliasSkin> {
  try {
    return parseAliasTable(lireJsonEnCache(manifesteIntegres()));
  } catch (e) {
    warnThrottled("[appearance] built-in skin aliases unreadable", e);
    return new Map();
  }
}

/** Alias visé par une valeur de réglage, s'il y en a un. */
export function aliasDe(valeur: unknown): AliasSkin | null {
  return typeof valeur === "string" ? (aliasIntegres().get(valeur) ?? null) : null;
}

/** Palette retenue si le skin (intégré) la propose, sinon celle par défaut (id vide) : la classe du body ne vient que du manifeste. */
export function paletteAdmise(skinId: string, palette: unknown): string {
  if (typeof palette !== "string" || palette === "") return "";
  const liste = builtinSkins().find((s) => s.id === skinId)?.palettes ?? [];
  return liste.some((p) => estDict(p) && ownValue(p, "id") === palette) ? palette : "";
}

/** Palette d'un compte : celle de son ancien skin fusionné, sinon la sienne ; sans skin choisi, celle du défaut d'instance. */
export function paletteDuCompte(skinId: string, palette: unknown, skinStocke: unknown): string {
  const alias = aliasDe(skinStocke);
  if (alias !== null) return paletteAdmise(skinId, alias.palette);
  const sansChoix = skinStocke === null || skinStocke === undefined;
  const parDefaut = sansChoix && (palette === null || palette === undefined);
  return paletteAdmise(skinId, parDefaut ? aliasDe(configFile().skins.default)?.palette : palette);
}

/** Registre des mascottes, repli sur les cinq d'origine. */
export function mascotsCatalogue(): MascotEntry[] {
  try {
    const out = parseMascotRegistry(lireJsonEnCache(registreMascottes()));
    if (out.length > 0) return out;
  } catch (e) {
    log.warn({ err: e }, `[skins] ${registreMascottes()} illisible : repli sur les mascottes d'origine`);
  }
  return mascottesRepli();
}

export function mascotIds(): string[] {
  return mascotsCatalogue().map((m) => m.id);
}

/** État du dossier (mtime en ns et taille de skin.json, puis de skin.css ou `None`), au `repr` de Python. */
function clePlugin(d: string): string {
  const js = statSync(pyJoin(d, "skin.json"), { bigint: true });
  let css = "None";
  try {
    const c = statSync(pyJoin(d, "skin.css"), { bigint: true });
    css = `(${c.mtimeNs}, ${c.size})`;
  } catch (e) {
    if (!estErreurOs(e)) throw e;
  }
  let editeur = "";
  try {
    const e = statSync(pyJoin(d, EDITEUR_CSS), { bigint: true });
    editeur = `, (${e.mtimeNs}, ${e.size})`;
  } catch (e) {
    if (!estErreurOs(e)) throw e;
  }
  return `(${js.mtimeNs}, ${js.size}, ${css}${editeur})`;
}

function nomDe(chemin: string): string {
  return chemin.split("/").at(-1) ?? "";
}

/** Vrai si le dossier a un editeur.css valide ; invalide : journalisé, le skin garde l'éditeur classique. */
function aFeuilleEditeur(d: string): boolean {
  const chemin = pyJoin(d, EDITEUR_CSS);
  if (!estFichierPy(chemin)) return false;
  try {
    validateCss(lireTextePy(chemin), new Set(assetNames(d)), EDITEUR_CSS);
    return true;
  } catch (x) {
    if (!(x instanceof SkinError || x instanceof ErreurDecodage || estErreurOs(x))) throw x;
    log.warn(`[skins] ${EDITEUR_CSS} de ${nomDe(d)} ignorée : ${message(x)}`);
    return false;
  }
}

/** A skin entry copied apart from the cached one. */
function copieEntree(e: SkinEntry): SkinEntry {
  return {
    ...e,
    sw: [...e.sw],
    ...(e.brand === undefined ? {} : { brand: { ...e.brand } }),
    ...(e.tokens === undefined
      ? {}
      : { tokens: { light: { ...e.tokens.light }, dark: { ...e.tokens.dark } } }),
  };
}

/** Plugin validé depuis son dossier, ou `null` (journalisé) ; relu seulement si ses fichiers ont changé. */
function chargerPlugin(d: string): SkinEntry | null {
  let cle: string;
  try {
    cle = clePlugin(d);
  } catch (e) {
    if (estErreurOs(e)) return null;
    throw e;
  }
  const vu = cachePlugins.get(d);
  if (vu && vu[0] === cle) return copieEntree(vu[1]);
  let man: StoredManifest;
  const hasCss = estFichierPy(pyJoin(d, "skin.css"));
  try {
    const brut = readFileSync(pyJoin(d, "skin.json"));
    if (brut.length > MAX_JSON_BYTES) throw new SkinError("skin.json trop volumineux.");
    man = readStoredManifest(pyJsonLoads(decoderUtf8(brut)), hasCss);
    if (man.id !== nomDe(d))
      throw new SkinError(`l'identifiant ${reprPy(man.id)} ne correspond pas au dossier.`);
  } catch (e) {
    if (!(e instanceof SkinError || estErreurValeur(e) || estErreurOs(e))) throw e;
    log.warn(`[skins] skin ignoré ${d} : ${message(e)}`);
    return null;
  }
  const entree: SkinEntry = {
    id: man.id,
    label: man.label,
    desc: man.description,
    darkBase: man.darkBase,
    sw: man.swatch,
    builtin: false,
    enabled_by_default: false,
    version: man.version,
    author: man.author,
    license: man.license,
    tokens: man.tokens,
    has_css: hasCss,
    has_editeur: aFeuilleEditeur(d),
    rev: createHash("sha1").update(cle).digest("hex").slice(0, 10),
  };
  if (man.brand !== undefined) entree.brand = man.brand;
  cachePlugins.set(d, [cle, entree]);
  return copieEntree(entree);
}

/** Retire un dossier du cache des plugins (suppression). */
export function oublierPlugin(d: string): void {
  cachePlugins.delete(d);
}

/** Skins importés valides, triés par nom (`label.lower()`). */
export function pluginSkins(): SkinEntry[] {
  const racine = skinsDir();
  if (!estDossierPy(racine)) return [];
  const reserves = idsIntegres();
  reserves.add(SELF_ID);
  reserves.add(ID_PERSO);
  let dossiers: string[];
  try {
    dossiers = readdirSync(racine)
      .sort(comparePointsDeCode)
      .map((nom) => pyJoin(racine, nom))
      .filter(estDossierPy);
  } catch (e) {
    if (estErreurOs(e)) return [];
    throw e;
  }
  const out: SkinEntry[] = [];
  for (const d of dossiers) {
    const nom = nomDe(d);
    if (!ID_RE.test(nom) || reserves.has(nom)) continue;
    const e = chargerPlugin(d);
    if (e) out.push(e);
  }
  return out.sort((a, b) => comparePointsDeCode(a.label.toLowerCase(), b.label.toLowerCase()));
}

/** `_all_skins` : intégrés puis importés, par identifiant. */
export function toutesLesSkins(): Map<string, SkinEntry> {
  const out = new Map<string, SkinEntry>();
  for (const e of builtinSkins()) out.set(e.id, e);
  for (const e of pluginSkins()) if (!out.has(e.id)) out.set(e.id, e);
  return out;
}

/** `config.json` › `skins`, relu à chaque appel : activations et défaut demandé, anciens skins fusionnés ramenés à leur cible. */
function etat(): [Map<string, boolean>, string | null] {
  const { enabled, default: demande } = configFile().skins;
  const activations = new Map(Object.entries(enabled));
  for (const [ancien, { skin }] of aliasIntegres()) if (activations.get(ancien)) activations.set(skin, true);
  return [activations, demande === null ? null : (aliasDe(demande)?.skin ?? demande)];
}

export function defautDe(connus: ReadonlyMap<string, SkinEntry>, d: string | null): string {
  if (d !== null && connus.has(d)) return d;
  return connus.has("elpis") ? "elpis" : "";
}

/** Skin par défaut de l'instance : `skins.default` s'il existe, sinon « elpis ». */
export function defaultSkin(): string {
  return defautDe(toutesLesSkins(), etat()[1]);
}

function activeDans(
  connus: ReadonlyMap<string, SkinEntry>,
  en: ReadonlyMap<string, boolean>,
  defaut: string,
  sid: string,
): boolean {
  if (sid === "" || sid === defaut) return connus.has(sid);
  const e = connus.get(sid);
  if (e === undefined) return false;
  const choix = en.get(sid);
  if (choix !== undefined) return choix;
  return e.builtin ? e.enabled_by_default : false;
}

export function isEnabled(skinId: string): boolean {
  const connus = toutesLesSkins();
  const [en, d] = etat();
  return activeDans(connus, en, defautDe(connus, d), skinId);
}

/** Skin effectif d'un compte : sa valeur si elle est activée, sinon le défaut. */
export function resolveUserSkin(valeur: unknown): string {
  if (typeof valeur !== "string") return defaultSkin();
  const v = aliasDe(valeur)?.skin ?? valeur;
  return isEnabled(v) ? v : defaultSkin();
}

/** Dossier d'un skin intégré : Ardoise (id vide) a le sien, pour sa seule feuille d'éditeur. */
export function dossierIntegre(id: string): string {
  return pyJoin(dossierCssIntegres(), id || "ardoise");
}

/** URL de la feuille d'éditeur d'un skin, si son dossier en a une : sinon l'éditeur reste classique. */
function urlFeuilleEditeur(e: SkinEntry): string | null {
  if (!e.builtin) return e.has_editeur === true ? `/api/skins/${e.id}/${EDITEUR_CSS}?v=${e.rev ?? ""}` : null;
  return estFichierPy(pyJoin(dossierIntegre(e.id), EDITEUR_CSS))
    ? `/static/css/skins/${e.id || "ardoise"}/${EDITEUR_CSS}`
    : null;
}

function publique(e: SkinEntry): Dict {
  const out: Dict = {
    id: e.id,
    label: e.label || e.id,
    desc: e.desc,
    darkBase: e.darkBase,
    sw: [...e.sw],
    builtin: e.builtin,
  };
  if (e.brand !== undefined) out["brand"] = { ...e.brand };
  if (e.mascot !== undefined) out["mascot"] = e.mascot;
  if (e.palettes !== undefined) out["palettes"] = e.palettes;
  if (!e.builtin) out["css_url"] = `/api/skins/${e.id}/skin.css?v=${e.rev ?? ""}`;
  const feuille = urlFeuilleEditeur(e);
  if (feuille) out["editor_css_url"] = feuille;
  return out;
}

/** Skins au format de l'interface ; `includeDisabled` (console) ajoute les désactivés et leur état. */
export function listSkins(includeDisabled = false): Dict[] {
  const connus = toutesLesSkins();
  const [en, d] = etat();
  const defaut = defautDe(connus, d);
  const out: Dict[] = [];
  for (const [sid, e] of connus) {
    const actif = activeDans(connus, en, defaut, sid);
    if (!actif && !includeDisabled) continue;
    const p = publique(e);
    if (includeDisabled) {
      p["enabled"] = actif;
      p["source"] = e.builtin ? "builtin" : "plugin";
      p["is_default"] = sid === defaut;
      p["locked"] = sid === "" || sid === defaut;
      p["enabled_by_default"] = e.enabled_by_default;
      p["version"] = e.version ?? "";
      p["author"] = e.author ?? "";
      p["license"] = e.license ?? "";
    }
    out.push(p);
  }
  return out;
}

/** Images d'un dossier de plugin (noms conformes à `ASSET_RE`), triées. */
export function assetNames(d: string): string[] {
  const a = pyJoin(d, "assets");
  if (!estDossierPy(a)) return [];
  try {
    return readdirSync(a)
      .filter((nom) => estFichierPy(pyJoin(a, nom)) && ASSET_RE.test(nom))
      .sort(comparePointsDeCode);
  } catch (e) {
    if (estErreurOs(e)) return [];
    throw e;
  }
}

/** Définition complète d'un skin importé (formulaire « Modifier » de la console). */
export function skinDetail(skinId: string): Dict {
  const e = toutesLesSkins().get(skinId);
  if (e === undefined || e.builtin) throw new SkinNotFoundError("Skin importé inconnu.");
  const d = pyJoin(skinsDir(), skinId);
  let css = "";
  if (e.has_css === true) {
    try {
      css = lireTextePy(pyJoin(d, "skin.css"));
    } catch (x) {
      if (!estErreurOs(x)) throw x;
    }
  }
  const detail: Dict = {
    id: e.id,
    label: e.label,
    description: e.desc,
    version: e.version,
    author: e.author,
    license: e.license,
    darkBase: e.darkBase,
    swatch: e.sw,
    tokens: e.tokens,
    brand: e.brand ?? {},
    css,
    assets: assetNames(d),
  };
  const cheminEditeur = pyJoin(d, EDITEUR_CSS);
  if (estFichierPy(cheminEditeur)) {
    try {
      detail["editeur_css"] = lireTextePy(cheminEditeur);
    } catch (x) {
      if (!(x instanceof ErreurDecodage || estErreurOs(x))) throw x;
    }
  }
  return detail;
}

/** `_token_block` : déclarations d'un mode, échelle des rayons ajoutée si `--radius` est posé seul. */
export function blocJetons(selecteur: string, jetons: Readonly<Record<string, string>>): string {
  const lignes = Object.entries(jetons).map(([k, v]) => `    ${k}: ${v};`);
  if (Object.hasOwn(jetons, "--radius"))
    for (const [k, v] of RADIUS_DERIVES) if (!Object.hasOwn(jetons, k)) lignes.push(`    ${k}: ${v};`);
  return `${selecteur} {\n${lignes.join("\n")}\n}\n`;
}

/** Feuille d'un skin : jetons clair/sombre, échelle des rayons puis skin.css revalidée ; fichier pour un intégré ; `null` si inconnu. */
export function renderCss(skinId: string): string | null {
  const e = toutesLesSkins().get(skinId);
  if (e === undefined) return null;
  if (e.builtin) {
    if (!skinId) return "";
    try {
      return lireTextePy(pyJoin(pyJoin(dossierCssIntegres(), skinId), "skin.css"));
    } catch (x) {
      if (estErreurOs(x)) return "";
      throw x;
    }
  }
  const parties = [`/* Skin « ${skinId} » — feuille générée par Elpis. */\n`];
  const clair = e.tokens?.light;
  const sombre = e.tokens?.dark;
  if (clair !== undefined && Object.keys(clair).length > 0)
    parties.push(blocJetons(`body.elpis-skin-${skinId}`, clair));
  if (sombre !== undefined && Object.keys(sombre).length > 0)
    parties.push(blocJetons(`body.elpis-skin-${skinId}.elpis-app-dark`, sombre));
  if (e.has_css === true) {
    const d = pyJoin(skinsDir(), skinId);
    try {
      const texte = lireTextePy(pyJoin(d, "skin.css"));
      validateCss(texte, new Set(assetNames(d)));
      parties.push(reecrireCss(texte, skinId));
    } catch (x) {
      if (!(x instanceof SkinError || x instanceof ErreurDecodage || estErreurOs(x))) throw x;
      log.warn(`[skins] skin.css de ${skinId} ignorée : ${message(x)}`);
    }
  }
  return parties.join("\n");
}

/** Feuille d'éditeur d'un skin importé, revalidée puis réécrite ; `null` s'il n'en a pas (les intégrés sont servis en statique). */
export function renderEditeur(skinId: string): string | null {
  const e = toutesLesSkins().get(skinId);
  if (e === undefined || e.builtin || e.has_editeur !== true) return null;
  const d = pyJoin(skinsDir(), skinId);
  try {
    const texte = lireTextePy(pyJoin(d, EDITEUR_CSS));
    validateCss(texte, new Set(assetNames(d)), EDITEUR_CSS);
    return reecrireCss(texte, skinId);
  } catch (x) {
    if (!(x instanceof SkinError || x instanceof ErreurDecodage || estErreurOs(x))) throw x;
    log.warn(`[skins] ${EDITEUR_CSS} de ${skinId} ignorée : ${message(x)}`);
    return null;
  }
}

/** Chemin réel d'une image d'un plugin, ou `null` (nom invalide, hors du dossier `assets`, absente). */
export function assetPath(skinId: unknown, nom: unknown): string | null {
  if (typeof skinId !== "string" || !ID_RE.test(skinId)) return null;
  if (typeof nom !== "string" || !ASSET_RE.test(nom)) return null;
  const base = pyJoin(pyJoin(skinsDir(), skinId), "assets");
  try {
    const racine = realpathPy(base);
    const p = realpathPy(pyJoin(base, nom));
    if (p !== racine && !p.startsWith(racine.endsWith("/") ? racine : `${racine}/`)) return null;
    return estFichierPy(p) ? p : null;
  } catch (e) {
    if (estErreurOs(e) || estErreurValeur(e)) return null;
    throw e;
  }
}
