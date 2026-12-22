// SPDX-License-Identifier: MIT
/** apps/core/test/relay/readers-schema.test.ts — the relay's row and reply readers: each form gives its reading, a placement that does not read refuses the host, and a proof over 10,000 seeded values. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { sandboxHostFor } from "../../src/relay/hotes";
import { appliedNetworkProfile, historySessionId } from "../../src/relay/host-replies-schema";
import { placementOf } from "../../src/relay/placement";
import { parseHostCountRow, parsePlacementRow } from "../../src/relay/placement-row-schema";
import { monterBanc } from "./aides";
import type { Banc } from "./aides";

describe("placement rows", () => {
  it("a host id as text reads, any other form is unreadable", () => {
    expect(parsePlacementRow({ host_id: "a" })).toBe("a");
    expect(parsePlacementRow({ host_id: "" })).toBe("");
    for (const bad of [{ host_id: 7 }, { host_id: null }, { host_id: Buffer.from("a") }, {}, null, "a"])
      expect(() => parsePlacementRow(bad)).toThrow("sandbox_placements.host_id cannot be read");
  });

  it("a count row reads, an unreadable one is skipped", () => {
    expect(parseHostCountRow({ host_id: "a", n: 3 })).toEqual(["a", 3]);
    for (const bad of [
      { host_id: "a", n: "3" },
      { host_id: "a", n: 1.5 },
      { host_id: "a", n: -1 },
      { host_id: 1, n: 1 },
      { n: 1 },
      null,
    ])
      expect(parseHostCountRow(bad)).toBeNull();
  });
});

describe("a placement that does not read refuses the host", () => {
  let banc: Banc;
  beforeEach(async () => {
    banc = await monterBanc();
  });
  afterEach(async () => {
    await banc.fermer();
  });

  it("no host is returned, and the row is left as it was", async () => {
    banc.manifeste(
      { a: { url: "http://127.0.0.1:1", token: "t" }, b: { url: "http://127.0.0.2:1", token: "t" } },
      { strategy: "by_user", host: "a" },
    );
    await banc.base.base.run(
      "INSERT INTO sandbox_placements(user_id, host_id, created_at, updated_at) VALUES (40, X'6162', 0, 0)",
    );
    await expect(placementOf(40)).rejects.toThrow("sandbox_placements.host_id cannot be read");
    expect(await sandboxHostFor(40)).toBeNull();
    expect(await sandboxHostFor(40, false)).toBeNull();
    const rows = await banc.base.base.all<{ n: number }>(
      "SELECT COUNT(*) AS n FROM sandbox_placements WHERE user_id = 40 AND host_id = X'6162'",
    );
    expect(rows[0]?.n).toBe(1);
  });
});

describe("a placement that names a host not declared", () => {
  it("gives no host; assigned accounts keep theirs, a stale assignment falls to the placement", async () => {
    const banc = await monterBanc();
    try {
      const hosts = {
        a: { url: "http://127.0.0.1:1", token: "t" },
        b: { url: "http://127.0.0.2:1", token: "t" },
      };
      const id = async (uid: number | null): Promise<string | undefined> =>
        (await sandboxHostFor(uid, false))?.id;
      banc.manifeste(hosts, { strategy: "single", host: "zzz" });
      expect([await id(40), await id(null)]).toEqual([undefined, undefined]);
      banc.manifeste(hosts, { strategy: "by_user", host: "zzz" });
      for (const [uid, host] of [
        [41, "b"],
        [42, "gone"],
      ] as const)
        await banc.base.base.run(
          "INSERT INTO sandbox_placements(user_id, host_id, created_at, updated_at) VALUES (?, ?, 0, 0)",
          [uid, host],
        );
      expect([await id(40), await id(41), await id(42)]).toEqual([undefined, "b", undefined]);
      banc.manifeste(hosts, { strategy: "by_user", host: "b" });
      expect(await id(42)).toBe("b");
      banc.manifeste(hosts, { strategy: "single" });
      expect(await id(40)).toBe("a");
    } finally {
      await banc.fermer();
    }
  });
});

describe("host replies", () => {
  it("the applied profile of a sandbox choice", () => {
    expect(appliedNetworkProfile({ ok: true, mode: "docker", network_profile_id: "lan", extra: 1 })).toBe(
      "lan",
    );
    for (const bad of [
      { ok: 1, mode: "docker", network_profile_id: "lan" },
      { ok: true, mode: "folder", network_profile_id: "lan" },
      { ok: true, mode: "docker", network_profile_id: 3 },
      { ok: true, mode: "docker" },
      [],
      null,
    ])
      expect(appliedNetworkProfile(bad)).toBeNull();
  });

  it("the history session id", () => {
    expect(historySessionId({ ok: true, id: "s" })).toBe("s");
    for (const bad of [
      { ok: true, id: "" },
      { ok: true, id: 5 },
      { ok: "yes", id: "s" },
      { id: "s" },
      [],
      null,
    ])
      expect(historySessionId(bad)).toBeNull();
  });
});

/** mulberry32: a small seeded generator, so a failing case can be replayed. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const KEYS = ["__proto__", "constructor", "ok", "mode", "network_profile_id", "id", "host_id", "n"];
const SCALARS: unknown[] = [
  null,
  true,
  false,
  0,
  1,
  -1.5,
  "",
  "abc",
  "docker",
  "isolated",
  2 ** 53,
  NaN,
  Infinity,
];
function junk(r: () => number, depth: number): unknown {
  const k = r();
  if (depth > 3 || k < 0.45) return SCALARS[Math.floor(r() * SCALARS.length)];
  if (k < 0.6) return Array.from({ length: Math.floor(r() * 4) }, () => junk(r, depth + 1));
  const o: Record<string, unknown> = {};
  for (let i = Math.floor(r() * 5); i > 0; i--)
    Object.defineProperty(o, KEYS[Math.floor(r() * KEYS.length)] ?? "x", {
      value: junk(r, depth + 1),
      enumerable: true,
      configurable: true,
      writable: true,
    });
  return o;
}

describe("proof over 10,000 seeded values", () => {
  it("the readers return a reading or the declared refusal, never another throw, and never change the input", () => {
    const r = seeded(20261128);
    for (let i = 0; i < 10_000; i++) {
      const value = junk(r, 0);
      const before = structuredClone(value);
      try {
        expect(typeof parsePlacementRow(value)).toBe("string");
      } catch (e) {
        expect((e as Error).message).toBe("[relay] sandbox_placements.host_id cannot be read");
      }
      const count = parseHostCountRow(value);
      if (count !== null) expect([typeof count[0], Number.isInteger(count[1])]).toEqual(["string", true]);
      const profile = appliedNetworkProfile(value);
      if (profile !== null) expect(typeof profile).toBe("string");
      const id = historySessionId(value);
      if (id !== null) expect(id.length).toBeGreaterThan(0);
      expect(value).toEqual(before);
    }
  });
});
