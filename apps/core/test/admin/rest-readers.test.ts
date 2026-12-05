// SPDX-License-Identifier: MIT
/** apps/core/test/admin/rest-readers.test.ts — what the console reads from stored data: the saved database target, log lines, LLM call columns and the desktop machines of an account, for each stored form. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { targetAllowed } from "@elpis/bureau";
import { brancherJournal } from "@elpis/common";
import {
  getDesktopTargets,
  invalidateConfigCache,
  reloadDesktopConfigFromDisk,
  surchargerConfig,
} from "@elpis/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { definirAccesBureau } from "../../src/admin/comptes";
import { lireEvenementsRecents } from "../../src/admin/journaux";
import { saved } from "../../src/admin/routes-base";
import { installerCrochetJournal } from "../../src/journal";
import { peutEtreJson } from "../../src/admin/trafic-llm";

let dir: string;
let restore: () => void;
let n = 0;

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "elpis-rest-readers-"));
  restore = surchargerConfig({
    CONFIG_JSON_PATH: path.join(dir, "config.json"),
    DB_PATH: path.join(dir, "app.db"),
  });
});
afterAll(() => {
  restore();
  rmSync(dir, { recursive: true, force: true });
});

function store(file: unknown): void {
  writeFileSync(path.join(dir, "config.json"), JSON.stringify(file) + " ".repeat(++n));
  invalidateConfigCache();
}

/** What `fn` gives, or the name of the error it fails with. */
async function outcome(fn: () => unknown): Promise<unknown> {
  try {
    return JSON.parse(
      JSON.stringify(await fn(), (_k, v: unknown) => (typeof v === "bigint" ? Number(v) : v)),
    );
  } catch (e) {
    return e instanceof Error ? e.name : "thrown";
  }
}

