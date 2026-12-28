// SPDX-License-Identifier: MIT
/** packages/http/src/legacy/pydantic.ts — argument types that behave as those of Pydantic 2.13 do (lax mode): outputs and errors. */
import { texteUtf8 } from "@elpis/common/legacy";

type Loc = (string | number)[];

export interface ErreurPy {
  type: string;
  loc: Loc;
  msg: string;
  input: unknown;
}

const ECHEC: unique symbol = Symbol("failed");
type Echec = typeof ECHEC;

type Verifier<T> = (entree: unknown, loc: Loc, erreurs: ErreurPy[]) => T | Echec;

interface OptionsSchema {
  readonly alias?: string;
  readonly defaut?: () => unknown;
}

export class SchemaPy<T> {
  readonly verifier: Verifier<T>;
  readonly options: OptionsSchema;

  constructor(verifier: Verifier<T>, options: OptionsSchema = {}) {
    this.verifier = verifier;
    this.options = options;
  }

  /** Défaut d'un champ absent, jamais validé (comme Pydantic) : `structuredClone` ici lève tout de suite s'il n'est pas clonable. */
  defaut<D>(valeur: D): SchemaPy<T | D> {
    const modele = structuredClone(valeur);
    return new SchemaPy<T | D>(this.verifier, { ...this.options, defaut: () => copier(modele) });
  }

  alias(nom: string): SchemaPy<T> {
    return new SchemaPy<T>(this.verifier, { ...this.options, alias: nom });
  }
}

export type Champs = Readonly<Record<string, SchemaPy<unknown>>>;

const MESSAGES: Readonly<Record<string, string>> = {
  int_type: "Input should be a valid integer",
  int_parsing: "Input should be a valid integer, unable to parse string as an integer",
  int_parsing_size: "Unable to parse input string as an integer, exceeded maximum size",
  int_from_float: "Input should be a valid integer, got a number with a fractional part",
  finite_number: "Input should be a finite number",
  bool_type: "Input should be a valid boolean",
  bool_parsing: "Input should be a valid boolean, unable to interpret input",
  string_type: "Input should be a valid string",
  string_unicode: "Input should be a valid string, unable to parse raw data as a unicode string",
  list_type: "Input should be a valid list",
};

function echec(erreurs: ErreurPy[], type: string, loc: Loc, input: unknown): Echec {
  erreurs.push({ type, loc: [...loc], msg: MESSAGES[type] ?? type, input });
  return ECHEC;
}

function copier<V>(valeur: V): V {
  return valeur !== null && typeof valeur === "object" ? structuredClone(valeur) : valeur;
}

const estOctets = (v: unknown): v is Uint8Array => v instanceof Uint8Array;

/** Propriété `White_Space` (celle de `str::trim` en Rust) : tous ces caractères sont dans le plan de base. */
const espaceRust = (c: number): boolean =>
  (c >= 0x09 && c <= 0x0d) ||
  c === 0x20 ||
  c === 0x85 ||
  c === 0xa0 ||
  c === 0x1680 ||
  (c >= 0x2000 && c <= 0x200a) ||
  c === 0x2028 ||
  c === 0x2029 ||
  c === 0x202f ||
  c === 0x205f ||
  c === 0x3000;

function rognerRust(s: string): string {
  let debut = 0;
  let fin = s.length;
  while (debut < fin && espaceRust(s.charCodeAt(debut))) debut++;
  while (fin > debut && espaceRust(s.charCodeAt(fin - 1))) fin--;
  return s.slice(debut, fin);
}

/** Texte d'une entrée chaîne ou octets (`maybe_as_string`) ; `null` si l'entrée n'est ni l'un ni l'autre. */
function texteLax(
  entree: unknown,
  loc: Loc,
  erreurs: ErreurPy[],
  typeParsing: string,
): string | null | Echec {
  if (typeof entree === "string")
    return entree.isWellFormed() ? entree : echec(erreurs, "string_unicode", loc, entree);
  if (estOctets(entree)) return texteUtf8(entree) ?? echec(erreurs, typeParsing, loc, entree);
  return null;
}

/** `NumberInt::try_from` de jiter : entier JSON entier (pas de `+`, pas de zéro de tête), « plage » au-delà de 4300 caractères. */
function entierJiter(s: string): number | "plage" | undefined {
  const debut = s.startsWith("-") ? 1 : 0;
  const premier = s.charCodeAt(debut);
  if (premier === 0x30) return debut + 1 === s.length ? 0 : undefined;
  if (!(premier >= 0x31 && premier <= 0x39)) return undefined;
  let fin = debut;
  while (fin < s.length && s.charCodeAt(fin) >= 0x30 && s.charCodeAt(fin) <= 0x39) fin++;
  if (fin > 4300) return "plage";
  return fin === s.length ? Number(s) : undefined;
}

/** `strip_leading_zeros` de pydantic-core : zéros et soulignés de tête retirés jusqu'au premier chiffre, `-` ou `.`. */
function sansZerosDeTete(d: string): string | undefined {
  const premier = d.charAt(0);
  if (premier >= "1" && premier <= "9") return d;
  if (premier !== "0") return undefined;
  for (let i = 1; i < d.length; i++) {
    const c = d.charAt(i);
    if (c === "0" || c === "_") continue;
    if ((c >= "1" && c <= "9") || c === "-") return d.slice(i);
    if (c === ".") return d.slice(i - 1);
    return undefined;
  }
  return d.slice(-1);
}

