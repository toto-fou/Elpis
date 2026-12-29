// SPDX-License-Identifier: MIT
/** packages/common/src/legacy/json-lecture.ts — Python's `json.loads`, of a text or of the bytes of a body. */
import { objetNu, poserCle } from "./dict";
import { versFlottantPy } from "./json";
import { texteUtf8 } from "./python";

/** Échec hors syntaxe JSON, nommé comme l'exception Python (`ValueError` : entier de plus de 4300 chiffres). */
export class ErreurLecturePy extends Error {
  readonly nature: "UnicodeDecodeError" | "RecursionError" | "ValueError";

  constructor(nature: ErreurLecturePy["nature"], message: string) {
    super(message);
    this.name = "ErreurLecturePy";
    this.nature = nature;
  }
}

/** Imbrication à laquelle le scanner C lève `RecursionError` sous FastAPI (mesurée sous TestClient ; un peu moins sous uvicorn). */
const PROFONDEUR_JSON_MAX = 9994;
const CHIFFRES_INT_MAX = 4300;

/** Nombre d'après son texte : entier exact (bigint au-delà de 2^53), flottant entier ou non fini en `FlottantPy`. */
function nombrePy(source: string): unknown {
  const n = Number(source);
  if (/[^-0-9]/.test(source)) return versFlottantPy(n);
  if (Number.isSafeInteger(n)) return n + 0;
  if (source.replace("-", "").length > CHIFFRES_INT_MAX)
    throw new ErreurLecturePy("ValueError", "Exceeds the limit (4300 digits) for integer string conversion");
  return BigInt(source);
}

/** A string (its closing quote captured: empty when it has none), a bracket, a number or a bare non-finite literal. */
const JETONS =
  /"[^"\\]*(?:\\[^][^"\\]*)*("?)|[[\]{}]|-?(?:Infinity|(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][-+]?[0-9]+)?)|NaN/g;

/** What `JSON.parse` alone would lose is set aside first: its strings end with `=` (an integer key keeps its place), its numbers are their rank in a list; iterative, as deep as Python reads. */
function decoder(texte: string, nouvelObjet: () => object, nombre: (source: string) => unknown): unknown {
  const nombres: unknown[] = [];
  let niveau = 0;
  const marque = texte.replace(JETONS, (jeton, fin: string | undefined, place: number) => {
    if (fin !== undefined) return fin ? `${jeton.slice(0, -1)}="` : jeton;
    if (jeton === "]" || jeton === "}") niveau--;
    else if (jeton !== "[" && jeton !== "{") return ` ${nombres.push(nombre(jeton)) - 1}`;
    else if (++niveau > PROFONDEUR_JSON_MAX) {
      try {
        decoder(texte.slice(0, place), nouvelObjet, nombre);
      } catch (e) {
        // Cut here, a text without a fault can only be unfinished.
        if ((e as Error).message !== "Unexpected end of JSON input") throw e;
      }
      throw new ErreurLecturePy(
        "RecursionError",
        "maximum recursion depth exceeded while decoding a JSON document",
      );
    }
    return jeton;
  });
  const pile: [de: object, vers: object][] = [];
  const rendre = (v: unknown): unknown => {
    if (typeof v === "string") return v.slice(0, -1);
    if (typeof v === "number") return nombres[v];
    if (v === null || typeof v !== "object") return v;
    const vers = Array.isArray(v) ? [] : nouvelObjet();
    pile.push([v, vers]);
    return vers;
  };
  const racine = rendre(JSON.parse(marque));
  for (let suite = pile.pop(); suite !== undefined; suite = pile.pop()) {
    const [de, vers] = suite;
    if (Array.isArray(vers)) for (const x of de as unknown[]) vers.push(rendre(x));
    else for (const [cle, x] of Object.entries(de)) poserCle(vers, cle.slice(0, -1), rendre(x));
  }
  return racine;
}

type Encodage =
  "utf-8" | "utf-8-sig" | "utf-16" | "utf-16-le" | "utf-16-be" | "utf-32" | "utf-32-le" | "utf-32-be";

