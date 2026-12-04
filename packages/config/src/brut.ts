// SPDX-License-Identifier: MIT
/** packages/config/src/brut.ts — raw config.json (location, tolerant read) and the paths of config.py. */
import { readFileSync, statSync, writeSync } from "node:fs";

import {
  bestEffort,
  UnresolvablePathError,
  estDict,
  isErrno,
  parseJsonNonFinite,
  existePy,
  pyJoin,
  pyJsonLoads,
  pyParent,
  pyPath,
  realpathLenient,
  realpathPy,
} from "@elpis/common";
import type { Dict } from "@elpis/common";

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

/** Failures a config read may legitimately hit: filesystem errors, undecodable or invalid files. */
export function isExpectedReadError(e: unknown): boolean {
  if (isDecodeError(e) || e instanceof UnresolvablePathError || e instanceof SyntaxError) return true;
  return estErreurSysteme(e);
}

/** Refusal of `STRICT_UTF8`: the bytes are not UTF-8. */
export function isDecodeError(e: unknown): boolean {
  return isErrno(e, "ERR_ENCODING_INVALID_ENCODED_DATA");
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

/** Empty: itself; absolute: as written without its empty and `.` segments (`..` kept, the file system applies it after links), the spelling the config vectors pin; relative: resolved physically under `racine`. */
export function resolveRel(p: string, racine: string): string {
  if (!p) return p;
  if (!p.startsWith("/")) return realpathLenient(`${racine}/${p}`);
  return `/${p
    .split("/")
    .filter((s) => s !== "" && s !== ".")
    .join("/")}`;
}

/** `p` (or `defaut` when empty) resolved physically, relative to `racine` (joined as written: `..` applies after links). */
export function resolvePath(p: string, defaut: string, racine: string): string {
  const chemin = p || defaut;
  return realpathLenient(chemin.startsWith("/") ? chemin : `${racine}/${chemin}`);
}

/** Strict UTF-8 of the config files: an invalid byte throws (`isDecodeError`), a BOM is kept. */
export const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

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

/** `{}` when the file is missing, unreadable, not JSON or not an object; a refused stat or a link loop throws. */
export function readJsonFile(chemin: string): Dict {
  if (statSync(chemin, { throwIfNoEntry: false }) === undefined) return {};
  return withFallback(
    "[config] read json file",
    () => {
      const donnees = parseJsonNonFinite(STRICT_UTF8.decode(readFileSync(chemin)));
      return estDict(donnees) ? donnees : {};
    },
    {},
    isAbsence,
  );
}

/** `APP_CONFIG_PATH` > `<racine>/config.json`, links followed. */
export function resolveConfigJsonPath(env: Env, racine: string): string {
  return realpathLenient(env["APP_CONFIG_PATH"] || `${racine}/config.json`);
}

/** Gèle un objet et tout ce qu'il contient (une vue partagée ne doit pas pouvoir être modifiée). */
export function gelerProfond<T>(v: T): T {
  if (typeof v === "object" && v !== null && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const x of Object.values(v)) gelerProfond(x);
  }
  return v;
}