/** Stored `database` section → the target the database screen shows (the password flag is left out). */
const SAVED_ROWS: [unknown, unknown][] = [
  [
    undefined,
    {
      backend: "sqlite",
      host: "127.0.0.1",
      port: null,
      name: "elpis",
      user: "elpis",
      tls: "off",
      pending: false,
    },
  ],
  [
    {},
    {
      backend: "sqlite",
      host: "127.0.0.1",
      port: null,
      name: "elpis",
      user: "elpis",
      tls: "off",
      pending: false,
    },
  ],
  [
    { backend: "postgres", host: "h", port: 5432, name: "n", user: "u", tls: "require" },
    { backend: "postgres", host: "h", port: 5432, name: "n", user: "u", tls: "require", pending: false },
  ],
  [
    { port: "5433" },
    {
      backend: "sqlite",
      host: "127.0.0.1",
      port: 5433,
      name: "elpis",
      user: "elpis",
      tls: "off",
      pending: false,
    },
  ],
  [
    { port: "x" },
    {
      backend: "sqlite",
      host: "127.0.0.1",
      port: null,
      name: "elpis",
      user: "elpis",
      tls: "off",
      pending: false,
    },
  ],
  [
    { port: 5432.7 },
    {
      backend: "sqlite",
      host: "127.0.0.1",
      port: 5432,
      name: "elpis",
      user: "elpis",
      tls: "off",
      pending: false,
    },
  ],
  [
    { port: null },
    {
      backend: "sqlite",
      host: "127.0.0.1",
      port: null,
      name: "elpis",
      user: "elpis",
      tls: "off",
      pending: false,
    },
  ],
  [
    { port: true },
    {
      backend: "sqlite",
      host: "127.0.0.1",
      port: null,
      name: "elpis",
      user: "elpis",
      tls: "off",
      pending: false,
    },
  ],
  [
    { tls: true },
    {
      backend: "sqlite",
      host: "127.0.0.1",
      port: null,
      name: "elpis",
      user: "elpis",
      tls: "require",
      pending: false,
    },
  ],
  [
    { tls: 5 },
    {
      backend: "sqlite",
      host: "127.0.0.1",
      port: null,
      name: "elpis",
      user: "elpis",
      tls: "require",
      pending: false,
    },
  ],
  [
    { backend: "" },
    {
      backend: "sqlite",
      host: "127.0.0.1",
      port: null,
      name: "elpis",
      user: "elpis",
      tls: "off",
      pending: false,
    },
  ],
  [
    { backend: 5 },
    {
      backend: "sqlite",
      host: "127.0.0.1",
      port: null,
      name: "elpis",
      user: "elpis",
      tls: "off",
      pending: false,
    },
  ],
  [
    { host: ["a"] },
    {
      backend: "sqlite",
      host: "127.0.0.1",
      port: null,
      name: "elpis",
      user: "elpis",
      tls: "off",
      pending: false,
    },
  ],
  [
    { name: null },
    {
      backend: "sqlite",
      host: "127.0.0.1",
      port: null,
      name: "elpis",
      user: "elpis",
      tls: "off",
      pending: false,
    },
  ],
  [
    "x",
    {
      backend: "sqlite",
      host: "127.0.0.1",
      port: null,
      name: "elpis",
      user: "elpis",
      tls: "off",
      pending: false,
    },
  ],
  [
    null,
    {
      backend: "sqlite",
      host: "127.0.0.1",
      port: null,
      name: "elpis",
      user: "elpis",
      tls: "off",
      pending: false,
    },
  ],
  [
    [],
    {
      backend: "sqlite",
      host: "127.0.0.1",
      port: null,
      name: "elpis",
      user: "elpis",
      tls: "off",
      pending: false,
    },
  ],
  [
    { pending: { backend: "postgres", host: "p" } },
    { backend: "postgres", host: "p", port: null, name: "elpis", user: "elpis", tls: "off", pending: true },
  ],
  [
    { pending: { backend: "mysql", host: "p" } },
    {
      backend: "sqlite",
      host: "127.0.0.1",
      port: null,
      name: "elpis",
      user: "elpis",
      tls: "off",
      pending: false,
    },
  ],
  [
    { pending: { backend: " MySQL ", host: "p" } },
    {
      backend: "sqlite",
      host: "127.0.0.1",
      port: null,
      name: "elpis",
      user: "elpis",
      tls: "off",
      pending: false,
    },
  ],
  [
    { pending: {} },
    {
      backend: "sqlite",
      host: "127.0.0.1",
      port: null,
      name: "elpis",
      user: "elpis",
      tls: "off",
      pending: false,
    },
  ],
  [
    { pending: "x" },
    {
      backend: "sqlite",
      host: "127.0.0.1",
      port: null,
      name: "elpis",
      user: "elpis",
      tls: "off",
      pending: false,
    },
  ],
  [
    { pending: null },
    {
      backend: "sqlite",
      host: "127.0.0.1",
      port: null,
      name: "elpis",
      user: "elpis",
      tls: "off",
      pending: false,
    },
  ],
  [
    { pending: [] },
    {
      backend: "sqlite",
      host: "127.0.0.1",
      port: null,
      name: "elpis",
      user: "elpis",
      tls: "off",
      pending: false,
    },
  ],
  [
    { pending: { backend: 5 } },
    {
      backend: "sqlite",
      host: "127.0.0.1",
      port: null,
      name: "elpis",
      user: "elpis",
      tls: "off",
      pending: true,
    },
  ],
  [
    { pending: { port: "x" } },
    {
      backend: "sqlite",
      host: "127.0.0.1",
      port: null,
      name: "elpis",
      user: "elpis",
      tls: "off",
      pending: true,
    },
  ],
  [
    { pending: { port: "6000", tls: "verify" } },
    {
      backend: "sqlite",
      host: "127.0.0.1",
      port: 6000,
      name: "elpis",
      user: "elpis",
      tls: "verify",
      pending: true,
    },
  ],
];

