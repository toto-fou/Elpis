// SPDX-License-Identifier: MIT
/** packages/http/test/json-body-proof.test.ts — 10,000 seeded bodies: `readJsonBody` gives the value, "absent" or the one 400, never another throw; through the app never a 500. */ import { ErreurValidation, HttpError } from "@elpis/common";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { parseBody, readJsonBody } from "../src";
import { probeApp, route } from "./http-matrix";

const CASES = 10_000;

/** Mulberry32: a small seeded generator, so every run sees the same bodies. */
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

const ALPHABET = [
  "a",
  "Z",
  "0",
  " ",
  '"',
  "\\",
  "/",
  "\n",
  "\u0000",
  "\u001f",
  "é",
  "€",
  "\u{1f600}",
  "\u2028",
  "\ufeff",
];

type Random = () => number;
function pick<T>(r: Random, items: readonly T[]): T {
  const item = items[Math.floor(r() * items.length)];
  if (item === undefined) throw new Error("nothing to pick");
  return item;
}

function randomText(r: Random): string {
  let s = "";
  for (let i = Math.floor(r() * 6); i > 0; i--) s += pick(r, ALPHABET);
  return s;
}

function randomValue(r: Random, depth: number): unknown {
  const kind = Math.floor(r() * (depth > 3 ? 5 : 7));
  if (kind === 0) return null;
  if (kind === 1) return r() < 0.5;
  if (kind === 2) return pick(r, [0, -1, 5, 1.5, 1e21, 2 ** 53 + 2, -0.25]);
  if (kind === 3 || kind === 4) return randomText(r);
  if (kind === 5) return Array.from({ length: Math.floor(r() * 4) }, () => randomValue(r, depth + 1));
  return Object.fromEntries(
    Array.from({ length: Math.floor(r() * 4) }, () => [randomText(r), randomValue(r, depth + 1)]),
  );
}

function insertAt(text: string, r: Random, piece: string): string {
  const at = Math.floor(r() * (text.length + 1));
  return text.slice(0, at) + piece + text.slice(at);
}

/** A body: a JSON text, then one mutation among the forms the reader must refuse or accept. */
function randomBody(r: Random): Buffer {
  const text = JSON.stringify(randomValue(r, 0));
  switch (Math.floor(r() * 16)) {
    case 0:
      return Buffer.from(text.slice(0, Math.floor(r() * text.length)));
    case 1: {
      const bytes = Buffer.from(text);
      const at = Math.floor(r() * (bytes.length + 1));
      return Buffer.concat([
        bytes.subarray(0, at),
        Buffer.from([0x80 + Math.floor(r() * 0x80)]),
        bytes.subarray(at),
      ]);
    }
    case 2:
      return Buffer.from(insertAt(text, r, pick(r, ["{", "]", ",", ":", '"', "x", "\\"])));
    case 3:
      return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text)]);
    case 4:
      return Buffer.concat([
        r() < 0.5 ? Buffer.from([0xff, 0xfe]) : Buffer.alloc(0),
        Buffer.from(text, "utf16le"),
      ]);
    case 5:
      return Buffer.from(`[${pick(r, ["NaN", "Infinity", "-Infinity"])},${text}]`);
    case 6:
      return Buffer.from(
        `{"k":"${pick(r, ["\\ud800", "\\udfff", "a\\udbff", "\\ud83d\\ude00", "\\\\ud800"])}","v":${text}}`,
      );
    case 7:
      return Buffer.from(`{"${pick(r, ["\\udc00", "\\ud83d\\ude00", "k"])}":${text}}`);
    case 8:
      return Buffer.from(pick(r, [" ", "\n", "\t", "\r\n"]) + text + pick(r, ["", " ", "\n"]));
    case 9:
      return Buffer.from(Array.from({ length: Math.floor(r() * 12) }, () => Math.floor(r() * 256)));
    case 10:
      return Buffer.alloc(0);
    case 11: {
      const depth = 1 + Math.floor(r() * 2000);
      return Buffer.from("[".repeat(depth) + "]".repeat(depth));
    }
    case 12:
      return Buffer.concat([Buffer.from('{"k":"'), Buffer.from([0xed, 0xa0, 0x80]), Buffer.from('"}')]);
    case 13:
      return Buffer.from(insertAt(text, r, pick(r, ["\\ud800", "\\u0000", "\\uZZZZ"])));
    default:
      return Buffer.from(text);
  }
}

type Expected =
  | { kind: "absent" }
  | { kind: "refused" }
  | { kind: "tooDeep" }
  | { kind: "value"; value: unknown };

const MAX_DEPTH = 1000;

