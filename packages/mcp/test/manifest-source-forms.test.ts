// SPDX-License-Identifier: MIT
/** packages/mcp/test/manifest-source-forms.test.ts — how the manifest file, its hosts and placement, the allowed origins and the deprecated server registry are read, form by form. */
import { DOSSIER_TEST } from "./environnement";

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import type { Reglages } from "@elpis/config";

import {
  allowedOrigins,
  localServers,
  originAllowed,
  oublierManifeste,
  reglerEnvironnementManifeste,
  reload,
  validateRaw,
} from "../src";
import { capturerJournal } from "./aides";

type Dict = Record<string, unknown>;

const journal = capturerJournal();

/** Row builder: keeps each row on its own line. */
const r = <T extends unknown[]>(...row: T): T => row;

const OK_SERVER = {
  "elpis-fs": { url: "http://127.0.0.1:8765/mcp/fs", "x-elpis": { role: "toolhost", families: ["fs"] } },
};
const HOST_GROUPS = new Set(["hosts", "host token", "host url", "placement"]);
const NO_TOOLHOST_WARNING = "aucune entrée role=toolhost";

function makeRoot(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), "elpis-char-mcp-"));
  mkdirSync(path.join(root, "docs", "schemas"), { recursive: true });
  for (const [rel, content] of Object.entries(files)) {
    const p = path.join(root, rel);
    mkdirSync(path.dirname(p), { recursive: true });
    writeFileSync(p, content, "utf-8");
  }
  return root;
}

interface Loaded {
  version: number;
  servers: string[];
  hosts: Dict;
  placement: Dict;
  host: Dict;
  hostBaseUrl: string;
  hostToken: string;
  warnings: string[];
  errors: string[];
}

/** Writes `text` as the manifest, loads it, and returns the loaded view (or the raised error). */
function loadManifest(text: string): Loaded | { thrown: string } {
  const root = makeRoot({ "mcp.json": text });
  process.env["APP_MCP_MANIFEST"] = path.join(root, "mcp.json");
  const restore = reglerEnvironnementManifeste({ racine: root, python: "/py", node: "/node" });
  oublierManifeste();
  try {
    const m = reload();
    const scrub = (w: string): string => w.replaceAll(root, "<ROOT>");
    return JSON.parse(
      JSON.stringify({
        version: m.version,
        servers: [...m.servers.keys()],
        hosts: Object.fromEntries([...m.sandbox_hosts]),
        placement: m.placement,
        host: m.host(),
        hostBaseUrl: m.hostBaseUrl(),
        hostToken: m.hostToken(),
        warnings: m.warnings.map(scrub),
        errors: m.errors.map(scrub),
      }),
    ) as Loaded;
  } catch (e) {
    return { thrown: e instanceof Error ? `${e.name}: ${e.message}` : String(e) };
  } finally {
    restore();
    delete process.env["APP_MCP_MANIFEST"];
    oublierManifeste();
    rmSync(root, { recursive: true, force: true });
  }
}

function project(group: string, out: Loaded | { thrown: string }): unknown {
  if ("thrown" in out) return out;
  const warnings = out.warnings.filter((w) => !w.startsWith(NO_TOOLHOST_WARNING));
  if (group === "version") return out.version;
  if (group === "servers key")
    return out.errors.length > 0 ? { servers: out.servers, errors: out.errors } : out.servers;
  if (group === "server names") return out.servers;
  if (group === "server entries") return { servers: out.servers, warnings };
  if (group === "hosts") return { hosts: out.hosts, host: out.host };
  if (group === "host token") return out.hostToken;
  if (group === "host url") return out.hostBaseUrl;
  return { host: out.host, hostBaseUrl: out.hostBaseUrl, hostToken: out.hostToken, placement: out.placement };
}

const PROBES = [
  "null",
  "http://a.test",
  "HTTP://A.TEST/",
  "http://a.test/",
  "http://a.test/path",
  "https://a.test",
  "http://b.test",
  "http://c.test",
  "http://e.test",
  "http://f.test",
  "http://g.test",
  "http://x.test",
  "http://a.test:8080",
  "http://a.test:80x",
  "http://a.test:",
  "http://a.test:٨٠",
  "http://a.test:８０",
  "a.test",
  "http://" + "a".repeat(2100),
];

