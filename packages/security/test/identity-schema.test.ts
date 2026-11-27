// SPDX-License-Identifier: MIT
/** packages/security/test/identity-schema.test.ts — proof tests of the identity readers: any value gives an identity that satisfies the schema or `null`, never another outcome, and the input is never changed. */
import { afterEach, describe, expect, it } from "vitest";

import { creerIdentite, forgetAll, fromMeta, identityFromDict, sign, verify } from "../src/identite";
import type { Identity } from "../src/identite";

const NOW = 1764000000.5;
const KEY = "proof-service-token";

/** Small seeded generator (mulberry32). */
function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SCALARS: readonly unknown[] = [
  null,
  true,
  false,
  0,
  1,
  7,
  -1,
  7.9,
  2 ** 60,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  "",
  " ",
  "7",
  " 7 ",
  "1_0",
  "١٢",
  "hugo",
  " hugo ",
  "lan",
  "__proto__",
  "constructor",
];

function arbitrary(next: () => number, depth = 0): unknown {
  const r = next();
  if (depth < 2 && r < 0.2)
    return Array.from({ length: Math.floor(next() * 3) }, () => arbitrary(next, depth + 1));
  if (depth < 2 && r < 0.4) {
    const o: Record<string, unknown> = {};
    for (const k of ["type", "id", "browser_session", "__proto__", "constructor", "a"])
      if (next() < 0.4)
        Object.defineProperty(o, k, {
          value: arbitrary(next, depth + 1),
          enumerable: true,
          writable: true,
          configurable: true,
        });
    return o;
  }
  return SCALARS[Math.floor(next() * SCALARS.length)];
}

const FIELDS = [
  "user_id",
  "username",
  "roles",
  "network_profile_id",
  "chat_id",
  "is_admin",
  "forced_network_profile_id",
  "subagent",
];

function arbitraryBody(next: () => number): unknown {
  if (next() < 0.1) return arbitrary(next);
  const o: Record<string, unknown> = {};
  for (const k of FIELDS)
    if (next() < 0.85)
      o[k] =
        next() < 0.5
          ? [7, "hugo", ["a"], "lan", "c", false, "x", { type: "explore" }][FIELDS.indexOf(k)]
          : arbitrary(next);
  return o;
}

function isTexts(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === "string");
}

function satisfiesIdentity(r: Identity): boolean {
  return (
    Number.isSafeInteger(r.user_id) &&
    typeof r.username === "string" &&
    r.username === r.username.trim() &&
    isTexts(r.roles) &&
    typeof r.network_profile_id === "string" &&
    typeof r.chat_id === "string" &&
    typeof r.is_admin === "boolean" &&
    (r.forced_network_profile_id === null || typeof r.forced_network_profile_id === "string") &&
    (r.subagent === undefined ||
      r.subagent === null ||
      (typeof r.subagent === "object" && typeof r.subagent.type === "string"))
  );
}

afterEach(() => forgetAll());

describe("identity readers on arbitrary values", () => {
  it("identityFromDict: a valid identity or null, input untouched (10,000 values)", () => {
    const next = rng(44);
    let accepted = 0;
    for (let i = 0; i < 10_000; i++) {
      const raw = arbitraryBody(next);
      const before = structuredClone(raw);
      const r = identityFromDict(raw);
      expect(raw).toEqual(before);
      if (r !== null) {
        accepted++;
        expect(satisfiesIdentity(r)).toBe(true);
        expect(r.user_id).toBeGreaterThan(0);
        expect(r.username).not.toBe("");
      }
    }
    expect(accepted).toBeGreaterThan(100);
  });

  it("fromMeta: a valid identity or null, input untouched (10,000 values)", () => {
    const next = rng(45);
    let accepted = 0;
    for (let i = 0; i < 10_000; i++) {
      const raw = arbitraryBody(next);
      const before = structuredClone(raw);
      const r = fromMeta(raw);
      expect(raw).toEqual(before);
      if (r !== null) {
        accepted++;
        expect(satisfiesIdentity(r)).toBe(true);
        expect(r.is_admin).toBe(false);
        expect(r.roles).toEqual([]);
        expect(r.forced_network_profile_id).toBeNull();
      }
    }
    expect(accepted).toBeGreaterThan(100);
  });
});

describe("identity payload keys", () => {
  it("every field of an identity survives sign then verify, sub-agent block included", () => {
    const identity = creerIdentite({
      user_id: 7,
      username: "hugo",
      roles: ["admin", "user"],
      network_profile_id: "lan",
      chat_id: "c-1",
      is_admin: true,
      forced_network_profile_id: "",
      subagent: { type: "explore", id: "child-1", browser_session: "user" },
    });
    expect(verify(sign(identity, KEY, { now: NOW }), KEY, { now: NOW })).toEqual(identity);
  });

  it("a prototype carrying a field does not complete a payload", () => {
    const proto = Object.prototype as Record<string, unknown>;
    proto["user_id"] = 7;
    proto["username"] = "hugo";
    try {
      expect(identityFromDict({})).toBeNull();
      expect(fromMeta({})).toBeNull();
      expect(identityFromDict({ user_id: 7 })).toBeNull();
    } finally {
      delete proto["user_id"];
      delete proto["username"];
    }
  });

  it("an own key named __proto__ is ignored", () => {
    const body: unknown = JSON.parse('{"__proto__":{"is_admin":true},"user_id":7,"username":"hugo"}');
    expect(identityFromDict(body)?.is_admin).toBe(false);
  });

  it("a call without metadata is no identity, without a trace", () => {
    expect(fromMeta(null)).toBeNull();
    expect(fromMeta(undefined)).toBeNull();
  });
});
