// SPDX-License-Identifier: MIT
/** packages/mcp/test/shared-row-and-keys.test.ts — a stored shared-server row as both database engines return it, and the pool keys of real configurations. */
import { describe, expect, it } from "vitest";

import type { Base } from "@elpis/db";

import {
  brancherCoffreMcp,
  brancherGardeUrl,
  listShared,
  resolveConfig,
  resolveForAgents,
  secretsPartage,
} from "../src";
import { personalToConfig } from "./personal-aides";
import { authFingerprint, makeKey } from "../src/pool";
import { oublierVerdictsUrl, updateShared } from "../src/serveurs";
import { readSharedRow } from "../src/shared-server-row-schema";
import { forgetStoredServerWarnings } from "../src/stored-server-schema";
import { capturerJournal, coffreSimule } from "./aides";

const row = (over: Record<string, unknown>): Record<string, unknown> => ({
  id: 3,
  name: "Docs",
  type: "http",
  url: "https://docs.example/mcp",
  command: "",
  auth_mode: "bearer",
  auth_user: "",
  auth_enc: "",
  enabled: 1,
  created_at: 1.5,
  updated_at: 2.5,
  ...over,
});

describe("readSharedRow", () => {
  const FORMS: [string, Record<string, unknown>, { id: number; enabled: boolean } | null][] = [
    ["SQLite row", row({}), { id: 3, enabled: true }],
    ["PostgreSQL ids as text", row({ id: "3", enabled: "1" }), { id: 3, enabled: true }],
    ["big integers", row({ id: 3n, enabled: 0n }), { id: 3, enabled: false }],
    ["disabled", row({ enabled: 0 }), { id: 3, enabled: false }],
    ["nulls in text columns", row({ name: null, auth_enc: null }), { id: 3, enabled: true }],
    ["column of a database not migrated", { id: 3, name: "x", type: "sse" }, { id: 3, enabled: false }],
    ["id as a fraction", row({ id: 3.5 }), null],
    ["id as non-digit text", row({ id: "3x" }), null],
    ["id absent", row({ id: undefined }), null],
    ["enabled as a list", row({ enabled: [1] }), null],
    ["name as a number", row({ name: 5 }), null],
  ];
  it.each(FORMS)("%s", (_label, raw, expected) => {
    forgetStoredServerWarnings();
    const r = readSharedRow(raw);
    if (expected === null) expect(r).toBeNull();
    else expect(r).toMatchObject(expected);
  });

  it("an unreadable row is traced by its id, never by a value", () => {
    forgetStoredServerWarnings();
    const log = capturerJournal();
    expect(readSharedRow(row({ id: 7, name: ["secret-looking"] }))).toBeNull();
    const lines = log.filter((l) => l.niveau === "warn").map((l) => l.message);
    expect(lines.some((l) => l.includes("mcp_shared_servers/7") && !l.includes("secret-looking"))).toBe(true);
  });
});

describe("pool keys of real configurations", () => {
  const http = { type: "http", url: "https://a.example/mcp", headers: { "X-A": "1", "X-B": "2" } };
  it("the same server twice shares its entry", () => {
    expect(makeKey({ ...http })).toBe(makeKey({ ...http, headers: { ...http.headers } }));
  });
  it("the same URL with different secrets does not", () => {
    expect(makeKey(http)).not.toBe(makeKey({ ...http, headers: { "X-A": "1", "X-B": "other" } }));
    expect(makeKey(http)).not.toBe(makeKey({ type: "http", url: http.url }));
    expect(authFingerprint({ basic_auth: { username: "u", token: "p" } })).not.toBe(
      authFingerprint({ basic_auth: { username: "u", token: "q" } }),
    );
  });
  it("a different header order shares its entry", () => {
    expect(makeKey(http)).toBe(makeKey({ ...http, headers: { "X-B": "2", "X-A": "1" } }));
  });
  it("another address or a trusted config gets its own entry", () => {
    expect(makeKey(http)).not.toBe(makeKey({ ...http, url: "https://b.example/mcp" }));
  });
  it("stdio servers: the order of the filtered categories does not matter, the command does", () => {
    const s = { type: "stdio", command: "npx srv", name: "n", filter_categories: ["b", "a"] };
    expect(makeKey(s)).toBe(makeKey({ ...s, filter_categories: ["a", "b"] }));
    expect(makeKey(s)).not.toBe(makeKey({ ...s, command: "npx other" }));
  });
});

