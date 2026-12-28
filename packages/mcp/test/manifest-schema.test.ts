// SPDX-License-Identifier: MIT
/** packages/mcp/test/manifest-schema.test.ts — the manifest schemas: published JSON Schema, item reader, host resolution, origins and the proofs that a reader never throws. */
import "./environnement";

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { invalidateConfigCache } from "@elpis/config";

import { declaredHosts, forgetManifest, originAllowed, allowedOrigins, readEntry, reload } from "../src";
import {
  ENTRY_TOLERATED,
  HOST_TOLERATED,
  PLACEMENT_TOLERATED,
  hostSchema,
  manifestJsonSchema,
  placementSchema,
  readItem,
  serverEntrySchema,
} from "../src/manifest-schema";
import { capturerJournal, instanceIn } from "./aides";
import { DOSSIER_TEST } from "./environnement";

type Dict = Record<string, unknown>;

const journal = capturerJournal();

function loadText(text: string): ReturnType<typeof reload> {
  const root = mkdtempSync(path.join(tmpdir(), "elpis-schema-mcp-"));
  mkdirSync(root, { recursive: true });
  writeFileSync(path.join(root, "mcp.json"), text);
  process.env["APP_MCP_MANIFEST"] = path.join(root, "mcp.json");
  const restore = instanceIn(root, "/py", "/node");
  forgetManifest();
  try {
    return reload();
  } finally {
    restore();
    delete process.env["APP_MCP_MANIFEST"];
    forgetManifest();
    rmSync(root, { recursive: true, force: true });
  }
}

const load = (manifest: unknown): ReturnType<typeof reload> => loadText(JSON.stringify(manifest));

describe("published JSON Schema", () => {
  it("docs/schemas/mcp.schema.json is the one generated from the schemas", () => {
    const published = JSON.parse(
      readFileSync(new URL("../../../docs/schemas/mcp.schema.json", import.meta.url), "utf-8"),
    );
    expect(published).toEqual(manifestJsonSchema());
    expect(published["$id"]).toBe("https://elpis.local/schemas/mcp.schema.json");
  });

  it("the manifest shipped as the example loads without a single skipped item", () => {
    const text = readFileSync(new URL("../../../mcp.example.json", import.meta.url), "utf-8");
    const m = loadText(text);
    expect(m.errors).toEqual([]);
    expect(m.warnings.filter((w) => /skipped|ignored/.test(w))).toEqual([]);
  });
});

