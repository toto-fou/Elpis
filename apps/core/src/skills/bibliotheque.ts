// SPDX-License-Identifier: MIT
/** apps/core/src/skills/bibliotheque.ts — skills library (procedural memory): discovery global/learned/user, folder-aware writes under the lock, protected personal store with its mirror and kept versions, .zip packages. */
import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

import {
  ArchiveZip,
  dateHeureLocale,
  ecrireZip,
  ErreurZip,
  groupeDonnees,
  trimChars,
  bestEffort,
  isErrno,
  warnThrottled,
  safeSlice,
  fixedText,
  realpathLenient,
} from "@elpis/common";
import type { EntreeZipEcrite, MembreZip, Dict } from "@elpis/common";
import { config, envInt, safeSandboxName } from "@elpis/config";
import {
  copytree,
  deplacer,
  DESC_MAX,
  estDossier,
  estErreurOs,
  estFichier,
  estSous,
  existe,
  invalidateSkillsScanCache,
  nomDe,
  parseTags,
  parseValue,
  partiesRelatives,
  racineSkillsApprises,
  racineSkillsGlobale,
  rglob,
  rglobTrie,
  rmtree,
  scanTree,
  shippedSkillsRoot,
  SkillSpec,
  slugifyName,
  splitFrontmatter,
  stemDe,
  strFrontmatter,
  validateFrontmatter,
  veriteFrontmatter,
  verrouEcriture,
} from "@elpis/skills";
import type { Frontmatter, ValeurFrontmatter } from "@elpis/skills";

import { journal } from "../journal";
import { exigerUtf8, readTextLf } from "../memory/magasin";
import { pousserMiroir } from "./miroir-distant";
import { comptesSkills } from "./ports";

export {
  avecVerrouEcriture,
  discoverSkills,
  discoverSkillsBySource,
  invalidateSkillsScanCache,
  parseTags,
  racineSkillsApprises,
  racineSkillsGlobale,
  SCAN_CACHE_TTL_S,
  SkillSpec,
  slugifyName,
  verrouEcriture,
} from "@elpis/skills";

const log = (): ReturnType<typeof journal> => journal("skills");
const texteErreur = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const ERRNO: Readonly<Record<string, string>> = {
  EPERM: "Operation not permitted",
  ENOENT: "No such file or directory",
  EIO: "Input/output error",
  EACCES: "Permission denied",
  EBUSY: "Device or resource busy",
  EEXIST: "File exists",
  EXDEV: "Invalid cross-device link",
  ENOTDIR: "Not a directory",
  EISDIR: "Is a directory",
  EINVAL: "Invalid argument",
  ENOSPC: "No space left on device",
  EROFS: "Read-only file system",
  ENAMETOOLONG: "File name too long",
  ENOTEMPTY: "Directory not empty",
  ELOOP: "Too many levels of symbolic links",
};

/** OS error text: « Directory not empty: "a" -> "b" ». */
function messageOs(e: unknown, chemin: string, chemin2?: string): string {
  const code = String((e as { code?: unknown }).code ?? "");
  const raison = ERRNO[code] ?? code;
  return `${raison}: ${JSON.stringify(chemin)}${chemin2 === undefined ? "" : ` -> ${JSON.stringify(chemin2)}`}`;
}

/** `a or b` sur une valeur de frontmatter. */
function ou(a: unknown, b: unknown): unknown {
  return veriteFrontmatter(a) ? a : b;
}

/** Frontmatter value as a JSON value: a mapping becomes an object, lists and mappings are read through. */
function metadataToJson(v: unknown): unknown {
  if (v instanceof Map) return Object.fromEntries([...v].map(([k, x]) => [String(k), metadataToJson(x)]));
  return Array.isArray(v) ? v.map(metadataToJson) : v;
}

/** `to_summary_dict()` : listing léger, sans le corps complet. */
export function resumeSkill(s: SkillSpec): Dict {
  return {
    name: s.name,
    description: s.description,
    tags: [...s.tags],
    source: s.source,
    domain: s.domain,
    path: s.path,
    body_preview: safeSlice(s.body, 0, 500),
    body_length: s.body.length,
    is_folder: s.skillDir !== null,
    skill_dir: s.skillDir,
    files: [...s.files],
    license: s.license,
    compatibility: s.compatibility,
    metadata: metadataToJson(s.metadata),
    allowed_tools: s.allowedTools,
    id: s.id || s.name,
    parent_id: s.parentId,
    depth: s.depth,
    origin: s.origin,
  };
}

// ── Écritures ────────────────────────────────────────────────────────────

/** Erreur métier d'écriture (message destiné à l'agent ou à l'UI). */
export class SkillSaveError extends Error {
  override name = "SkillSaveError";
  /** Texte anglais pour le modèle (outils) ; `message` reste le français des routes de l'interface. */
  readonly en: string;

  constructor(message: string, en?: string) {
    super(message);
    this.en = en ?? message;
  }
}

/** Import refusé : dossiers-skills cibles déjà présents sans `overwrite` (409 côté route). */
export class SkillExistsError extends SkillSaveError {
  override name = "SkillExistsError";
  readonly names: string[];

  constructor(names: readonly string[]) {
    super(
      names.length === 1
        ? `skill existe déjà : ${names[0] ?? ""}`
        : `skills existent déjà : ${names.join(", ")}`,
      `already in the skills: ${names.join(", ")}`,
    );
    this.names = [...names];
  }
}

const MAX_NAME_LEN = 80;
/** Cuts a name at 80 code points, not UTF-16 units: stored skill folder names depend on it. */
export const cutName = (name: string): string => [...name].slice(0, MAX_NAME_LEN).join("");
export const MAX_BODY_LEN = 20000;
const MAX_TAGS = 20;
const MAX_TAG_LEN = 40;
/** Toute coupure de ligne au sens de `splitlines` (une valeur mono-ligne ne doit pas créer de fausse clé). */
const FINS_DE_LIGNE = "\\r\\n\\v\\f\\x1c-\\x1f\\x85\\u2028\\u2029";
const COUPURES = new RegExp(`[${FINS_DE_LIGNE}]+`, "g");
const BLANCS_REPETES = /\p{White_Space}{2,}/gu;
const CROCHETS_VIRGULES = /[[\],]+/g;

/** `_one_line` : valeur de frontmatter aplatie sur une ligne. */
export function uneLigne(v: unknown): string {
  return strFrontmatter(ou(v, "")).replace(COUPURES, " ").replace(BLANCS_REPETES, " ").trim();
}

