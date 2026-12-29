// SPDX-License-Identifier: MIT
/** packages/common/src/canonical-json.ts — byte-stable JSON for hashed and signed text (audit lines, container labels, chat suffix signatures). */

export interface Style {
  itemSeparator: string;
  keySeparator: string;
  /** The keys of an object, in the order they are written. */
  keys: (o: object) => readonly string[];
  /** NaN and ±Infinity written as such, not refused. */
  nonFinite: boolean;
  /** Lone surrogates written as such or, with every character beyond `~`, as `\\uXXXX`; refused without it. */
  text?: "verbatim" | "ascii";
  /** The refusals, in the words their readers know (an audit line keeps them). */
  refusals: { nonFinite: string; circular: string; root: string };
}

const sortedKeys = (o: object): string[] => Object.keys(o).sort(compareCodePoints);
const COMPACT: Style = {
  itemSeparator: ",",
  keySeparator: ":",
  keys: sortedKeys,
  nonFinite: false,
  refusals: {
    nonFinite: "canonical JSON refuses a non-finite number",
    circular: "canonical JSON refuses a circular reference",
    root: "canonical JSON: the root value has no JSON form",
  },
};
const SIGNATURE: Style = {
  ...COMPACT,
  itemSeparator: ", ",
  keySeparator: ": ",
  nonFinite: true,
  text: "verbatim",
};

/** Code point order (not UTF-16 order), the order the keys have always been sorted in. */
export function compareCodePoints(a: string, b: string): number {
  for (let i = 0; i < a.length && i < b.length;) {
    const ca = a.codePointAt(i) ?? 0;
    const cb = b.codePointAt(i) ?? 0;
    if (ca !== cb) return ca - cb;
    i += ca > 0xffff ? 2 : 1;
  }
  return a.length - b.length;
}

const NON_ASCII = /[\u007f-\uffff]/g;
/** An escape of `JSON.stringify`; captured, the digits of a lone surrogate. */
const ESCAPE = /\\(?:u(d[0-9a-f]{3})|[^])/g;

function writeString(s: string, style: Style): string {
  const text = JSON.stringify(s);
  if (style.text === "ascii")
    return text.replace(NON_ASCII, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
  if (s.isWellFormed()) return text;
  if (style.text === undefined) throw new RangeError("canonical JSON refuses a lone surrogate");
  return text.replace(ESCAPE, (m, lone?: string) =>
    lone === undefined ? m : String.fromCharCode(parseInt(lone, 16)),
  );
}

/** A finite double as a float literal: shortest round-trip digits, `.0` on an integral value, an exponent from 1e16 and below 1e-4 (`1e+16`, `1e-05`); the bytes of the audit log's `ts`, of the md5 bases of file ETags, of a spreadsheet's General numbers and of a float constant of analysed Python source. */
export function floatLiteral(x: number): string {
  if (x === 0) return Object.is(x, -0) ? "-0.0" : "0.0";
  const [mantissa = "", exponentText = "0"] = x.toExponential().split("e");
  const sign = mantissa.startsWith("-") ? "-" : "";
  const digits = mantissa.replace("-", "").replace(".", "");
  const exponent = Number(exponentText);
  const pointAt = exponent + 1;
  if (pointAt > -4 && pointAt <= 16) {
    if (pointAt <= 0) return `${sign}0.${"0".repeat(-pointAt)}${digits}`;
    if (pointAt >= digits.length) return `${sign}${digits}${"0".repeat(pointAt - digits.length)}.0`;
    return `${sign}${digits.slice(0, pointAt)}.${digits.slice(pointAt)}`;
  }
  const head = digits.length > 1 ? `${digits[0]}.${digits.slice(1)}` : digits;
  return `${sign}${head}e${exponent < 0 ? "-" : "+"}${String(Math.abs(exponent)).padStart(2, "0")}`;
}

function writeNumber(x: number, style: Style): string {
  if (!Number.isFinite(x)) {
    if (!style.nonFinite) throw new RangeError(`${style.refusals.nonFinite}: ${x}`);
    return Number.isNaN(x) ? "NaN" : x > 0 ? "Infinity" : "-Infinity";
  }
  // An integral double is written as its exact integer digits (never an exponent, never `-0`).
  if (Number.isInteger(x)) return Number.isSafeInteger(x) ? String(x === 0 ? 0 : x) : BigInt(x).toString();
  return floatLiteral(x);
}

/** A `JSON.rawJSON` wrapper (what `toJSON` of a float written as `1.0` returns), or null. */
function rawJsonText(v: object): string | null {
  const isRaw: unknown = Reflect.get(JSON, "isRawJSON");
  return typeof isRaw === "function" && isRaw(v) === true ? JSON.stringify(v) : null;
}

/** An open array or object whose members are being written. */
interface Frame {
  value: object;
  /** Ordered keys of an object, null for an array. */
  keys: readonly string[] | null;
  size: number;
  index: number;
  parts: string[];
}

/** Text of a scalar or an empty container, `undefined` when the value has no JSON form, or the Frame of a non-empty container. */
function open(input: unknown, style: Style, active: Set<object>): string | undefined | Frame {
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
  if (active.has(v)) throw new TypeError(style.refusals.circular);
  const keys = Array.isArray(v) ? null : style.keys(v);
  const size = keys === null ? (v as unknown[]).length : keys.length;
  if (size === 0) return keys === null ? "[]" : "{}";
  active.add(v);
  return { value: v, keys, size, index: 0, parts: [] };
}

function member(frame: Frame): unknown {
  return frame.keys === null
    ? (frame.value as unknown[])[frame.index]
    : (frame.value as Record<string, unknown>)[frame.keys[frame.index] ?? ""];
}

function close(frame: Frame, style: Style): string {
  const body = frame.parts.join(style.itemSeparator);
  return frame.keys === null ? `[${body}]` : `{${body}}`;
}

/** Iterative, so nesting depth is not limited by the JS stack. */
export function serialize(root: unknown, style: Style): string {
  const stack: Frame[] = [];
  const active = new Set<object>();
  let current = root;
  for (;;) {
    const opened = open(current, style, active);
    let text: string | undefined;
    if (typeof opened === "object") {
      stack.push(opened);
      current = member(opened);
      continue;
    }
    text = opened;
    for (;;) {
      const frame = stack.at(-1);
      if (frame === undefined) {
        if (text === undefined) throw new TypeError(style.refusals.root);
        return text;
      }
      if (frame.keys === null) frame.parts.push(text ?? "null");
      else if (text !== undefined)
        frame.parts.push(writeString(frame.keys[frame.index] ?? "", style) + style.keySeparator + text);
      frame.index++;
      if (frame.index < frame.size) {
        current = member(frame);
        break;
      }
      stack.pop();
      active.delete(frame.value);
      text = close(frame, style);
    }
  }
}

/** Compact JSON with keys in code point order and non-ASCII verbatim; throws on NaN, ±Infinity or a lone surrogate; an integral number is written as integer digits, a fraction as its shortest float literal (`1e-05`). */
export function canonicalJson(value: unknown): string {
  return serialize(value, COMPACT);
}

/** JSON with keys in code point order, non-ASCII verbatim and the separators `", "` and `": "`: the bytes hashed by `userSuffixSig`, into chart ids and into the security log's fingerprints of long config values; NaN, ±Infinity and lone surrogates are written as they always were, not refused. */
export function suffixSignatureJson(value: unknown): string {
  return serialize(value, SIGNATURE);
}
