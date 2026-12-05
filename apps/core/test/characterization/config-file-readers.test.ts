// SPDX-License-Identifier: MIT
/** apps/core/test/characterization/config-file-readers.test.ts — what the core's readers of config.json give for each form of their keys: saved database target, page CSP, public flags and logos, legacy image key, SSO gate, scheduling mode, per-account engine cap, audit and sign-in settings, and the "restart needed" detector. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { invalidateConfigCache, rechargerConfig, surchargerConfig } from "@elpis/config";
import { cleImagesHeritee } from "@elpis/db";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

import { saved } from "../../src/admin/routes-base";
import { creerApp } from "../../src/app";
import { lireReglagesJournal } from "../../src/audit-log/reglages";
import { EmpreinteDemarrage, SOURCE_REDEMARRAGE } from "../../src/events";
import { connexionSecurisee } from "../../src/identity/fournisseurs";
import { lireReglagesAuth } from "../../src/identity/reglages";
import { LLAMA_CAPABILITIES, resolveSchedulingMode } from "../../src/llm/capacites";
import { plafondRequetesParCompte } from "../../src/llm/part-compte";
import { modeCspConfigure } from "../../src/web/pages";
import { journalMuet } from "../aides";

const root = mkdtempSync(join(tmpdir(), "elpis-config-readers-"));
const file = join(root, "config.json");
let restore: () => void = () => undefined;

beforeEach(() => {
  writeFileSync(file, "{}");
  restore = surchargerConfig({ CONFIG_JSON_PATH: file, DB_PATH: join(root, "db", "app.db") });
  invalidateConfigCache();
});

afterEach(() => {
  restore();
  invalidateConfigCache();
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

/** `read()` for config.json holding each of `contents` in turn. */
function readEach<T>(contents: readonly unknown[], read: () => T): T[] {
  return contents.map((c) => {
    writeFileSync(file, JSON.stringify(c));
    invalidateConfigCache();
    return read();
  });
}

const ACTIVE = {
  backend: "sqlite",
  host: "127.0.0.1",
  port: null,
  name: "elpis",
  user: "elpis",
  tls: "off",
  pending: false,
  password_present: false,
};

describe("console › database: the target saved without a switch (`database.pending`)", () => {
  /** `database.pending` → what the page shows. */
  const ROWS: [unknown, unknown][] = [
    [undefined, ACTIVE],
    [{}, ACTIVE],
    [null, ACTIVE],
    ["x", ACTIVE],
    [[], ACTIVE],
    [{ backend: "mysql", host: "old" }, ACTIVE],
    [{ backend: " MariaDB " }, ACTIVE],
    [
      { backend: "postgres", host: "db", port: 5433, name: "n", user: "u", tls: "require" },
      {
        backend: "postgres",
        host: "db",
        port: 5433,
        name: "n",
        user: "u",
        tls: "require",
        pending: true,
        password_present: false,
      },
    ],
    [{ host: "db" }, { ...ACTIVE, host: "db", pending: true }],
    [
      { backend: "postgres", port: "5434" },
      { ...ACTIVE, backend: "postgres", port: 5434, pending: true },
    ],
    [
      { backend: "postgres", port: "abc" },
      { ...ACTIVE, backend: "postgres", pending: true },
    ],
    [
      { backend: "postgres", tls: true },
      { ...ACTIVE, backend: "postgres", tls: "require", pending: true },
    ],
    [
      { backend: "postgres", tls: 5 },
      { ...ACTIVE, backend: "postgres", tls: "require", pending: true },
    ],
    [{ foo: 1 }, { ...ACTIVE, pending: true }],
  ];
  it("per form", () => {
    const env = { ...process.env, APP_DB_PASSWORD: "" };
    expect(
      readEach(
        ROWS.map(([p]) => ({ database: { pending: p } })),
        () => saved(env),
      ),
    ).toEqual(ROWS.map(([, e]) => e));
  });

  it("the active section is read when nothing is pending", () => {
    const database = { backend: "postgres", host: "active", port: "6000", user: 5, tls: false };
    expect(readEach([{ database }], () => saved({}))).toEqual([
      { ...ACTIVE, backend: "postgres", host: "active", port: 6000, tls: "off" },
    ]);
  });
});

describe("page CSP mode (`security.csp`)", () => {
  const ROWS: [unknown, string][] = [
    [undefined, "enforce"],
    ["off", "off"],
    ["report-only", "report-only"],
    ["enforce", "enforce"],
    ["OFF", "enforce"],
    [" off", "enforce"],
    ["", "enforce"],
    [null, "enforce"],
    [5, "enforce"],
    [["off"], "enforce"],
  ];
  it("per form", () => {
    expect(
      readEach(
        ROWS.map(([c]) => ({ security: { csp: c } })),
        modeCspConfigure,
      ),
    ).toEqual(ROWS.map(([, e]) => e));
    expect(readEach([{ security: "x" }, { security: null }], modeCspConfigure)).toEqual([
      "enforce",
      "enforce",
    ]);
  });
});