/** Log line → what each filter does with it: kept, dropped, or the name of the error the listing fails with. */
const LOG_ROWS: [unknown, Record<string, string>][] = [
  [
    { service: "core", level: "INFO", category: "x", ts: 5 },
    { none: "kept", services: "kept", levels: "kept", categories: "kept", since: "dropped" },
  ],
  [
    { service: "Core", level: "warn", category: "x", ts: 6.5 },
    { none: "kept", services: "kept", levels: "dropped", categories: "kept", since: "kept" },
  ],
  [
    { service: 5, level: "INFO", ts: 7 },
    { none: "kept", services: "dropped", levels: "kept", categories: "dropped", since: "kept" },
  ],
  [
    { level: "INFO" },
    { none: "kept", services: "dropped", levels: "kept", categories: "dropped", since: "dropped" },
  ],
  [
    { service: "core", level: null, ts: 8 },
    { none: "kept", services: "kept", levels: "dropped", categories: "dropped", since: "kept" },
  ],
  [
    { service: "core", ts: "9" },
    { none: "kept", services: "kept", levels: "dropped", categories: "dropped", since: "dropped" },
  ],
  [
    { service: "core", ts: null },
    { none: "kept", services: "kept", levels: "dropped", categories: "dropped", since: "dropped" },
  ],
  [
    { service: "core", ts: true },
    { none: "kept", services: "kept", levels: "dropped", categories: "dropped", since: "dropped" },
  ],
  [
    'RAW:{"service":"core","ts":12345678901234567890}',
    { none: "kept", services: "kept", levels: "dropped", categories: "dropped", since: "kept" },
  ],
  [
    'RAW:{"service":"core","ts":2.0}',
    { none: "kept", services: "kept", levels: "dropped", categories: "dropped", since: "dropped" },
  ],
  [[], { none: "kept", services: "dropped", levels: "dropped", categories: "dropped", since: "dropped" }],
  ["x", { none: "kept", services: "dropped", levels: "dropped", categories: "dropped", since: "dropped" }],
  [5, { none: "kept", services: "dropped", levels: "dropped", categories: "dropped", since: "dropped" }],
  [null, { none: "kept", services: "dropped", levels: "dropped", categories: "dropped", since: "dropped" }],
];

/** Column text → what the LLM call screen shows. */
const JSON_ROWS: [unknown, unknown][] = [
  [null, null],
  ["", null],
  ["{}", {}],
  ["[1]", [1]],
  ["x", "x"],
  ["nul", "nul"],
  [5, null],
  [[], null],
  [{}, null],
  ["1e999", Infinity],
];

/** Desktop machine as stored → [names the change reports, the machine as written back] when `zed` is added to machine "a"; the machine is read as the desktop reader reads it (access trimmed and lowercased, null or blank "all", any other form "list"; name and users trimmed of white space). */
const DESKTOP_ROWS: [unknown, unknown][] = [
  [
    { name: "a", access: "list", allowed_users: ["bob"] },
    { changed: ["a"], written: { name: "a", access: "list", allowed_users: ["bob", "zed"] } },
  ],
  [
    { name: "a", access: "list", allowed_users: ["bob", " ", 5, null, "carol"] },
    // The users are rewritten (blanks left out); an item that is not text names nobody for the reader and is kept as stored, after them (warned), instead of spelled as Python text.
    {
      changed: ["a"],
      written: { name: "a", access: "list", allowed_users: ["bob", "carol", "zed", 5, null] },
    },
  ],
  [
    { name: "a", access: "list", allowed_users: [" bob ", "Bob"] },
    { changed: ["a"], written: { name: "a", access: "list", allowed_users: ["Bob", "bob", "zed"] } },
  ],
  [
    { name: "a", access: "list", allowed_users: " " },
    { changed: ["a"], written: { name: "a", access: "list", allowed_users: ["zed"] } },
  ],
  [
    { name: "a", access: "list" },
    { changed: ["a"], written: { name: "a", access: "list", allowed_users: ["zed"] } },
  ],
  [
    { name: "a", access: "list", allowed_users: null },
    { changed: ["a"], written: { name: "a", access: "list", allowed_users: ["zed"] } },
  ],
  [
    { name: "a", access: "list", allowed_users: "bob" },
    // Retired: a text standing for the list is left as stored (warned) instead of split into its letters.
    { changed: [], written: { name: "a", access: "list", allowed_users: "bob" } },
  ],
  [
    { name: "a", access: "LIST", allowed_users: [] },
    { changed: ["a"], written: { name: "a", access: "LIST", allowed_users: ["zed"] } },
  ],
  [
    { name: "a", access: "all", allowed_users: [] },
    { changed: [], written: { name: "a", access: "all", allowed_users: [] } },
  ],
  [
    { name: "a", access: 5, allowed_users: [] },
    { changed: ["a"], written: { name: "a", access: 5, allowed_users: ["zed"] } },
  ],
  [
    { name: "a", access: null, allowed_users: [] },
    { changed: [], written: { name: "a", access: null, allowed_users: [] } },
  ],
  [
    { name: "a", access: "", allowed_users: [] },
    { changed: [], written: { name: "a", access: "", allowed_users: [] } },
  ],
  [
    { name: "a", access: "x", allowed_users: [] },
    { changed: ["a"], written: { name: "a", access: "x", allowed_users: ["zed"] } },
  ],
  [
    { name: 5, access: "list", allowed_users: [] },
    { changed: [], written: { name: 5, access: "list", allowed_users: [] } },
  ],
  [
    { access: "list", allowed_users: [] },
    { changed: [], written: { access: "list", allowed_users: [] } },
  ],
  [
    { name: "a ", access: "list", allowed_users: [] },
    { changed: ["a "], written: { name: "a ", access: "list", allowed_users: ["zed"] } },
  ],
  ["x", { changed: [], written: "x" }],
  [null, { changed: [], written: null }],
];

