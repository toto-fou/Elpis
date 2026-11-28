// SPDX-License-Identifier: MIT
/** packages/config/src/brut.ts — raw config.json (location, tolerant read) and the paths of config.py. */
import { readFileSync, writeSync } from "node:fs";

import {
  bestEffort,
  ErreurLecturePy,
  ErreurPython,
  estDict,
  isErrno,
  existePy,
  pyJoin,
  pyJsonLoads,
  pyParent,
  pyPath,
  realpathPy,
  strPy,
} from "@elpis/common";
import type { Dict } from "@elpis/common";

import { trimWhiteSpace } from "./white-space";

export { pyJoin, pyParent, pyPath, realpathPy };

export { estDict, existePy };
export type { Dict };

export type Env = Readonly<Record<string, string | undefined>>;

/** Erreur système (l'`OSError` de Python), par opposition à une erreur de programmation ou de décodage. */
export function estErreurSysteme(e: unknown): boolean {
  const code = (e as { code?: unknown } | null)?.code;
  return e instanceof Error && typeof code === "string" && !code.startsWith("ERR_");
}

/** Écrit tout le tampon (un `writeSync` peut écrire moins que demandé). */
export function ecrireTout(fd: number, donnees: Buffer): void {
  let ecrit = 0;
  while (ecrit < donnees.length) ecrit += writeSync(fd, donnees, ecrit, donnees.length - ecrit);
}

/** Value at a dotted path of a raw JSON object; kept for the readers of other files and of the raw boot copy outside this package (context_config.json, `app.encryption_key`) until their own schema. */
export function deepGet(d: unknown, chemin: string, defaut: unknown): unknown {
  let courant = d;
  for (const partie of chemin.split(".")) {
    if (!estDict(courant) || !Object.hasOwn(courant, partie)) return defaut;
    courant = courant[partie];
  }
  return courant;
}

/** Failures a config read may legitimately hit: filesystem errors, undecodable or invalid files. */
export function isExpectedReadError(e: unknown): boolean {
  if (e instanceof ErreurPython || e instanceof ErreurLecturePy || e instanceof SyntaxError) return true;
  return estErreurSysteme(e);
}

/** A missing file or folder: the normal "nothing there yet", traced at debug only. */
export function isAbsence(e: unknown): boolean {
  return isErrno(e, "ENOENT") || isErrno(e, "ENOTDIR");
}

/** `fn()`, or `fallback` when it throws: an expected failure is traced at debug, an unexpected one is warned. */
export function withFallback<T>(
  label: string,
  fn: () => T,
  fallback: T,
  expected: (e: unknown) => boolean = isExpectedReadError,
): T {
  let done = false;
  const value = bestEffort(
    label,
    () => {
      const out = fn();
      done = true;
      return out;
    },
    expected,
  );
  return done ? (value as T) : fallback;
}

/** `None` and blank text mean absent; kept for the reader of context_config.json outside this package (apps/core/src/context/config-contexte.ts) until its schema. */
export function asStr(v: unknown, defaut: string): string {
  if (v === null || v === undefined) return defaut;
  if (typeof v === "string") return trimWhiteSpace(v) ? v : defaut;
  return strPy(v);
}

/** `_resolve_rel` : absolu gardé tel quel (normalisé, `..` compris), relatif résolu sous la racine. */
export function resolveRel(p: string, racine: string): string {
  if (!p) return p;
  const chemin = pyPath(p);
  return chemin.startsWith("/") ? chemin : realpathPy(pyJoin(racine, chemin));
}

/** `_resolve_path` : `Path.resolve()` de `p` (ou du défaut), relatif à la racine. */
export function resolvePath(p: string, defaut: string, racine: string): string {
  const chemin = pyPath(p || defaut);
  return realpathPy(chemin.startsWith("/") ? chemin : pyJoin(racine, chemin));
}

const DECODEUR_UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** `open(chemin, encoding="utf-8").read()` : UTF-8 strict (ValueError comme UnicodeDecodeError), BOM gardé, fins de ligne universelles. */
export function lireTextePy(chemin: string): string {
  const octets = readFileSync(chemin);
  let texte: string;
  try {
    texte = DECODEUR_UTF8.decode(octets);
  } catch {
    throw new ErreurPython("ValueError", `'utf-8' codec can't decode ${chemin}: invalid UTF-8`);
  }
  return texte.replace(/\r\n?/g, "\n");
}

const FINS_DE_LIGNE_PY: ReadonlySet<number> = new Set([
  0x0a, 0x0b, 0x0c, 0x0d, 0x1c, 0x1d, 0x1e, 0x85, 0x2028, 0x2029,
]);

/** `texte.splitlines()[0]`, ou `""` pour un texte vide. */
export function premiereLignePy(texte: string): string {
  for (let i = 0; i < texte.length; i++)
    if (FINS_DE_LIGNE_PY.has(texte.charCodeAt(i))) return texte.slice(0, i);
  return texte;
}

/** `json.loads` en mode « natif » : objets de `JSON.parse`, NaN et ±Infinity admis. */
export function parseJsonPy(texte: string): unknown {
  return pyJsonLoads(texte, { mode: "natif" });
}

/** `_read_json_file` : `{}` si le fichier manque, est illisible, n'est pas du JSON ou pas un objet ; un stat refusé lève. */
export function readJsonFile(chemin: string): Dict {
  if (!existePy(chemin)) return {};
  return withFallback(
    "[config] read json file",
    () => {
      const donnees = parseJsonPy(lireTextePy(chemin));
      return estDict(donnees) ? donnees : {};
    },
    {},
    isAbsence,
  );
}

/** `APP_CONFIG_PATH` > `<racine>/config.json`. */
export function resolveConfigJsonPath(env: Env, racine: string): string {
  const explicite = env["APP_CONFIG_PATH"];
  return realpathPy(explicite || pyJoin(racine, "config.json"));
}

/** Gèle un objet et tout ce qu'il contient (une vue partagée ne doit pas pouvoir être modifiée). */
export function gelerProfond<T>(v: T): T {
  if (typeof v === "object" && v !== null && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const x of Object.values(v)) gelerProfond(x);
  }
  return v;
}
