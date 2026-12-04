// SPDX-License-Identifier: MIT
/** apps/core/src/admin/prompts-systeme.ts — system prompts seen and edited by the console: category checked and confined to the shipped folder, the version in force read, atomic write to the console versions folder (`user_db/systems`), back to the shipped text. */
import { randomInt } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { chmod, open, rename, unlink } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import path from "node:path";

import {
  bestEffort,
  encodeUtf8Strict,
  HttpError,
  isErrno,
  messageErreurOs,
  realpathLenient,
  warnThrottled,
} from "@elpis/common";
import type { Dict } from "@elpis/common";

import { dossierPromptsSysteme, listKnownCategories, promptOverridesDir } from "../prompts/systeme";

const CATEGORY_RE = /^[a-zA-Z0-9_-]+$/u;
export const MAX_FILE_BYTES = 50_000;
const LETTRES_TEMPORAIRES = "abcdefghijklmnopqrstuvwxyz0123456789_";
/** Prompt files are strict UTF-8; a leading BOM is kept as a character of the text. */
const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** Erreur du système de fichiers (OSError de Python), à distinguer d'une erreur de décodage. */
export function estErreurOs(e: unknown): boolean {
  return typeof (e as { code?: unknown } | null)?.code === "string";
}

const absent = (e: unknown): boolean => isErrno(e, "ENOENT") || isErrno(e, "ENOTDIR");

function estDossier(p: string): boolean {
  return bestEffort("[admin] system prompt stat", () => statSync(p).isDirectory(), absent) ?? false;
}

export function estFichier(p: string): boolean {
  return bestEffort("[admin] system prompt stat", () => statSync(p).isFile(), absent) ?? false;
}

function estSousRacine(chemin: string, racine: string): boolean {
  return chemin === racine || chemin.startsWith(racine === "/" ? "/" : `${racine}/`);
}

/** `_resolve_category_path` : nom `[A-Za-z0-9_-]+`, `_…` réservés sauf gabarit, chemin résolu (liens suivis) contenu dans le dossier. */
export function resoudreCategorie(categorie: string, avecGabarit = false): string {
  if (!categorie || !CATEGORY_RE.test(categorie)) throw new HttpError(400, "invalid category name");
  if (categorie.startsWith("_") && !avecGabarit) throw new HttpError(404, "reserved name");
  const dossier = dossierPromptsSysteme();
  if (!estDossier(dossier)) throw new HttpError(500, `SYSTEM_P directory missing: ${dossier}`);
  const p = realpathLenient(path.posix.join(dossier, `${categorie}.md`));
  if (!estSousRacine(p, realpathLenient(dossier))) throw new HttpError(400, "path escapes systems/");
  return p;
}

/** True for a regular file, false when nothing is there; any other entry (a link, a folder) is refused without being followed. */
function isRegularFileOrAbsent(p: string): boolean {
  try {
    if (lstatSync(p).isFile()) return true;
  } catch (e) {
    if (absent(e)) return false;
    throw e;
  }
  throw new HttpError(400, "path escapes systems/");
}

/** Path of the console version of a shipped prompt file: same name in the override folder. */
export function overridePath(shipped: string): string {
  return path.posix.join(promptOverridesDir(), shipped.slice(shipped.lastIndexOf("/") + 1));
}

/** Console version of a shipped prompt file, `null` when there is none. */
export function overrideOf(shipped: string): string | null {
  const p = overridePath(shipped);
  return isRegularFileOrAbsent(p) ? p : null;
}

/** Override folder, created when missing; a link or another kind of entry is refused. */
function overrideFolder(): string {
  const folder = promptOverridesDir();
  try {
    mkdirSync(folder, 0o755);
  } catch (e) {
    if (!isErrno(e, "EEXIST")) echecEcriture(e, folder);
  }
  if (!lstatSync(folder).isDirectory()) throw new HttpError(400, "path escapes systems/");
  return folder;
}

