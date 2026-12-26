// SPDX-License-Identifier: MIT
/** apps/toolhost/src/files/remplacement.ts — the editor's multi-file replace (routes_files.py `_replace_*`, `_remplacement*`): the person's pattern and template read as the model's tools read theirs (mcp/fs/pattern.ts), line by line, with samples. */
import { matchesWildcard } from "@elpis/common";

import {
  compilePattern,
  escapeLiteral,
  parseTemplate,
  PatternError,
  substitute,
  TemplateError,
} from "../mcp/fs/pattern";
import type { ModelPattern, TemplatePiece } from "../mcp/fs/pattern";

const REPLACE_MAX_SAMPLES = 5;
export const GREP_MAX_FILE_BYTES = 5 * 1024 * 1024;
export const GREP_IGNORED_DIRS: ReadonlySet<string> = new Set([
  ".git",
  ".charts",
  ".memory",
  "__pycache__",
  "node_modules",
  ".venv",
  "venv",
  ".tox",
  ".mypy_cache",
  ".pytest_cache",
  ".ruff_cache",
  ".cache",
  "dist",
  "build",
]);
const JS_REF_RE = /\$(\$|&|\p{Nd}+)/gu;
const FIN_DE_LIGNE = /(\r\n|\n|\r)$/u;
const UTF8_STRICT = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** `_replace_template` (expression) : `$1`, `$&`, `$$` du JavaScript traduits en gabarit `re`. */
function gabaritJs(remplacement: string): string {
  return remplacement.replace(JS_REF_RE, (_m, g: string) =>
    g === "$" ? "$" : g === "&" ? "\\g<0>" : `\\g<${g}>`,
  );
}

/** Spécification d'un remplacement (corps de `/api/sandbox/replace`). */
export interface SpecRemplacement {
  readonly query: string;
  readonly replacement: string;
  readonly regex: boolean;
  readonly caseSensitive: boolean;
}

/** Search and replace of one line: a JavaScript pattern (a literal search escaped), case folded unless `caseSensitive`, the template parsed once. */
export class Remplaceur {
  private readonly pattern: ModelPattern;
  private readonly pieces: readonly TemplatePiece[];

  constructor(spec: SpecRemplacement) {
    this.pattern = compilePattern(spec.regex ? spec.query : escapeLiteral(spec.query), {
      ignoreCase: !spec.caseSensitive,
    });
    this.pieces = spec.regex ? parseTemplate(gabaritJs(spec.replacement), this.pattern) : [spec.replacement];
  }

  /** `[new text, number of replacements]`. */
  subn(texte: string): [string, number] {
    return substitute(this.pattern, this.pieces, texte);
  }
}

/** What the file browser shows of a refused pattern or replacement. */
export const refusalMessage = (e: PatternError): string =>
  `Invalid ${e instanceof TemplateError ? "replacement" : "pattern"}: ${e.message}`;

/** Pattern and template compiled as the route does, or why they are refused. */
export function preparerRemplaceur(spec: SpecRemplacement): Remplaceur | { erreur: string } {
  try {
    return new Remplaceur(spec);
  } catch (e) {
    if (e instanceof PatternError) return { erreur: refusalMessage(e) };
    throw e;
  }
}

/** Échantillon d'une ligne remplacée : numéro, avant, après. */
export type Echantillon = [number, string, string];

/** `_replace_in_text` : remplacement ligne par ligne (fin de ligne gardée), nombre et premiers échantillons. */
export function remplacerDansTexte(
  texte: string,
  r: Remplaceur,
  maxEchantillons = REPLACE_MAX_SAMPLES,
): [string, number, Echantillon[]] {
  const sortie: string[] = [];
  const echantillons: Echantillon[] = [];
  let total = 0;
  let numero = 0;
  for (const brut of lignesAvecFins(texte)) {
    numero += 1;
    const fin = FIN_DE_LIGNE.exec(brut)?.[1] ?? "";
    const corps = brut.slice(0, brut.length - fin.length);
    const [nouveau, n] = r.subn(corps);
    if (n) {
      total += n;
      if (echantillons.length < maxEchantillons) echantillons.push([numero, corps, nouveau]);
    }
    sortie.push(nouveau + fin);
  }
  return [sortie.join(""), total, echantillons];
}

/** Lines of `texte` with their ends, `\r\n`, `\r` or `\n` as the editor numbers them; no empty last line. */
function lignesAvecFins(texte: string): string[] {
  return texte.match(/[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/gu) ?? [];
}

/** Résultat de `_remplacement` : à remplacer, raison d'ignorer, ou rien. */
type ResultatRemplacement =
  { texte: string; nouveau: string; n: number; echantillons: Echantillon[] } | string | null;

/** `_remplacement` : un fichier lu par l'agent (`kind`, `link` de son entrée) ; liens et fichiers spéciaux ignorés, binaire ou non UTF-8 strict hors champ. */
export function remplacement(
  entree: { kind: string; link?: boolean },
  brut: Uint8Array | null,
  r: Remplaceur,
): ResultatRemplacement {
  if (entree.kind === "link" || entree.link === true) return "symbolic link";
  if (entree.kind !== "file") return "special file";
  if (brut === null || brut.length > GREP_MAX_FILE_BYTES || brut.subarray(0, 512).includes(0)) return null;
  let texte: string;
  try {
    texte = UTF8_STRICT.decode(brut);
  } catch (e) {
    if (!(e instanceof TypeError)) throw e;
    return null;
  }
  const [nouveau, n, echantillons] = remplacerDansTexte(texte, r);
  if (!n) return null;
  if (nouveau.length > GREP_MAX_FILE_BYTES) return "result too large";
  return { texte, nouveau, n, echantillons };
}

/** `_replace_path_in_scope` : mêmes exclusions que le parcours de l'aperçu, pour un chemin fourni à l'application. */
export function dansLeChamp(rel: string, cachesAussi: boolean, motifNom: string): boolean {
  const parties = partiesPosix(rel);
  if (!parties.length || parties.some((p) => p === "" || p === "." || p === "..")) return false;
  if (parties.slice(0, -1).some((d) => GREP_IGNORED_DIRS.has(d))) return false;
  if (!cachesAussi && parties.some((p) => p.startsWith("."))) return false;
  return !motifNom || matchesWildcard(parties[parties.length - 1] as string, motifNom);
}

/** `PurePosixPath(p).parts` : `/` de tête comme partie, `//` gardé, `.` et vides retirés. */
function partiesPosix(p: string): string[] {
  const tete = p.startsWith("//") && !p.startsWith("///") ? ["//"] : p.startsWith("/") ? ["/"] : [];
  return [...tete, ...p.split("/").filter((x) => x !== "" && x !== ".")];
}

/** `PurePosixPath(p).as_posix()`. */
export function posix(p: string): string {
  const parties = partiesPosix(p);
  if (!parties.length) return ".";
  const [t, ...reste] = parties;
  if (t === "/" || t === "//") return t + reste.join("/");
  return parties.join("/");
}
