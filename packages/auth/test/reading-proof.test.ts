// SPDX-License-Identifier: MIT
/** packages/auth/test/reading-proof.test.ts — proof tests of the access readers: arbitrary values never throw, never mutate their input, and never grant what the stored form does not say. */
import { HttpError } from "@elpis/common";
import { describe, expect, it } from "vitest";

import { exigerRole } from "../src/garde";
import type { DependancesAuth } from "../src/garde";
import { politique, resoudreJeton, FAMILLES_EXTERNES } from "../src/jetons";
import type { DependancesJetons } from "../src/jetons";
import { dureeMaxSession, DUREE_MAX_SESSION_S } from "../src/revocations";
import { Session, validerSession } from "../src/session";
import { poserIdentite } from "./aides-session";

const NOW = 1_800_000_000;

function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const POOL: readonly unknown[] = [
  null,
  undefined,
  true,
  false,
  0,
  1,
  2,
  -1,
  1.5,
  NOW - 10,
  NOW + 1000,
  NOW,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  2 ** 60,
  1n,
  "",
  " ",
  "0",
  "1",
  "5",
  "abc",
  "true",
  "false",
  "fs,shell",
  "__proto__",
  [],
  [1],
  ["fs", 5],
  ["fs", "shell"],
  {},
  { a: 1 },
];

function pick(next: () => number): unknown {
  return POOL[Math.floor(next() * POOL.length)];
}

function arbitraryObject(next: () => number, keys: readonly string[]): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  for (const k of keys) if (next() < 0.7) o[k] = pick(next);
  return o;
}

describe("session validity on arbitrary payloads and settings", () => {
  it("never throws; a session whose keys are not the written forms is never valid", async () => {
    const next = rng(81);
    let valid = 0;
    for (let i = 0; i < 2_000; i++) {
      const payload = arbitraryObject(next, ["_exp", "_sid", "_auth", "_last_activity_ts"]);
      payload["_login_ts"] = next() < 0.7 ? NOW - 10 : pick(next);
      const settings =
        next() < 0.5 ? {} : arbitraryObject(next, ["max_age_sec", "idle_timeout_sec", "global_min_ts"]);
      const s = new Session();
      poserIdentite(s, payload);
      const r = await validerSession(s, 1, {
        config: () => ({ security: { session: settings } }),
        utilisateur: async () => ({ id: 1, is_admin: 0, session_min_ts: 0, must_change_pwd: 0 }),
        revoquee: async () => false,
        maintenant: () => NOW,
        sessionAdmise: () => true,
      });
      if (r.valide) {
        valid++;
        expect(typeof payload["_login_ts"]).toBe("number");
        expect(payload["_login_ts"]).toBeGreaterThan(0);
        for (const k of ["_exp", "_last_activity_ts"]) {
          const v = payload[k];
          expect(v === undefined || v === null || (typeof v === "number" && Number.isFinite(v))).toBe(true);
        }
        const sid = payload["_sid"];
        expect(sid === undefined || sid === null || typeof sid === "string").toBe(true);
      }
    }
    expect(valid).toBeGreaterThan(20);
  });

  it("the session lifetime is a number never above the thirty days cap", () => {
    const next = rng(82);
    for (let i = 0; i < 10_000; i++) {
      const config = { security: { session: arbitraryObject(next, ["max_age_sec"]) } };
      const before = structuredClone(config);
      const d = dureeMaxSession(config);
      expect(Number.isFinite(d)).toBe(true);
      expect(d).toBeLessThanOrEqual(DUREE_MAX_SESSION_S);
      expect(config).toEqual(before);
    }
  });
});

describe("token policy on arbitrary configurations", () => {
  it("a policy within its bounds, families among the known ones, input untouched (10,000 values)", () => {
    const next = rng(83);
    for (let i = 0; i < 10_000; i++) {
      const config = {
        mcp: {
          tokens: arbitraryObject(next, ["tools_enabled", "tools_families", "max_days", "max_per_user"]),
        },
      };
      const before = structuredClone(config);
      const p = politique(config);
      expect(typeof p.tools_enabled).toBe("boolean");
      expect(p.tools_families.every((f) => FAMILLES_EXTERNES.includes(f))).toBe(true);
      expect(new Set(p.tools_families).size).toBe(p.tools_families.length);
      expect(p.max_days).toBeGreaterThanOrEqual(0);
      expect(p.max_days).toBeLessThanOrEqual(3650);
      expect(p.max_per_user).toBeGreaterThanOrEqual(1);
      expect(p.max_per_user).toBeLessThanOrEqual(1000);
      expect(config).toEqual(before);
    }
  });
});

describe("rows read for an access decision", () => {
  it("a token row resolves only with readable, unexpired values (10,000 rows)", async () => {
    const next = rng(84);
    const token = `ept_${"a".repeat(40)}`;
    let resolved = 0;
    for (let i = 0; i < 10_000; i++) {
      const row = {
        id: next() < 0.8 ? 5 : pick(next),
        user_id: next() < 0.8 ? 7 : pick(next),
        kind: next() < 0.8 ? "tools" : pick(next),
        name: "n",
        hint: "h",
        families: next() < 0.8 ? "fs,shell" : pick(next),
        created_at: NOW - 100,
        expires_at: next() < 0.5 ? NOW + 1000 : pick(next),
        last_used_at: null,
        username: next() < 0.8 ? "u" : pick(next),
        suspended_at: next() < 0.8 ? 0 : pick(next),
      };
      const dep: DependancesJetons = {
        base: { get: async () => row } as unknown as DependancesJetons["base"],
        config: () => ({}),
        maintenant: () => NOW,
        revoquerOauth: async () => 0,
      };
      const r = await resoudreJeton(dep, token, ["tools"], false);
      if (r === null) continue;
      resolved++;
      expect(Number.isSafeInteger(r.id) && Number.isSafeInteger(r.user_id)).toBe(true);
      expect(r.username).toBe(row.username);
      const expiry = row.expires_at ?? null;
      expect(expiry === null || (typeof expiry === "number" && expiry > NOW)).toBe(true);
      expect(r.expires_at).toBe(expiry);
    }
    expect(resolved).toBeGreaterThan(100);
  });

  it("the administrator role is granted only by the integer 1 (10,000 rows)", async () => {
    const next = rng(85);
    for (let i = 0; i < 10_000; i++) {
      const isAdmin = pick(next);
      const dep: DependancesAuth = {
        base: {
          get: async () => ({ username: "u", session_min_ts: 0, must_change_pwd: 0, is_admin: isAdmin }),
        } as unknown as DependancesAuth["base"],
        config: () => ({}),
        attributsCookie: () => ({ cookie_name: "c", same_site: "lax", https_only: false, max_age: 1000 }),
        secret: () => "s",
        jetonService: () => "",
        maintenant: () => NOW,
      };
      const s = new Session();
      poserIdentite(s, { user_id: 1, _login_ts: NOW - 10 });
      const request = { session: s, url: "/api/x", headers: {} } as unknown as Parameters<
        typeof exigerRole
      >[0];
      let granted = true;
      try {
        await exigerRole(request, dep, [1], "no");
      } catch (e) {
        if (!(e instanceof HttpError)) throw e;
        granted = false;
      }
      expect(granted).toBe(isAdmin === 1 || isAdmin === 1n);
    }
  });
});