const DEFAULT_LOCAL_TOOLS = {
  builtin: true,
  transport: "streamable-http",
  host: "127.0.0.1",
  port: 8765,
  mount: "/mcp",
  name: "local-tools",
};

export const FILE_ROWS = [
  r("version", "integer 2", { version: 2, mcpServers: {} }, 2),
  r("version", "text number", { version: "3", mcpServers: {} }, 3),
  r("version", "zero", { version: 0, mcpServers: {} }, 1),
  r("version", "negative", { version: -2, mcpServers: {} }, -2),
  r("version", "float", { version: 2.5, mcpServers: {} }, 2),
  r("version", "null", { version: null, mcpServers: {} }, 1),
  r("version", "word", { version: "x", mcpServers: {} }, 1),
  r("version", "true", { version: true, mcpServers: {} }, 1),
  r("version", "absent", { mcpServers: {} }, 1),
  r("servers key", "both keys", { mcpServers: { a: { url: "u" } }, servers: { b: { url: "u" } } }, ["a"]),
  r("servers key", "servers only", { servers: { b: { url: "u" } } }, ["b"]),
  r(
    "servers key",
    "mcpServers empty and servers filled",
    { mcpServers: {}, servers: { b: { url: "u" } } },
    [],
  ),
  r(
    "servers key",
    "neither",
    { version: 1 },
    { servers: [], errors: ["clé racine absente : mcpServers (ou servers)"] },
  ),
  r(
    "servers key",
    "mcpServers a list",
    { mcpServers: [{ url: "u" }] },
    { servers: [], errors: ["mcpServers doit être un objet nom → serveur"] },
  ),
  r(
    "servers key",
    "mcpServers text",
    { mcpServers: "x" },
    { servers: [], errors: ["mcpServers doit être un objet nom → serveur"] },
  ),
  r(
    "servers key",
    "mcpServers null",
    { mcpServers: null, servers: { b: { url: "u" } } },
    { servers: [], errors: ["mcpServers doit être un objet nom → serveur"] },
  ),
  r(
    "server names",
    "padded, empty, blank, odd, long",
    {
      mcpServers: {
        " a ": { url: "u" },
        "": { url: "u" },
        "   ": { url: "u" },
        "has space": { url: "u" },
        "-lead": { url: "u" },
        xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx: { url: "u" },
        ok_name: { url: "u" },
      },
    },
    [
      "a",
      "has space",
      "-lead",
      "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
      "ok_name",
    ],
  ),
  r(
    "server names",
    "two keys trimming to one name",
    { mcpServers: { a: { url: "u1" }, " a ": { url: "u2" } } },
    ["a"],
  ),
  r(
    "server entries",
    "one unreadable among readable",
    { mcpServers: { a: "x", b: { url: "u" }, c: null, d: { type: "sse" } } },
    {
      servers: ["b"],
      warnings: [
        "a : entrée ignorée (pas un objet)",
        "c : entrée ignorée (pas un objet)",
        "d : serveur réseau sans url — ignoré",
      ],
    },
  ),
  r(
    "server entries",
    "one entry that throws takes the whole load down",
    { mcpServers: { a: { url: "u", args: 5 }, b: { url: "u" } } },
    { thrown: "TypeError: 'int' object is not iterable" },
  ),
  r(
    "hosts",
    "invalid serve block kept as written",
    { toolHosts: { main: { url: "http://h", serve: { port: 70000, transport: "ws" } } } },
    {
      hosts: { main: { url: "http://h", serve: { port: 70000, transport: "ws" } } },
      host: { url: "http://h", serve: { port: 70000, transport: "ws" } },
    },
  ),
  r(
    "hosts",
    "sandboxHosts plain",
    { sandboxHosts: { main: { url: "http://h:1", token: "t1" } } },
    { hosts: { main: { url: "http://h:1", token: "t1" } }, host: { url: "http://h:1", token: "t1" } },
  ),
  r(
    "hosts",
    "toolHosts plain",
    { toolHosts: { main: { url: "http://h:1", token: "t1" } } },
    { hosts: { main: { url: "http://h:1", token: "t1" } }, host: { url: "http://h:1", token: "t1" } },
  ),
  r(
    "hosts",
    "both sections merge by key",
    {
      sandboxHosts: { main: { url: "http://a:1", token: "ta", relay: true }, only_s: { url: "http://s" } },
      toolHosts: { main: { url: "http://b:2" }, only_t: { url: "http://t" } },
    },
    {
      hosts: {
        main: { url: "http://b:2", token: "ta", relay: true },
        only_s: { url: "http://s" },
        only_t: { url: "http://t" },
      },
      host: { url: "http://b:2", token: "ta", relay: true },
    },
  ),
  r(
    "hosts",
    "unreadable host skipped",
    { toolHosts: { a: "x", b: { url: "http://b" }, c: null, d: [1] } },
    { hosts: { b: { url: "http://b" } }, host: { url: "http://b" } },
  ),
  r("hosts", "section is a list", { toolHosts: [{ url: "http://h" }] }, { hosts: {}, host: {} }),
  r("hosts", "section is text", { sandboxHosts: "x" }, { hosts: {}, host: {} }),
  r(
    "hosts",
    "extra keys kept",
    {
      toolHosts: {
        main: { url: "http://h", note: "n", relay: "yes", families: "git", serve: { port: 1, extra: 2 } },
      },
    },
    {
      hosts: {
        main: { url: "http://h", note: "n", relay: "yes", families: "git", serve: { port: 1, extra: 2 } },
      },
      host: { url: "http://h", note: "n", relay: "yes", families: "git", serve: { port: 1, extra: 2 } },
    },
  ),
  r(
    "hosts",
    "own __proto__ key in a host",
    { mcpServers: {}, toolHosts: { main: { url: "http://h", ["__proto__"]: { token: "x" } } } },
    {
      hosts: { main: { url: "http://h", ["__proto__"]: { token: "x" } } },
      host: { url: "http://h", ["__proto__"]: { token: "x" } },
    },
  ),
  r("host token", "text", { toolHosts: { main: { url: "http://h", token: "tok" } } }, "tok"),
  r(
    "host token",
    "bearer prefixed",
    { toolHosts: { main: { url: "http://h", token: "Bearer tok" } } },
    "tok",
  ),
  r(
    "host token",
    "bearer prefixed lower case padded",
    { toolHosts: { main: { url: "http://h", token: "  bearer   tok " } } },
    "tok",
  ),
  r("host token", "integer", { toolHosts: { main: { url: "http://h", token: 12345 } } }, "12345"),
  r("host token", "true", { toolHosts: { main: { url: "http://h", token: true } } }, "True"),
  r("host token", "list", { toolHosts: { main: { url: "http://h", token: ["a"] } } }, "['a']"),
  r("host token", "null", { toolHosts: { main: { url: "http://h", token: null } } }, ""),
  r(
    "host token",
    "absent falls back to a toolhost Authorization header",
    {
      mcpServers: {
        t: {
          url: "http://th:1/mcp",
          headers: { Authorization: "Bearer from-entry" },
          "x-elpis": { role: "toolhost", families: ["fs"] },
        },
      },
      toolHosts: { main: { url: "http://h" } },
    },
    "from-entry",
  ),
  r("host url", "text with mount", { toolHosts: { main: { url: "http://h:1/mcp/git/" } } }, "http://h:1"),
  r("host url", "integer", { toolHosts: { main: { url: 5 } } }, "5"),
  r(
    "host url",
    "empty falls back to a toolhost entry",
    { toolHosts: { main: { url: "" } } },
    "http://127.0.0.1:8765",
  ),
  r("host url", "list", { toolHosts: { main: { url: ["http://h"] } } }, "['http://h']"),
  r(
    "placement",
    "host by name",
    { toolHosts: { a: { url: "http://a" }, b: { url: "http://b" } }, placement: { host: "b" } },
    { host: { url: "http://b" }, hostBaseUrl: "http://b", hostToken: "", placement: { host: "b" } },
  ),
  r(
    "placement",
    "named host absent falls to main",
    { toolHosts: { a: { url: "http://a" }, main: { url: "http://m" } }, placement: { host: "zzz" } },
    { host: { url: "http://m" }, hostBaseUrl: "http://m", hostToken: "", placement: { host: "zzz" } },
  ),
  r(
    "placement",
    "no main falls to the first declared",
    { toolHosts: { a: { url: "http://a" }, b: { url: "http://b" } } },
    { host: { url: "http://a" }, hostBaseUrl: "http://a", hostToken: "", placement: {} },
  ),
  r(
    "placement",
    "named host is unreadable",
    { toolHosts: { a: { url: "http://a" }, b: "x" }, placement: { host: "b" } },
    { host: { url: "http://a" }, hostBaseUrl: "http://a", hostToken: "", placement: { host: "b" } },
  ),
  r(
    "placement",
    "main is unreadable",
    { toolHosts: { main: 5, a: { url: "http://a" } } },
    { host: { url: "http://a" }, hostBaseUrl: "http://a", hostToken: "", placement: {} },
  ),
  r(
    "placement",
    "host integer",
    { toolHosts: { a: { url: "http://a" } }, placement: { host: 5 } },
    { host: { url: "http://a" }, hostBaseUrl: "http://a", hostToken: "", placement: { host: 5 } },
  ),
  r(
    "placement",
    "host true",
    { toolHosts: { a: { url: "http://a" } }, placement: { host: true } },
    { host: { url: "http://a" }, hostBaseUrl: "http://a", hostToken: "", placement: { host: true } },
  ),
  r(
    "placement",
    "strategy and extra keys kept",
    { placement: { strategy: "by_user", host: "m", extra: [1] } },
    {
      host: {},
      hostBaseUrl: "http://127.0.0.1:8765",
      hostToken: "",
      placement: { strategy: "by_user", host: "m", extra: [1] },
    },
  ),
  r(
    "placement",
    "list",
    { placement: ["host"] },
    { host: {}, hostBaseUrl: "http://127.0.0.1:8765", hostToken: "", placement: {} },
  ),
  r(
    "placement",
    "text",
    { placement: "main" },
    { host: {}, hostBaseUrl: "http://127.0.0.1:8765", hostToken: "", placement: {} },
  ),
  r(
    "placement",
    "null",
    { placement: null },
    { host: {}, hostBaseUrl: "http://127.0.0.1:8765", hostToken: "", placement: {} },
  ),
];