describe("updateShared on a row that cannot be read", () => {
  it("keeps the row and its vault secret", async () => {
    const sim = coffreSimule();
    brancherCoffreMcp(sim.coffre);
    try {
      const secretId = await sim.coffre.ecrire(
        {} as Base,
        null,
        "shared:3",
        { auth: "t", headers: [], env: [] },
        null,
        {
          userId: null,
          username: null,
        },
      );
      const unreadable = row({ id: 3, enabled: [1], secret_id: secretId });
      const sql: string[] = [];
      const base = {
        ecriture: async (fn: (x: unknown) => Promise<boolean>) =>
          fn({
            get: async () => unreadable,
            run: async (q: string) => {
              sql.push(q);
              return { changes: 1 };
            },
          }),
      } as unknown as Base;
      await updateShared(base, 3, { name: "renamed" }, { userId: null, username: null });
      expect(sim.secrets.has(secretId)).toBe(true);
      expect(sql.join(" ")).not.toMatch(/secret_id|auth_enc|headers_enc|env_enc/u);
    } finally {
      brancherCoffreMcp(null);
    }
  });
});

describe("shared library rows: what is offered and with which secret", () => {
  it("a row whose enabled flag is text or a boolean is not read, so never offered as enabled", async () => {
    forgetStoredServerWarnings();
    const rows = [
      row({ id: 1, enabled: "false" }),
      row({ id: 2, enabled: "yes" }),
      row({ id: 3, enabled: true }),
      row({ id: 4 }),
    ];
    const base = { all: async () => rows } as unknown as Base;
    const listed = await listShared(base);
    expect(listed.map((s) => s["id"])).toEqual(["shared:4"]);
  });

  it("a shared server is never given the secret of a personal server of the same name", async () => {
    const sim = coffreSimule();
    brancherCoffreMcp(sim.coffre);
    try {
      const personal = await sim.coffre.ecrire(
        {} as Base,
        1,
        "shared:3",
        { auth: "personal", headers: [], env: [] },
        null,
        {
          userId: 1,
          username: null,
        },
      );
      const state = await secretsPartage({} as Base, row({ id: 3, secret_id: personal }));
      expect(state.erreur).toBe("missing");
      expect(state.valeur.auth).toBe("");
    } finally {
      brancherCoffreMcp(null);
    }
  });
});

describe("the URL guard on an address it cannot read", () => {
  it("refuses that entry with a reason; the other entries of the account keep working", async () => {
    brancherGardeUrl(async (url) => {
      if (url.includes(":70000")) throw new RangeError("Port out of range: 70000");
      return null;
    });
    try {
      oublierVerdictsUrl();
      const bad = { id: "bad", name: "Bad", type: "http", url: "https://x.example:70000/mcp" };
      const good = { id: "good", name: "Good", type: "http", url: "https://y.example/mcp" };
      expect(await personalToConfig(bad)).toEqual({});
      const configs = await resolveForAgents(
        {} as Base,
        { mcp_servers: [bad, good] },
        { proprietaire: null },
      );
      expect(configs.map((c) => c.id)).toEqual(["good"]);
    } finally {
      brancherGardeUrl(null);
    }
  });
});

describe("a shared server resolved for a chat never takes the personal secret of the same name", () => {
  it("resolveConfig ignores the server (its secret reads as missing) instead of connecting it with that secret", async () => {
    const sim = coffreSimule();
    brancherCoffreMcp(sim.coffre);
    try {
      const personal = await sim.coffre.ecrire(
        {} as Base,
        1,
        "shared:3",
        { auth: "personal", headers: [], env: [] },
        null,
        {
          userId: 1,
          username: null,
        },
      );
      const base = {
        get: async () => row({ id: 3, auth_mode: "bearer", secret_id: personal }),
      } as unknown as Base;
      expect(await resolveConfig(base, 3)).toBeNull();
    } finally {
      brancherCoffreMcp(null);
    }
  });
});