describe("public configuration: the Office preview flag and the stored logos", () => {
  const PNG = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString("base64")}`;
  /** `features.office_preview` → the flag the client gets. */
  const FLAG_ROWS: [unknown, boolean][] = [
    [undefined, true],
    [true, true],
    [false, false],
    [1, true],
    [0, true],
    ["false", true],
    ["no", true],
    ["true", true],
    [null, true],
    ["maybe", true],
  ];
  it("per form", async () => {
    const app = await creerApp({ mode: "main", journal: journalMuet });
    const publicConfig = async (): Promise<Record<string, unknown>> =>
      (await app.inject({ method: "GET", url: "/api/public-config" })).json();
    const flags: unknown[] = [];
    for (const [v] of FLAG_ROWS) {
      writeFileSync(file, JSON.stringify(v === undefined ? {} : { features: { office_preview: v } }));
      invalidateConfigCache();
      flags.push(((await publicConfig())["features"] as Record<string, unknown>)["office_preview"]);
    }
    expect(flags).toEqual(FLAG_ROWS.map(([, e]) => e));

    /** `welcome.image_b64` and `app_info.logo_b64` → what the client is pointed to, and what the welcome image route answers. */
    const LOGO_ROWS: [unknown, string, string, number][] = [
      [PNG, "/api/welcome-image?v=", "/api/app-logo?v=", 200],
      ["static/x.png", "static/x.png", "static/elpis-256.png", 404],
      [5, "static/elpis-256.png", "static/elpis-256.png", 404],
      ["", "static/elpis-256.png", "static/elpis-256.png", 404],
      [null, "static/elpis-256.png", "static/elpis-256.png", 404],
    ];
    const logos: unknown[] = [];
    for (const [v] of LOGO_ROWS) {
      writeFileSync(
        file,
        JSON.stringify({ welcome: { image_b64: v }, app_info: { name: "A", logo_b64: v } }),
      );
      invalidateConfigCache();
      const c = await publicConfig();
      const welcome = String((c["welcome"] as Record<string, unknown>)["image_b64"]).replace(
        /[0-9a-f]{16}$/u,
        "",
      );
      const appLogo = String(c["app_logo_url"]).replace(/[0-9a-f]{16}$/u, "");
      const route = (await app.inject({ method: "GET", url: "/api/welcome-image" })).statusCode;
      logos.push([v, welcome, appLogo, route]);
    }
    expect(logos).toEqual(LOGO_ROWS);
    await app.close();
  });
});

describe("legacy image key (`image.api_key_enc`)", () => {
  const ROWS: [unknown, string][] = [
    [{}, ""],
    [{ image: { api_key_enc: " gAAAA-enc " } }, "gAAAA-enc"],
    [{ image: { api_key_enc: "" } }, ""],
    [{ image: { api_key_enc: 5 } }, ""],
    [{ image: { api_key_enc: null } }, ""],
    [{ image: "x" }, ""],
    [{ image: [] }, ""],
  ];
  it("per form", () => {
    expect(
      readEach(
        ROWS.map(([c]) => c),
        () => cleImagesHeritee(),
      ),
    ).toEqual(ROWS.map(([, e]) => e));
  });
});

describe("SSO gate: the session cookie is Secure and `security.https.enabled` is on", () => {
  const ROWS: [unknown, boolean][] = [
    [true, true],
    [false, false],
    [1, false],
    ["true", false],
    ["yes", false],
    [null, false],
    [undefined, false],
    ["maybe", false],
    [{}, false],
  ];
  it("per form", () => {
    expect(
      readEach(
        ROWS.map(([v]) => ({ security: { https: v === undefined ? {} : { enabled: v } } })),
        () => connexionSecurisee(true),
      ),
    ).toEqual(ROWS.map(([, e]) => e));
    expect(
      readEach([{ security: { https: "x" } }, { security: "x" }], () => connexionSecurisee(true)),
    ).toEqual([false, false]);
    expect(readEach([{ security: { https: { enabled: true } } }], () => connexionSecurisee(false))).toEqual([
      false,
    ]);
  });
});

describe("scheduling mode applied (`llm.scheduling_mode`, the process setting when the file has none)", () => {
  const recommended = LLAMA_CAPABILITIES["recommended_mode"];
  afterEach(() => {
    LLAMA_CAPABILITIES["recommended_mode"] = recommended;
  });
  /** File value → the effective mode, with "optimized" recommended and "classic" in the process setting. */
  const ROWS: [unknown, string][] = [
    [undefined, "classic"],
    ["classic", "classic"],
    ["CLASSIC", "classic"],
    ["optimized", "optimized"],
    ["auto", "optimized"],
    [" classic ", "optimized"],
    ["", "optimized"],
    [null, "optimized"],
    [5, "optimized"],
    [{}, "optimized"],
  ];
  it("per form", () => {
    LLAMA_CAPABILITIES["recommended_mode"] = "optimized";
    const back = surchargerConfig({ LLM_SCHEDULING_MODE: "classic" });
    try {
      expect(
        readEach(
          ROWS.map(([v]) => (v === undefined ? {} : { llm: { scheduling_mode: v } })),
          resolveSchedulingMode,
        ),
      ).toEqual(ROWS.map(([, e]) => e));
    } finally {
      back();
    }
  });
});

describe("per-account engine cap (`llm.max_requests_per_user`)", () => {
  const ROWS: [unknown, number][] = [
    [undefined, 0],
    [3, 3],
    [0, 0],
    [-2, 0],
    [1.5, 0],
    ["4", 4],
    [" 4 ", 4],
    ["2.5", 0],
    ["0x10", 16],
    ["1e2", 100],
    ["abc", 0],
    ["", 0],
    [true, 0],
    [null, 0],
  ];
  it("per form", () => {
    expect(
      readEach(
        ROWS.map(([v]) => (v === undefined ? {} : { llm: { max_requests_per_user: v } })),
        plafondRequetesParCompte,
      ),
    ).toEqual(ROWS.map(([, e]) => e));
  });
});

describe("security log settings and sign-in settings read live", () => {
  it("`security.audit`: absent, unreadable section, values", () => {
    const read = readEach(
      [
        {},
        { security: "x" },
        { security: { audit: "x" } },
        { security: { audit: { retention_days: 400, hold: true, hold_reason: "r" } } },
      ],
      () => lireReglagesJournal(null),
    );
    const base = {
      retention_days: 365,
      hold: false,
      hold_reason: "",
      forwarding_expected: false,
      hors_bornes: false,
      invalide: false,
      depuis_temoin: false,
    };
    expect(read).toEqual([base, base, base, { ...base, retention_days: 400, hold: true, hold_reason: "r" }]);
  });

  it("`auth`: absent, unreadable, a public address", () => {
    const read = readEach([{}, { auth: "x" }, { auth: { public_url: "https://sso.example" } }], () => ({
      ...lireReglagesAuth(),
    }));
    const empty = { public_url: "", local: { mode: "all" }, providers: [], invalides: [] };
    expect(read).toEqual([empty, empty, { ...empty, public_url: "https://sso.example" }]);
  });
});

describe("restart needed: settings read at start-up changed since", () => {
  const saved = process.env["APP_CONFIG_PATH"];
  afterEach(() => {
    if (saved === undefined) delete process.env["APP_CONFIG_PATH"];
    else process.env["APP_CONFIG_PATH"] = saved;
    rechargerConfig();
  });
  /** File at start-up → file now → the paths reported. */
  const ROWS: [unknown, unknown, string[]][] = [
    [{ llama: { max_concurrency: 4 } }, { llama: { max_concurrency: 4 } }, []],
    [{ llama: { max_concurrency: 4 } }, { llama: { max_concurrency: 8 } }, ["llama.max_concurrency"]],
    [{ llama: { max_concurrency: 4 } }, { llama: { max_concurrency: "4" } }, ["llama.max_concurrency"]],
    [{ llama: { timeout_sec: 600 } }, {}, ["llama.timeout_sec"]],
    [{}, { llama: { timeout_sec: 600 } }, ["llama.timeout_sec"]],
    [{ llama: { timeout_sec: 600 } }, { llama: { timeout_sec: "abc" } }, ["llama.timeout_sec"]],
    [{ llama: { return_progress: true } }, { llama: { return_progress: "yes" } }, ["llama.return_progress"]],
    [{ llama: { model: "m" } }, { llama: { model: "n" } }, ["llama.model"]],
    [{ llm: { scheduling_mode: "auto" } }, { llm: { scheduling_mode: "classic" } }, []],
  ];
  it.each(ROWS)("%j → %j", (atStart, now, expected) => {
    const bootFile = join(root, "boot-config.json");
    writeFileSync(bootFile, JSON.stringify(atStart));
    process.env["APP_CONFIG_PATH"] = bootFile;
    rechargerConfig();
    const detector = new EmpreinteDemarrage(SOURCE_REDEMARRAGE);
    detector.enregistrer();
    writeFileSync(bootFile, JSON.stringify(now));
    invalidateConfigCache();
    expect(detector.pending()).toEqual(expected);
  });
});