export const ORIGIN_ROWS = [
  r(
    "mcp text list",
    { mcp: "http://a.test, http://b.test ,", cors: null, env: null },
    {
      allowed: ["http://a.test", "http://b.test"],
      ok: ["http://a.test", "HTTP://A.TEST/", "http://a.test/", "http://b.test"],
    },
  ),
  r(
    "mcp list",
    { mcp: ["http://a.test", " http://B.test/ "], cors: null, env: null },
    {
      allowed: ["http://a.test", "http://b.test"],
      ok: ["http://a.test", "HTTP://A.TEST/", "http://a.test/", "http://b.test"],
    },
  ),
  r(
    "mcp list non-text items",
    { mcp: ["http://a.test", 5, null, true, ["http://x.test"], { a: 1 }], cors: null, env: null },
    {
      allowed: ["5", "['http://x.test']", "http://a.test", "none", "true", "{'a': 1}"],
      ok: ["http://a.test", "HTTP://A.TEST/", "http://a.test/"],
    },
  ),
  r("mcp object", { mcp: { "http://a.test": true }, cors: null, env: null }, { allowed: [], ok: [] }),
  r("mcp integer", { mcp: 5, cors: null, env: null }, { allowed: [], ok: [] }),
  r("mcp true", { mcp: true, cors: null, env: null }, { allowed: [], ok: [] }),
  r("mcp null", { mcp: null, cors: null, env: null }, { allowed: [], ok: [] }),
  r("mcp empty text", { mcp: "", cors: null, env: null }, { allowed: [], ok: [] }),
  r(
    "cors text list",
    { mcp: null, cors: "http://a.test,http://c.test", env: null },
    {
      allowed: ["http://a.test", "http://c.test"],
      ok: ["http://a.test", "HTTP://A.TEST/", "http://a.test/", "http://c.test"],
    },
  ),
  r(
    "cors list",
    { mcp: null, cors: ["http://c.test"], env: null },
    { allowed: ["http://c.test"], ok: ["http://c.test"] },
  ),
  r("cors object", { mcp: null, cors: { a: 1 }, env: null }, { allowed: [], ok: [] }),
  r("cors integer", { mcp: null, cors: 7, env: null }, { allowed: [], ok: [] }),
  r(
    "env text list",
    { mcp: null, cors: null, env: "http://e.test; http://f.test, http://g.test" },
    { allowed: ["http://e.test; http://f.test", "http://g.test"], ok: ["http://g.test"] },
  ),
  r(
    "all three",
    { mcp: ["http://a.test"], cors: ["http://c.test"], env: "http://e.test" },
    {
      allowed: ["http://a.test", "http://c.test", "http://e.test"],
      ok: ["http://a.test", "HTTP://A.TEST/", "http://a.test/", "http://c.test", "http://e.test"],
    },
  ),
  r(
    "port wildcard",
    { mcp: ["http://a.test:*"], cors: null, env: null },
    { allowed: ["http://a.test:*"], ok: ["http://a.test:8080", "http://a.test:٨٠", "http://a.test:８０"] },
  ),
  r(
    "null and empty entries removed",
    { mcp: ["null", "NULL", "", "  "], cors: null, env: null },
    { allowed: [], ok: [] },
  ),
  r(
    "bare wildcard and scheme wildcard",
    { mcp: ["*", "http://*", "*://a.test"], cors: null, env: null },
    { allowed: ["*", "*://a.test", "http://*"], ok: [] },
  ),
];

