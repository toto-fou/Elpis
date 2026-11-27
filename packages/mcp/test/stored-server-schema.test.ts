// SPDX-License-Identifier: MIT
/** packages/mcp/test/stored-server-schema.test.ts — the stored personal server schema: item-by-item reading, traces without values, proofs on arbitrary values, and the delegation claims reader. */
import "./environnement";

import { afterEach, describe, expect, it } from "vitest";

import { brancherCoffreMcp, delegationToken, personalToConfig, verifyDelegation } from "../src";
import { readStoredServer, readStoredServers, storedServerSchema } from "../src/stored-server-schema";
import { capturerJournal, coffreSimule } from "./aides";

const journal = capturerJournal();
afterEach(() => brancherCoffreMcp(null));

const GOOD = { id: "a", name: "A", type: "http", url: "https://a/mcp", visible: true };

describe("stored list, item by item", () => {
  it("an entry that cannot be read is skipped and the others stay", () => {
    journal.length = 0;
    const list = readStoredServers([
      GOOD,
      { ...GOOD, id: "b", secret_id: "x1" },
      5,
      null,
      { ...GOOD, id: "c" },
    ]);
    expect(list.map((e) => e.id)).toEqual(["a", "c"]);
    expect(journal.filter((l) => l.niveau === "warn").map((l) => l.message)).toEqual([
      "mcp_servers/1 : entry skipped — secret_id : Invalid string: must match pattern /^[1-9]\\d{0,15}$/",
      "mcp_servers/2 : entry skipped (not an object)",
      "mcp_servers/3 : entry skipped (not an object)",
    ]);
  });

  it("a list that is not a list gives no server, and a trace never carries a value", () => {
    journal.length = 0;
    expect(readStoredServers("secret-text-value")).toEqual([]);
    expect(readStoredServer({ ...GOOD, name: "secret-name-value", visible: "secret-flag-value" })).toBeNull();
    expect(journal.map((l) => l.message).join("\n")).not.toMatch(/secret-(text|name|flag)-value/);
  });

  it("a null key reads as unset; a vault reference that is not a positive whole number refuses the entry", () => {
    expect(readStoredServer({ ...GOOD, name: null, secret_id: null })?.name).toBeUndefined();
    for (const bad of [0, -1, 1.5, true, "0", "1.5", ""])
      expect(readStoredServer({ ...GOOD, secret_id: bad })).toBeNull();
    for (const ok of [7, "7"]) expect(readStoredServer({ ...GOOD, secret_id: ok })?.secret_id).toBe(ok);
  });

  it("the config keeps the keys the pool reads and drops the rest", async () => {
    brancherCoffreMcp(coffreSimule().coffre);
    const cfg = await personalToConfig(
      { ...GOOD, extra: 1, secret_id: 3, auth_enc: "x" },
      { confiance: true },
    );
    expect(cfg).toEqual({ id: "a", name: "A", type: "http", url: "https://a/mcp" });
  });
});

function arbitrary(seed: number): () => unknown {
  let state = seed >>> 0;
  const next = (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  const keys = Object.keys(storedServerSchema.shape).concat(["__proto__", "constructor", "extra"]);
  const scalar = (): unknown => {
    const pool: unknown[] = [
      null,
      true,
      false,
      0,
      1,
      -1,
      1.5,
      Number.NaN,
      Infinity,
      2 ** 53,
      "",
      "7",
      "http",
      "x",
      10n,
    ];
    return pool[Math.floor(next() * pool.length)];
  };
  const value = (depth: number): unknown => {
    const r = next();
    if (depth <= 0 || r < 0.5) return scalar();
    if (r < 0.65) return Array.from({ length: Math.floor(next() * 3) }, () => value(depth - 1));
    const out: Record<string, unknown> = {};
    for (let i = Math.floor(next() * 6); i > 0; i--)
      Object.defineProperty(out, keys[Math.floor(next() * keys.length)] ?? "id", {
        value: value(depth - 1),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    return out;
  };
  return () => value(3);
}

describe("proofs on arbitrary values", () => {
  it("10000 values: a stored server that satisfies the schema or null, never a throw, input untouched", () => {
    const next = arbitrary(99);
    for (let i = 0; i < 10000; i++) {
      const v = next();
      const before = typeof v === "object" ? structuredClone(v) : v;
      const out = readStoredServer(v);
      expect(v).toEqual(before);
      if (out !== null) expect(storedServerSchema.safeParse(out).success).toBe(true);
    }
  });

  it("the keys the config builder reads are in the schema", () => {
    for (const key of [
      "id",
      "name",
      "type",
      "url",
      "command",
      "auth_mode",
      "auth_user",
      "secret_id",
      "secret_error",
    ])
      expect(Object.keys(storedServerSchema.shape)).toContain(key);
  });
});

describe("delegation claims", () => {
  const KEY = "service-key";
  const NOW = 1_700_000_000;
  it("the account of a verified token is its text `sub`", () => {
    const token = delegationToken({ username: "alice", user_id: 7, kind: "tools", families: ["git"] }, KEY, {
      now: NOW,
    });
    expect(verifyDelegation(token, KEY, { now: NOW })).toMatchObject({ sub: "alice", uid: 7 });
    expect(
      verifyDelegation(delegationToken({ username: "  " }, KEY, { now: NOW }), KEY, { now: NOW }),
    ).toBeNull();
  });
});
