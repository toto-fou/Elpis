// SPDX-License-Identifier: MIT
/** apps/core/test/admin/security-view.test.ts — what the console shows of the session, HTTPS and listen settings, and of the overview facts, for each stored form of a key. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { dependancesParDefaut } from "@elpis/auth";
import { invalidateConfigCache, overrideConfig } from "@elpis/config";
import { initDb } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import type { FastifyReply, FastifyRequest } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createAdminSecurityFamily } from "../../src/admin/routes-security";
import { faitsParDefaut } from "../../src/admin/vue";
import { journalMuet } from "../aides";

type Dict = Record<string, unknown>;

let dir: string;
let restore: () => void;
let db: BaseDeTest;
let n = 0;

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "elpis-security-view-"));
  restore = overrideConfig({ CONFIG_JSON_PATH: path.join(dir, "config.json"), DATA_DIR: dir });
  db = ouvrirBaseDeTest("sqlite");
  await initDb(db.base);
});
afterAll(async () => {
  restore();
  await db.fermer();
  rmSync(dir, { recursive: true, force: true });
});

function store(file: unknown): void {
  writeFileSync(path.join(dir, "config.json"), JSON.stringify(file) + " ".repeat(++n));
  invalidateConfigCache();
}

/** The reply of a GET route of the security family for the stored `file`; a failure gives its name. */
async function get(chemin: string, file: unknown): Promise<unknown> {
  store(file);
  const family = createAdminSecurityFamily({
    base: db.base,
    auth: dependancesParDefaut(db.base),
    journal: journalMuet,
    revoquer: async () => null,
    diffuser: async () => null,
    sonderPort: async () => true,
  });
  const route = family.routes.find((r) => r.methode === "GET" && r.chemin === chemin);
  let body = "";
  const reply = {
    headers: () => reply,
    type: () => reply,
    send: (text: string) => {
      body = text;
      return reply;
    },
  };
  const request = { headers: {}, protocol: "http", socket: { remoteAddress: "127.0.0.1" } };
  try {
    const out: unknown = await route?.traiter(
      request as unknown as FastifyRequest,
      reply as unknown as FastifyReply,
    );
    return body !== "" ? JSON.parse(body) : out;
  } catch (e) {
    return e instanceof Error ? e.name : "thrown";
  }
}

const session = async (key: string, form: unknown): Promise<unknown> => {
  const r = await get("/api/admin/security/sessions", { security: { session: { [key]: form } } });
  return typeof r === "string" ? r : (r as Dict)["session_cfg"];
};
const https = async (section: unknown, listen?: unknown): Promise<unknown> => {
  const r = await get("/api/admin/security/https", {
    security: { https: section, ...(listen === undefined ? {} : { listen }) },
  });
  if (typeof r === "string") return r;
  const o = r as Dict;
  return { enabled: o["enabled"], ports: o["ports"], urls: o["urls"], listen: o["listen"] };
};

/** Key of `security.session` → rows of [stored form, what the sessions screen shows]; a name is a failed reply. */
const SESSION_ROWS: Record<string, [unknown, unknown][]> = {
  max_age_sec: [
    [86400, 86400],
    [3600, 3600],
    ["3600", 3600],
    [3600.5, 3600],
    [null, 86400],
    ["x", 86400],
    [true, 86400],
    [0, 0],
    [-5, -5],
  ],
  idle_timeout_sec: [
    [0, 0],
    [600, 600],
    ["600", 600],
    [5.5, 5],
    [null, 0],
    ["x", 1],
    [true, 1],
  ],
  cookie_name: [
    ["c", "c"],
    ["", "mcpwebui_session"],
    [5, "mcpwebui_session"],
    [null, "mcpwebui_session"],
  ],
  same_site: [
    ["lax", "lax"],
    ["STRICT", "strict"],
    ["none", "none"],
    [" lax ", "lax"],
    [5, "strict"],
    [null, "lax"],
    ["", "lax"],
  ],
  https_only: [
    [true, true],
    [false, false],
    ["false", false],
    ["0", false],
    [1, true],
    [null, false],
    ["yes", true],
    [[], true],
  ],
  global_min_ts: [
    [0, 0],
    [1.5, 1.5],
    ["2.5", 2.5],
    [null, 0],
    ["x", 9007199254740991],
    [true, 9007199254740991],
  ],
};

const ENABLED_ROWS: [unknown, unknown][] = [
  [true, true],
  [false, false],
  ["false", true],
  ["off", true],
  ["0", true],
  ["yes", true],
  [1, true],
  [0, false],
  [null, false],
  ["x", true],
  [[], true],
  [{}, true],
];