export const REGISTRY_ROWS = [
  r("null", null, { local: { "local-tools": "default" }, synthesized: [], warnings: [] }),
  r("empty object", {}, { local: { "local-tools": "default" }, synthesized: [], warnings: [] }),
  r("text", "x", { local: { "local-tools": "default" }, synthesized: [], warnings: [] }),
  r("list", [{ url: "u" }], { local: { "local-tools": "default" }, synthesized: [], warnings: [] }),
  r(
    "entry with url",
    { a: { transport: "http", url: "http://a/mcp" } },
    {
      local: {
        "local-tools": "default",
        a: { transport: "streamable-http", url: "http://a/mcp", name: "a", builtin: false },
      },
      synthesized: [{ name: "a", type: "http", url: "http://a/mcp", command: "" }],
      warnings: ["deprecated"],
    },
  ),
  r(
    "entry with type instead of transport",
    { a: { type: "sse", url: "http://a/sse" } },
    {
      local: { "local-tools": "default" },
      synthesized: [{ name: "a", type: "sse", url: "http://a/sse", command: "" }],
      warnings: ["deprecated"],
    },
  ),
  r(
    "transport wins over type",
    { a: { transport: "sse", type: "http", url: "http://a" } },
    {
      local: {
        "local-tools": "default",
        a: { transport: "sse", type: "http", url: "http://a", name: "a", builtin: false },
      },
      synthesized: [{ name: "a", type: "sse", url: "http://a", command: "" }],
      warnings: ["deprecated"],
    },
  ),
  r(
    "no transport nor type",
    { a: { url: "http://a" } },
    {
      local: { "local-tools": "default" },
      synthesized: [{ name: "a", type: "http", url: "http://a", command: "" }],
      warnings: ["deprecated"],
    },
  ),
  r(
    "entry with command",
    { a: { transport: "stdio", command: "py" } },
    {
      local: {
        "local-tools": "default",
        a: { transport: "stdio", command: "py", name: "a", builtin: false },
      },
      synthesized: [{ name: "a", type: "stdio", url: "", command: "py" }],
      warnings: ["deprecated"],
    },
  ),
  r(
    "entry padded name",
    { " a ": { url: "http://a" } },
    {
      local: { "local-tools": "default" },
      synthesized: [{ name: "a", type: "http", url: "http://a", command: "" }],
      warnings: ["deprecated"],
    },
  ),
  r(
    "empty name",
    { "": { url: "http://a" }, "  ": { url: "http://b" } },
    { local: { "local-tools": "default" }, synthesized: [], warnings: [] },
  ),
  r(
    "entry not an object",
    { a: "x", b: 5, c: null, d: [1] },
    { local: { "local-tools": "default" }, synthesized: [], warnings: ["deprecated"] },
  ),
  r(
    "builtin flag keeps a network entry without url",
    { a: { transport: "sse", builtin: true } },
    {
      local: { "local-tools": "default", a: { transport: "sse", builtin: true, name: "a" } },
      synthesized: [],
      warnings: ["deprecated", "a : serveur réseau sans url — ignoré"],
    },
  ),
  r(
    "extra keys and secrets kept",
    { a: { transport: "sse", url: "http://a", headers: { Authorization: "Bearer s" }, env: { K: 1 } } },
    {
      local: {
        "local-tools": "default",
        a: {
          transport: "sse",
          url: "http://a",
          headers: { Authorization: "Bearer s" },
          env: { K: 1 },
          name: "a",
          builtin: false,
        },
      },
      synthesized: [
        {
          name: "a",
          type: "sse",
          url: "http://a",
          command: "",
          env: { K: "1" },
          headers: { Authorization: "Bearer s" },
        },
      ],
      warnings: ["deprecated"],
    },
  ),
  r(
    "local-tools override only",
    { "local-tools": { transport: "sse", port: 9000 } },
    {
      local: {
        "local-tools": {
          builtin: true,
          transport: "sse",
          host: "127.0.0.1",
          port: 9000,
          mount: "/sse",
          name: "local-tools",
        },
      },
      synthesized: [],
      warnings: [],
    },
  ),
  r(
    "local-tools with extra key",
    { "local-tools": { extra: "kept", transport: "sse", port: 9000, host: "h" } },
    {
      local: {
        "local-tools": {
          builtin: true,
          extra: "kept",
          transport: "sse",
          host: "h",
          port: 9000,
          mount: "/sse",
          name: "local-tools",
        },
      },
      synthesized: [],
      warnings: [],
    },
  ),
  r(
    "local-tools plus another",
    { "local-tools": { port: 9001 }, a: { url: "http://a" } },
    {
      local: {
        "local-tools": {
          builtin: true,
          transport: "streamable-http",
          host: "127.0.0.1",
          port: 9001,
          mount: "/mcp",
          name: "local-tools",
        },
      },
      synthesized: [{ name: "a", type: "http", url: "http://a", command: "" }],
      warnings: ["deprecated"],
    },
  ),
];