describe("what the file may hold: refused items, tolerated problems", () => {
  const CASES: [string, unknown, { errors: string[]; warnings: string[]; servers: string[] }][] = [
    [
      "wrong url type and truthy text for enabled refuse the entry",
      { mcpServers: { ok: { type: "magic", url: 5, headers: { A: 1 }, args: ["a", 2], enabled: "oui" } } },
      {
        errors: [],
        warnings: [
          "ok: entry skipped — ok/url: Invalid input: expected string, received number; ok/enabled: Invalid input: expected boolean, received string",
        ],
        servers: [],
      },
    ],
    [
      "unknown role, unknown keys and an unusual name load with warnings",
      {
        mcpServers: {
          "nom invalide !": { url: "u" },
          x: { url: "u", "x-elpis": { role: "boss", extra: 1, zzz: 2 } },
        },
      },
      {
        errors: [],
        warnings: [
          "mcpServers/nom invalide !: name outside the published pattern",
          'x/x-elpis/role: ignored (Invalid option: expected one of "toolhost"|"app"|"external")',
          "x/x-elpis: unknown key ignored (extra, zzz)",
        ],
        servers: ["nom invalide !", "x"],
      },
    ],
    [
      "an unreadable fallback is left out whole",
      { mcpServers: { x: { url: "u", "x-elpis": { fallback: { command: "c", args: [true] } } } } },
      { errors: [], warnings: ["x/x-elpis/fallback: ignored (Invalid input)"], servers: ["x"] },
    ],
    [
      "serve problems drop the leaf",
      {
        toolHosts: { m: { serve: { port: 70000, transports: ["http", "ws"] } } },
        mcpServers: { x: { url: "u" } },
      },
      {
        errors: [],
        warnings: [
          "toolHosts/m/serve/port: ignored (Too big: expected number to be <=65535)",
          'toolHosts/m/serve/transports/1: ignored (Invalid option: expected one of "http"|"streamable-http"|"sse")',
        ],
        servers: ["x"],
      },
    ],
    [
      "a bad placement strategy is dropped with a warning; a whole number written as text is read as that number",
      { version: "1", mcpServers: { x: { url: "u" } }, placement: { strategy: "random" } },
      {
        errors: [],
        warnings: [
          'placement/strategy: ignored (Invalid option: expected one of "single"|"by_user"|"by_family")',
          "version: whole number written as text, read as a number",
        ],
        servers: ["x"],
      },
    ],
    [
      "a root key that is not an object",
      { mcpServers: [] },
      { errors: ["mcpServers must be an object name → server"], warnings: [], servers: [] },
    ],
    [
      "both root keys",
      { mcpServers: {}, servers: {} },
      {
        errors: ["(root): mcpServers and servers are both present, servers is ignored"],
        warnings: [],
        servers: [],
      },
    ],
  ];
  for (const [label, manifest, expected] of CASES)
    it(label, () => {
      const m = load(manifest);
      expect({
        errors: m.errors,
        warnings: m.warnings.filter((w) => !w.startsWith("no role=toolhost entry")),
        servers: [...m.servers.keys()],
      }).toEqual(expected);
    });

  it("a trace names the key and never the value", () => {
    const secret = "tok-98765-secret";
    const m = load({
      mcpServers: {
        a: {
          url: "http://h",
          headers: { Authorization: `Bearer ${secret}` },
          enabled: secret,
          args: [secret, true],
        },
      },
      toolHosts: { main: { url: "http://h", token: [secret] } },
    });
    expect(JSON.stringify([m.errors, m.warnings])).not.toContain(secret);
    expect(journal.map((l) => l.message).join("\n")).not.toContain(secret);
  });
});

describe("what was declared counts, readable or not", () => {
  const TH = (families: string[]): Dict => ({
    url: "http://h/mcp",
    "x-elpis": { role: "toolhost", families },
  });

  it("a refused toolhost does not make the remaining one the single toolhost", () => {
    const m = load({
      mcpServers: {
        good: { url: "http://h/mcp", "x-elpis": { role: "toolhost" } },
        bad: { ...TH(["fs"]), enabled: "no" },
      },
    });
    expect(m.servers.get("good")?.families).toEqual([]);
    expect(m.declaresToolhost()).toBe(true);
  });

  it("entries declared and none readable: nothing is served, with a trace", () => {
    const m = load({ mcpServers: { bad: { ...TH(["fs"]), enabled: "no" } } });
    expect(m.toolhostFamilies()).toEqual([]);
    expect(m.families()).toEqual([]);
    expect(m.warnings).toContain("toolhost entries are declared but none can be read: no family is served");
  });

  it("nothing declared at all keeps the default of every family", () => {
    expect(load({ mcpServers: {} }).families().length).toBeGreaterThan(0);
  });
});

describe("tables written as pair lists", () => {
  it("headers, env and fallback env read as tables, an empty list as no entries", () => {
    const warnings: string[] = [];
    const e = readEntry(
      "n",
      {
        url: "http://h",
        headers: [{ name: "A", value: "1" }],
        env: [],
        "x-elpis": { fallback: { command: "c", env: [{ name: "K", value: 2 }] } },
      },
      warnings,
    ).entry;
    expect(e?.headers).toEqual({ A: "1" });
    expect(e?.env).toEqual({});
    expect(e?.fallback?.env).toEqual({ K: "2" });
  });

  it("an env variable named like a tolerated key is kept", () => {
    expect(readEntry("n", { command: "c", env: { type: "x", serve: "y" } }, []).entry?.env).toEqual({
      type: "x",
      serve: "y",
    });
  });
});