function detecterEncodage(b: Uint8Array): Encodage {
  const [b0, b1, b2, b3] = [b[0], b[1], b[2], b[3]];
  if (
    (b0 === 0xff && b1 === 0xfe && b2 === 0 && b3 === 0) ||
    (b0 === 0 && b1 === 0 && b2 === 0xfe && b3 === 0xff)
  ) {
    return "utf-32";
  }
  if ((b0 === 0xff && b1 === 0xfe) || (b0 === 0xfe && b1 === 0xff)) return "utf-16";
  if (b0 === 0xef && b1 === 0xbb && b2 === 0xbf) return "utf-8-sig";
  if (b.length >= 4) {
    if (!b0) return b1 ? "utf-16-be" : "utf-32-be";
    if (!b1) return b2 || b3 ? "utf-16-le" : "utf-32-le";
  } else if (b.length === 2) {
    if (!b0) return "utf-16-be";
    if (!b1) return "utf-16-le";
  }
  return "utf-8";
}

const echecDecodage = (detail: string): ErreurLecturePy =>
  new ErreurLecturePy("UnicodeDecodeError", `codec can't decode bytes: ${detail}`);

/** UTF-8 avec `surrogatepass` : demi-paires encodées acceptées (les deux octets qui suivent `0xed`), le reste strict. */
function utf8(b: Uint8Array): string {
  const entier = texteUtf8(b);
  if (entier !== undefined) return entier;
  const morceaux = Buffer.from(b)
    .toString("latin1")
    .split(/\xed([\xa0-\xbf][\x80-\xbf])/);
  return morceaux.reduce((texte, m, i) => {
    if (i % 2)
      return texte + String.fromCharCode(0xd000 | ((m.charCodeAt(0) & 63) << 6) | (m.charCodeAt(1) & 63));
    const suite = texteUtf8(Buffer.from(m, "latin1"));
    if (suite === undefined) throw echecDecodage("invalid UTF-8");
    return texte + suite;
  }, "");
}

function utf16(b: Uint8Array, petit: boolean): string {
  if (b.length % 2 !== 0) throw echecDecodage("truncated data");
  const copie = Buffer.from(b);
  if (!petit) copie.swap16();
  return copie.toString("utf16le");
}

function utf32(b: Uint8Array, petit: boolean): string {
  if (b.length % 4 !== 0) throw echecDecodage("truncated data");
  const vue = new DataView(b.buffer, b.byteOffset, b.length);
  let texte = "";
  for (let i = 0; i < b.length; i += 4) {
    const code = vue.getUint32(i, petit);
    if (code > 0x10ffff) throw echecDecodage("code point not in range(0x110000)");
    texte += String.fromCodePoint(code);
  }
  return texte;
}

/** `bytes.decode(detect_encoding(b), "surrogatepass")` de `json.loads`. */
export function texteJsonPy(b: Uint8Array): string {
  const encodage = detecterEncodage(b);
  switch (encodage) {
    case "utf-8":
      return utf8(b);
    case "utf-8-sig":
      return utf8(b.subarray(3));
    case "utf-16":
      return utf16(b.subarray(2), b[0] === 0xff);
    case "utf-16-le":
    case "utf-16-be":
      return utf16(b, encodage === "utf-16-le");
    case "utf-32":
      return utf32(b.subarray(4), b[0] === 0xff);
    case "utf-32-le":
    case "utf-32-be":
      return utf32(b, encodage === "utf-32-le");
  }
}

/** `json.loads(bytes)` of a request body, the decoding of `detect_encoding` included: objects without a prototype, plain numbers. */
export function pyJsonLoadsOctets(octets: Uint8Array): unknown {
  return decoder(texteJsonPy(octets), objetNu, (source) => Number(nombrePy(source)));
}

/** Reviver de `JSON.parse` : la source d'un nombre dit s'il est flottant (`1.0`) ou entier exact (`9007199254740993`). */
function versValeurPy(_cle: string, valeur: unknown, contexte?: { source?: string }): unknown {
  return typeof valeur === "number" ? nombrePy(contexte?.source ?? String(valeur)) : valeur;
}

const CLE_ENTIERE = /"(?:[0-9]|\\u003[0-9])+"[ \t\n\r]*:/;

/** `json.loads(text)`: exact integers (bigint beyond 2^53), integral or non-finite floats as `FlottantPy`; `JSON.parse` except for NaN, an integer key or deep nesting. */
export function pyJsonLoads(texte: string): unknown {
  return CLE_ENTIERE.test(texte) ? decoder(texte, () => ({}), nombrePy) : chargerJsonPy(texte);
}

/** `pyJsonLoads` without the order of integer keys (image batches of 160 MB). */
export function chargerJsonPy(texte: string): unknown {
  try {
    return JSON.parse(texte, versValeurPy);
  } catch (e) {
    if (e instanceof ErreurLecturePy) throw e;
    return decoder(texte, () => ({}), nombrePy);
  }
}