export const SCHEMA_ROWS = [
  r(
    "literal token of a wrong type",
    { mcpServers: { a: { url: "u", headers: { Authorization: 123456 } } } },
    ["mcpServers/a/headers/Authorization : 123456 is not of type 'string'"],
  ),
  r("literal token list in args", { mcpServers: { a: { url: "u", args: ["s3cret-value", 5] } } }, [
    "mcpServers/a/args/1 : 5 is not of type 'string'",
  ]),
  r("enabled as text", { mcpServers: { a: { url: "u", enabled: "false" } } }, [
    "mcpServers/a/enabled : 'false' is not of type 'boolean'",
  ]),
  r("host token integer", { mcpServers: {}, toolHosts: { main: { token: 998877 } } }, [
    "toolHosts/main/token : 998877 is not of type 'string'",
  ]),
  r("unknown type", { mcpServers: { a: { url: "u", type: "magic" } } }, [
    "mcpServers/a/type : 'magic' is not one of ['http', 'streamable-http', 'sse', 'stdio', 'inprocess', 'remote', 'local']",
  ]),
  r("bad server name", { mcpServers: { "bad name": { url: "u" } } }, [
    "mcpServers : 'bad name' does not match '^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$'",
  ]),
  r("stale x-elpis key", { mcpServers: { a: { url: "u", "x-elpis": { stale: 1 } } } }, [
    "mcpServers/a/x-elpis : Additional properties are not allowed ('stale' was unexpected)",
  ]),
];

