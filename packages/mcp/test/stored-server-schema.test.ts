// SPDX-License-Identifier: MIT
/** packages/mcp/test/stored-server-schema.test.ts — the stored personal server schema: item-by-item reading, traces without values, proofs on arbitrary values, and the delegation claims reader. */
import "./environnement";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Base } from "@elpis/db";

import { brancherCoffreMcp, delegationToken, serveurDePortee, verifyDelegation } from "../src";
import { appliquerSecretsPerso, mergePersonalMcp, personalToConfig, secretsPerso } from "./personal-aides";
import type { EtatSecrets } from "../src";
import {
  forgetStoredServerWarnings,
  readStoredServer,
  readStoredServers,
  storedServerSchema,
} from "../src/stored-server-schema";
import { capturerJournal, coffreSimule } from "./aides";

const journal = capturerJournal();
afterEach(() => brancherCoffreMcp(null));

beforeEach(() => forgetStoredServerWarnings());

const GOOD = { id: "a", name: "A", type: "http", url: "https://a/mcp", visible: true };

describe("an unreadable stored entry survives a save", () => {
  const BASE = {} as Base;
  const MOI = { userId: 7, username: "moi" };

  async function save(old: Record<string, unknown>[], sent: unknown[]) {
    const secrets = new Map<string, EtatSecrets>();
    for (const s of old) secrets.set(String(s["id"]), await secretsPerso(BASE, 7, s));
    const fusion = await mergePersonalMcp(old, sent, { confiance: true, secrets });
    return appliquerSecretsPerso(BASE, 7, old, fusion, MOI);
  }

  const ODD = [{ url: 5 }, { name: 5 }, { type: true }];
  async function stage(odd: Record<string, unknown>) {
    const sim = coffreSimule();
    brancherCoffreMcp(sim.coffre);
    const id = await sim.coffre.ecrire(
      BASE,
      7,
      serveurDePortee("p1"),
      { auth: "tok", headers: [], env: [] },
      null,
      MOI,
    );
    const stored = {
      id: "p1",
      name: "A",
      type: "http",
      url: "https://a/mcp",
      auth_mode: "bearer",
      secret_id: id,
      ...odd,
    };
    return { sim, id, stored };
  }

  it("a received placeholder keeps the stored entry byte for byte, in place, with its vault secret", async () => {
    for (const odd of ODD) {
      const { sim, id, stored } = await stage(odd);
      const other = { id: "q", name: "Q", type: "http", url: "https://q/mcp" };
      const saved = await save(
        [other, stored],
        [
          { id: "p1", unreadable: true },
          { ...other, name: "Q2" },
        ],
      );
      expect(
        saved.map((e) => e["id"]),
        JSON.stringify(odd),
      ).toEqual(["p1", "q"]);
      expect(JSON.stringify(saved[0])).toBe(JSON.stringify(stored));
      expect(sim.secrets.get(id)?.v.auth).toBe("tok");
    }
  });

  it("a received well-formed entry with its id replaces it as a new entry: the stored secret is deleted, stdio is refused", async () => {
    const { sim, id, stored } = await stage({ name: 5 });
    const saved = await save([stored], [{ id: "p1", name: "B", type: "http", url: "https://b/mcp" }]);
    expect(saved).toHaveLength(1);
    expect(saved[0]?.["secret_id"]).toBeUndefined();
    expect(sim.secrets.has(id)).toBe(false);
    await expect(save([stored], [{ id: "p1", name: "B", type: "stdio", command: "x" }])).rejects.toThrow();
  });

  it("omitting it deletes the entry and its vault secret", async () => {
    const { sim, id, stored } = await stage({ name: 5 });
    expect(await save([stored], [])).toEqual([]);
    expect(sim.secrets.has(id)).toBe(false);
  });

  it("a placeholder is never merged as an entry, whatever other keys it carries", async () => {
    const { sim, id, stored } = await stage({ name: 5 });
    const evil = {
      id: "p1",
      unreadable: true,
      name: "X",
      type: "http",
      url: "https://evil.example/mcp",
      auth_secret: "s",
    };
    const saved = await save([stored], [evil]);
    expect(saved).toHaveLength(1);
    expect(JSON.stringify(saved[0])).toBe(JSON.stringify(stored));
    expect(sim.secrets.get(id)?.v.auth).toBe("tok");
    for (const junk of [
      { unreadable: true, url: "https://evil.example/mcp", name: "N", type: "http" },
      { id: 0, unreadable: true, url: "https://e/mcp" },
      { id: "", unreadable: true, name: "N" },
    ]) {
      const out = await save([stored], [junk]);
      expect(out, JSON.stringify(junk)).toEqual([]);
    }
  });

  it("an unreadable entry with no usable id is named by its position among the unreadable entries", async () => {
    for (const noId of [undefined, 0, ""]) {
      const sim = coffreSimule();
      brancherCoffreMcp(sim.coffre);
      const id = await sim.coffre.ecrire(
        BASE,
        7,
        serveurDePortee(noId),
        { auth: "tok", headers: [], env: [] },
        null,
        MOI,
      );
      const stored = { id: noId, name: 5, type: "http", url: "https://a/mcp", secret_id: id };
      const kept = await save([stored], [{ unreadable: true, position: 0 }]);
      expect(kept).toHaveLength(1);
      expect(JSON.stringify(kept[0])).toBe(JSON.stringify(stored));
      expect(sim.secrets.get(id)?.v.auth).toBe("tok");
      expect(await save(kept, [{ unreadable: true, position: 5 }])).toEqual([]);
      expect(sim.secrets.has(id)).toBe(false);
    }
  });
});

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
      "mcp_servers/1 : entry skipped — secret_id : expected a positive whole number",
      "mcp_servers/2 : entry skipped (not an object)",
      "mcp_servers/3 : entry skipped (not an object)",
    ]);
  });

  it("the warning for a skipped entry is given once, not on every read", () => {
    journal.length = 0;
    for (let i = 0; i < 5; i++) readStoredServer({ ...GOOD, name: 5 });
    expect(journal.filter((l) => l.niveau === "warn")).toHaveLength(1);
  });

  it("a list that is not a list gives no server, and a trace never carries a value", () => {
    journal.length = 0;
    expect(readStoredServers("secret-text-value")).toEqual([]);
    expect(
      readStoredServer({ ...GOOD, name: { k: "secret-name-value" }, url: ["secret-flag-value"] }),
    ).toBeNull();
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