function sansZerosDecimaux(s: string): string | undefined {
  const point = s.indexOf(".");
  return point >= 0 && /^0+$/.test(s.slice(point + 1)) ? s.slice(0, point) : undefined;
}

function sansSoulignes(s: string): string | undefined {
  return s.startsWith("_") || s.endsWith("_") || s.includes("__") ? undefined : s.replace(/_/g, "");
}

/** `str_as_int` : jiter sur le texte brut (seul cas `int_parsing_size`), puis texte rogné, signe, zéros de tête, `.0`, soulignés. */
function entierDuTexte(texte: string): number | "taille" | undefined {
  const brut = entierJiter(texte);
  if (brut === "plage") return "taille";
  if (brut !== undefined) return brut;
  const t = rognerRust(texte);
  const signe = t.startsWith("-") ? "-" : "";
  const chiffres = sansZerosDeTete(t.startsWith("-") || t.startsWith("+") ? t.slice(1) : t);
  if (chiffres === undefined) return undefined;
  const u = signe + chiffres;
  const decimal = sansZerosDecimaux(u);
  for (const essai of [u, decimal, sansSoulignes(decimal ?? u)]) {
    const v = essai === undefined ? undefined : entierJiter(essai);
    if (typeof v === "number") return v === 0 ? 0 : v;
  }
  return undefined;
}

/** Lax integer; beyond 2^53 it is valid, rounded like any JS number. */
function entier(): SchemaPy<number> {
  return new SchemaPy<number>((entree, loc, erreurs) => {
    if (typeof entree === "boolean") return entree ? 1 : 0;
    if (typeof entree === "number") {
      if (Number.isNaN(entree)) return echec(erreurs, "finite_number", loc, entree);
      if (Number.isFinite(entree) && !Number.isInteger(entree))
        return echec(erreurs, "int_from_float", loc, entree);
      return entree === 0 ? 0 : entree;
    }
    const texte = texteLax(entree, loc, erreurs, "int_parsing");
    if (texte === ECHEC) return ECHEC;
    if (texte === null) return echec(erreurs, "int_type", loc, entree);
    const lu = entierDuTexte(texte);
    if (lu === "taille") return echec(erreurs, "int_parsing_size", loc, entree);
    return lu ?? echec(erreurs, "int_parsing", loc, entree);
  });
}

const VRAI = new Set(["1", "t", "y", "on", "yes", "true"]);
const FAUX = new Set(["0", "f", "n", "no", "off", "false"]);
const asciiMinuscules = (s: string): string =>
  s.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32));
const DEUX_63 = 2 ** 63;

function booleen(): SchemaPy<boolean> {
  return new SchemaPy<boolean>((entree, loc, erreurs) => {
    if (typeof entree === "boolean") return entree;
    if (typeof entree === "number") {
      if (entree === 1) return true;
      if (entree === 0) return false;
      return Number.isInteger(entree) && entree > -DEUX_63 && entree < DEUX_63
        ? echec(erreurs, "bool_parsing", loc, entree)
        : echec(erreurs, "bool_type", loc, entree);
    }
    const texte = texteLax(entree, loc, erreurs, "bool_parsing");
    if (texte === ECHEC) return ECHEC;
    if (texte === null) return echec(erreurs, "bool_type", loc, entree);
    const mot = asciiMinuscules(texte);
    if (VRAI.has(mot)) return true;
    if (FAUX.has(mot)) return false;
    return echec(erreurs, "bool_parsing", loc, entree);
  });
}

/** Lax `str`. */
function texte(): SchemaPy<string> {
  return new SchemaPy<string>((entree, loc, erreurs) => {
    if (typeof entree === "string") return entree;
    if (estOctets(entree)) return texteUtf8(entree) ?? echec(erreurs, "string_unicode", loc, entree);
    return echec(erreurs, "string_type", loc, entree);
  });
}

function liste<T>(element: SchemaPy<T>): SchemaPy<T[]> {
  return new SchemaPy<T[]>((entree, loc, erreurs) => {
    if (!Array.isArray(entree)) return echec(erreurs, "list_type", loc, entree);
    const avant = erreurs.length;
    const sortie: T[] = [];
    for (let i = 0; i < entree.length; i++) {
      const v = element.verifier(entree[i], [...loc, i], erreurs);
      if (v !== ECHEC) sortie.push(v);
    }
    return erreurs.length > avant ? ECHEC : sortie;
  });
}

/** `Optional[T]` : `None` accepté ; alias et défaut se posent avant ou après, au choix. */
function optionnel<T>(schema: SchemaPy<T>): SchemaPy<T | null> {
  return new SchemaPy<T | null>(
    (entree, loc, erreurs) => (entree === null ? null : schema.verifier(entree, loc, erreurs)),
    { ...schema.options },
  );
}

/** Factories of the Pydantic types: `py.int().defaut(0)`, `py.optional(py.list(py.str()))`… */
export const py = {
  int: entier,
  bool: booleen,
  str: texte,
  list: liste,
  optional: optionnel,
};

type ResultatPy<T> = { ok: true; valeur: T } | { ok: false; erreurs: ErreurPy[] };

export function validerPy<T>(schema: SchemaPy<T>, entree: unknown, loc: Loc = []): ResultatPy<T> {
  const erreurs: ErreurPy[] = [];
  const valeur = schema.verifier(entree, loc, erreurs);
  return valeur === ECHEC ? { ok: false, erreurs } : { ok: true, valeur };
}