describe("manifest file: version, server keys, names, hosts, placement", () => {
  for (const [group, label, patch, expected] of FILE_ROWS)
    it(`${group}: ${label}`, () => {
      const manifest = HOST_GROUPS.has(group) ? { mcpServers: OK_SERVER, ...(patch as Dict) } : patch;
      expect(project(group, loadManifest(JSON.stringify(manifest)))).toEqual(expected);
    });

  it("a secret substituted into an entry never reaches the warnings, the errors or the log", () => {
    process.env["CHAR_SECRET"] = "s3cr3t-value-9f2";
    const text = JSON.stringify({
      mcpServers: {
        ok: { url: "http://h/mcp", headers: { Authorization: "Bearer ${env:CHAR_SECRET}" } },
        bad: { url: "http://h/mcp", enabled: "${env:CHAR_SECRET}", headers: { A: "${env:CHAR_MISSING}" } },
      },
      toolHosts: { main: { url: "http://h", token: "${env:CHAR_SECRET}" } },
    });
    journal.length = 0;
    try {
      const out = loadManifest(text);
      expect("thrown" in out).toBe(false);
      expect(JSON.stringify([(out as Loaded).warnings, (out as Loaded).errors])).not.toContain(
        "s3cr3t-value-9f2",
      );
      expect(journal.map((l) => l.message).join("\n")).not.toContain("s3cr3t-value-9f2");
    } finally {
      delete process.env["CHAR_SECRET"];
    }
  });

  it("an unreadable file reference warns with its path, never its content", () => {
    const text = JSON.stringify({ mcpServers: { a: { url: "u", headers: { A: "${file:missing.txt}" } } } });
    const out = loadManifest(text);
    expect(out).toMatchObject({ servers: ["a"] });
    expect((out as Loaded).warnings).toContain("fichier illisible : missing.txt");
  });
});