/** `_sanitize_tags` : coupures, crochets et virgules neutralisés, bornés en nombre et en longueur. */
export function assainirTags(tags: unknown): string[] {
  const out: string[] = [];
  for (const t of parseTags(tags)) {
    const u = uneLigne(t.replace(CROCHETS_VIRGULES, " "));
    if (u) out.push(safeSlice(u, 0, MAX_TAG_LEN));
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

/** `[slug, description, body, tags]` checked: an empty description stays allowed here (forms, raw SKILL.md), a too long one is refused, never cut. */
export function preparerChamps(
  name: string | null | undefined,
  description: string | null | undefined,
  body: string | null | undefined,
  tags: unknown,
): [string, string, string, string[]] {
  const slug = slugifyName(cutName(name || ""));
  if (!slug)
    throw new SkillSaveError(
      "name invalide (vide après normalisation)",
      "invalid name (empty after normalisation)",
    );
  const d = (description || "").trim();
  return [slug, d && verifierTexte("description", d), verifierTexte("body", body || ""), assainirTags(tags)];
}

const TEXTES = {
  description: {
    max: DESC_MAX,
    vide: [
      "description requise (une phrase : ce que fait le skill et quand l'utiliser)",
      "description required: one sentence saying what the skill does and when to use it",
    ],
    long: ["description trop longue", "description too long"],
  },
  body: {
    max: MAX_BODY_LEN,
    vide: ["body requis (la procédure ne peut pas être vide)", "body required: the procedure itself"],
    long: ["body trop long", "body too long"],
  },
} as const;

/** Description (Agent Skills rule: 1 to DESC_MAX characters, no angle brackets) or body (1 to MAX_BODY_LEN), trimmed; refused, never cut. */
export function verifierTexte(quoi: keyof typeof TEXTES, v: string): string {
  const t = v.trim();
  const r = TEXTES[quoi];
  if (!t) throw new SkillSaveError(r.vide[0], r.vide[1]);
  if (!t.isWellFormed())
    throw new SkillSaveError(`${quoi} : texte non UTF-8`, `${quoi} is not valid UTF-8 text (lone surrogate)`);
  if (t.length > r.max)
    throw new SkillSaveError(
      `${r.long[0]} (${t.length} > ${r.max} caractères)`,
      `${r.long[1]} (${t.length} > ${r.max} characters)`,
    );
  if (quoi === "description" && /[<>]/u.test(t))
    throw new SkillSaveError(
      "description : ni chevrons ni tags XML",
      "description must not contain < or > (no XML tags)",
    );
  if (quoi === "description" && parseValue(t) !== t)
    throw new SkillSaveError(
      "description : texte simple attendu (ni entre guillemets, ni true/false/null, nombre, [..] ou {..})",
      "description must read as plain text: not quoted, not true/false/null, a number, [..] or {..}",
    );
  return t;
}

/** `t` when it is well-formed (writable as UTF-8), refused otherwise. */
function bienForme(t: string): string {
  if (!t.isWellFormed())
    throw new SkillSaveError(
      "texte non UTF-8 (surrogate isolé)",
      "a field is not valid UTF-8 text (lone surrogate)",
    );
  return t;
}

/** `_render_skill_md` : frontmatter minimal puis corps (écrivains legacy). */
export function rendreSkillMd(
  slug: string,
  description: string,
  body: string,
  tags: unknown,
  domaineSlug = "",
): string {
  const lignes = [
    "---",
    `name: ${slug}`,
    `description: ${uneLigne(description)}`,
    `tags: [${assainirTags(tags).join(", ")}]`,
  ];
  if (domaineSlug) lignes.push(`domain: ${domaineSlug}`);
  lignes.push("---");
  return `${lignes.join("\n")}\n\n${body.trim()}\n`;
}

/** `_atomic_write` : temporaire `<nom>.md.tmp` puis remplacement, jamais de temporaire orphelin. */
const isMissing = (e: unknown): boolean => isErrno(e, "ENOENT");

async function ecrireAtomique(dest: string, contenu: string): Promise<void> {
  await mkdir(path.posix.dirname(dest), { recursive: true });
  const tmp = path.posix.join(path.posix.dirname(dest), `${stemDe(dest)}.md.tmp`);
  try {
    exigerUtf8(contenu);
    await writeFile(tmp, contenu, "utf8");
    await rename(tmp, dest);
  } finally {
    await bestEffort("[skills] temp file cleanup", () => unlink(tmp), isMissing);
  }
}

const ORDRE_GERE = [
  "name",
  "description",
  "tags",
  "domain",
  "license",
  "compatibility",
  "allowed-tools",
] as const;

function videAuRendu(v: ValeurFrontmatter | undefined, dictCompris: boolean): boolean {
  if (v === undefined || v === null || v === "") return true;
  if (Array.isArray(v)) return v.length === 0;
  return dictCompris && v instanceof Map && v.size === 0;
}

/** `_render_frontmatter` : bloc `---…---` complet, clés gérées dans l'ordre canonique, inconnues gardées, `metadata` en dernier. */
export function rendreFrontmatter(fm: Frontmatter): string {
  const lignes = ["---"];
  const emettre = (cle: string, v: ValeurFrontmatter): void => {
    if (Array.isArray(v)) {
      const items = v
        .map((t) => uneLigne(strFrontmatter(t).replace(CROCHETS_VIRGULES, " ")))
        .filter((t) => t);
      lignes.push(`${cle}: [${items.join(", ")}]`);
    } else lignes.push(`${cle}: ${uneLigne(v)}`);
  };
  const vus = new Set<string>();
  for (const cle of ORDRE_GERE) {
    const v = fm.get(cle);
    if (v === undefined || videAuRendu(v, true)) continue;
    emettre(cle, v);
    vus.add(cle);
  }
  for (const [cle, v] of fm) {
    if (vus.has(cle) || cle === "metadata" || v instanceof Map || videAuRendu(v, false)) continue;
    const k = uneLigne(cle);
    if (k) emettre(k, v);
  }
  const meta = fm.get("metadata");
  if (meta instanceof Map && meta.size > 0) {
    lignes.push("metadata:");
    for (const [k, v] of meta) {
      const k2 = uneLigne(k);
      if (k2) lignes.push(`  ${k2}: ${uneLigne(v)}`);
    }
  }
  lignes.push("---");
  return `${lignes.join("\n")}\n`;
}

/** Current text of a skill file, `""` when it cannot be read. */
async function lireSkillMd(skillmd: string): Promise<string> {
  try {
    return await readTextLf(skillmd);
  } catch (e) {
    if (!estErreurOs(e)) throw e;
    return "";
  }
}

/** `_update_skill_md_in_place` from the current text: form fields replaced, the rest of the frontmatter kept, `domain` null = key untouched; refused when not well-formed. */
function texteSkillMd(
  ancien: string,
  nameSlug: string,
  description: string,
  body: string,
  tags: readonly string[],
  domain: string | null,
): string {
  const fm: Frontmatter = new Map(splitFrontmatter(ancien)[0]);
  fm.set("name", nameSlug);
  fm.set("description", description);
  fm.set("tags", [...tags]);
  if (domain !== null) {
    if (domain) fm.set("domain", domain);
    else fm.delete("domain");
  }
  return bienForme(`${rendreFrontmatter(fm)}\n${body.trim()}\n`);
}

/** `_update_skill_md_in_place`: the file rewritten from its current text. */
async function majSkillMd(
  skillmd: string,
  nameSlug: string,
  description: string,
  body: string,
  tags: readonly string[],
  domain: string | null,
): Promise<void> {
  await ecrireAtomique(
    skillmd,
    texteSkillMd(await lireSkillMd(skillmd), nameSlug, description, body, tags, domain),
  );
}

/** `_find_entry` : id qualifié, nom exact, puis slug du dernier segment (dossier avant legacy, moins profond, id). */
async function trouverEntree(
  racine: string | null,
  source: string,
  ident: string | null | undefined,
  exclusions: readonly string[] = [],
): Promise<SkillSpec | null> {
  const id = trimChars((ident || "").trim(), "/");
  if (!id || !racine || !(await estDossier(racine))) return null;
  const specs = await scanTree(racine, source, exclusions);
  const exact = specs.find((sp) => sp.id === id);
  if (exact !== undefined) return exact;
  let candidats = specs.filter((sp) => sp.name === id);
  if (candidats.length === 0) {
    const feuille = slugifyName(id.split("/").at(-1));
    if (feuille) candidats = specs.filter((sp) => slugifyName(sp.name) === feuille);
  }
  candidats.sort(
    (a, b) =>
      (a.skillDir !== null ? 0 : 1) - (b.skillDir !== null ? 0 : 1) ||
      a.depth - b.depth ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  return candidats[0] ?? null;
}

function findShippedEntry(ident: string): Promise<SkillSpec | null> {
  return trouverEntree(shippedSkillsRoot(), "global", ident);
}

async function globalNameExists(name: string): Promise<boolean> {
  return (await findGlobalEntry(name)) !== null;
}

/** Global skill by ident with its origin: the instance library copy, else the shipped one. */
export async function findGlobalEntry(ident: string): Promise<SkillSpec | null> {
  const instance = await trouverEntree(racineSkillsGlobale(), "global", ident, ["learned"]);
  const shipped = await findShippedEntry(ident);
  if (instance !== null)
    return new SkillSpec({ ...instance, origin: shipped?.id === instance.id ? "modified" : "instance" });
  return shipped === null ? null : new SkillSpec({ ...shipped, origin: "shipped" });
}

/** Skill LEARNED par ident (`_find_learned_entry`). */
export function findLearnedEntry(ident: string): Promise<SkillSpec | null> {
  return trouverEntree(racineSkillsApprises(), "learned", ident);
}

/** Skill PERSO par ident (`find_user_entry`). */
export function findUserEntry(userSkillsDir: string | null, ident: string): Promise<SkillSpec | null> {
  return userSkillsDir === null ? Promise.resolve(null) : trouverEntree(userSkillsDir, "user", ident);
}

/** Résout `p` relativement à la racine `learned` résolue ; faux hors de `learned` ou sans exclusion. */
function dansApprises(p: string, apprises: string | null): boolean {
  if (apprises === null) return false;
  try {
    return partiesRelatives(realpathLenient(p), apprises) !== null;
  } catch (e) {
    warnThrottled("[skills] learned-root check", e);
    return false;
  }
}

/** `_purge_slug_entries` : toute autre entrée du slug que `garder` (legacy et dossiers), jamais la racine ni un ancêtre. */
async function purgerEntreesSlug(
  racine: string,
  slug: string,
  garder: string,
  exclureApprises = false,
): Promise<void> {
  if (!(await estDossier(racine))) return;
  const garderReel = realpathLenient(garder);
  const apprises = exclureApprises ? realpathLenient(racineSkillsApprises()) : null;
  for (const p of await rglobTrie(racine, (n) => n === `${slug}.md`)) {
    if (!(await estFichier(p)) || dansApprises(p, apprises)) continue;
    if (realpathLenient(p) === garderReel) continue;
    await bestEffort("[skills] duplicate cleanup", () => unlink(p), isMissing);
  }
  const racineReelle = realpathLenient(racine);
  for (const sm of await rglobTrie(racine, (n) => n === "SKILL.md")) {
    const d = path.posix.dirname(sm);
    if (nomDe(d) !== slug || dansApprises(d, apprises)) continue;
    if (realpathLenient(d) === racineReelle || !estSous(d, racine)) continue;
    if (realpathLenient(sm) === garderReel || estSous(garder, d)) continue;
    await bestEffort("[skills] duplicate folder cleanup", () => rmtree(d), isMissing);
  }
}

/** `_delete_slug_copies` : toutes les copies `<slug>.md` (hors `learned` si demandé). */
async function supprimerCopiesSlug(racine: string, slug: string, exclureApprises = false): Promise<boolean> {
  if (!(await estDossier(racine))) return false;
  const apprises = exclureApprises ? realpathLenient(racineSkillsApprises()) : null;
  let supprime = false;
  for (const p of await rglobTrie(racine, (n) => n === `${slug}.md`)) {
    if (!(await estFichier(p)) || dansApprises(p, apprises)) continue;
    try {
      await unlink(p);
      supprime = true;
    } catch (e) {
      if (!estErreurOs(e)) throw e;
    }
  }
  return supprime;
}

/** `_delete_slug_entries` : id qualifié = cette seule entrée ; slug = toutes ses copies, legacy et dossiers. */
async function supprimerEntreesSlug(
  racine: string,
  source: string,
  ident: string | null | undefined,
  exclureApprises = false,
): Promise<boolean> {
  if (!(await estDossier(racine))) return false;
  const id = trimChars((ident || "").trim(), "/");
  if (!id) return false;
  if (id.includes("/")) {
    const spec = await trouverEntree(racine, source, id, exclureApprises ? ["learned"] : []);
    if (spec === null) return false;
    const cible = spec.skillDir ?? spec.path;
    if (cible === null || !estSous(cible, racine) || realpathLenient(cible) === realpathLenient(racine))
      return false;
    try {
      if (await estDossier(cible)) await rmtree(cible);
      else await unlink(cible);
      invalidateSkillsScanCache();
      return true;
    } catch (e) {
      if (estErreurOs(e)) return false;
      throw e;
    }
  }
  const slug = slugifyName(id);
  if (!slug) return false;
  let supprime = await supprimerCopiesSlug(racine, slug, exclureApprises);
  const apprises = exclureApprises ? realpathLenient(racineSkillsApprises()) : null;
  const racineReelle = realpathLenient(racine);
  for (const sm of await rglobTrie(racine, (n) => n === "SKILL.md")) {
    const d = path.posix.dirname(sm);
    if (nomDe(d) !== slug || dansApprises(d, apprises)) continue;
    if (realpathLenient(d) === racineReelle || !estSous(d, racine)) continue;
    try {
      await rmtree(d);
      supprime = true;
    } catch (e) {
      if (!estErreurOs(e)) throw e;
    }
  }
  if (supprime) invalidateSkillsScanCache();
  return supprime;
}

interface OptionsEntree {
  prevName?: string | null | undefined;
  exclureApprises?: boolean;
  interdireApprises?: boolean;
}

/** `_save_skill_entry` : renommage, mise à jour selon le modèle existant, sinon création en dossier ; purge du slug ensuite. */
async function enregistrerEntree(
  racine: string,
  source: string,
  name: string | null | undefined,
  description: string | null | undefined,
  body: string | null | undefined,
  tags: unknown,
  domain: string | null | undefined,
  o: OptionsEntree = {},
): Promise<string> {
  const [slug, desc, corps, etiquettes] = preparerChamps(name, description, body, tags);
  const domaineSlug = domain ? slugifyName(domain) : "";
  if (o.interdireApprises && (slug === "learned" || domaineSlug === "learned"))
    throw new SkillSaveError(
      "'learned' est réservé (SAS de curation) — choisis un autre name/domaine",
      "'learned' is reserved (curation staging area): choose another name/domain",
    );
  const exclusions = o.exclureApprises ? ["learned"] : [];
  const finir = async (dest: string): Promise<string> => {
    await purgerEntreesSlug(racine, slug, dest, o.exclureApprises);
    invalidateSkillsScanCache();
    return dest;
  };
  if (o.prevName) {
    const precedente = slugifyName(o.prevName.split("/").at(-1));
    if (precedente && precedente !== slug) {
      const ancien = await trouverEntree(racine, source, o.prevName, exclusions);
      const pris = ancien ? await trouverEntree(racine, source, slug, exclusions) : null;
      if (pris && pris.id !== ancien?.id)
        throw new SkillSaveError(
          `'${slug}' existe déjà ailleurs — renommage refusé`,
          `'${slug}' already exists elsewhere: rename refused`,
        );
      if (ancien?.skillDir) {
        const nouveau = path.posix.join(path.posix.dirname(ancien.skillDir), slug);
        if (await existe(nouveau))
          throw new SkillSaveError(
            `'${slug}' existe déjà à cet emplacement — renommage refusé`,
            `'${slug}' already exists at this location: rename refused`,
          );
        try {
          await rename(ancien.skillDir, nouveau);
        } catch (e) {
          if (!estErreurOs(e)) throw e;
          throw new SkillSaveError(
            `renommage du dossier impossible : ${messageOs(e, ancien.skillDir, nouveau)}`,
            `cannot rename the folder: ${messageOs(e, ancien.skillDir, nouveau)}`,
          );
        }
        const dest = path.posix.join(nouveau, "SKILL.md");
        await majSkillMd(dest, slug, desc, corps, etiquettes, ancien.depth === 0 ? domaineSlug : null);
        return finir(dest);
      }
      if (ancien?.path) {
        const dest = path.posix.join(racine, domaineSlug, `${slug}.md`);
        await ecrireAtomique(dest, rendreSkillMd(slug, desc, corps, etiquettes, domaineSlug));
        const ancienPath = ancien.path;
        await bestEffort("[skills] old file cleanup", () => unlink(ancienPath), isMissing);
        return finir(dest);
      }
    }
  }
  const existant = await trouverEntree(racine, source, slug, exclusions);
  if (existant?.skillDir) {
    const dest = path.posix.join(existant.skillDir, "SKILL.md");
    await majSkillMd(dest, existant.name, desc, corps, etiquettes, existant.depth === 0 ? domaineSlug : null);
    return finir(dest);
  }
  if (existant?.path) {
    const dest = path.posix.join(racine, domaineSlug, `${slug}.md`);
    await ecrireAtomique(dest, rendreSkillMd(slug, desc, corps, etiquettes, domaineSlug));
    return finir(dest);
  }
  const dossier = path.posix.join(racine, domaineSlug, slug);
  if (await estDossier(dossier))
    for (const p of await rglob(dossier, (n) => n.endsWith(".md")))
      if ((await estFichier(p)) && nomDe(p) !== "SKILL.md")
        throw new SkillSaveError(
          `un dossier '${slug}' existe déjà et contient des skills mono-fichier — choisis un autre name (ou migre d'abord ce dossier en package)`,
          `a folder '${slug}' already exists and holds single-file skills: choose another name (or first migrate that folder to a package)`,
        );
  const dest = path.posix.join(dossier, "SKILL.md");
  const fm: Frontmatter = new Map<string, ValeurFrontmatter>([
    ["name", slug],
    ["description", desc],
    ["tags", etiquettes],
  ]);
  await ecrireAtomique(dest, `${rendreFrontmatter(fm)}\n${corps.trim()}\n`);
  return finir(dest);
}

interface OptionsSauvegarde {
  prevName?: string | null;
}

/** Brouillon ADMIN dans `learned/` ; refusé s'il masquerait un skill global. */
export async function saveLearnedSkill(
  name: string,
  description: string,
  body: string,
  tags: unknown = null,
  domain: string | null = null,
  options: OptionsSauvegarde = {},
): Promise<string> {
  const [slug, desc, corps, etiquettes] = preparerChamps(name, description, body, tags);
  const dest = await verrouEcriture.avec(async () => {
    if (await globalNameExists(slug))
      throw new SkillSaveError(
        `un skill global '${slug}' existe déjà — édite-le directement ou choisis un autre name (les learned ne peuvent pas masquer un skill curé)`,
        `a global skill '${slug}' already exists: edit it directly or choose another name (learned skills cannot shadow a curated skill)`,
      );
    return enregistrerEntree(racineSkillsApprises(), "learned", slug, desc, corps, etiquettes, domain, {
      prevName: options.prevName,
      interdireApprises: true,
    });
  });
  log().info(`learned skill saved: ${dest}`);
  return dest;
}

/** Moves a learned skill into the instance library (file or whole folder, domain subfolder kept); returns the moved path. */
export async function promoteLearnedSkill(name: string): Promise<string> {
  const slug = slugifyName(name);
  if (!slug) throw new SkillSaveError("name invalide");
  const dest = await verrouEcriture.avec(async () => {
    const spec = await findLearnedEntry(name);
    if (spec === null) throw new SkillSaveError(`skill learned introuvable : ${slug}`);
    if (spec.depth > 0)
      throw new SkillSaveError(
        `'${spec.id}' est un sous-skill — promeus son package racine ('${spec.id.split("/")[0] ?? ""}')`,
      );
    if (await globalNameExists(spec.name))
      throw new SkillSaveError(`un skill global '${spec.name}' existe déjà — résous le conflit à la main`);
    const src = spec.skillDir ?? spec.path ?? "";
    const rel = partiesRelatives(src, racineSkillsApprises());
    if (rel === null) throw new SkillSaveError(`'${spec.id}' est hors du dossier des skills appris`);
    const relatif = rel.join("/") || ".";
    const cible = path.posix.join(racineSkillsGlobale(), relatif);
    if (await existe(cible))
      throw new SkillSaveError(`'${relatif}' existe déjà côté global — résous le conflit à la main`);
    await mkdir(path.posix.dirname(cible), { recursive: true });
    await rename(src, cible);
    return cible;
  });
  log().info(`promoted learned → global: ${dest}`);
  invalidateSkillsScanCache();
  return dest;
}

/** Crée ou met à jour un skill PERSO (peut surcharger un global). */
export async function saveUserSkill(
  userSkillsDir: string,
  name: string,
  description: string,
  body: string,
  tags: unknown = null,
  domain: string | null = null,
  options: OptionsSauvegarde = {},
): Promise<string> {
  const dest = await verrouEcriture.avec(() =>
    enregistrerEntree(userSkillsDir, "user", name, description, body, tags, domain, {
      prevName: options.prevName,
    }),
  );
  log().info(`user skill saved: ${dest}`);
  return dest;
}

/** Deletes a personal skill (qualified id: that sub-skill only; slug: all its copies) with the kept versions of what it deleted: a delete from the interface is final. */
export async function deleteUserSkill(userSkillsDir: string, name: string): Promise<boolean> {
  const supprime = await verrouEcriture.avec(async () => {
    const cible = name.includes("/") ? await trouverEntree(userSkillsDir, "user", name) : null;
    if (!(await supprimerEntreesSlug(userSkillsDir, "user", name))) return false;
    const zips =
      cible !== null
        ? [zipPrecedente(userSkillsDir, cible)]
        : await rglobTrie(racinePrecedentes(userSkillsDir), (n) => n === `${slugifyName(name)}.zip`);
    for (const z of zips)
      await bestEffort(
        "[skills] kept version cleanup",
        async () => {
          await rmtree(z.slice(0, -".zip".length), true);
          await unlink(z);
        },
        isMissing,
      );
    return true;
  });
  if (supprime) log().info(`user skill deleted: ${name}`);
  return supprime;
}

/** Crée ou met à jour un skill GLOBAL curé (`learned` réservé). */
export async function saveGlobalSkill(
  name: string,
  description: string,
  body: string,
  tags: unknown = null,
  domain: string | null = null,
  options: OptionsSauvegarde = {},
): Promise<string> {
  const dest = await verrouEcriture.avec(() =>
    enregistrerEntree(racineSkillsGlobale(), "global", name, description, body, tags, domain, {
      prevName: options.prevName,
      exclureApprises: true,
      interdireApprises: true,
    }),
  );
  log().info(`global skill saved: ${dest}`);
  return dest;
}

/** Rejette un learned non promu. */
export async function deleteLearnedSkill(name: string): Promise<boolean> {
  const supprime = await verrouEcriture.avec(() =>
    supprimerEntreesSlug(racineSkillsApprises(), "learned", name),
  );
  if (supprime) log().info(`learned skill deleted: ${name}`);
  return supprime;
}

/** Deletes the instance copy of a global skill (never under `learned/`); a shipped skill without one is refused. */
export async function deleteGlobalSkill(name: string): Promise<boolean> {
  const supprime = await verrouEcriture.avec(async () => {
    if (await supprimerEntreesSlug(racineSkillsGlobale(), "global", name, true)) return true;
    if ((await findShippedEntry(name)) === null) return false;
    throw new SkillSaveError(
      "skill livré avec l'application : il ne peut pas être supprimé",
      "skill shipped with the application: it cannot be deleted",
    );
  });
  if (supprime) log().info(`global skill deleted: ${name}`);
  return supprime;
}

// ── Magasin perso protégé et miroir sandbox ──────────────────────────────

/** Garantit le magasin (hors sandbox) et y déplace une fois l'ancien `<sandbox>/skills` (compte unique : sinon le dossier des bacs est à l'hôte d'outils) ; ne lève jamais. */
export async function ensureUserSkillsStore(
  store: string,
  sandboxDir: string | null = null,
): Promise<string> {
  let migre = false;
  try {
    const ancien = sandboxDir && groupeDonnees() === null ? path.posix.join(sandboxDir, "skills") : null;
    if (ancien !== null && !(await existe(store)) && (await estDossier(ancien))) {
      await verrouEcriture.avec(async () => {
        if (!(await existe(store)) && (await estDossier(ancien))) {
          await mkdir(path.posix.dirname(store), { recursive: true });
          await deplacer(ancien, store);
          migre = true;
        }
      });
      if (migre) log().info(`store perso migré hors sandbox : ${ancien} → ${store}`);
    }
  } catch (e) {
    log().warn(`migration du store perso échouée (${store}) : ${texteErreur(e)}`);
  }
  if (migre && sandboxDir) await syncUserSkillsMirror(store, sandboxDir);
  return store;
}

/** Reconstruit la copie jetable `<sandbox>/skills/` depuis le magasin (bascule par temporaire) ; `null` en échec, ou avec un compte par service, où l'hôte d'outils l'écrit (poussée par son API). */
export async function syncUserSkillsMirror(
  storeDir: string | null,
  sandboxDir: string | null,
): Promise<string | null> {
  if (!sandboxDir || groupeDonnees() !== null) return null;
  const miroir = path.posix.join(sandboxDir, "skills");
  const store = storeDir || null;
  const tmp = path.posix.join(sandboxDir, ".skills-mirror.tmp");
  try {
    await verrouEcriture.avec(async () => {
      await rmtree(tmp, true);
      if (store !== null && (await estDossier(store)) && (await readdir(store)).length > 0) {
        await copytree(store, tmp);
        await rmtree(miroir, true);
        await rename(tmp, miroir);
      } else await rmtree(miroir, true);
    });
    return miroir;
  } catch (e) {
    log().warn(`sync du miroir sandbox échoué (${miroir}) : ${texteErreur(e)}`);
    await rmtree(tmp, true);
    return null;
  }
}

/** Racine de la sandbox du compte (`_user_sandbox_root` des routes) ; `null` si inconnue. */
export async function userSandboxRoot(uid: number | null): Promise<string | null> {
  if (uid === null) return null;
  try {
    const racine = await comptesSkills().racineSandbox(uid);
    return racine || null;
  } catch (e) {
    log().debug(`sandbox du compte ${uid} inconnue : ${texteErreur(e)}`);
    return null;
  }
}

/** Magasin perso protégé du compte (`USER_SKILLS_DIR/<nom sûr>`, ancien emplacement migré) ; `null` en échec. */
export async function userSkillsDir(uid: number | null): Promise<string | null> {
  if (uid === null) return null;
  try {
    const nom = (await comptesSkills().nomUtilisateur(uid)) || `user_${uid}`;
    return await ensureUserSkillsStore(
      path.posix.join(config.USER_SKILLS_DIR, safeSandboxName(nom)),
      await userSandboxRoot(uid),
    );
  } catch (e) {
    log().debug(`magasin de skills du compte ${uid} introuvable : ${texteErreur(e)}`);
    return null;
  }
}

/** `_sync_user_mirror` : après chaque mutation du magasin perso, copie sandbox régénérée (compte unique) puis poussée vers l'hôte d'outils qui l'écrit (un envoi à la fois par compte). */
export async function syncUserMirror(uid: number | null): Promise<void> {
  try {
    await syncUserSkillsMirror(await userSkillsDir(uid), await userSandboxRoot(uid));
  } catch (e) {
    log().debug(`miroir local non régénéré : ${texteErreur(e)}`);
  }
  if (uid === null) return;
  try {
    const dossier = await userSkillsDir(uid);
    if (dossier !== null) await pousserMiroir(uid, dossier);
  } catch (e) {
    log().debug(`miroir non poussé : ${texteErreur(e)}`);
  }
}

/** Plafond d'un fichier groupé écrit par `skill_save`. */
export const SKILL_FILE_MAX_BYTES = envInt(process.env, "SKILL_FILE_MAX_BYTES") ?? 256 * 1024;

/** A bundled file to write (`content`) or remove (`content: null`), path relative to the skill folder. */
export interface FichierSkill {
  readonly path: string;
  readonly content: string | null;
}

/** Path of a bundled file inside `dossier`, refused (SkillSaveError) when absolute, hidden, `..`, SKILL.md or outside. */
function cheminFichier(dossier: string, rel: string): string {
  const brut = rel.replaceAll("\\", "/").trim();
  const parts = brut.split("/").filter((p) => p);
  const invalide =
    !brut.isWellFormed() || brut.startsWith("/") || brut.includes("\0") || brut.length > 300 || !parts.length;
  if (invalide || parts.some((p) => p.startsWith(".") || Buffer.byteLength(p) > 255))
    throw new SkillSaveError(
      `chemin invalide : ${rel}`,
      `invalid path '${rel}': relative to the skill folder (e.g. scripts/run.sh), no '..', no hidden segment`,
    );
  if (parts.at(-1)?.toLowerCase() === "skill.md")
    throw new SkillSaveError(
      "SKILL.md n'est pas un fichier groupé",
      "SKILL.md is written from description and body, not as a file",
    );
  const c = path.posix.join(dossier, ...parts);
  if (!realpathLenient(c).startsWith(`${realpathLenient(dossier)}/`))
    throw new SkillSaveError("chemin hors du dossier du skill", `path outside the skill folder: ${rel}`);
  return c;
}

/** Checks every bundled file change of `dossier` as one batch (paths, contents, a file under a file, the skill's bounds); what applies the changes to `dossier` or to a copy of it, `null` when nothing changes. The caller holds the lock. */
export async function preparerFichiers(
  dossier: string,
  fichiers: readonly FichierSkill[],
): Promise<((vers?: string) => Promise<void>) | null> {
  if (fichiers.length === 0) return null;
  const tailles = new Map<string, number>();
  if (await estDossier(dossier))
    for (const p of await rglobTrie(dossier, () => true))
      if (await estFichier(p)) tailles.set(p, (await stat(p)).size);
  const prets: [string, Buffer | null][] = [];
  for (const f of fichiers) {
    const cible = cheminFichier(dossier, f.path);
    const refus = (fr: string, en: string): never => {
      throw new SkillSaveError(`${fr} : ${f.path}`, en);
    };
    if (prets.some(([c]) => c === cible)) refus("fichier en double", `file '${f.path}' is listed twice`);
    const parts = path.posix.relative(dossier, cible).split("/");
    for (let k = 1; k < parts.length; k++) {
      const parent = path.posix.join(dossier, ...parts.slice(0, k));
      if (tailles.has(parent) || (await estFichier(parent)))
        refus("sous un fichier", `'${f.path}' cannot go under the file '${parts.slice(0, k).join("/")}'`);
    }
    if (f.content === null) {
      if (!tailles.delete(cible) && !(await estFichier(cible)))
        refus("fichier absent", `no bundled file '${f.path}' to remove`);
      prets.push([cible, null]);
      continue;
    }
    if (!f.content.isWellFormed()) refus("contenu non UTF-8", `file '${f.path}' is not valid UTF-8 text`);
    if ((await estDossier(cible)) || [...tailles.keys()].some((p) => p.startsWith(`${cible}/`)))
      refus("dossier existant", `'${f.path}' is a folder of the skill, not a file`);
    const donnees = Buffer.from(f.content, "utf8");
    if (donnees.length > SKILL_FILE_MAX_BYTES)
      refus(
        "fichier trop gros",
        `file '${f.path}' too large (${donnees.length} > ${SKILL_FILE_MAX_BYTES} bytes)`,
      );
    if (tailles.get(cible) === donnees.length && (await readFile(cible)).equals(donnees)) continue;
    tailles.set(cible, donnees.length);
    prets.push([cible, donnees]);
  }
  const total = [...tailles.values()].reduce((a, b) => a + b, 0);
  if (
    prets.some(([, d]) => d !== null) &&
    (tailles.size >= SKILL_ZIP_MAX_FILES || total > SKILL_ZIP_MAX_UNCOMPRESSED)
  )
    throw new SkillSaveError(
      "skill trop gros",
      `the skill would hold ${tailles.size} files of ${total} bytes: at most ${SKILL_ZIP_MAX_FILES - 1} files and ${SKILL_ZIP_MAX_UNCOMPRESSED} bytes besides SKILL.md`,
    );
  if (prets.length === 0) return null;
  return async (vers = dossier) => {
    for (const [cible, donnees] of prets) {
      const c = path.posix.join(vers, path.posix.relative(dossier, cible));
      if (donnees !== null) {
        await mkdir(path.posix.dirname(c), { recursive: true });
        await writeFile(c, donnees);
        continue;
      }
      await unlink(c);
      for (let d = path.posix.dirname(c); d !== vers && estSous(d, vers); d = path.posix.dirname(d))
        if ((await readdir(d)).length === 0) await rmtree(d);
        else break;
    }
    invalidateSkillsScanCache();
  };
}

/** Checks a rewrite of a skill file (frontmatter it does not manage kept, the domain of a sub-skill untouched); what writes it in place or as the SKILL.md of a copy, `null` when nothing changes. The caller holds the lock. */
export async function preparerReecriture(
  spec: SkillSpec,
  f: { description: string; body: string; tags: readonly string[]; domain: string },
): Promise<((vers?: string) => Promise<void>) | null> {
  const fichier = spec.path;
  if (fichier === null) throw new SkillSaveError("skill sans fichier", `skill '${spec.id}' has no file`);
  const ancien = await lireSkillMd(fichier);
  const texte = texteSkillMd(
    ancien,
    spec.name,
    f.description,
    f.body,
    assainirTags(f.tags),
    spec.depth === 0 ? slugifyName(f.domain) : null,
  );
  if (texte === ancien) return null;
  return async (vers) => {
    await ecrireAtomique(vers === undefined ? fichier : path.posix.join(vers, "SKILL.md"), texte);
    invalidateSkillsScanCache();
  };
}

/** Creates the personal skill `[<domain>/]<name>/` with its files, every check first, nothing left on failure; its folder. A place taken (skill, file or folder) is refused, never merged. The caller holds the lock. */
export async function creerSkillPerso(
  store: string,
  nom: string,
  f: {
    description: string;
    body: string;
    tags: readonly string[];
    domain: string | null;
    files: readonly FichierSkill[];
  },
): Promise<string> {
  const slug = slugifyName(nom);
  if (!slug || nom.includes("/") || [...nom].length > MAX_NAME_LEN)
    throw new SkillSaveError(
      `name invalide : ${nom}`,
      `invalid name '${nom}': lowercase letters, digits and hyphens, ${MAX_NAME_LEN} characters at most, no '/' (the domain goes in domain), e.g. 'deploy-staging'`,
    );
  const domaine = f.domain ? slugifyName(f.domain) : "";
  const parent = path.posix.join(store, domaine);
  if (domaine && (await existe(path.posix.join(parent, "SKILL.md"))))
    throw new SkillSaveError(
      `'${domaine}' est un skill`,
      `'${domaine}' is a skill, not a domain: choose another domain`,
    );
  const dossier = path.posix.join(parent, slug);
  for (const pris of [dossier, `${dossier}.md`])
    if (await existe(pris))
      throw new SkillSaveError(
        `emplacement pris : ${nomDe(pris)}`,
        `'${(partiesRelatives(pris, store) ?? []).join("/")}' is already in your skills (not as a skill of that name): choose another name`,
      );
  const fm: Frontmatter = new Map<string, ValeurFrontmatter>([
    ["name", slug],
    ["description", f.description],
    ["tags", assainirTags(f.tags)],
  ]);
  const texte = bienForme(`${rendreFrontmatter(fm)}\n${f.body.trim()}\n`);
  const ecrire = await preparerFichiers(dossier, f.files);
  const neuf = domaine && !(await existe(parent)) ? parent : dossier;
  try {
    await ecrireAtomique(path.posix.join(dossier, "SKILL.md"), texte);
    await ecrire?.();
  } catch (e) {
    await rmtree(neuf, true);
    throw e;
  } finally {
    invalidateSkillsScanCache();
  }
  return dossier;
}

/** Copies a shared root skill, all at once, into the personal store (same domain folder) where it overrides the shared one; the copy's folder. */
export async function copierEnPerso(store: string, spec: SkillSpec): Promise<string> {
  if (spec.depth > 0 || spec.path === null)
    throw new SkillSaveError(
      "sous-skill partagé",
      `'${spec.id}' is a sub-skill of a shared package: update the package '${spec.id.split("/")[0] ?? ""}' first`,
    );
  const domaine = path.posix.join(store, slugifyName(spec.domain));
  const [dossier = ""] = await installSkillZip(await exportSkillZip(spec, true), domaine, {
    source: "user",
    strict: false,
    limites: false,
  });
  return path.posix.join(domaine, dossier);
}

/** Kept versions of a personal store: `<base>/.previous/<account>/`, outside the store (never copied to the sandbox nor pushed to the tool host), purged with the account. */
export const racinePrecedentes = (store: string): string =>
  path.posix.join(path.posix.dirname(store), ".previous", path.posix.basename(store));

/** Path of a personal skill in its store (`devops/deploy`; a legacy file without `.md`). */
export function placeDuSkill(store: string, spec: SkillSpec): string {
  const lieu = spec.skillDir ?? (spec.path ?? "").replace(/\.md$/u, "");
  return (partiesRelatives(lieu, store) ?? [spec.name]).join("/");
}

/** Kept version of the skill at `place` in the store: `<place>.zip` under `racinePrecedentes`. */
const zipDe = (store: string, place: string): string =>
  `${path.posix.join(racinePrecedentes(store), place)}.zip`;

/** Kept version of a personal skill. */
function zipPrecedente(store: string, spec: SkillSpec): string {
  return zipDe(store, placeDuSkill(store, spec));
}

/** Writes a kept version whole (temporary file renamed): a crash never leaves half an archive. */
async function ecrireGarde(zip: string, octets: Uint8Array): Promise<void> {
  await mkdir(path.posix.dirname(zip), { recursive: true });
  await writeFile(`${zip}.tmp`, octets);
  await rename(`${zip}.tmp`, zip);
}

/** Keeps the current version of a personal skill (package and files included) before a change or a delete. */
export async function garderPrecedente(store: string, spec: SkillSpec): Promise<void> {
  await ecrireGarde(zipPrecedente(store, spec), await exportSkillZip(spec, true));
}

/** Deletes a personal skill (folder with its sub-skills and files, or legacy file) once kept as its previous version. */
export async function supprimerSkillPerso(store: string, spec: SkillSpec): Promise<void> {
  await garderPrecedente(store, spec);
  if (spec.skillDir !== null) await rmtree(spec.skillDir);
  else if (spec.path !== null) await unlink(spec.path);
  invalidateSkillsScanCache();
}

/** Kept version of a deleted skill at the store path `voulu`, or under a domain folder (not a package); several are refused. */
async function zipSupprime(store: string, voulu: string): Promise<string | undefined> {
  const base = racinePrecedentes(store);
  const place = (z: string): string => (partiesRelatives(z, base) ?? []).join("/").slice(0, -".zip".length);
  const zips: string[] = [];
  for (const z of await rglobTrie(base, (x) => x.endsWith(".zip"))) {
    const r = place(z);
    const [d = ""] = r.split("/");
    if (r === voulu || (r === `${d}/${voulu}` && !(await existe(path.posix.join(store, d, "SKILL.md")))))
      zips.push(z);
  }
  if (zips.length > 1)
    throw new SkillSaveError(
      `plusieurs versions gardées : ${zips.map(place).join(", ")}`,
      `several kept versions match '${voulu}': ${zips.map(place).join(", ")}; pass one of them`,
    );
  return zips[0];
}

/** Puts back the kept version of `actuel` (swapped: the replaced version is kept in turn), else of the deleted skill at `ident`, never over a place taken; the restored folder, `null` without a kept version. The caller holds the lock. */
export async function restaurerPrecedente(
  store: string,
  ident: string,
  actuel: SkillSpec | null,
): Promise<string | null> {
  const zip =
    actuel !== null ? zipPrecedente(store, actuel) : await zipSupprime(store, trimChars(ident.trim(), "/"));
  if (zip === undefined || !(await estFichier(zip))) return null;
  const place = (partiesRelatives(zip, racinePrecedentes(store)) ?? []).join("/").slice(0, -".zip".length);
  const destination = path.posix.dirname(path.posix.join(store, place));
  const courant = actuel === null ? null : await exportSkillZip(actuel, true);
  let dossier: string;
  try {
    [dossier = ""] = await installSkillZip(await readFile(zip), destination, {
      source: "user",
      strict: false,
      overwrite: actuel?.skillDir != null,
      limites: false,
    });
  } catch (e) {
    if (!(e instanceof SkillSaveError)) throw e;
    throw new SkillSaveError(
      e.message,
      e instanceof SkillExistsError
        ? `'${place}' is taken in your skills: move or delete what is there first`
        : `the kept version of '${place}' cannot be restored (damaged archive)`,
    );
  }
  const restaure = path.posix.join(destination, dossier);
  if (actuel?.skillDir === null && actuel.path !== null) await unlink(actuel.path);
  const garde = zipDe(store, (partiesRelatives(restaure, store) ?? [dossier]).join("/"));
  if (courant !== null) await ecrireGarde(garde, courant);
  if (courant === null || garde !== zip) await unlink(zip);
  invalidateSkillsScanCache();
  return restaure;
}

// ── Paquets .zip ─────────────────────────────────────────────────────────

export const SKILL_ZIP_MAX_BYTES = envInt(process.env, "SKILL_ZIP_MAX_BYTES") ?? 25 * 1024 * 1024;
export const SKILL_ZIP_MAX_UNCOMPRESSED =
  envInt(process.env, "SKILL_ZIP_MAX_UNCOMPRESSED") ?? 25 * 1024 * 1024;
export const SKILL_ZIP_MAX_FILES = envInt(process.env, "SKILL_ZIP_MAX_FILES") ?? 500;

const UTF8_REMPLACEMENT = new TextDecoder("utf-8", { ignoreBOM: true });

/** Slug du `name:` d'un SKILL.md (`""` si illisible) : nomme le dossier d'un import « en vrac ». */
export function slugFromSkillMd(octets: Uint8Array): string {
  const [fm] = splitFrontmatter(UTF8_REMPLACEMENT.decode(octets));
  return slugifyName(cutName(strFrontmatter(ou(fm.get("name"), ""))));
}

/** Zips a skill as `<folder>/…` (a legacy file as `<slug of its name>/SKILL.md`), links leaving its folder skipped; `fige`: fixed dates and modes, stored, so the same skill always gives the same bytes. */
export async function exportSkillZip(spec: SkillSpec, fige = false): Promise<Buffer> {
  const entrees: EntreeZipEcrite[] = [];
  const racine = spec.skillDir !== null ? spec.name : slugifyName(spec.name) || stemDe(spec.path ?? "");
  const figer = (e: EntreeZipEcrite): EntreeZipEcrite =>
    fige
      ? { ...e, dateHeure: [1980, 1, 1, 0, 0, 0], attributsExternes: (0o644 << 16) >>> 0, stocke: true }
      : e;
  if (spec.skillDir !== null) {
    for (const f of await rglobTrie(spec.skillDir, () => true)) {
      if (!(await estFichier(f)) || !estSous(f, spec.skillDir)) continue;
      const rel = partiesRelatives(f, spec.skillDir) ?? [];
      if (rel.some((p) => p.startsWith("."))) continue;
      const s = await stat(f);
      entrees.push(
        figer({
          nom: `${racine}/${rel.join("/")}`,
          donnees: await readFile(f),
          dateHeure: dateHeureLocale(s.mtimeMs),
          attributsExternes: ((s.mode & 0xffff) << 16) >>> 0,
        }),
      );
    }
  } else if (spec.path !== null) {
    let texte: string;
    try {
      texte = await readTextLf(spec.path);
    } catch (e) {
      if (!estErreurOs(e)) throw e;
      throw new SkillSaveError(`lecture du skill échouée : ${messageOs(e, spec.path)}`);
    }
    entrees.push(
      figer({
        nom: `${racine}/SKILL.md`,
        donnees: Buffer.from(texte, "utf8"),
        dateHeure: dateHeureLocale(Date.now()),
        attributsExternes: (0o600 << 16) >>> 0,
      }),
    );
  }
  return ecrireZip(entrees);
}

/** `_zip_safe_members` : refus du zip-slip et des dépassements ; cachés ignorés ; plusieurs racines admises. */
function membresSurs(zf: ArchiveZip, maxFichiers: number, maxDecompresse: number): [string, MembreZip][] {
  const infos = zf.membres.filter((i) => !i.nom.endsWith("/"));
  if (infos.length === 0) throw new SkillSaveError("archive vide");
  if (infos.length > maxFichiers)
    throw new SkillSaveError(`trop de fichiers (${infos.length} > ${maxFichiers})`);
  if (infos.reduce((s, i) => s + Math.max(0, i.taille), 0) > maxDecompresse)
    throw new SkillSaveError(
      `contenu décompressé trop volumineux (> ${Math.floor(maxDecompresse / 1048576)} Mo)`,
    );
  const membres: [string, MembreZip][] = [];
  for (const i of infos) {
    const arc = i.nom.replaceAll("\\", "/");
    if (arc.includes("\0")) throw new SkillSaveError(`chemin d'archive invalide : ${JSON.stringify(arc)}`);
    const absolu = arc.startsWith("/");
    const parts = arc.split("/").filter((p) => p !== "" && p !== ".");
    if (parts.length === 0 && !absolu) continue;
    if (absolu || parts.includes(".."))
      throw new SkillSaveError(`chemin d'archive dangereux (zip-slip) : ${arc}`);
    if (parts.some((p) => p.startsWith("."))) continue;
    membres.push([arc, i]);
  }
  if (membres.length === 0) throw new SkillSaveError("archive sans fichier exploitable");
  return membres;
}

interface OptionsInstallation {
  source?: string;
  strict?: boolean;
  overwrite?: boolean;
  /** Size and count limits of an upload: off for an archive Elpis made itself. */
  limites?: boolean;
}

/** Installe un ou plusieurs skills d'un .zip sous `destRoot` (arborescence gardée) ; rend les dossiers-skills installés. */
export async function installSkillZip(
  octets: Uint8Array,
  destRoot: string,
  options: OptionsInstallation = {},
): Promise<string[]> {
  const source = options.source ?? "global";
  const bornes = options.limites ?? true;
  if (octets.length === 0) throw new SkillSaveError("fichier .zip vide");
  if (bornes && octets.length > SKILL_ZIP_MAX_BYTES)
    throw new SkillSaveError(
      `archive trop volumineuse (${fixedText(octets.length / 1048576, 1)} Mo > ${fixedText(SKILL_ZIP_MAX_BYTES / 1048576, 0)} Mo)`,
    );
  let zf: ArchiveZip;
  try {
    zf = new ArchiveZip(octets);
  } catch (e) {
    if (e instanceof ErreurZip && e.type === "BadZipFile")
      throw new SkillSaveError("fichier invalide : ce n'est pas une archive .zip");
    throw e;
  }
  let membres = membresSurs(
    zf,
    bornes ? SKILL_ZIP_MAX_FILES : Infinity,
    bornes ? SKILL_ZIP_MAX_UNCOMPRESSED : Infinity,
  );
  if (!membres.some(([arc]) => arc === "SKILL.md" || arc.endsWith("/SKILL.md"))) {
    const remappes = membres.map(([arc, info]): [string, MembreZip] => {
      const parts = arc.split("/");
      if ((parts.at(-1) ?? "").toLowerCase() === "skill.md") parts[parts.length - 1] = "SKILL.md";
      return [parts.join("/"), info];
    });
    if (new Set(remappes.map(([a]) => a)).size !== remappes.length)
      throw new SkillSaveError("plusieurs SKILL.md avec des casses différentes dans le même dossier");
    membres = remappes;
  }
  const manifesteRacine = membres.find(([arc]) => arc === "SKILL.md")?.[1];
  if (manifesteRacine !== undefined) {
    const dossier = slugFromSkillMd(zf.lire(manifesteRacine)) || "skill-importe";
    membres = membres.map(([arc, info]) => [`${dossier}/${arc}`, info]);
  }
  const parArc = new Map(membres);
  const dossiersSkills = [
    ...new Set(
      membres.filter(([arc]) => arc.endsWith("/SKILL.md")).map(([arc]) => arc.slice(0, -"/SKILL.md".length)),
    ),
  ].sort();
  if (dossiersSkills.length === 0)
    throw new SkillSaveError(
      "aucun fichier SKILL.md trouvé — l'archive ou le dossier doit contenir un SKILL.md (à la racine ou dans un dossier de skill)",
    );
  if (options.strict ?? true)
    for (const d of dossiersSkills) {
      const info = parArc.get(`${d}/SKILL.md`);
      if (info === undefined) throw new SkillSaveError(`SKILL.md illisible : ${d}/SKILL.md`);
      const [fm] = splitFrontmatter(UTF8_REMPLACEMENT.decode(zf.lire(info)));
      const errs = validateFrontmatter(fm, { dirName: d.split("/").at(-1) ?? "" });
      if (errs.length > 0) throw new SkillSaveError(`${d}/SKILL.md non conforme : ${errs.join(" ; ")}`);
    }
  const garder = membres.filter(([arc]) =>
    dossiersSkills.some((d) => arc === `${d}/SKILL.md` || arc.startsWith(`${d}/`)),
  );
  const racineReelle = realpathLenient(destRoot);
  await verrouEcriture.avec(async () => {
    const cibles: [string, string][] = [];
    for (const r of [...new Set(dossiersSkills.map((d) => d.split("/")[0] ?? ""))].sort()) {
      const cible = realpathLenient(path.posix.join(racineReelle, r));
      if (path.posix.dirname(cible) !== racineReelle)
        throw new SkillSaveError(`dossier de skill invalide : ${r} (chemin résolu hors de la bibliothèque)`);
      cibles.push([r, cible]);
    }
    const existants: string[] = [];
    for (const [r, c] of cibles) if (await existe(c)) existants.push(r);
    if (existants.length > 0 && !options.overwrite) throw new SkillExistsError(existants);
    const miseDeCote: [string, string][] = [];
    const presentes = new Set<string>();
    for (const [, c] of cibles) if (await existe(c)) presentes.add(c);
    try {
      for (const [, c] of cibles)
        if (presentes.has(c)) {
          const bak = path.posix.join(
            path.posix.dirname(c),
            `.${nomDe(c)}.bak-${randomBytes(4).toString("hex")}`,
          );
          await rename(c, bak);
          miseDeCote.push([c, bak]);
        }
      for (const [arc, info] of garder) {
        const sortie = realpathLenient(path.posix.join(racineReelle, arc));
        if (!estSous(sortie, destRoot)) throw new SkillSaveError(`chemin d'extraction hors cible : ${arc}`);
        await mkdir(path.posix.dirname(sortie), { recursive: true });
        await writeFile(sortie, zf.lire(info));
      }
    } catch (e) {
      const deCote = new Set(miseDeCote.map(([c]) => c));
      for (const [, c] of cibles)
        if (!presentes.has(c) || deCote.has(c))
          await bestEffort("[skills] install rollback cleanup", () => rmtree(c, true));
      for (const [c, bak] of miseDeCote) {
        try {
          await rename(bak, c);
        } catch (e2) {
          log().error(
            `[skills] install rollback could not restore ${bak} to ${c} (${e2 instanceof Error ? e2.name : "non-error"})`,
          );
        }
      }
      throw e;
    }
    for (const [, bak] of miseDeCote) await rmtree(bak, true);
  });
  log().info(`installed ${dossiersSkills.length} skill(s) (${source}) → ${JSON.stringify(dossiersSkills)}`);
  invalidateSkillsScanCache();
  return dossiersSkills;
}