describe("command line words", () => {
  const entry = (extra: Dict): ReturnType<typeof readEntry>["entry"] =>
    readEntry("n", { command: "c", ...extra }, []).entry;

  it("text and whole numbers are kept as text", () => {
    expect(entry({ args: ["--port", 8080, "x y", ""] })?.args).toEqual(["--port", "8080", "x y", ""]);
    expect(entry({ env: { A: 1, B: null, C: "t" } })?.env).toEqual({ A: "1", C: "t" });
  });

  it("a decimal number is read as its text, with a warning", () => {
    const warnings: string[] = [];
    expect(
      readEntry("n", { command: "c", args: ["--ratio", 0.5], env: { A: 1.25 } }, warnings).entry,
    ).toMatchObject({
      args: ["--ratio", "0.5"],
      env: { A: "1.25" },
    });
    expect(warnings).toEqual([
      "n/args/1: decimal number read as its text",
      "n/env/A: decimal number read as its text",
    ]);
  });

  it("no Python spelling reaches a command line", () => {
    for (const bad of [true, false, Number.NaN, Infinity, null, { a: 1 }, ["a"]]) {
      const warnings: string[] = [];
      expect(readEntry("n", { command: "c", args: ["a", bad] }, warnings).entry, String(bad)).toBeNull();
      expect(warnings[0]).toContain("n/args/1");
    }
    expect(entry({ args: "abc" })).toBeNull();
    expect(entry({ args: 5 })).toBeNull();
  });
});