describe("allowed origins", () => {
  afterEach(() => {
    delete process.env["LOCAL_MCP_ALLOWED_ORIGINS"];
    writeFileSync(path.join(DOSSIER_TEST, "config.json"), "{}");
    invalidateConfigCache();
  });

  it("an absent or blank Origin passes, whatever is configured", () => {
    for (const o of [null, undefined, "", "   "]) expect(originAllowed(o)).toBe(true);
  });

  it("allowed set and verdicts per configured form", () => {
    for (const [label, cfg, expected] of ORIGIN_ROWS) {
      const c = cfg as { mcp: unknown; cors: unknown; env: string | null };
      writeFileSync(
        path.join(DOSSIER_TEST, "config.json"),
        JSON.stringify({ mcp: { allowed_origins: c.mcp }, app: { cors_origins: c.cors } }),
      );
      invalidateConfigCache();
      if (c.env === null) delete process.env["LOCAL_MCP_ALLOWED_ORIGINS"];
      else process.env["LOCAL_MCP_ALLOWED_ORIGINS"] = c.env;
      const ok = PROBES.filter((p) => originAllowed(p)).map((p) => (p.length > 100 ? "long" : p));
      expect({ allowed: [...allowedOrigins()].sort(), ok }, label).toEqual(expected);
    }
  });
});

describe("deprecated registry mcp.local_servers", () => {
  it("localServers() and the synthesized manifest per registry form", () => {
    for (const [label, raw, expected] of REGISTRY_ROWS) {
      const restoreConfig = surchargerConfig({
        LOCAL_MCP_SERVERS_RAW: raw as never,
        LOCAL_MCP_HOST: "127.0.0.1",
        LOCAL_MCP_PORT: 8765,
      } as Partial<Reglages>);
      const root = makeRoot({});
      process.env["APP_MCP_MANIFEST"] = path.join(root, "none.json");
      const restore = reglerEnvironnementManifeste({ racine: root, python: "/py", node: "/node" });
      oublierManifeste();
      try {
        const local = JSON.parse(JSON.stringify(localServers())) as Dict;
        if (JSON.stringify(local["local-tools"]) === JSON.stringify(DEFAULT_LOCAL_TOOLS))
          local["local-tools"] = "default";
        const m = reload();
        const synthesized = [...m.servers.values()]
          .filter((e) => e.name !== "elpis-tools")
          .map((e) => ({
            name: e.name,
            type: e.type,
            url: e.url,
            command: e.command,
            ...(Object.keys(e.env).length > 0 ? { env: e.env } : {}),
            ...(Object.keys(e.headers).length > 0 ? { headers: e.headers } : {}),
          }));
        const warnings = m.warnings
          .filter((w) => !w.startsWith("sans mcp.json"))
          .map((w) => (w.startsWith("config.json") ? "deprecated" : w));
        expect({ local, synthesized, warnings }, label).toEqual(expected);
      } finally {
        restore();
        restoreConfig();
        delete process.env["APP_MCP_MANIFEST"];
        oublierManifeste();
        rmSync(root, { recursive: true, force: true });
      }
    }
  });
});

describe("manifest schema messages", () => {
  it("validateRaw names the path and echoes the offending value", () => {
    for (const [label, raw, expected] of SCHEMA_ROWS) expect(validateRaw(raw), label).toEqual(expected);
  });
});