const PORT_ROWS: [unknown, unknown][] = [
  [
    { main_port: 443 },
    {
      ports: { main: 443, admin: 8443, preview: 8444 },
      urls: { main: "http://127.0.0.1:8001/", admin: "http://127.0.0.1:8002/admin" },
    },
  ],
  [
    { main_port: "8443" },
    {
      ports: { main: 8443, admin: 8443, preview: 8444 },
      urls: { main: "http://127.0.0.1:8001/", admin: "http://127.0.0.1:8002/admin" },
    },
  ],
  [
    { main_port: 8443.5 },
    {
      ports: { main: 8443, admin: 8443, preview: 8444 },
      urls: { main: "http://127.0.0.1:8001/", admin: "http://127.0.0.1:8002/admin" },
    },
  ],
  [
    { main_port: null },
    {
      ports: { main: 443, admin: 8443, preview: 8444 },
      urls: { main: "http://127.0.0.1:8001/", admin: "http://127.0.0.1:8002/admin" },
    },
  ],
  [
    { main_port: "x" },
    {
      ports: { main: 443, admin: 8443, preview: 8444 },
      urls: { main: "http://127.0.0.1:8001/", admin: "http://127.0.0.1:8002/admin" },
    },
  ],
  [
    { main_port: true },
    {
      ports: { main: 443, admin: 8443, preview: 8444 },
      urls: { main: "http://127.0.0.1:8001/", admin: "http://127.0.0.1:8002/admin" },
    },
  ],
  [
    { admin_port: "9000" },
    {
      ports: { main: 443, admin: 9000, preview: 8444 },
      urls: { main: "http://127.0.0.1:8001/", admin: "http://127.0.0.1:8002/admin" },
    },
  ],
  [
    { main_port: "x", admin_port: 9000 },
    {
      ports: { main: 443, admin: 9000, preview: 8444 },
      urls: { main: "http://127.0.0.1:8001/", admin: "http://127.0.0.1:8002/admin" },
    },
  ],
  [
    { enabled: true, main_port: 4430, admin_port: 9000 },
    {
      ports: { main: 4430, admin: 9000, preview: 8444 },
      urls: { main: "https://127.0.0.1:4430/", admin: "https://127.0.0.1:9000/admin" },
    },
  ],
];

const LISTEN_ROWS: [unknown, unknown][] = [
  ["lan", "lan"],
  ["local", "local"],
  [" LAN ", "lan"],
  ["x", "local"],
  [null, "lan"],
  [5, "local"],
  [true, "local"],
  ["", "local"],
];

describe("sessions screen: security.session as shown", () => {
  for (const [key, rows] of Object.entries(SESSION_ROWS))
    it(key, async () => {
      const shown: unknown[] = [];
      for (const [form] of rows) shown.push(await session(key, form));
      expect(shown.map((v) => (typeof v === "string" ? v : (v as Dict)[key]))).toEqual(
        rows.map(([, e]) => e),
      );
    });
});

describe("HTTPS screen: security.https and security.listen as shown", () => {
  it("enabled", async () => {
    const shown: unknown[] = [];
    for (const [form] of ENABLED_ROWS) shown.push(((await https({ enabled: form })) as Dict)["enabled"]);
    expect(shown).toEqual(ENABLED_ROWS.map(([, e]) => e));
  });

  it("ports and the addresses built from them", async () => {
    const shown: unknown[] = [];
    for (const [form] of PORT_ROWS) {
      const r = (await https(form)) as Dict;
      shown.push({ ports: r["ports"], urls: r["urls"] });
    }
    expect(shown).toEqual(PORT_ROWS.map(([, e]) => e));
  });

  it("listen mode", async () => {
    const shown: unknown[] = [];
    for (const [form] of LISTEN_ROWS) shown.push(((await https({}, form)) as Dict)["listen"]);
    expect(shown).toEqual(LISTEN_ROWS.map(([, e]) => e));
  });
});

/** What an overview fact gives for the stored `file`: its JSON, or the name of the error it fails with. */
async function fact(name: "securite" | "sauvegarde", file: unknown): Promise<unknown> {
  store(file);
  const facts = faitsParDefaut({
    base: db.base,
    journal: journalMuet,
    maintenant: () => 1_800_000_000,
    enAttente: async () => [],
  });
  try {
    return JSON.parse(
      JSON.stringify(await facts[name](), (_key, v: unknown) =>
        typeof v === "object" && v !== null && "valeur" in v ? v.valeur : v,
      ),
    );
  } catch (e) {
    return e instanceof Error ? e.name : "thrown";
  }
}