/** Nesting levels of a parsed value (iterative). */
function nesting(root: unknown): number {
  let deepest = 0;
  const stack: [unknown, number][] = [[root, 0]];
  for (let top = stack.pop(); top !== undefined; top = stack.pop()) {
    const [v, level] = top;
    if (v === null || typeof v !== "object") continue;
    deepest = Math.max(deepest, level + 1);
    for (const child of Array.isArray(v) ? v : Object.values(v)) stack.push([child, level + 1]);
  }
  return deepest;
}

/** What a strict reader must give, worked out another way: a UTF-8 round trip, one BOM, JSON.parse, then a replacer that sees every key and string. */
function oracle(bytes: Buffer): Expected {
  if (bytes.length === 0) return { kind: "absent" };
  const decoded = bytes.toString("utf8");
  if (!Buffer.from(decoded, "utf8").equals(bytes)) return { kind: "refused" };
  const text = decoded.startsWith("\ufeff") ? decoded.slice(1) : decoded;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (e) {
    if (e instanceof SyntaxError) return { kind: "refused" };
    throw e;
  }
  let wellFormed = true;
  JSON.stringify(value, (key: string, v: unknown) => {
    if (!key.isWellFormed() || (typeof v === "string" && !v.isWellFormed())) wellFormed = false;
    return v;
  });
  if (!wellFormed) return { kind: "refused" };
  return nesting(value) > MAX_DEPTH ? { kind: "tooDeep" } : { kind: "value", value };
}

/** What `readJsonBody` gave, with any throw other than the one 400 kept as a failure. */
function actual(bytes: Buffer): Expected | { kind: "other throw"; error: unknown } {
  try {
    const body = readJsonBody({ corpsBrut: bytes });
    return body.present ? { kind: "value", value: body.value } : { kind: "absent" };
  } catch (e) {
    if (e instanceof HttpError && e.statusCode === 400 && e.detail === "Corps JSON invalide.")
      return { kind: "refused" };
    if (e instanceof ErreurValidation) return { kind: "tooDeep" };
    return { kind: "other throw", error: e };
  }
}

/** Same kind, and for a value the same JSON text (a deep comparison would overflow the stack on 2,000 levels). */
function sameOutcome(got: ReturnType<typeof actual>, want: Expected): boolean {
  if (got.kind !== want.kind) return false;
  return (
    got.kind !== "value" || want.kind !== "value" || JSON.stringify(got.value) === JSON.stringify(want.value)
  );
}

const bodies: Buffer[] = [];
const random = generator(0x48_00);
for (let i = 0; i < CASES; i++) bodies.push(randomBody(random));

let app: FastifyInstance;

beforeAll(async () => {
  app = await probeApp([
    route("POST", "/proof", (req) => ({
      seen: parseBody(req, z.object({ k: z.string().optional() })).k ?? null,
    })),
  ]);
});

afterAll(async () => {
  await app.close();
});

describe("readJsonBody on 10,000 seeded bodies", () => {
  it("gives exactly the oracle's outcome, never another throw, and leaves the bytes untouched", () => {
    const counts = { absent: 0, refused: 0, tooDeep: 0, value: 0 };
    const mismatches: string[] = [];
    for (const bytes of bodies) {
      const copy = Buffer.from(bytes);
      const want = oracle(bytes);
      const got = actual(bytes);
      if (!sameOutcome(got, want)) mismatches.push(`${bytes.toString("hex").slice(0, 80)} → ${got.kind}`);
      if (!bytes.equals(copy)) mismatches.push(`${copy.toString("hex").slice(0, 80)} mutated`);
      counts[want.kind]++;
    }
    expect(mismatches.slice(0, 5)).toEqual([]);

    expect(counts).toEqual({ absent: 876, refused: 5164, tooDeep: 336, value: 3624 });
  });

  it("through the app, every body answers 200, 400 'Corps JSON invalide.' or 422, never a 500", async () => {
    const statuses: Record<string, number> = {};
    const wrong: string[] = [];
    for (const bytes of bodies) {
      const res = await app.inject({
        method: "POST",
        url: "/proof",
        payload: bytes,
        headers: { "content-type": "application/json" },
      });
      const key = String(res.statusCode);
      statuses[key] = (statuses[key] ?? 0) + 1;
      const refused = oracle(bytes).kind === "refused";
      if ((res.statusCode === 400) !== refused) wrong.push(`${bytes.toString("hex").slice(0, 80)} → ${key}`);
      if (res.statusCode === 400 && res.json<{ detail: unknown }>().detail !== "Corps JSON invalide.")
        wrong.push(`${key} ${res.body}`);
    }
    expect(wrong.slice(0, 5)).toEqual([]);

    expect(statuses).toEqual({ "200": 917, "400": 5164, "422": 3919 });
  });
});