const DESKTOP_SHAPES: [unknown, unknown][] = [
  // Retired: a desktop section that is not an object has no machines (nothing to change) instead of an AttributeError.
  ["x", []],
  [null, []],
  [[], []],
  [{ targets: null }, []],
  [{ targets: "x" }, []],
  [{ targets: {} }, []],
  // One machine written alone is a list of one for the reader.
  [{ targets: { name: "a", access: "list" } }, ["a"]],
];

const FILTERS: [string, Record<string, unknown>][] = [
  ["none", { limit: 10, sinceTs: null }],
  ["services", { limit: 10, sinceTs: null, services: ["core"] }],
  ["levels", { limit: 10, sinceTs: null, levels: ["info"] }],
  ["categories", { limit: 10, sinceTs: null, categories: ["x"] }],
  ["since", { limit: 10, sinceTs: 6 }],
];

describe("database screen: the saved target", () => {
  it("each stored form of the database section", async () => {
    const shown: unknown[] = [];
    for (const [form] of SAVED_ROWS) {
      store(form === undefined ? {} : { database: form });
      const r = await outcome(() => saved({}));
      shown.push(
        typeof r === "string"
          ? r
          : Object.fromEntries(Object.entries(r as object).filter(([k]) => k !== "password_present")),
      );
    }
    expect(shown).toEqual(SAVED_ROWS.map(([, e]) => e));
  });
});

describe("log listing", () => {
  it("each line shape under each filter", async () => {
    const shown: unknown[] = [];
    for (const [i, [line]] of LOG_ROWS.entries()) {
      const file = path.join(dir, `app-${i}.log.jsonl`);
      writeFileSync(
        file,
        typeof line === "string" && line.startsWith("RAW:")
          ? line.slice(4) + "\n"
          : JSON.stringify(line) + "\n",
      );
      const row: Record<string, string> = {};
      for (const [name, f] of FILTERS) {
        const r = await outcome(() => lireEvenementsRecents(file, f as never));
        row[name] = typeof r === "string" ? r : (r as unknown[]).length === 1 ? "kept" : "dropped";
      }
      shown.push(row);
    }
    expect(shown).toEqual(LOG_ROWS.map(([, e]) => e));
  });
});

describe("LLM call columns", () => {
  it("a JSON column", () => {
    const shown = JSON_ROWS.map(([form]) => {
      try {
        const v = peutEtreJson(form);
        return typeof v === "object" && v !== null && "valeur" in v ? v.valeur : (v ?? null);
      } catch (e) {
        return e instanceof Error ? e.name : "thrown";
      }
    });
    expect(shown).toEqual(JSON_ROWS.map(([, e]) => e));
  });
});