describe("hosts: resolution and tombstones", () => {
  const SERVERS = {
    "elpis-fs": { url: "http://127.0.0.1:8765/mcp/fs", "x-elpis": { role: "toolhost", families: ["fs"] } },
  };

  it("a host that cannot be read stops the resolution instead of handing over to another host", () => {
    const m = load({
      mcpServers: SERVERS,
      toolHosts: {
        main: { url: "http://main", token: 123 },
        other: { url: "http://other", token: "t-other" },
      },
    });
    expect(m.host()).toEqual({});
    expect(m.hostBaseUrl()).toBe("");
    expect(m.hostToken()).toBe("");
    expect(m.sandbox_hosts.get("other")).toEqual({ url: "http://other", token: "t-other" });
  });

  it("a placement block that cannot be read chooses no host implicitly", () => {
    const m = load({ mcpServers: SERVERS, toolHosts: { a: { url: "http://a" } }, placement: { host: true } });
    expect(m.host()).toEqual({});
    expect(m.sandbox_hosts.get("a")).toEqual({ url: "http://a" });
  });

  it("a host or a placement that is not an object leaves a tombstone like an unreadable one", () => {
    const m = load({
      mcpServers: SERVERS,
      toolHosts: { main: "text", other: { url: "http://other", token: "t" } },
    });
    expect(m.host()).toEqual({});
    expect(m.hostToken()).toBe("");
    const p = load({ mcpServers: SERVERS, toolHosts: { a: { url: "http://a" } }, placement: ["a"] });
    expect(p.host()).toEqual({});
    expect(p.sandbox_hosts.get("a")).toEqual({ url: "http://a" });
  });

  it("a whole-number placement host is read as its digits", () => {
    const m = load({
      mcpServers: SERVERS,
      toolHosts: { "5": { url: "http://five" }, a: { url: "http://a" } },
      placement: { host: 5 },
    });
    expect(m.host()).toEqual({ url: "http://five" });
    expect(m.warnings).toContain("placement/host: whole number read as its digits");
  });

  it("serve transports are read in lower case and under their known spelling", () => {
    const m = load({
      mcpServers: SERVERS,
      toolHosts: { a: { url: "http://a", serve: { transports: ["HTTP", "streamable_http", "SSE"] } } },
    });
    expect(m.sandbox_hosts.get("a")?.serve?.transports).toEqual(["http", "streamable-http", "sse"]);
  });

  it("a placement that names a host not declared gives no host and no token, never another's", () => {
    const toolHosts = { a: { url: "http://a", token: "ta" }, main: { url: "http://m", token: "tm" } };
    const m = load({ mcpServers: SERVERS, toolHosts, placement: { host: "zzz" } });
    expect([m.host(), m.hostBaseUrl(), m.mcpBaseUrl(), m.hostToken()]).toEqual([{}, "", "", ""]);
    expect(m.sandbox_hosts.get("a")).toEqual(toolHosts.a);
    const spaced = load({ mcpServers: SERVERS, toolHosts, placement: { host: " a " } });
    expect(spaced.host()).toEqual(toolHosts.a);
    const own = { " a ": { url: "http://own" }, ...toolHosts };
    expect(load({ mcpServers: SERVERS, toolHosts: own, placement: { host: " a " } }).host()).toEqual(
      own[" a "],
    );
    expect(m.warnings).toContain(
      'placement/host: "zzz" is not declared in toolHosts or sandboxHosts, no other host takes its place',
    );
  });

  it("without a named host, main then the first declared; without any host section, the toolhost entry", () => {
    const [a, main] = [{ url: "http://a" }, { url: "http://m" }];
    for (const placement of [undefined, { strategy: "single" }, { host: "" }]) {
      expect(load({ mcpServers: SERVERS, toolHosts: { a, main }, placement }).host()).toEqual(main);
      expect(load({ mcpServers: SERVERS, toolHosts: { a }, placement }).host()).toEqual(a);
    }
    const m = load({ mcpServers: SERVERS, placement: { host: "main" } });
    expect(m.chooseHost()).toBeNull();
    expect(m.warnings.filter((w) => w.startsWith("placement"))).toEqual([]);
  });

  it("the typed accessor hands over hosts, tombstones, placement and order", () => {
    const root = mkdtempSync(path.join(tmpdir(), "elpis-schema-mcp-"));
    writeFileSync(
      path.join(root, "mcp.json"),
      JSON.stringify({
        mcpServers: SERVERS,
        toolHosts: { a: { url: "http://a" }, b: { token: 5 } },
        placement: { host: "a" },
      }),
    );
    process.env["APP_MCP_MANIFEST"] = path.join(root, "mcp.json");
    forgetManifest();
    try {
      const d = declaredHosts();
      expect([...d.hosts.keys()]).toEqual(["a"]);
      expect([...d.unreadable]).toEqual(["b"]);
      expect(d.order).toEqual(["a", "b"]);
      expect(d.placement).toEqual({ host: "a" });
      expect(d.placementBlocked).toBe(false);
    } finally {
      delete process.env["APP_MCP_MANIFEST"];
      forgetManifest();
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("allowed origins", () => {
  afterEach(() => {
    delete process.env["LOCAL_MCP_ALLOWED_ORIGINS"];
    writeFileSync(path.join(DOSSIER_TEST, "config.json"), "{}");
    invalidateConfigCache();
  });
  const configure = (mcp: unknown, cors: unknown): void => {
    writeFileSync(
      path.join(DOSSIER_TEST, "config.json"),
      JSON.stringify({ mcp: { allowed_origins: mcp }, app: { cors_origins: cors } }),
    );
    invalidateConfigCache();
  };

  it("an unreadable value allows no origin; the other key still counts", () => {
    configure(["http://a.test", 5], ["http://c.test"]);
    expect([...allowedOrigins()]).toEqual(["http://c.test"]);
    configure({ "http://a.test": true }, "http://c.test, http://d.test");
    expect([...allowedOrigins()].sort()).toEqual(["http://c.test", "http://d.test"]);
    expect(originAllowed("http://a.test")).toBe(false);
  });

  it("a wildcard port accepts ASCII digits only", () => {
    configure(["http://a.test:*"], []);
    expect(originAllowed("http://a.test:8080")).toBe(true);
    expect(originAllowed("http://a.test:٨٠")).toBe(false);
    expect(originAllowed("http://a.test:80x")).toBe(false);
  });
});

// ── Proofs: arbitrary values never make a reader throw or mutate its input ──

function generator(seed: number): () => unknown {
  let state = seed >>> 0;
  const next = (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  const KEYS = [
    "url",
    "token",
    "type",
    "args",
    "env",
    "headers",
    "command",
    "enabled",
    "x-elpis",
    "role",
    "families",
    "serve",
    "fallback",
    "port",
    "__proto__",
    "constructor",
    "host",
    "relay",
    "strategy",
    "default_on",
    "identity",
  ];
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
      " ",
      "http",
      "toolhost",
      "all,-git",
      "x",
      "meta",
      70000,
    ];
    return pool[Math.floor(next() * pool.length)];
  };
  const value = (depth: number): unknown => {
    const r = next();
    if (depth <= 0 || r < 0.4) return scalar();
    if (r < 0.65) return Array.from({ length: Math.floor(next() * 4) }, () => value(depth - 1));
    const out: Record<string, unknown> = {};
    for (let i = Math.floor(next() * 5); i > 0; i--)
      Object.defineProperty(out, KEYS[Math.floor(next() * KEYS.length)] ?? "url", {
        value: value(depth - 1),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    return out;
  };
  return () => value(4);
}

describe("proofs on arbitrary values", () => {
  const schemas = [
    ["server entry", serverEntrySchema, ENTRY_TOLERATED],
    ["host", hostSchema, HOST_TOLERATED],
    ["placement", placementSchema, PLACEMENT_TOLERATED],
  ] as const;
  for (const [name, schema, tolerated] of schemas)
    it(`${name}: 10000 values give a value that satisfies the schema or a refusal, and are never mutated`, () => {
      const next = generator(name.length * 7919);
      for (let i = 0; i < 10000; i++) {
        const v = next();
        const before = structuredClone(v);
        const out = readItem(schema, v, ["n"], tolerated);
        expect(v).toEqual(before);
        if (out.ok) expect(schema.safeParse(out.value).success).toBe(true);
        else expect(out.reasons.length).toBeGreaterThan(0);
      }
    });

  it("readEntry never throws and its result keeps the declared types", () => {
    const next = generator(4242);
    for (let i = 0; i < 10000; i++) {
      const e = readEntry("n", next(), []).entry;
      if (e === null) continue;
      expect(typeof e.url).toBe("string");
      expect(e.args.every((a) => typeof a === "string")).toBe(true);
      expect(Object.values(e.headers).every((h) => typeof h === "string")).toBe(true);
    }
  });
});

describe("keys the consumers read are in the schemas", () => {
  it("host keys read by routing and the tool host", () => {
    for (const key of ["url", "token", "relay", "families", "serve"])
      expect(Object.keys(hostSchema.shape)).toContain(key);
  });
  it("entry keys the entry model is built from", () => {
    for (const key of [
      "type",
      "url",
      "headers",
      "command",
      "args",
      "env",
      "description",
      "enabled",
      "x-elpis",
    ])
      expect(Object.keys(serverEntrySchema.shape)).toContain(key);
  });
});

describe("a manifest that is readable JSON but not an object", () => {
  it("is refused with a sentence naming what it holds", () => {
    expect(() => loadText("[]")).toThrow("the manifest must hold an object, got a list");
    expect(() => loadText("null")).toThrow("the manifest must hold an object, got null");
    expect(() => loadText("5")).toThrow("the manifest must hold an object, got number");
  });
});