/** Stored form → the `policy_empty` fact (or the name of the error the fact fails with). */
const POLICY_ROWS: [unknown, unknown][] = [
  [undefined, true],
  [{}, true],
  [{ min_length: 8 }, false],
  [{ min_length: "8" }, false],
  [{ min_length: null }, true],
  [{ min_length: "x" }, false],
  [{ min_length: 8.5 }, false],
  [{ min_length: 0 }, true],
  [{ require_uppercase: "false" }, true],
  [{ require_uppercase: true }, false],
  [{ require_special: 1 }, false],
  [{ require_numbers: [] }, false],
  [{ require_lowercase: "" }, false],
  [null, true],
  [[], true],
  ["x", true],
];
/** Stored `app_info` → the `instance_named` fact. */
const NAME_ROWS: [unknown, unknown][] = [
  [{ name: "A" }, true],
  [{ name: " " }, false],
  [{ name: 5 }, false],
  [{ name: null }, false],
  [{}, false],
  ["x", false],
  [null, false],
  [[], false],
  [{ name: "  B  " }, true],
];
/** Stored `backup.remote` → the backup fact. */
const REMOTE_ROWS: [unknown, unknown][] = [
  [{ enabled: true }, { at: null, remote_enabled: true, remote_failed: false, remote_error: "" }],
  [{ enabled: "false" }, { at: null, remote_enabled: false, remote_failed: false, remote_error: "" }],
  [{ enabled: 1 }, { at: null, remote_enabled: true, remote_failed: false, remote_error: "" }],
  [{ enabled: null }, { at: null, remote_enabled: false, remote_failed: false, remote_error: "" }],
  [
    { enabled: true, timeout_sec: "x" },
    { at: null, remote_enabled: true, remote_failed: false, remote_error: "" },
  ],
  [
    { enabled: true, last_send: { ok: false, error: "boom", ok_at: 5 } },
    { at: 5, remote_enabled: true, remote_failed: true, remote_error: "boom" },
  ],
  [
    { enabled: true, last_send: { ok: false, error: 5 } },
    { at: null, remote_enabled: true, remote_failed: true, remote_error: "" },
  ],
  [
    { enabled: true, last_send: { ok: false, error: ["a", "b"] } },
    { at: null, remote_enabled: true, remote_failed: true, remote_error: "" },
  ],
  [
    { enabled: true, last_send: { ok: true, ok_at: 1799000000 } },
    { at: 1799000000, remote_enabled: true, remote_failed: false, remote_error: "" },
  ],
  [
    { enabled: true, last_send: { ok_at: "1799000000" } },
    { at: null, remote_enabled: true, remote_failed: false, remote_error: "" },
  ],
  [
    { enabled: true, schedule_enabled: true, last_send: { at: "x" } },
    { at: null, remote_enabled: true, remote_failed: false, remote_error: "" },
  ],
  [
    {
      enabled: true,
      last_send: {
        ok: false,
        error:
          "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
      },
    },
    {
      at: null,
      remote_enabled: true,
      remote_failed: true,
      remote_error:
        "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
    },
  ],
  ["x", { at: null, remote_enabled: false, remote_failed: false, remote_error: "" }],
  [null, { at: null, remote_enabled: false, remote_failed: false, remote_error: "" }],
  [[], { at: null, remote_enabled: false, remote_failed: false, remote_error: "" }],
];

describe("overview facts: what each stored form gives", () => {
  it("password policy empty (an unreadable rule counts as a rule)", async () => {
    const shown: unknown[] = [];
    for (const [form] of POLICY_ROWS) {
      const r = await fact("securite", { security: { password_policy: form } });
      shown.push(typeof r === "string" ? r : (r as Dict)["policy_empty"]);
    }
    expect(shown).toEqual(POLICY_ROWS.map(([, e]) => e));
    expect(((await fact("securite", {})) as Dict)["policy_empty"]).toBe(true);
    expect(((await fact("securite", { security: null })) as Dict)["policy_empty"]).toBe(true);
  });

  it("instance named", async () => {
    const shown: unknown[] = [];
    for (const [form] of NAME_ROWS) {
      const r = await fact("securite", { app_info: form });
      shown.push(typeof r === "string" ? r : (r as Dict)["instance_named"]);
    }
    expect(shown).toEqual(NAME_ROWS.map(([, e]) => e));
  });

  it("remote backup", async () => {
    const shown: unknown[] = [];
    for (const [form] of REMOTE_ROWS) shown.push(await fact("sauvegarde", { backup: { remote: form } }));
    expect(shown).toEqual(REMOTE_ROWS.map(([, e]) => e));
    for (const file of [{}, { backup: null }, { backup: "x" }])
      expect(await fact("sauvegarde", file)).toEqual({
        at: null,
        remote_enabled: false,
        remote_failed: false,
        remote_error: "",
      });
  });
});