describe("desktop machines of an account", () => {
  it("each stored form of a machine", async () => {
    const shown: unknown[] = [];
    for (const [form] of DESKTOP_ROWS) {
      store({ desktop: { targets: [form], keep: { k: [1, 2.5] } }, other: 1 });
      const changed = await outcome(() => definirAccesBureau("zed", new Set(["a"])));
      const file = JSON.parse(readFileSync(path.join(dir, "config.json"), "utf-8")) as {
        desktop: { targets: unknown[] };
      };
      shown.push({ changed, written: file.desktop.targets[0] });
    }
    expect(shown).toEqual(DESKTOP_ROWS.map(([, e]) => e));
  });

  it("a user removed from the machines is removed whatever else the list holds; the items that do not read stay, warned with the machine's name", async () => {
    const lines: string[] = [];
    installerCrochetJournal((_level, message) => void lines.push(message));
    try {
      store({
        desktop: {
          targets: [
            { name: "pc", agent_url: "http://x", access: "list", allowed_users: ["bob", null] },
            {
              name: "srv",
              agent_url: "http://y",
              access: "list",
              allowed_users: [{ u: "bob" }, "bob", "eve"],
            },
          ],
        },
      });
      expect(await outcome(() => definirAccesBureau("bob", new Set()))).toEqual(["pc", "srv"]);
    } finally {
      installerCrochetJournal(null);
    }
    const file = JSON.parse(readFileSync(path.join(dir, "config.json"), "utf-8")) as {
      desktop: { targets: { allowed_users: unknown }[] };
    };
    expect(file.desktop.targets.map((t) => t.allowed_users)).toEqual([[null], ["eve", { u: "bob" }]]);
    const warned = lines.filter((l) => l.includes("allowed_users")).join("\n");
    expect(warned).toContain('"pc"');
    expect(warned).toContain('"srv"');
    expect(warned).not.toContain("bob");
  });

  it("a removal follows the desktop reader: every entry it reads as the user goes from every machine it reads as a list", async () => {
    const machine = (name: string, access: unknown, users: unknown[]): unknown => ({
      name,
      agent_url: "http://x",
      access,
      allowed_users: users,
    });
    store({
      desktop: {
        targets: [
          machine("m0", "list", [" bob "]),
          machine("m1", "LIST", ["bob", "eve"]),
          machine("m2", " List ", ["bob\t", "Bob"]),
          machine("m3", 5, ["bob", 7]),
          machine("m4", "x", ["\u00a0bob\u2003"]),
          machine("m5", "ALL", ["bob"]),
          machine("m6", null, ["bob"]),
          machine("m7", " ", ["bob"]),
        ],
      },
    });
    const read = (): unknown[] => {
      reloadDesktopConfigFromDisk(true);
      return getDesktopTargets(false).map((t) => [t.name, t.access, t.allowed_users]);
    };
    // The reader: access trimmed and lowercased, null or blank "all", any other form "list"; users trimmed of white space, case kept, an item that is not text left out.
    expect(read()).toEqual([
      ["m0", "list", ["bob"]],
      ["m1", "list", ["bob", "eve"]],
      ["m2", "list", ["Bob", "bob"]],
      ["m3", "list", ["bob"]],
      ["m4", "list", ["bob"]],
      ["m5", "all", ["bob"]],
      ["m6", "all", ["bob"]],
      ["m7", "all", ["bob"]],
    ]);
    const lines: string[] = [];
    installerCrochetJournal((_level, message) => void lines.push(message));
    try {
      expect(await outcome(() => definirAccesBureau("bob", new Set()))).toEqual([
        "m0",
        "m1",
        "m2",
        "m3",
        "m4",
      ]);
    } finally {
      installerCrochetJournal(null);
    }
    expect(read()).toEqual([
      ["m0", "list", []],
      ["m1", "list", ["eve"]],
      ["m2", "list", ["Bob"]],
      ["m3", "list", []],
      ["m4", "list", []],
      ["m5", "all", ["bob"]],
      ["m6", "all", ["bob"]],
      ["m7", "all", ["bob"]],
    ]);
    const targets = getDesktopTargets(false);
    for (const t of targets) expect(await targetAllowed(t, "bob", false), t.name).toBe(t.access === "all");
    // The access check matches a name exactly: "Bob" is another account and keeps its entry.
    expect(await targetAllowed(targets[2], "Bob", false)).toBe(true);
    const file = JSON.parse(readFileSync(path.join(dir, "config.json"), "utf-8")) as {
      desktop: { targets: { allowed_users: unknown }[] };
    };
    expect(file.desktop.targets[3]?.allowed_users).toEqual([7]);
    const warned = lines.filter((l) => l.includes("allowed_users")).join("\n");
    expect(warned).toContain('"m3"');
    expect(warned).not.toContain("7");
  });

  it("each shape of the desktop section", async () => {
    const shown: unknown[] = [];
    for (const [form] of DESKTOP_SHAPES) {
      store({ desktop: form });
      shown.push(await outcome(() => definirAccesBureau("zed", new Set(["a"]))));
    }
    expect(shown).toEqual(DESKTOP_SHAPES.map(([, e]) => e));
  });
});

describe("saved database target: the pending target is not reported as the live setting", () => {
  it("an unreadable pending port leaves no warning under database.port", () => {
    const warnings: string[] = [];
    brancherJournal(() => ({
      debug: () => undefined,
      info: () => undefined,
      warn: (...a: unknown[]) => void warnings.push(a.join(" ")),
      error: () => undefined,
    }));
    try {
      store({ database: { pending: { port: "x", host: "p", backend: "postgres" } } });
      expect(saved({})["pending"]).toBe(true);
      expect(warnings.filter((w) => w.includes("database.port"))).toEqual([]);
    } finally {
      brancherJournal(null);
    }
  });
});
