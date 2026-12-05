// SPDX-License-Identifier: MIT
/** packages/mcp-tools/test/server-reading-proof.test.ts — 10,000 seeded inputs each: a page cursor gives its offset or the one -32602 error, a tool value gives its text; never another throw, the value never changed. */
import { isDeepStrictEqual } from "node:util";

import { describe, expect, it } from "vitest";

import { asStr, unquote } from "../src/boite";
import { decoderCurseur, ErreurProtocole } from "../src/serveur";

const CASES = 10_000;

/** Mulberry32: a small seeded generator, so every run sees the same inputs. */
function generator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T>(random: () => number, items: readonly T[]): T =>
  items[Math.floor(random() * items.length)] as T;

/** Up to 12 characters drawn from `alphabet`. */
function chars(random: () => number, alphabet: readonly string[]): string {
  let out = "";
  for (let n = Math.floor(random() * 13); n > 0; n--) out += pick(random, alphabet);
  return out;
}

const OFFSETS = ["0", "2", "-1", "2.0", "1e20", "true", "null", '"2"', "[]", "{}", "99999999999999999999"];
const JSON_CHARS = ["{", "}", '"', "o", ":", "1", " ", "[", "]", "é"];
const CURSOR_CHARS = ["A", "z", "0", "-", "_", "=", "+", "/", " ", "é", "\u{1f600}", "%"];

/** A cursor: base64url (padded or not) of a small JSON text, most often `{"o": <offset>}`, or arbitrary characters. */
function cursor(random: () => number): string {
  if (random() < 0.5) return chars(random, CURSOR_CHARS);
  const extra = random() < 0.2 ? ', "p": 1' : "";
  const inner = random() < 0.8 ? `{"o": ${pick(random, OFFSETS)}${extra}}` : chars(random, JSON_CHARS);
  const b = Buffer.from(inner, "utf8").toString("base64url");
  return random() < 0.7 ? b + "=".repeat((4 - (b.length % 4)) % 4) : b;
}

const SCALARS: readonly unknown[] = [
  null,
  true,
  false,
  0,
  -3,
  1.5,
  1e21,
  -0,
  2n ** 70n,
  "",
  " ",
  "x",
  "'x'",
  '"x"',
  "\u201cx\u201d",
  "\u{1f600}",
  "__proto__",
];
const KEYS = ["a", "2", "1", "__proto__", "constructor"];

/** An arbitrary value as tool arguments hold it: scalars, long integers, nested lists and objects. */
function value(random: () => number, depth = 0): unknown {
  const kind = random();
  if (depth >= 2 || kind < 0.6) return pick(random, SCALARS);
  if (kind < 0.8) return Array.from({ length: Math.floor(random() * 4) }, () => value(random, depth + 1));
  const out: Record<string, unknown> = {};
  for (let n = Math.floor(random() * 4); n > 0; n--)
    Object.defineProperty(out, pick(random, KEYS), {
      value: value(random, depth + 1),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  return out;
}

describe("arbitrary inputs: the declared result or failure, never another throw", () => {
  it("a page cursor gives a safe integer or « Invalid cursor » (-32602)", () => {
    const random = generator(38);
    let offsets = 0;
    for (let i = 0; i < CASES; i++) {
      const c = cursor(random);
      try {
        expect(Number.isSafeInteger(decoderCurseur(c)), c).toBe(true);
        offsets++;
      } catch (e) {
        expect(e, c).toBeInstanceOf(ErreurProtocole);
        expect(e, c).toMatchObject({ code: -32602, message: `Invalid cursor: ${c}` });
      }
    }
    expect(offsets).toBeGreaterThan(1_000);
  });

  it("a tool value gives its text (asStr: the default for null), the value unchanged", () => {
    const random = generator(83);
    for (let i = 0; i < CASES; i++) {
      const v = value(random);
      const before = structuredClone(v);
      const text = unquote(v);
      expect(typeof text).toBe("string");
      expect(asStr(v, "def")).toBe(v === null ? "def" : text);
      expect(isDeepStrictEqual(v, before)).toBe(true);
    }
  });
});
