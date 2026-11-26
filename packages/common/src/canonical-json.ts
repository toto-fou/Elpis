// SPDX-License-Identifier: MIT
/** packages/common/src/canonical-json.ts — byte-stable JSON for hashed and signed text (audit lines, container labels, chat suffix signatures). */

interface Style {
  itemSeparator: string;
  keySeparator: string;
  /** Refuse NaN, Infinity and lone surrogates; otherwise write them as the old Python-era writer did. */
  strict: boolean;
}

const COMPACT: Style = { itemSeparator: ",", keySeparator: ":", strict: true };
const SIGNATURE: Style = { itemSeparator: ", ", keySeparator: ": ", strict: false };

const SHORT_ESCAPES: Readonly<Record<string, string>> = {
  '"': '\\"',
  "\\": "\\\\",
  "\b": "\\b",
  "\f": "\\f",
  "\n": "\\n",
  "\r": "\\r",
  "\t": "\\t",
};

/** Code point order (not UTF-16 order), the order the keys have always been sorted in. */
function compareCodePoints(a: string, b: string): number {
  for (let i = 0; i < a.length && i < b.length;) {
    const ca = a.codePointAt(i) ?? 0;
    const cb = b.codePointAt(i) ?? 0;
    if (ca !== cb) return ca - cb;
    i += ca > 0xffff ? 2 : 1;
  }
  return a.length - b.length;
}

function writeString(s: string, style: Style): string {
  if (s.isWellFormed()) return JSON.stringify(s);
  if (style.strict) throw new RangeError("canonical JSON refuses a lone surrogate");
  let out = '"';
  for (let i = 0; i < s.length; i++) {
    const c = s.charAt(i);
    const code = s.charCodeAt(i);
    const short = SHORT_ESCAPES[c];
    if (short !== undefined) out += short;
    else if (code < 0x20) out += "\\u" + code.toString(16).padStart(4, "0");
    else out += c;
  }
  return out + '"';
}

/** Shortest round-trip digits laid out like Python's `repr(float)` (`1e-05`, `1.5e+16`), for a finite non-integer. */
function writeFloat(x: number): string {
  const [mantissa = "", exponentText = "0"] = x.toExponential().split("e");
  const sign = mantissa.startsWith("-") ? "-" : "";
  const digits = mantissa.replace("-", "").replace(".", "");
  const exponent = Number(exponentText);
  const pointAt = exponent + 1;
  if (pointAt > -4 && pointAt <= 16) {
    if (pointAt <= 0) return `${sign}0.${"0".repeat(-pointAt)}${digits}`;
    return `${sign}${digits.slice(0, pointAt)}.${digits.slice(pointAt)}`;
  }
  const head = digits.length > 1 ? `${digits[0]}.${digits.slice(1)}` : digits;
  return `${sign}${head}e${exponent < 0 ? "-" : "+"}${String(Math.abs(exponent)).padStart(2, "0")}`;
}

function writeNumber(x: number, style: Style): string {
  if (!Number.isFinite(x)) {
    if (style.strict) throw new RangeError(`canonical JSON refuses a non-finite number: ${x}`);
    return Number.isNaN(x) ? "NaN" : x > 0 ? "Infinity" : "-Infinity";
  }
  // An integral double is written as its exact integer digits (never an exponent, never `-0`).
  if (Number.isInteger(x)) return Number.isSafeInteger(x) ? String(x === 0 ? 0 : x) : BigInt(x).toString();
  return writeFloat(x);
}

/** A `JSON.rawJSON` wrapper (what a stored `1.0` is read back as), or null. */
function rawJsonText(v: object): string | null {
  const isRaw: unknown = Reflect.get(JSON, "isRawJSON");
  return typeof isRaw === "function" && isRaw(v) === true ? JSON.stringify(v) : null;
}

function writeValue(input: unknown, style: Style, active: Set<object>): string | undefined {
  let v = input;
  if (v !== null && typeof v === "object" && "toJSON" in v && typeof v.toJSON === "function") {
    v = v.toJSON() as unknown;
  }
  if (v === null) return "null";
  switch (typeof v) {
    case "boolean":
      return v ? "true" : "false";
    case "number":
      return writeNumber(v, style);
    case "bigint":
      return v.toString();
    case "string":
      return writeString(v, style);
    case "object":
      break;
    default:
      return undefined;
  }
  const raw = rawJsonText(v);
  if (raw !== null) return raw;
  if (active.has(v)) throw new TypeError("canonical JSON refuses a circular reference");
  active.add(v);
  const parts: string[] = [];
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) parts.push(writeValue(v[i], style, active) ?? "null");
    active.delete(v);
    return `[${parts.join(style.itemSeparator)}]`;
  }
  const record = v as Record<string, unknown>;
  for (const key of Object.keys(record).sort(compareCodePoints)) {
    const text = writeValue(record[key], style, active);
    if (text !== undefined) parts.push(writeString(key, style) + style.keySeparator + text);
  }
  active.delete(v);
  return `{${parts.join(style.itemSeparator)}}`;
}

function serialize(value: unknown, style: Style): string {
  const text = writeValue(value, style, new Set());
  if (text === undefined) throw new TypeError("canonical JSON: the root value has no JSON form");
  return text;
}

/** Compact JSON with keys in code point order and non-ASCII verbatim; throws on NaN, ±Infinity or a lone surrogate; an integral number is written as integer digits, a fraction as Python's `repr` (`1e-05`). */
export function canonicalJson(value: unknown): string {
  return serialize(value, COMPACT);
}

/** JSON with keys in code point order, non-ASCII verbatim and the separators `", "` and `": "`, as hashed by `userSuffixSig`; NaN, ±Infinity and lone surrogates are written as they always were, not refused. */
export function suffixSignatureJson(value: unknown): string {
  return serialize(value, SIGNATURE);
}