/** `GET /api/admin/system-prompts` : catégories connues avec taille (octets) et date, présence du gabarit. */
export async function listerPromptsSysteme(): Promise<Dict> {
  const dossier = dossierPromptsSysteme();
  const items: Dict[] = [];
  for (const cat of await listKnownCategories()) {
    const shipped = path.posix.join(dossier, `${cat}.md`);
    let override: string | null = null;
    try {
      override = overrideOf(shipped);
      const st = statSync(override ?? shipped, { bigint: true });
      items.push({
        category: cat,
        size_chars: Number(st.size),
        mtime: Math.trunc(Number(st.mtimeNs) / 1e9),
        exists: true,
        modified: override !== null,
      });
    } catch (e) {
      if (!absent(e)) warnThrottled("[admin] system prompt template unreadable", e);
      items.push({ category: cat, size_chars: 0, mtime: 0, exists: false, modified: override !== null });
    }
  }
  return { directory: dossier, items, template_exists: estFichier(path.posix.join(dossier, "_TEMPLATE.md")) };
}

/** Text of a prompt file for the console editor, which shows and counts `\r\n` and `\r` as `\n`: 500 « read failed » for an I/O error; invalid UTF-8 propagates (500 too). */
export function lirePrompt(chemin: string, categorie: string): Dict {
  let bytes: Buffer;
  try {
    bytes = readFileSync(chemin);
  } catch (e) {
    if (estErreurOs(e)) throw new HttpError(500, `read failed: ${messageErreurOs(e, chemin)}`);
    throw e;
  }
  const texte = STRICT_UTF8.decode(bytes).replace(/\r\n?/gu, "\n");
  return { category: categorie, content: texte, size_chars: texte.length };
}

/** `tempfile.mkstemp(dir, prefix=".<nom>.", suffix=".tmp")` : fichier temporaire unique créé en exclusivité (0600). */
async function temporaire(cible: string): Promise<{ fichier: FileHandle; chemin: string }> {
  const dossier = path.posix.dirname(cible);
  const nom = cible.slice(cible.lastIndexOf("/") + 1);
  for (;;) {
    const lettres = Array.from(
      { length: 8 },
      () => LETTRES_TEMPORAIRES[randomInt(LETTRES_TEMPORAIRES.length)],
    ).join("");
    const chemin = path.posix.join(dossier, `.${nom}.${lettres}.tmp`);
    try {
      return { fichier: await open(chemin, "wx", 0o600), chemin };
    } catch (e) {
      if ((e as { code?: unknown }).code !== "EEXIST") echecEcriture(e, chemin);
    }
  }
}

/** `write failed: <OSError>` (500) : le chemin du temporaire, ou `'src' -> 'dst'` pour le remplacement, comme `str(OSError)`. */
function echecEcriture(e: unknown, chemin: string, cible?: string): never {
  if (!estErreurOs(e)) throw e;
  const message = messageErreurOs(e, chemin);
  throw new HttpError(500, `write failed: ${cible === undefined ? message : `${message} -> '${cible}'`}`);
}

/** `_write` hors de la boucle d'événements : cible confinée au dossier (revérifiée), temporaire unique, fsync (échec ignoré), droits 0644, remplacement atomique ; temporaire retiré en cas d'échec. */
export async function ecrirePrompt(cible: string, contenu: string): Promise<void> {
  if (path.posix.dirname(cible) !== overrideFolder()) throw new HttpError(400, "path escapes systems/");
  isRegularFileOrAbsent(cible);
  const octets = encodeUtf8Strict(contenu);
  const { fichier, chemin } = await temporaire(cible);
  let etape: "ecriture" | "remplacement" = "ecriture";
  try {
    try {
      await fichier.writeFile(octets);
      await bestEffort("[admin] system prompt fsync", () => fichier.sync());
    } finally {
      await fichier.close();
    }
    await chmod(chemin, 0o644);
    etape = "remplacement";
    await rename(chemin, cible);
  } catch (e) {
    await bestEffort(
      "[admin] system prompt temp file removal",
      () => unlink(chemin),
      (err) => isErrno(err, "ENOENT"),
    );
    if (etape === "remplacement") echecEcriture(e, chemin, cible);
    echecEcriture(e, chemin);
  }
}

/** Removes the console version of a prompt (the shipped text applies again); `false` when there was none. */
export async function restoreShippedPrompt(shipped: string): Promise<boolean> {
  const p = overrideOf(shipped);
  if (p === null) return false;
  try {
    await unlink(p);
  } catch (e) {
    if (absent(e)) return false;
    echecEcriture(e, p);
  }
  return true;
}
