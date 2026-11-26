export interface PinCase {
  name: string;
  ts: number;
  details: unknown;
}

class Counter {
  hits = 1;
  label = "é";
}
class Unbounded {
  n = Number.NaN;
}

export const CASES: PinCase[] = [
  { name: "non-ASCII text", ts: 1764000000.25, details: { nom: "Zoë 日本 😀", z: 1 } },
  { name: "key needing escapes", ts: 1764000000.25, details: { 'a"b\\c\nd\u0001': 1, é: " \u007f" } },
  {
    name: "nested details",
    ts: 1764000000.25,
    details: { b: { z: [1, { y: null, a: true }], a: 1.5 }, a: [] },
  },
  { name: "integral timestamp", ts: 1764000000, details: { a: 1 } },
  { name: "fractional timestamp", ts: 1764000000.123, details: { a: 1 } },
  {
    name: "slow path: integer-like key, large and small numbers",
    ts: 1764000000.5,
    details: { 5: "x", b: 2 ** 60, c: 1e-7, d: 0.1 },
  },
  {
    name: "slow path: Date, Map, Set, undefined, function, symbol, bigint, class, toJSON, typed array",
    ts: 1764000000.5,
    details: {
      5: 1,
      d: new Date(0),
      m: new Map([[1, 2]]),
      s: new Set([1]),
      u: undefined,
      f: () => 1,
      a: [undefined, () => 1, Symbol("x")],
      b: 12n,
      o: new Counter(),
      t: { toJSON: () => ({ b: 1, a: 2 }) },
      x: new Uint8Array([1, 2]),
      r: /a/g,
    },
  },
  {
    name: "slow path: negative zero, huge and tiny numbers",
    ts: 1764000000.5,
    details: { 5: 1, z: -0, big: 1e21, small: 1e-7, f: 123456.789e10, e: 1.5e300 },
  },
  {
    name: "slow path: nesting beyond 16 levels",
    ts: 1764000000.5,
    details: (() => {
      let o: unknown = "end";
      for (let i = 0; i < 20; i++) o = { 5: i, n: o };
      return o;
    })(),
  },
  {
    name: "lone surrogates in a value, a key and an array item",
    ts: 1764000000.5,
    details: { s: "a\ud800b", ["k\udc00"]: 1, arr: ["\udfffx"] },
  },
  { name: "lone surrogate in a key on the slow path", ts: 1764000000.5, details: { 5: "x", ["\ud800k"]: 1 } },
  {
    name: "non-finite numbers in plain details",
    ts: 1764000000.5,
    details: { n: Number.NaN, i: Number.POSITIVE_INFINITY, nested: { m: Number.NEGATIVE_INFINITY } },
  },
  {
    name: "keys above the BMP and at U+FFEE",
    ts: 1764000000.5,
    details: { "￮": 1, "\u{1F600}": 2, a: 3 },
  },
  {
    name: "details larger than the line limit",
    ts: 1764000000.5,
    details: { text: "é".repeat(2500), n: 1 },
  },
  { name: "non-finite number inside a class instance", ts: 1764000000.5, details: new Unbounded() },
];
