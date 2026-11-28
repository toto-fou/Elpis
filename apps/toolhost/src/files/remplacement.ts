// SPDX-License-Identifier: MIT
/** apps/toolhost/src/files/remplacement.ts — the editor's multi-file replace (routes_files.py `_replace_*`, `_remplacement*`): the person's pattern and template read as the model's tools read theirs (mcp/fs/pattern.ts), line by line, with samples. */
import { fnmatchPy, splitlinesPy } from "@elpis/common";

import { compilePattern, escapeLiteral, parseTemplate, PatternError, substitute } from "../mcp/fs/pattern";
import type { ModelPattern, TemplatePiece } from "../mcp/fs/pattern";

export const REPLACE_MAX_SAMPLES = 5;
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

/** Invalid replacement template: the template parser's message. */
class ErreurGabarit extends Error {
  override name = "ErreurGabarit";
}

/** `_replace_template` (expression) : `$1`, `$&`, `$$` du JavaScript traduits en gabarit `re`. */
export function gabaritJs(remplacement: string): string {
  return remplacement.replace(JS_REF_RE, (_m, g: string) =>
    g === "$" ? "$" : g === "&" ? "\\g<0>" : `\\g<${g}>`,
  );
}

/** The person's template (`$1`, `$&`, `$$` spelled as `\g<1>`, `\g<0>`, `$`) parsed as the model's tools parse theirs. */
function template(replacement: string, p: ModelPattern): TemplatePiece[] {
  try {
    return parseTemplate(gabaritJs(replacement), p);
  } catch (e) {
    if (e instanceof PatternError) throw new ErreurGabarit(e.message, { cause: e });
    throw e;
  }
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
    this.pieces = spec.regex ? template(spec.replacement, this.pattern) : [spec.replacement];
  }

  /** `[new text, number of replacements]`. */
  subn(texte: string): [string, number] {
    return substitute(this.pattern, this.pieces, texte);
  }
}

/** Pattern and template compiled as the route does; a refusal is `Regex invalide : …` or `Remplacement invalide : …`. */
export function preparerRemplaceur(spec: SpecRemplacement): Remplaceur | { erreur: string } {
  try {
    return new Remplaceur(spec);
  } catch (e) {
    if (e instanceof ErreurGabarit) return { erreur: `Remplacement invalide : ${e.message}` };
    if (e instanceof PatternError) return { erreur: `Regex invalide : ${e.message}` };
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

/** `str.splitlines(keepends=True)`. */
export function lignesAvecFins(texte: string): string[] {
  const sansFin = splitlinesPy(texte);
  const lignes: string[] = [];
  let pos = 0;
  for (const l of sansFin) {
    let fin = pos + l.length;
    if (texte.charAt(fin) === "\r" && texte.charAt(fin + 1) === "\n") fin += 2;
    else if (fin < texte.length) fin += 1;
    lignes.push(texte.slice(pos, fin));
    pos = fin;
  }
  return lignes;
}

/** Longueur en points de code (`len(str)`). */
export function longueurPy(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) i++;
    }
    n++;
  }
  return n;
}

/** Résultat de `_remplacement` : à remplacer, raison d'ignorer, ou rien. */
export type ResultatRemplacement =
  { texte: string; nouveau: string; n: number; echantillons: Echantillon[] } | string | null;

/** `_remplacement` : un fichier lu par l'agent (`kind`, `link` de son entrée) ; liens et fichiers spéciaux ignorés, binaire ou non UTF-8 strict hors champ. */
export function remplacement(
  entree: { kind: string; link?: boolean },
  brut: Uint8Array | null,
  r: Remplaceur,
): ResultatRemplacement {
  if (entree.kind === "link" || entree.link === true) return "lien symbolique";
  if (entree.kind !== "file") return "fichier spécial";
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
  if (longueurPy(nouveau) > GREP_MAX_FILE_BYTES) return "résultat trop gros";
  return { texte, nouveau, n, echantillons };
}

/** `_replace_path_in_scope` : mêmes exclusions que le parcours de l'aperçu, pour un chemin fourni à l'application. */
export function dansLeChamp(rel: string, cachesAussi: boolean, motifNom: string): boolean {
  const parties = partiesPosix(rel);
  if (!parties.length || parties.some((p) => p === "" || p === "." || p === "..")) return false;
  if (parties.slice(0, -1).some((d) => GREP_IGNORED_DIRS.has(d))) return false;
  if (!cachesAussi && parties.some((p) => p.startsWith("."))) return false;
  return !motifNom || fnmatchPy(parties[parties.length - 1] as string, motifNom);
}

/** `PurePosixPath(p).parts` : `/` de tête comme partie, `//` gardé, `.` et vides retirés. */
export function partiesPosix(p: string): string[] {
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
