// SPDX-License-Identifier: MIT
/** apps/core/src/appearance/skins.ts — registry of built-in and imported skins: validation, instance state, rendered sheet, served images (shared_infra/appearance/skins.py). */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import {
  decoderUtf8,
  encodeUtf8Strict,
  estDict,
  estErreurValeur,
  isErrno,
  realpathLenient,
  statIfPresent,
  warnThrottled,
  safeSlice,
} from "@elpis/common";
import type { Dict } from "@elpis/common";
import { config, configFile } from "@elpis/config";

import { journal } from "../journal";
import { estErreurOs } from "../skills/chemins";
import { ownValue, parseAliasTable, parseBuiltinRegistry, parseMascotRegistry } from "./skin-schema";
import type { AliasSkin, MascotEntry, SkinEntry } from "./skin-schema";

const log = journal("skins");

/** Readable refusal, shown as is to the administrator. */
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
/** `re.I | re.A`: ASCII case only (Phase 0, 676e766). */
export const ASSET_RE =
  /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}\.(?:[Pp][Nn][Gg]|[Jj][Pp][Ee]?[Gg]|[Ww][Ee][Bb][Pp]|[Gg][Ii][Ff])$/;
const VERSION_RE = /^[0-9A-Za-z.+-]{1,20}$/;
const LICENSE_RE = /^[A-Za-z0-9.+ ()-]{1,40}$/;

const MAX_TOKEN_VALUE = 200;
const MAX_TOKENS_PER_MODE = 300;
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
/** Editor sheet tied to the skin: optional, its presence is enough; without it, the classic editor. */
export const EDITEUR_CSS = "editeur.css";

/** `.elpis-skin-self` names the skin itself in its sheet (rewritten at render time). */
const SELF_ID = "self";
export const SELF_CLASS = `.elpis-skin-${SELF_ID}`;
/** Class of personal skins: an imported skin cannot take it. */
const ID_PERSO = "perso";

const AT_RULES_OK: ReadonlySet<string> = new Set([
  "media",
  "supports",
  "keyframes",
  "-webkit-keyframes",
  "layer",
  "container",
]);
const AT_RULES_ADMIS = [...AT_RULES_OK]
  .sort()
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
function fallbackBuiltinSkins(): SkinEntry[] {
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
      label: "Slate",
      desc: "",
      darkBase: false,
      sw: ["#0f172a", "#f8fafc", "#2563eb"],
      builtin: true,
      enabled_by_default: true,
    },
  ];
}

/** The five mascots served when the mascot registry cannot be read. */
function fallbackMascots(): MascotEntry[] {
  return [
    { id: "boite_or", label: "Chest" },
    { id: "flamme", label: "Flame" },
    { id: "flamme_bleue", label: "Blue flame", apercu: false },
    { id: "fantome", label: "Ghost" },
    { id: "elpis", label: "Elpis" },
  ];
}

function manifesteIntegres(): string {
  return path.posix.join(config.PROJECT_ROOT, "apps/frontend/css/skins/skins.json");
}

export function dossierCssIntegres(): string {
  return path.posix.join(config.PROJECT_ROOT, "apps/frontend/css/skins");
}

function registreMascottes(): string {
  return path.posix.join(config.PROJECT_ROOT, "apps/frontend/assets/mascotte/mascottes.json");
}

/** Folder of imported skins, read again at each call. */
export function skinsDir(): string {
  return config.SKINS_DIR;
}

const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** A style sheet as the CSS checker reads it: strict UTF-8, BOM kept, CR LF and CR read as LF, as a browser reads line breaks. */
export function readSheet(chemin: string): string {
  return STRICT_UTF8.decode(readFileSync(chemin)).replace(/\r\n?/gu, "\n");
}

