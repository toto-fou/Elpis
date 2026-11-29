// SPDX-License-Identifier: MIT
/** apps/core/src/admin/prompts-systeme.ts — prompts système vus et édités par la console : catégorie contrôlée et contenue dans le dossier livré, lecture de la version en vigueur, écriture atomique dans le dossier des versions de la console (`user_db/systems`), retour au texte livré. */
import { randomBytes } from "node:crypto";
import { lstatSync, mkdirSync, statSync } from "node:fs";
import { chmod, open, rename, unlink } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";

import {
  bestEffort,
  encodeUtf8Strict,
  HttpError,
  isErrno,
  lireTextePy,
  messageErreurOs,
  stMtimePy,
  warnThrottled,
} from "@elpis/common";
import type { Dict } from "@elpis/common";
import { pyJoin, pyParent, realpathPy } from "@elpis/config";

import { dossierPromptsSysteme, listKnownCategories, promptOverridesDir } from "../prompts/systeme";

const CATEGORY_RE = /^[a-zA-Z0-9_-]+$/u;
export const MAX_FILE_BYTES = 50_000;
const LETTRES_TEMPORAIRES = "abcdefghijklmnopqrstuvwxyz0123456789_";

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
  const p = realpathPy(pyJoin(dossier, `${categorie}.md`));
  if (!estSousRacine(p, realpathPy(dossier))) throw new HttpError(400, "path escapes systems/");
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
  return pyJoin(promptOverridesDir(), shipped.slice(shipped.lastIndexOf("/") + 1));
}

/** Console version of a shipped prompt file, `null` when there is none. */
export function overrideOf(shipped: string): string | null {
  const p = overridePath(shipped);
  return isRegularFileOrAbsent(p) ? p : null;
}

/** Override folder, created when missing; a link or another kind of entry is refused. */
function overrideFolder(): string {
  const dossier = promptOverridesDir();
  try {
    mkdirSync(dossier, 0o755);
  } catch (e) {
    if (!isErrno(e, "EEXIST")) echecEcriture(e, dossier);
  }
  if (!lstatSync(dossier).isDirectory()) throw new HttpError(400, "path escapes systems/");
  return dossier;
}

/** `GET /api/admin/system-prompts` : catégories connues avec taille (octets) et date, présence du gabarit. */
export async function listerPromptsSysteme(): Promise<Dict> {
  const dossier = dossierPromptsSysteme();
  const items: Dict[] = [];
  for (const cat of await listKnownCategories()) {
    const shipped = pyJoin(dossier, `${cat}.md`);
    let override: string | null = null;
    try {
      override = overrideOf(shipped);
      const st = statSync(override ?? shipped, { bigint: true });
      items.push({
        category: cat,
        size_chars: Number(st.size),
        mtime: Math.trunc(stMtimePy(st.mtimeNs)),
        exists: true,
        modified: override !== null,
      });
    } catch (e) {
      if (!absent(e)) warnThrottled("[admin] system prompt template unreadable", e);
      items.push({ category: cat, size_chars: 0, mtime: 0, exists: false, modified: override !== null });
    }
  }
  return { directory: dossier, items, template_exists: estFichier(pyJoin(dossier, "_TEMPLATE.md")) };
}

/** `read_text(encoding="utf-8")` : 500 « read failed » pour une erreur d'E/S, un UTF-8 invalide remonte (500 aussi). */
export function lirePrompt(chemin: string, categorie: string): Dict {
  let texte: string;
  try {
    texte = lireTextePy(chemin);
  } catch (e) {
    if (estErreurOs(e)) throw new HttpError(500, `read failed: ${messageErreurOs(e, chemin)}`);
    throw e;
  }
  return { category: categorie, content: texte, size_chars: texte.length };
}

/** `tempfile.mkstemp(dir, prefix=".<nom>.", suffix=".tmp")` : fichier temporaire unique créé en exclusivité (0600). */
async function temporaire(cible: string): Promise<{ fichier: FileHandle; chemin: string }> {
  const dossier = pyParent(cible);
  const nom = cible.slice(cible.lastIndexOf("/") + 1);
  for (;;) {
    const lettres = [...randomBytes(8)]
      .map((o) => LETTRES_TEMPORAIRES[o % LETTRES_TEMPORAIRES.length])
      .join("");
    const chemin = pyJoin(dossier, `.${nom}.${lettres}.tmp`);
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
  if (pyParent(cible) !== overrideFolder()) throw new HttpError(400, "path escapes systems/");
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