/** A strict UTF-8 decoding that refused the bytes. */
function isUtf8Error(e: unknown): boolean {
  return isErrno(e, "ERR_ENCODING_INVALID_ENCODED_DATA");
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

const cacheJson = new Map<string, [string, unknown]>();
const cachePlugins = new Map<string, [string, SkinEntry]>();

/** Test helper: caches reset, like `_PLUGIN_CACHE.clear()`. */
export function viderCachesSkins(): void {
  cacheJson.clear();
  cachePlugins.clear();
}

/** JSON read again only if the file changed (mtime in ns, size); returned as a copy. */
function lireJsonEnCache(chemin: string): unknown {
  const st = statSync(chemin, { bigint: true });
  const cle = `${st.mtimeNs}:${st.size}`;
  const vu = cacheJson.get(chemin);
  if (vu && vu[0] === cle) return structuredClone(vu[1]);
  const donnees: unknown = JSON.parse(STRICT_UTF8.decode(readFileSync(chemin)));
  cacheJson.set(chemin, [cle, donnees]);
  return structuredClone(donnees);
}

function estControle(c: string): boolean {
  const p = c.codePointAt(0) ?? 0;
  return p < 32 || p === 127;
}

/** Trimmed text without control characters; its length is checked apart (`checkManifestLimits`). */
function texteNettoye(v: unknown, ou: string, requis = false): string {
  const brut = v ?? "";
  if (typeof brut !== "string") throw new SkinError(`${ou}: text expected.`);
  const t = brut.trim();
  if (requis && !t) throw new SkinError(`${ou}: required.`);
  if (Array.from(t).some(estControle)) throw new SkinError(`${ou}: control character not allowed.`);
  return t;
}

/** Refuses a manifest text longer than `maxlen` UTF-16 units. */
function borner(t: string, ou: string, maxlen: number): void {
  if (t.length > maxlen) throw new SkinError(`${ou}: ${maxlen} characters at most.`);
}

/** `_detect_image`: image type from the first bytes. */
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

/** `png` / `jpeg` / `webp` / `gif` from the extension of a name already validated by `ASSET_RE`. */
export function assetType(nom: string): string {
  const extension = (nom.split(".").at(-1) ?? "").toLowerCase();
  const type = Object.hasOwn(IMAGE_EXT_TYPE, extension) ? IMAGE_EXT_TYPE[extension] : undefined;
  if (type === undefined) throw new Error(`unknown image extension: ${nom}`);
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
  if (typeof value !== "string") throw new SkinError(`${ou}: text value expected.`);
  const v = value.trim();
  if (!v) throw new SkinError(`${ou}: empty value.`);
  return v;
}

/** CSS token value that cannot leave its declaration or load a resource; no length cap. */
function jetonSansLimite(v: string, ou: string): string {
  if (Array.from(v).some((c) => CARACTERES_INTERDITS.has(c) || estControle(c)))
    throw new SkinError(`${ou}: character not allowed (; { } < > \\).`);
  const bas = v.toLowerCase();
  for (const mot of MOTS_INTERDITS)
    if (bas.includes(mot)) throw new SkinError(`${ou}: "${mot}" not allowed in a value.`);
  return v;
}

/** A CSS token value being created or edited: capped at `MAX_TOKEN_VALUE` UTF-16 units, then checked. */
export function checkTokenValue(value: unknown, ou: string): string {
  const v = valeurRognee(value, ou);
  borner(v, ou, MAX_TOKEN_VALUE);
  return jetonSansLimite(v, ou);
}

/** One token of a manifest: a valid name and a checked value, or `SkinError`. */
function checkedToken(name: string, value: unknown, where: string): string {
  if (!TOKEN_RE.test(name))
    throw new SkinError(
      `${where}: invalid token name ${JSON.stringify(safeSlice(name, 0, 60))} (--lowercase-digits-dashes).`,
    );
  return jetonSansLimite(valeurRognee(value, `${where} ${name}`), `${where} ${name}`);
}

/** Tokens of one mode of a manifest being created or imported: all valid, or `SkinError`. */
function jetonsVerifies(raw: unknown, where: string): Record<string, string> {
  if (raw === null || raw === undefined) return {};
  if (!estDict(raw)) throw new SkinError(`${where}: object {"--token": "value"} expected.`);
  const names = Object.keys(raw);
  if (names.length > MAX_TOKENS_PER_MODE)
    throw new SkinError(`${where}: ${MAX_TOKENS_PER_MODE} tokens at most.`);
  const out: Record<string, string> = {};
  for (const name of names) out[name] = checkedToken(name, raw[name], where);
  return out;
}

// CSS escapes: only towards punctuation.
const ECHAPPEMENT = /\\(?:([0-9a-fA-F]{1,6})\p{White_Space}?|(.)|$)/gsu;
const COMMENTAIRE = /\/\*.*?\*\//gsu;
const URL_CSS = /url\(\p{White_Space}*(['"]?)(.*?)\1\p{White_Space}*\)/gisu;
// Unicode case-insensitive match: i ↔ U+0130 U+0131, s ↔ U+017F, k ↔ U+212A, as in `_DATA_IMG_RE`.
const DATA_IMG =
  /^[dD][aA][tT][aA]:[iI\u0130\u0131][mM][aA][gG][eE]\/(?:[pP][nN][gG]|[jJ][pP][eE][gG]|[wW][eE][bB][pP]|[gG][iI\u0130\u0131][fF])(?:;[bB][aA][sS\u017f][eE]64)?,[A-Za-z0-9+/=%._\-\u0130\u0131\u017f\u212a]*$/u;
const REF_ASSET = /^(?:\.\/)?assets\/([^/\\?#]+)$/u;
const AT_RULE = /@(-?[a-zA-Z][a-zA-Z-]*)/g;
/** Gap the refusal of `behavior:` reads before its colon: white space or a separator U+001C–U+001F. */
const BEHAVIOR_GAP = "[\\p{White_Space}\\x1c-\\x1f]";
const BEHAVIOR = new RegExp(`behavior${BEHAVIOR_GAP}*:`, "u");
const INTERDITS_CSS: readonly (readonly [string, string])[] = [
  ["</", '"</" not allowed'],
  ["@import", "@import not allowed"],
  ["expression(", "expression() not allowed"],
  ["-moz-binding", "-moz-binding not allowed"],
  ["javascript:", "javascript: not allowed"],
  ["vbscript:", "vbscript: not allowed"],
  ["image-set(", "image-set() not allowed"],
  ["image(", "image() not allowed"],
  ["src(", "src() not allowed"],
  ["element(", "element() not allowed"],
  ["cross-fade(", "cross-fade() not allowed"],
];

/** Skin sheet validated and returned as is; `assetNames`: available images (`null`: not checked); `fichier`: name quoted in refusals. */
export function validateCss(
  texte: unknown,
  assetNames: ReadonlySet<string> | null = null,
  fichier = "skin.css",
): string {
  if (texte === null || texte === undefined) return "";
  if (typeof texte !== "string") throw new SkinError(`${fichier}: text expected.`);
  if (encodeUtf8Strict(texte).length > MAX_CSS_BYTES)
    throw new SkinError(`${fichier}: ${Math.floor(MAX_CSS_BYTES / 1024)} KB at most.`);
  if (texte.includes("\0")) throw new SkinError(`${fichier}: null byte not allowed.`);
  for (const m of texte.matchAll(ECHAPPEMENT)) {
    let c = m[2] ?? "";
    if (m[1]) {
      const point = parseInt(m[1], 16);
      c = point <= 0x10ffff ? String.fromCodePoint(point) : "";
    }
    if (!c || /^[\p{L}\p{N}]$/u.test(c) || c === "\r" || c === "\n" || c === "\0")
      throw new SkinError(`${fichier}: escape "\\" allowed only for a punctuation character.`);
  }
  const sansCommentaires = texte.replace(COMMENTAIRE, " ");
  if (sansCommentaires.includes("/*")) throw new SkinError(`${fichier}: unclosed comment.`);
  for (const source of [texte.toLowerCase(), sansCommentaires.toLowerCase()]) {
    for (const [mot, motif] of INTERDITS_CSS)
      if (source.includes(mot)) throw new SkinError(`${fichier}: ${motif}.`);
    if (BEHAVIOR.test(source)) throw new SkinError(`${fichier}: behavior not allowed.`);
  }
  for (const m of sansCommentaires.matchAll(AT_RULE)) {
    const regle = m[1] ?? "";
    if (!AT_RULES_OK.has(regle.toLowerCase()))
      throw new SkinError(`${fichier}: @${regle} not allowed (allowed: ${AT_RULES_ADMIS}).`);
  }
  const urls = [...texte.matchAll(URL_CSS)];
  if (urls.length !== texte.toLowerCase().split("url(").length - 1)
    throw new SkinError(`${fichier}: malformed url().`);
  for (const m of urls) {
    const arg = (m[2] ?? "").trim();
    if (DATA_IMG.test(arg)) continue;
    const a = REF_ASSET.exec(arg);
    const nom = a?.[1];
    if (nom !== undefined && ASSET_RE.test(nom)) {
      if (assetNames !== null && !assetNames.has(nom))
        throw new SkinError(`${fichier}: image missing from the package: assets/${nom}.`);
      continue;
    }
    throw new SkinError(
      `${fichier}: url() refused (${JSON.stringify(safeSlice(arg, 0, 60))}): only assets/<image> and ` +
        "data:image/(png|jpeg|webp|gif) are allowed.",
    );
  }
  return texte;
}

/** `url(assets/…)` to the served URL, `.elpis-skin-self` to the class of the skin. */
export function reecrireCss(texte: string, skinId: string): string {
  const sortie = texte.replace(URL_CSS, (tout: string, _q: string, arg: string) => {
    const a = REF_ASSET.exec(arg.trim());
    return a ? `url("/api/skins/${skinId}/assets/${a[1]}")` : tout;
  });
  return sortie.replaceAll(SELF_CLASS, () => `.elpis-skin-${skinId}`);
}

/** Reserved ids: built-in skins and merged former skins. */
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
      "Invalid id: 2 to 32 characters, a lowercase letter first, then lowercase letters, digits, - or _.",
    );
  if (sid === SELF_ID) throw new SkinError("Reserved id: self.");
  if (sid === ID_PERSO) throw new SkinError("Reserved id: perso.");
  if (idsIntegres().has(sid)) throw new SkinError(`Id already taken by a built-in skin: ${sid}.`);
  return sid;
}

function descriptionField(data: Dict): string {
  const desc = Object.hasOwn(data, "description") ? data["description"] : ownValue(data, "desc");
  return texteNettoye(desc, "Description");
}

function versionField(data: Dict): string {
  const version = texteNettoye(ownValue(data, "version"), "Version");
  borner(version, "Version", 20);
  if (version && !VERSION_RE.test(version)) throw new SkinError("Version: digits, letters, . + - only.");
  return version || "1.0.0";
}

function licenseField(data: Dict): string {
  const licence = texteNettoye(ownValue(data, "license"), "License");
  borner(licence, "License", 40);
  if (licence && !LICENSE_RE.test(licence))
    throw new SkinError("License: SPDX identifier expected (e.g. MIT, CC-BY-4.0).");
  return licence;
}

/** The number a whole-number float of the JSON reader stands for (a wrapper object); any other value as it is. */
function numberOf(v: unknown): unknown {
  return typeof v === "object" && v !== null && !estDict(v) && !Array.isArray(v) ? v.valueOf() : v;
}

/** A boolean, 0 or 1 (a whole-number float included); absent or null is false. */
function darkBaseField(data: Dict): boolean {
  const v = ownValue(data, "darkBase");
  if (v === undefined || v === null) return false;
  if (typeof v === "boolean") return v;
  const n = numberOf(v);
  if (n === 0 || n === 1) return n === 1;
  throw new SkinError("darkBase: boolean expected.");
}

function swatchField(data: Dict): string[] {
  const sw = Object.hasOwn(data, "swatch") ? data["swatch"] : ownValue(data, "sw");
  if (!Array.isArray(sw) || sw.length !== 3)
    throw new SkinError("Swatches: three colors expected [rail, background, accent].");
  return sw.map((c: unknown, i) => jetonSansLimite(valeurRognee(c, `Swatch ${i + 1}`), `Swatch ${i + 1}`));
}

/** The `tokens` of a manifest: an object of modes; absent, null, zero or an empty list (how a writer that spells an empty map `[]` says no tokens) is no tokens. */
function tokensField(data: Dict): Manifest["tokens"] {
  const raw = ownValue(data, "tokens");
  const none = raw === undefined || raw === null || (Array.isArray(raw) && raw.length === 0);
  if (none || numberOf(raw) === 0) return { light: {}, dark: {} };
  if (!estDict(raw)) throw new SkinError("tokens: object {light, dark} expected.");
  if (Object.keys(raw).some((k) => k !== "light" && k !== "dark"))
    throw new SkinError("tokens: only the keys light and dark are allowed.");
  return {
    light: jetonsVerifies(ownValue(raw, "light"), "Light tokens"),
    dark: jetonsVerifies(ownValue(raw, "dark"), "Dark tokens"),
  };
}

/** `css` announces `skin.css` or nothing; the file must be there when announced. */
function cssField(data: Dict, hasCss: boolean): void {
  const css = ownValue(data, "css") ?? null;
  if (!(css === null || css === "" || css === "skin.css"))
    throw new SkinError('css: only the value "skin.css" is allowed.');
  if (css === "skin.css" && !hasCss)
    throw new SkinError("skin.json announces skin.css, missing from the package.");
}

function brandField(data: Dict): { name: string } | undefined {
  const brand = ownValue(data, "brand") ?? null;
  if (brand === null || brand === "" || (estDict(brand) && Object.keys(brand).length === 0)) return undefined;
  if (!estDict(brand)) throw new SkinError("brand: object {name} expected.");
  const name = texteNettoye(ownValue(brand, "name"), "Brand name");
  return name ? { name } : undefined;
}

/** A manifest as stored: known fields only, in the order they are written. */
type Manifest = {
  id: string;
  label: string;
  description: string;
  version: string;
  author: string;
  license: string;
  darkBase: boolean;
  swatch: string[];
  tokens: { light: Record<string, string>; dark: Record<string, string> };
  css?: "skin.css";
  brand?: { name: string };
};

/** Normalised manifest (known fields only) without the editor's length caps: what a skin being created, imported or edited, and a stored skin, must satisfy. */
export function normalizeManifest(data: unknown, options: { hasCss?: boolean } = {}): Manifest {
  const hasCss = options.hasCss ?? false;
  if (!estDict(data)) throw new SkinError("skin.json: JSON object expected.");
  const id = idField(data);
  const label = texteNettoye(ownValue(data, "label"), "Name", true);
  const description = descriptionField(data);
  const version = versionField(data);
  const author = texteNettoye(ownValue(data, "author"), "Author");
  const license = licenseField(data);
  const swatch = swatchField(data);
  const tokens = tokensField(data);
  cssField(data, hasCss);
  const brand = brandField(data);
  const darkBase = darkBaseField(data);
  return {
    id,
    label,
    description,
    version,
    author,
    license,
    darkBase,
    swatch,
    tokens,
    ...(hasCss ? { css: "skin.css" as const } : {}),
    ...(brand === undefined ? {} : { brand }),
  };
}

/** The editor's and importer's length caps (UTF-16 units) on a normalised manifest: applied when a skin is created, imported or edited, never when a stored one is loaded. */
function checkManifestLimits(norm: Manifest): void {
  borner(norm.label, "Name", MAX_LABEL_SKIN);
  borner(norm.description, "Description", MAX_DESC_SKIN);
  borner(norm.author, "Author", 80);
  if (norm.brand !== undefined) borner(norm.brand.name, "Brand name", 40);
  norm.swatch.forEach((c, i) => {
    borner(c, `Swatch ${i + 1}`, MAX_TOKEN_VALUE);
    if (c.length > 60) throw new SkinError("Swatches: 60 characters at most.");
  });
  for (const [mode, where] of [
    ["light", "Light tokens"],
    ["dark", "Dark tokens"],
  ] as const)
    for (const [k, v] of Object.entries(norm.tokens[mode])) borner(v, `${where} ${k}`, MAX_TOKEN_VALUE);
}

/** Manifest of a skin being created, imported or edited: normalised then capped, or `SkinError`. */
export function validateManifest(data: unknown, options: { hasCss?: boolean } = {}): Manifest {
  const norm = normalizeManifest(data, options);
  checkManifestLimits(norm);
  return norm;
}

/** Built-in skins in manifest order; Elpis + Ardoise fallback if the registry cannot be read. */
export function builtinSkins(): SkinEntry[] {
  try {
    const out = parseBuiltinRegistry(lireJsonEnCache(manifesteIntegres()));
    if (out.some((e) => e.id === "")) return out;
  } catch (e) {
    log.warn({ err: e }, `[skins] ${manifesteIntegres()} unreadable: falling back to Elpis + Ardoise`);
  }
  return fallbackBuiltinSkins();
}

/** Former built-in skins that were merged (`alias` in the manifest): id → skin and palette that replace it. */
function aliasIntegres(): ReadonlyMap<string, AliasSkin> {
  try {
    return parseAliasTable(lireJsonEnCache(manifesteIntegres()));
  } catch (e) {
    warnThrottled("[appearance] built-in skin aliases unreadable", e);
    return new Map();
  }
}

/** Alias targeted by a setting value, if any. */
export function aliasDe(valeur: unknown): AliasSkin | null {
  return typeof valeur === "string" ? (aliasIntegres().get(valeur) ?? null) : null;
}

/** Palette kept if the (built-in) skin offers it, otherwise the default one (empty id): the body class comes from the manifest only. */
export function paletteAdmise(skinId: string, palette: unknown): string {
  if (typeof palette !== "string" || palette === "") return "";
  const liste = builtinSkins().find((s) => s.id === skinId)?.palettes ?? [];
  return liste.some((p) => estDict(p) && ownValue(p, "id") === palette) ? palette : "";
}

/** Palette of an account: that of its former merged skin, otherwise its own; with no skin chosen, that of the instance default. */
export function paletteDuCompte(skinId: string, palette: unknown, skinStocke: unknown): string {
  const alias = aliasDe(skinStocke);
  if (alias !== null) return paletteAdmise(skinId, alias.palette);
  const sansChoix = skinStocke === null || skinStocke === undefined;
  const parDefaut = sansChoix && (palette === null || palette === undefined);
  return paletteAdmise(skinId, parDefaut ? aliasDe(configFile().skins.default)?.palette : palette);
}

/** Mascot registry, falling back to the original five. */
export function mascotsCatalogue(): MascotEntry[] {
  try {
    const out = parseMascotRegistry(lireJsonEnCache(registreMascottes()));
    if (out.length > 0) return out;
  } catch (e) {
    log.warn({ err: e }, `[skins] ${registreMascottes()} unreadable: falling back to the original mascots`);
  }
  return fallbackMascots();
}

export function mascotIds(): string[] {
  return mascotsCatalogue().map((m) => m.id);
}

/** Folder state (mtime in ns and size of skin.json, then of skin.css or `None`) as a string. */
function clePlugin(d: string): string {
  const js = statSync(path.posix.join(d, "skin.json"), { bigint: true });
  let css = "None";
  try {
    const c = statSync(path.posix.join(d, "skin.css"), { bigint: true });
    css = `(${c.mtimeNs}, ${c.size})`;
  } catch (e) {
    if (!estErreurOs(e)) throw e;
  }
  let editeur = "";
  try {
    const e = statSync(path.posix.join(d, EDITEUR_CSS), { bigint: true });
    editeur = `, (${e.mtimeNs}, ${e.size})`;
  } catch (e) {
    if (!estErreurOs(e)) throw e;
  }
  return `(${js.mtimeNs}, ${js.size}, ${css}${editeur})`;
}

function nomDe(chemin: string): string {
  return chemin.split("/").at(-1) ?? "";
}

/** True if the folder has a valid editeur.css; invalid: logged, the skin keeps the classic editor. */
function aFeuilleEditeur(d: string): boolean {
  const chemin = path.posix.join(d, EDITEUR_CSS);
  if (statIfPresent(chemin)?.isFile() !== true) return false;
  try {
    validateCss(readSheet(chemin), new Set(assetNames(d)), EDITEUR_CSS);
    return true;
  } catch (x) {
    if (!(x instanceof SkinError || isUtf8Error(x) || estErreurOs(x))) throw x;
    log.warn(`[skins] ${EDITEUR_CSS} of ${nomDe(d)} ignored: ${message(x)}`);
    return false;
  }
}

/** A skin entry copied apart from the cached one. */
function copyEntry(e: SkinEntry): SkinEntry {
  return {
    ...e,
    sw: [...e.sw],
    ...(e.brand === undefined ? {} : { brand: { ...e.brand } }),
    ...(e.tokens === undefined
      ? {}
      : { tokens: { light: { ...e.tokens.light }, dark: { ...e.tokens.dark } } }),
  };
}

/** Plugin validated from its folder, or `null` (logged); read again only if its files changed. */
function chargerPlugin(d: string): SkinEntry | null {
  let cle: string;
  try {
    cle = clePlugin(d);
  } catch (e) {
    if (estErreurOs(e)) return null;
    throw e;
  }
  const vu = cachePlugins.get(d);
  if (vu && vu[0] === cle) return copyEntry(vu[1]);
  let man: Manifest;
  const hasCss = statIfPresent(path.posix.join(d, "skin.css"))?.isFile() === true;
  try {
    const brut = readFileSync(path.posix.join(d, "skin.json"));
    if (brut.length > MAX_JSON_BYTES) throw new SkinError("skin.json too large.");
    man = normalizeManifest(JSON.parse(decoderUtf8(brut)) as unknown, { hasCss });
    if (man.id !== nomDe(d))
      throw new SkinError(`the id ${JSON.stringify(man.id)} does not match the folder.`);
  } catch (e) {
    if (!(e instanceof SkinError || e instanceof SyntaxError || estErreurValeur(e) || estErreurOs(e)))
      throw e;
    log.warn(`[skins] skin ignored ${d}: ${message(e)}`);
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
  return copyEntry(entree);
}

/** Removes a folder from the plugin cache (deletion). */
export function oublierPlugin(d: string): void {
  cachePlugins.delete(d);
}

/** Valid imported skins, sorted by name (`label.lower()`). */
export function pluginSkins(): SkinEntry[] {
  const racine = skinsDir();
  if (statIfPresent(racine)?.isDirectory() !== true) return [];
  const reserves = idsIntegres();
  reserves.add(SELF_ID);
  reserves.add(ID_PERSO);
  let dossiers: string[];
  try {
    dossiers = readdirSync(racine)
      .sort()
      .map((nom) => path.posix.join(racine, nom))
      .filter((d) => statIfPresent(d)?.isDirectory() === true);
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
  return out.sort((a, b) => {
    const [x, y] = [a.label.toLowerCase(), b.label.toLowerCase()];
    return x < y ? -1 : x > y ? 1 : 0;
  });
}

/** `_all_skins`: built-in then imported, by identifier. */
export function toutesLesSkins(): Map<string, SkinEntry> {
  const out = new Map<string, SkinEntry>();
  for (const e of builtinSkins()) out.set(e.id, e);
  for (const e of pluginSkins()) if (!out.has(e.id)) out.set(e.id, e);
  return out;
}

/** `config.json` › `skins`, read again at each call: activations and requested default, merged former skins mapped to their target. */
function etat(): [Map<string, boolean>, string | null] {
  const { enabled, default: demande } = configFile().skins;
  const activations = new Map(Object.entries(enabled));
  for (const [ancien, { skin }] of aliasIntegres()) if (activations.get(ancien)) activations.set(skin, true);
  return [activations, demande === null ? null : (aliasDe(demande)?.skin ?? demande)];
}

export function defautDe(connus: ReadonlyMap<string, SkinEntry>, d: string | null): string {
  return [d, "olivia", "elpis"].find((id) => id !== null && connus.has(id)) ?? "";
}

/** Default skin of the instance: `skins.default` when it exists, otherwise Olivia (Elpis when the registry cannot be read). */
export function defaultSkin(): string {
  return defautDe(toutesLesSkins(), etat()[1]);
}

/** `skins.enforced`: every account gets the default skin, whatever it chose. */
export function skinEnforced(): boolean {
  return configFile().skins.enforced;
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

/** Effective skin of an account: its value if enabled, otherwise the default. */
export function resolveUserSkin(valeur: unknown): string {
  if (typeof valeur !== "string") return defaultSkin();
  const v = aliasDe(valeur)?.skin ?? valeur;
  return isEnabled(v) ? v : defaultSkin();
}

/** Folder of a built-in skin: Ardoise (empty id) has its own, for its editor sheet only. */
export function dossierIntegre(id: string): string {
  return path.posix.join(dossierCssIntegres(), id || "ardoise");
}

/** URL of a skin's editor sheet, if its folder has one: otherwise the editor stays classic. */
function urlFeuilleEditeur(e: SkinEntry): string | null {
  if (!e.builtin) return e.has_editeur === true ? `/api/skins/${e.id}/${EDITEUR_CSS}?v=${e.rev ?? ""}` : null;
  return statIfPresent(path.posix.join(dossierIntegre(e.id), EDITEUR_CSS))?.isFile() === true
    ? `/static/css/skins/${e.id || "ardoise"}/${EDITEUR_CSS}`
    : null;
}

/** Address of an imported skin's stylesheet, with its revision. */
const sheetUrl = (e: SkinEntry): string => `/api/skins/${e.id}/skin.css?v=${e.rev ?? ""}`;

/** The default skin as the pages carry it for the pre-render script: the fields the browser keeps (id, palette, dark base, served stylesheets) and whether it is enforced. */
export function pageSkin(): Dict {
  const connus = toutesLesSkins();
  const id = defautDe(connus, etat()[1]);
  const e = connus.get(id);
  return {
    id,
    p: paletteDuCompte(id, null, null),
    b: e?.darkBase === true,
    f: e && !e.builtin ? [sheetUrl(e)] : [],
    enforced: skinEnforced(),
  };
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
  if (!e.builtin) out["css_url"] = sheetUrl(e);
  const feuille = urlFeuilleEditeur(e);
  if (feuille) out["editor_css_url"] = feuille;
  return out;
}

/** Skins offered to the accounts (an enforced skin alone, in its own colours); `includeDisabled` (console) lists them all with their state. */
export function listSkins(includeDisabled = false): Dict[] {
  const connus = toutesLesSkins();
  const [en, d] = etat();
  const defaut = defautDe(connus, d);
  const enforced = !includeDisabled && skinEnforced();
  const out: Dict[] = [];
  for (const [sid, e] of connus) {
    const actif = activeDans(connus, en, defaut, sid);
    if (enforced ? sid !== defaut : !actif && !includeDisabled) continue;
    const p = publique(e);
    if (enforced) delete p["palettes"];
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

/** Images of a plugin folder (names matching `ASSET_RE`), sorted. */
export function assetNames(d: string): string[] {
  const a = path.posix.join(d, "assets");
  if (statIfPresent(a)?.isDirectory() !== true) return [];
  try {
    return readdirSync(a)
      .filter((nom) => statIfPresent(path.posix.join(a, nom))?.isFile() === true && ASSET_RE.test(nom))
      .sort();
  } catch (e) {
    if (estErreurOs(e)) return [];
    throw e;
  }
}

/** Full definition of an imported skin ("Edit" form of the console). */
export function skinDetail(skinId: string): Dict {
  const e = toutesLesSkins().get(skinId);
  if (e === undefined || e.builtin) throw new SkinNotFoundError("Unknown imported skin.");
  const d = path.posix.join(skinsDir(), skinId);
  let css = "";
  if (e.has_css === true) {
    try {
      css = readSheet(path.posix.join(d, "skin.css"));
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
  const cheminEditeur = path.posix.join(d, EDITEUR_CSS);
  if (statIfPresent(cheminEditeur)?.isFile() === true) {
    try {
      detail["editeur_css"] = readSheet(cheminEditeur);
    } catch (x) {
      if (!(isUtf8Error(x) || estErreurOs(x))) throw x;
    }
  }
  return detail;
}

/** `_token_block`: declarations of one mode, radius scale added if `--radius` is set alone. */
export function blocJetons(selecteur: string, jetons: Readonly<Record<string, string>>): string {
  const lignes = Object.entries(jetons).map(([k, v]) => `    ${k}: ${v};`);
  if (Object.hasOwn(jetons, "--radius"))
    for (const [k, v] of RADIUS_DERIVES) if (!Object.hasOwn(jetons, k)) lignes.push(`    ${k}: ${v};`);
  return `${selecteur} {\n${lignes.join("\n")}\n}\n`;
}

/** Sheet of a skin: light/dark tokens, radius scale then skin.css validated again; a file for a built-in one; `null` if unknown. */
export function renderCss(skinId: string): string | null {
  const e = toutesLesSkins().get(skinId);
  if (e === undefined) return null;
  if (e.builtin) {
    if (!skinId) return "";
    try {
      return readSheet(path.posix.join(dossierCssIntegres(), skinId, "skin.css"));
    } catch (x) {
      if (estErreurOs(x)) return "";
      throw x;
    }
  }
  const parties = [`/* Skin "${skinId}" — sheet generated by Elpis. */\n`];
  const clair = e.tokens?.light;
  const sombre = e.tokens?.dark;
  if (clair !== undefined && Object.keys(clair).length > 0)
    parties.push(blocJetons(`body.elpis-skin-${skinId}`, clair));
  if (sombre !== undefined && Object.keys(sombre).length > 0)
    parties.push(blocJetons(`body.elpis-skin-${skinId}.elpis-app-dark`, sombre));
  if (e.has_css === true) {
    const d = path.posix.join(skinsDir(), skinId);
    try {
      const texte = readSheet(path.posix.join(d, "skin.css"));
      validateCss(texte, new Set(assetNames(d)));
      parties.push(reecrireCss(texte, skinId));
    } catch (x) {
      if (!(x instanceof SkinError || isUtf8Error(x) || estErreurOs(x))) throw x;
      log.warn(`[skins] skin.css of ${skinId} ignored: ${message(x)}`);
    }
  }
  return parties.join("\n");
}

/** Editor sheet of an imported skin, validated again then rewritten; `null` if it has none (built-in ones are served statically). */
export function renderEditeur(skinId: string): string | null {
  const e = toutesLesSkins().get(skinId);
  if (e === undefined || e.builtin || e.has_editeur !== true) return null;
  const d = path.posix.join(skinsDir(), skinId);
  try {
    const texte = readSheet(path.posix.join(d, EDITEUR_CSS));
    validateCss(texte, new Set(assetNames(d)), EDITEUR_CSS);
    return reecrireCss(texte, skinId);
  } catch (x) {
    if (!(x instanceof SkinError || isUtf8Error(x) || estErreurOs(x))) throw x;
    log.warn(`[skins] ${EDITEUR_CSS} of ${skinId} ignored: ${message(x)}`);
    return null;
  }
}

/** Real path of a plugin image, or `null` (invalid name, outside the `assets` folder, missing). */
export function assetPath(skinId: unknown, nom: unknown): string | null {
  if (typeof skinId !== "string" || !ID_RE.test(skinId)) return null;
  if (typeof nom !== "string" || !ASSET_RE.test(nom)) return null;
  const base = path.posix.join(skinsDir(), skinId, "assets");
  try {
    const racine = realpathLenient(base);
    const p = realpathLenient(path.posix.join(base, nom));
    if (p !== racine && !p.startsWith(racine.endsWith("/") ? racine : `${racine}/`)) return null;
    return statIfPresent(p)?.isFile() === true ? p : null;
  } catch (e) {
    if (estErreurOs(e) || estErreurValeur(e)) return null;
    throw e;
  }
}
