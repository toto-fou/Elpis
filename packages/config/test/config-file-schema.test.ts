// SPDX-License-Identifier: MIT
/** packages/config/test/config-file-schema.test.ts — config.json read by its schema: accepted forms, fail-closed keys, fallbacks named by path, traces once while a key keeps failing, and 10,000 arbitrary files that never break the parse. */
import { DOSSIER_TEST } from "./environnement";

import { mkdtempSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";

import { brancherJournal } from "@elpis/common";

import { configFileSchema, parseConfigFile, UNREADABLE } from "../src/config-file-schema";
import { envFlag, envInt } from "../src/env";
import { computeSettings, configFile, configFileOf, resetCaches, overrideConfig } from "../src/index";

const RACINE = realpathSync(path.resolve(import.meta.dirname, "..", "..", ".."));
const warnings: string[] = [];

beforeEach(() => {
  resetCaches();
  warnings.length = 0;
  const keep =
    (level: string) =>
    (...a: unknown[]): void => {
      if (level === "warn") warnings.push(a.join(" "));
    };
  brancherJournal(() => ({
    debug: keep("debug"),
    info: keep("info"),
    warn: keep("warn"),
    error: keep("error"),
  }));
});

afterEach(() => {
  brancherJournal(null);
  resetCaches();
});

const read = (raw: unknown) => parseConfigFile(raw);

describe("accepted forms", () => {
  it("booleans: JSON booleans, 0/1 and the boolean words, trimmed and in any case", () => {
    const words: [unknown, boolean][] = [
      [true, true],
      [0, false],
      [1, true],
      [" Oui ", true],
      ["O", true],
      ["ON", true],
      ["yes", true],
      ["NON", false],
      ["n", false],
      [" off", false],
      ["False", false],
    ];
    for (const [value, expected] of words) {
      const { file, fallbacks } = read({ llama: { return_progress: value } });
      expect([value, file.llama.return_progress, fallbacks]).toEqual([value, expected, []]);
    }
    for (const value of [2, "2", "vrai", [], {}, 0.5]) {
      const { file, fallbacks } = read({ llm: { prune: { enabled: value } } });
      expect([value, file.llm.prune.enabled, fallbacks.map((f) => f.path)]).toEqual([
        value,
        true,
        ["llm.prune.enabled"],
      ]);
    }
  });

  it("null and blank text mean unset: the default, without a fallback", () => {
    const { file, fallbacks } = read({
      llama: { return_progress: null, timeout_sec: " ", model: "", retry_backoff_sec: null },
      vision: null,
      security: { session: { same_site: "  " } },
      llm: { task: { max_iters: { custom: null } } },
    });
    expect(fallbacks).toEqual([]);
    expect([file.llama.return_progress, file.llama.timeout_sec, file.llama.model]).toEqual([
      true,
      600,
      "local-model",
    ]);
    expect([file.llama.retry_backoff_sec, file.vision.passes, file.security.session.same_site]).toEqual([
      0.6,
      2,
      "lax",
    ]);
    expect(file.llm.task.max_iters.custom).toBeNull();
  });

  it("integers: safe integers as JSON numbers or ASCII decimal text within white space; anything else falls back", () => {
    for (const [value, expected] of [
      [42, 42],
      [" 42 ", 42],
      ["\t42\r\n", 42],
      ["42\u00a0", 42],
      ["\u200042", 42],
      ["\u000b42", 42],
      ["\u008542\u0085", 42],
      ["\u3000 7", 7],
      ["+7", 7],
      ["-3", -3],
      ["-0", -0],
      [30.0, 30],
      [2 ** 53 - 1, 2 ** 53 - 1],
    ] as const) {
      expect(read({ llama: { timeout_sec: value } }).file.llama.timeout_sec).toBe(expected);
    }
    for (const value of [
      2 ** 53,
      "\ufeff42",
      "42\ufeff",
      "\u001c42",
      "\ufeff",
      1e20,
      "1_000",
      "١٢",
      "１２",
      "12.5",
      "30.0",
      "1e3",
      "0x10",
      true,
      "9".repeat(400),
      [5],
    ]) {
      const { file, fallbacks } = read({ llama: { timeout_sec: value } });
      expect([file.llama.timeout_sec, fallbacks]).toEqual([
        600,
        [{ path: "llama.timeout_sec", reason: "expected an integer", restrictive: false }],
      ]);
    }
  });

  it("app.sandbox_quota_mb: 5120 when unset, an integer otherwise, 0 or less kept (unlimited)", () => {
    expect(read({}).file.app.sandbox_quota_mb).toBe(5120);
    expect(read({ app: { sandbox_quota_mb: null } }).file.app.sandbox_quota_mb).toBe(5120);
    expect(read({ app: { sandbox_quota_mb: "20" } }).file.app.sandbox_quota_mb).toBe(20);
    expect(read({ app: { sandbox_quota_mb: 0 } }).file.app.sandbox_quota_mb).toBe(0);
    expect(read({ app: { sandbox_quota_mb: 10.9 } }).file.app.sandbox_quota_mb).toBe(10);
    const bad = read({ app: { sandbox_quota_mb: "ten" } });
    expect([bad.file.app.sandbox_quota_mb, bad.fallbacks.map((f) => f.path)]).toEqual([
      5120,
      ["app.sandbox_quota_mb"],
    ]);
  });

  it("i18n: French and no preview when unset, a registry language in any case, anything else falls back", () => {
    expect(read({}).file.i18n).toEqual({ default_language: "fr", preview: false });
    expect(read({ i18n: { default_language: " EN ", preview: true } }).file.i18n).toEqual({
      default_language: "en",
      preview: true,
    });
    for (const value of ["en-XA", "xx", 3]) {
      const bad = read({ i18n: { default_language: value } });
      expect([bad.file.i18n.default_language, bad.fallbacks.map((f) => f.path)]).toEqual([
        "fr",
        ["i18n.default_language"],
      ]);
    }
  });

  it("office_preview: defaults, integers, and max_mb as a table of megabytes where an unreadable entry is left out", () => {
    const d = read({}).file.office_preview;
    expect([d.cache_dir, d.xlsx_max_rows, d.cache_mb, d.cache_ttl_days]).toEqual(["", 200_000, 2048, 14]);
    expect(d.max_mb).toEqual({});
    const r = read({
      office_preview: { cache_mb: "40", cache_ttl_days: 7.5, max_mb: { docx: "5", xlsx: "nan", pdf: 0.5 } },
    });
    expect([r.file.office_preview.cache_mb, r.file.office_preview.cache_ttl_days]).toEqual([40, 7]);
    expect(r.file.office_preview.max_mb).toEqual({ docx: 5, pdf: 0.5 });
    expect(r.fallbacks.map((f) => f.path).sort()).toEqual([
      "office_preview.cache_ttl_days",
      "office_preview.max_mb",
    ]);
  });

  it("integers: a finite fraction reads as its integer part, traced; the same fraction written as text falls back", () => {
    for (const [value, expected] of [
      [30.9, 30],
      [-2.5, -2],
      [0.5, 0],
    ] as const) {
      const { file, fallbacks } = read({ llama: { timeout_sec: value } });
      expect([file.llama.timeout_sec, fallbacks]).toEqual([
        expected,
        [{ path: "llama.timeout_sec", reason: "a fraction is read as its integer part", restrictive: false }],
      ]);
    }
    expect(read({ llama: { timeout_sec: "30.9" } }).file.llama.timeout_sec).toBe(600);
    expect(read({ llm: { task: { max_iters: { custom: 7.5 } } } }).file.llm.task.max_iters.custom).toBe(7);
  });

  it("numbers: finite JSON numbers or decimal text; nan, inf and their spellings fall back", () => {
    for (const [value, expected] of [
      [1.5, 1.5],
      [" 2.5 ", 2.5],
      ["1e3", 1000],
      [".5", 0.5],
    ] as const) {
      expect(read({ database: { timeout: value } }).file.database.timeout).toBe(expected);
    }
    for (const value of [
      Number.NaN,
      Infinity,
      "nan",
      "inf",
      "-inf",
      "1_0.5",
      false,
      "9".repeat(400),
      "\ufeff2.5",
    ]) {
      expect(read({ database: { timeout: value } }).file.database.timeout).toBe(60);
    }
    expect(read({ database: { timeout: "\u00a02.5\u2028" } }).file.database.timeout).toBe(2.5);
  });

  it("blank is white space only: a text made only of U+FEFF is a value, not unset", () => {
    expect(read({ llama: { model: "\u00a0\u3000" } }).file.llama.model).toBe("local-model");
    expect(read({ llama: { model: "\ufeff" } }).file.llama.model).toBe("\ufeff");
    expect(read({ llama: { timeout_sec: "\ufeff" } }).fallbacks).toEqual([
      { path: "llama.timeout_sec", reason: "expected an integer", restrictive: false },
    ]);
  });

  it("text keys hold text; the port is an integer", () => {
    for (const value of [5, true, ["x"], { a: 1 }]) {
      const { file, fallbacks } = read({ llama: { model: value } });
      expect([file.llama.model, fallbacks.map((f) => f.reason)]).toEqual(["local-model", ["expected text"]]);
    }
    expect(read({ llama: { port: "9090" } }).file.llama.port).toBe(9090);
    expect(read({ llama: { port: "http" } }).file.llama.port).toBe(8080);
  });

  it("a section that is not an object takes its defaults; unknown keys are dropped from the view", () => {
    const { file, fallbacks } = read({ vision: "pas un objet", llama: { inconnu: 1, model: "m" } });
    expect(fallbacks).toEqual([{ path: "vision", reason: "expected an object", restrictive: false }]);
    expect(file.vision.passes).toBe(2);
    expect(Object.keys(file.llama)).not.toContain("inconnu");
  });

  it("the retired desktop keys (Studio, replay, stale frame) are dropped without a warning; the settings boot", () => {
    const retired = {
      studio_max_nodes: 3000,
      studio_act_settle_ms: "not a number",
      replay_self_heal_max: 5,
      stale_frame_ham: 12,
    };
    const { file, fallbacks } = read({ desktop: { ...retired, agent_timeout_sec: 12 } });
    expect(fallbacks).toEqual([]);
    expect(file.desktop.agent_timeout_sec).toBe(12);
    for (const key of Object.keys(retired)) expect(Object.keys(file.desktop)).not.toContain(key);
    const { reglages } = computeSettings(
      { APP_SERVICE: "toolhost", APP_REPLAY_SELF_HEAL_MAX: "1", APP_DESKTOP_STUDIO_MAX_NODES: "99" },
      { desktop: { ...retired, agent_timeout_sec: 12 } },
      RACINE,
    );
    expect(reglages.DESKTOP_AGENT_TIMEOUT_SEC).toBe(12);
    expect(Object.keys(reglages).filter((k) => /STUDIO|REPLAY|STALE_FRAME/u.test(k))).toEqual([]);
    expect(warnings).toEqual([]);
  });

  it("the retired folder of uploaded MCP servers is dropped without a warning, whatever its form", () => {
    for (const servers_dir of ["../mcp_custom_servers", 42, null]) {
      const { file, fallbacks } = read({ mcp: { servers_dir, tools_cache_ttl_sec: 12 } });
      expect([fallbacks, file.mcp.tools_cache_ttl_sec]).toEqual([[], 12]);
      expect(Object.keys(file.mcp)).not.toContain("servers_dir");
    }
  });
});

describe("keys that guard a protection fail closed", () => {
  /** [path, default, restrictive value, an unreadable value]. */
  const GUARDED: readonly (readonly [string, unknown, unknown, unknown])[] = [
    ["security.session.same_site", "lax", "strict", "laxiste"],
    ["database.tls", "off", "require", 5],
    ["agents.user_browser_session_allowed", true, false, "yes"],
    ["routines.denied_tool_categories", [], UNREADABLE, ["web", 5]],
  ];

  const at = (dotted: string, value: unknown): Record<string, unknown> =>
    dotted
      .split(".")
      .reverse()
      .reduce<unknown>((inner, key) => ({ [key]: inner }), value) as Record<string, unknown>;
  const valueAt = (file: unknown, dotted: string): unknown =>
    dotted.split(".").reduce<unknown>((node, key) => (node as Record<string, unknown>)[key], file);

  for (const [dotted, fallback, restrictive, unreadable] of GUARDED) {
    it(`${dotted}: unset gives ${String(fallback)}, unreadable gives ${String(restrictive)} (traced)`, () => {
      expect(valueAt(read({}).file, dotted)).toEqual(fallback);
      expect(valueAt(read(at(dotted, null)).file, dotted)).toEqual(fallback);
      const { file, fallbacks } = read(at(dotted, unreadable));
      expect(valueAt(file, dotted)).toEqual(restrictive);
      expect(fallbacks.map((f) => [f.path, f.restrictive])).toEqual([[dotted, true]]);
    });
  }

  type File = ReturnType<typeof read>["file"];
  /** [traced path (a list entry: the list), default, restrictive value, the file that holds a value there, the value read]. */
  const GUARD_FLAGS: readonly (readonly [
    string,
    boolean,
    boolean,
    (v: unknown) => unknown,
    (f: File) => unknown,
  ])[] = [
    [
      "executors.allow_sudo",
      true,
      false,
      (v) => ({ executors: { allow_sudo: v } }),
      (f) => f.executors.allow_sudo,
    ],
    [
      "llm.debug.enabled",
      true,
      false,
      (v) => ({ llm: { debug: { enabled: v } } }),
      (f) => f.llm.debug.enabled,
    ],
    [
      "security.session.https_only",
      false,
      true,
      (v) => ({ security: { session: { https_only: v } } }),
      (f) => f.security.session.https_only,
    ],
    [
      "desktop.disable_shell",
      false,
      true,
      (v) => ({ desktop: { disable_shell: v } }),
      (f) => f.desktop.disable_shell,
    ],
    [
      "mcp.tokens.tools_enabled",
      true,
      false,
      (v) => ({ mcp: { tokens: { tools_enabled: v } } }),
      (f) => f.mcp.tokens.tools_enabled,
    ],
    [
      "desktop.frame_strict_owner",
      true,
      true,
      (v) => ({ desktop: { frame_strict_owner: v } }),
      (f) => f.desktop.frame_strict_owner,
    ],
  ];

  it.each(GUARD_FLAGS)(
    "%s: absent gives the default, null false, a boolean form as written, anything else the restrictive value (traced)",
    (path, fallback, restrictive, file, value) => {
      expect(value(read(file(undefined)).file)).toBe(fallback);
      expect(read(file(null))).toMatchObject({ fallbacks: [] });
      expect(value(read(file(null)).file)).toBe(false);
      for (const [v, expected] of [
        [true, true],
        ["oui", true],
        [" YES ", true],
        ["\u00a0on\u0085", true],
        [1, true],
        [false, false],
        ["off", false],
        [0, false],
      ] as const)
        expect([v, value(read(file(v)).file), read(file(v)).fallbacks]).toEqual([v, expected, []]);
      for (const v of ["", " ", "maybe", 2, [], {}, "\ufefffalse", "\ufefftrue"]) {
        const { file: f, fallbacks } = read(file(v));
        expect([v, value(f), fallbacks.map((x) => [x.path, x.restrictive])]).toEqual([
          v,
          restrictive,
          [[path, true]],
        ]);
      }
    },
  );

  it("security.https.enabled: off when absent, null, false or 0, true as JSON true, on for any other value (traced unless 1 or a true word)", () => {
    const rows: [unknown, unknown, boolean][] = [
      [undefined, false, false],
      [null, false, false],
      [true, true, false],
      [false, false, false],
      [0, false, false],
      [1, "on", false],
      ["oui", "on", false],
      [" YES ", "on", false],
      ["\u00a0on\u0085", "on", false],
      ["off", "on", true],
      ["false", "on", true],
      ["0", "on", true],
      ["", "on", true],
      [" ", "on", true],
      ["maybe", "on", true],
      [2, "on", true],
      [[], "on", true],
      [{}, "on", true],
      ["\ufefffalse", "on", true],
      ["\ufefftrue", "on", true],
    ];
    const readSwitch = (v: unknown): [unknown, boolean] => {
      const { file, fallbacks } = read({ security: { https: v === undefined ? {} : { enabled: v } } });
      expect(fallbacks.every((f) => f.path === "security.https.enabled" && f.restrictive)).toBe(true);
      return [file.security.https.enabled, fallbacks.length > 0];
    };
    expect(rows.map(([v]) => [v, ...readSwitch(v)])).toEqual(rows);
  });

  it("database.tls: a JSON boolean is a mode, false no TLS and true encrypted", () => {
    expect(read({ database: { tls: false } })).toMatchObject({ fallbacks: [] });
    expect([false, true, " Verify "].map((tls) => read({ database: { tls } }).file.database.tls)).toEqual([
      "off",
      "require",
      " Verify ",
    ]);
  });

  it("desktop.targets[].access: an unknown word gives list (admins and allowed_users only)", () => {
    const { file, fallbacks } = read({
      desktop: {
        targets: [
          { name: "a", agent_url: "u", access: "personne" },
          { name: "b", agent_url: "u" },
        ],
      },
    });
    expect(file.desktop.targets.map((t) => t.access)).toEqual(["list", "all"]);
    expect(fallbacks).toEqual([
      { path: "desktop.targets", reason: "expected one of all, list", restrictive: true },
    ]);
  });
});

describe("fallbacks are named by their declared path", () => {
  it("a table key or a list index is data: the path stops before it", () => {
    const { file, fallbacks } = read({
      mcp: { local_client_tokens: { "tok-0123456789abcdef": 5, ok: "alice" } },
      desktop: { targets: [{ name: "a", agent_url: "u", allowed_users: ["bob", 7] }, 3] },
    });
    expect(fallbacks.map((f) => f.path)).toEqual([
      "desktop.targets",
      "desktop.targets",
      "mcp.local_client_tokens",
    ]);
    expect(file.mcp.local_client_tokens).toEqual({ ok: "alice" });
    expect(file.desktop.targets.map((t) => [t.name, t.allowed_users])).toEqual([
      ["a", ["bob"]],
      ["", []],
    ]);
  });

  it("vision.response_map is handed on as written: no entry dropped, null and blank values kept", () => {
    const { file, fallbacks } = read({ vision: { response_map: { a: null, b: "", c: { d: 1 }, e: [1] } } });
    expect([file.vision.response_map, fallbacks]).toEqual([{ a: null, b: "", c: { d: 1 }, e: [1] }, []]);
    expect(read({ vision: { response_map: null } }).file.vision.response_map).toEqual({});
  });

  it("a table key named __proto__ is not read and is listed, by the table's path", () => {
    const raw: unknown = JSON.parse(
      '{"mcp": {"local_client_tokens": {"__proto__": "tok", "ok": "alice"}, "local_servers": {"__proto__": {}}}, "features": {"__proto__": true}}',
    );
    const { file, fallbacks } = read(raw);
    expect(file.mcp.local_client_tokens).toEqual({ ok: "alice" });
    expect(fallbacks).toEqual(
      ["mcp.local_servers", "mcp.local_client_tokens", "features"].map((p) => ({
        path: p,
        reason: "a key named __proto__ is not read",
        restrictive: false,
      })),
    );
  });

  it("the input is copied, never changed; the view is frozen", () => {
    const raw = { llama: { timeout_sec: "x" }, vision: { response_map: { a: { b: 1 } } } };
    const { file } = read(raw);
    expect(raw).toEqual({ llama: { timeout_sec: "x" }, vision: { response_map: { a: { b: 1 } } } });
    expect(Object.isFrozen(raw.vision.response_map.a)).toBe(false);
    expect(Object.isFrozen(file.vision.response_map)).toBe(true);
  });
});

describe("a fallback is warned once while it keeps failing, by path, never with its value", () => {
  let dir = "";
  let file = "";
  let restore: () => void = () => undefined;

  beforeEach(() => {
    dir = realpathSync(mkdtempSync(path.join(DOSSIER_TEST, "report-")));
    file = path.join(dir, "config.json");
    restore = overrideConfig({ CONFIG_JSON_PATH: file });
  });

  afterEach(() => restore());

  /** Writes like another process (new inode), so the live cache re-reads at once. */
  function write(content: unknown): void {
    writeFileSync(`${file}.tmp`, JSON.stringify(content));
    renameSync(`${file}.tmp`, file);
  }

  const SECRET = "sk-live-4f9a0c2e7b1d";

  it("traced once, silent at each re-read of the unchanged file, traced again after fixed-then-broken", () => {
    write({ llama: { timeout_sec: SECRET } });
    configFile();
    expect(warnings).toEqual(["config.json › llama.timeout_sec: expected an integer; default used"]);
    for (let i = 0; i < 3; i++) {
      write({ llama: { timeout_sec: SECRET } });
      configFile();
    }
    computeSettings({ APP_SERVICE: "toolhost" }, { llama: { timeout_sec: SECRET } }, RACINE, file);
    expect(warnings).toHaveLength(1);
    write({ llama: { timeout_sec: 30 } });
    configFile();
    write({ llama: { timeout_sec: SECRET } });
    configFile();
    expect(warnings).toHaveLength(2);
  });

  it("the value never reaches the text: not on a key, not as a table key, not in an env variable", () => {
    write({
      security: { session: { https_only: SECRET } },
      mcp: { local_client_tokens: { [SECRET]: 5 } },
      app: { session_secret: 1234567 },
    });
    configFile();
    expect(envInt({ APP_DB_POOL_MAX: SECRET }, "APP_DB_POOL_MAX")).toBeUndefined();
    expect(envFlag({ APP_DESKTOP_DISABLE_SHELL: SECRET }, "APP_DESKTOP_DISABLE_SHELL")).toBeUndefined();
    expect(warnings).toEqual([
      "config.json › mcp.local_client_tokens: expected text; default used",
      "config.json › app.session_secret: expected text; default used",
      "config.json › security.session.https_only: expected a boolean; restrictive value used",
      "env APP_DB_POOL_MAX: expected an integer; not applied",
      "env APP_DESKTOP_DISABLE_SHELL: expected a boolean; not applied",
    ]);
    for (const line of warnings) expect(line).not.toMatch(/sk-live|1234567/u);
  });

  it("an env variable is warned once until the caches are reset", () => {
    envInt({ APP_DB_POOL_MAX: "x" }, "APP_DB_POOL_MAX");
    envInt({ APP_DB_POOL_MAX: "x" }, "APP_DB_POOL_MAX");
    expect(warnings).toHaveLength(1);
    resetCaches();
    envInt({ APP_DB_POOL_MAX: "x" }, "APP_DB_POOL_MAX");
    expect(warnings).toHaveLength(2);
  });
});

/** Seeded generator (mulberry32): same files on every run. */
function generator(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SCALARS: readonly unknown[] = [
  true, false, 0, 1, -1, 12, 12.5, -0, 2 ** 53, 2 ** 53 + 2, 1e308, -1e308, Number.NaN, Infinity, -Infinity, 1e-7,
  "", " ", "0", "1", "true", "FALSE", " Oui ", "n", "8080", " 12 ", "12.5", "1e3", "nan", "inf", "-inf", "1_000",
  "١٢", "9".repeat(400), "lax", "STRICT", "list", "abc", "__proto__", "constructor", null,
]; // prettier-ignore
const ODD_KEYS = ["__proto__", "constructor", "toString", "hasOwnProperty", "x", "local-tools"];

type Shape = Readonly<Record<string, z.core.$ZodType>>;

/** Declared keys under a section, from the schema itself (sections are preprocessed objects). */
function shapeOf(schema: z.core.$ZodType): Shape | null {
  let s: z.core.$ZodType = schema;
  if (s instanceof z.ZodPipe && s.in instanceof z.ZodTransform) s = s.out;
  return s instanceof z.ZodObject ? s.shape : null;
}

function setOwn(o: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(o, key, { value, enumerable: true, writable: true, configurable: true });
}

function arbitrary(next: () => number, shape: Shape | null, depth: number): unknown {
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T;
  const roll = next();
  if (shape !== null && roll < 0.75) {
    const o: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(shape))
      if (next() < 0.6) setOwn(o, key, arbitrary(next, shapeOf(child), depth + 1));
    if (next() < 0.3) setOwn(o, pick(ODD_KEYS), arbitrary(next, null, depth + 1));
    return o;
  }
  if (depth > 5 || roll < 0.85) return pick(SCALARS);
  if (roll < 0.93) {
    const o: Record<string, unknown> = {};
    for (let i = Math.floor(next() * 5); i > 0; i--)
      setOwn(o, next() < 0.5 ? pick(ODD_KEYS) : `k${i}`, arbitrary(next, null, depth + 1));
    return o;
  }
  return Array.from({ length: Math.floor(next() * 5) }, () =>
    arbitrary(
      next,
      next() < 0.3 ? shapeOf(pick(Object.values(shape ?? configFileSchema.shape))) : null,
      depth + 1,
    ),
  );
}

/** Copy that keeps own `__proto__` keys, -0 and NaN, to tell whether the parse changed its input. */
function snapshot(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(snapshot);
  if (typeof v === "object" && v !== null) {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) setOwn(o, k, snapshot(x));
    return o;
  }
  return v;
}

function anyFrozen(v: unknown): boolean {
  if (typeof v !== "object" || v === null) return false;
  return Object.isFrozen(v) || Object.values(v).some(anyFrozen);
}

// 10,000 parses per test: a longer timeout than the default, these proofs are slow on a loaded machine.
describe("10,000 arbitrary files", { timeout: 120_000 }, () => {
  it("never throw, give a view the schema reads back as is, and leave their input unchanged", () => {
    const next = generator(0x4c0f1e);
    for (let i = 0; i < 10_000; i++) {
      const raw = next() < 0.05 ? arbitrary(next, null, 4) : arbitrary(next, configFileSchema.shape, 0);
      const before = snapshot(raw);
      const { file } = parseConfigFile(raw);
      expect(isDeepStrictEqual(raw, before), `case ${i}: input changed`).toBe(true);
      expect(anyFrozen(raw), `case ${i}: input frozen`).toBe(false);
      const again = parseConfigFile(file);
      expect(again.fallbacks, `case ${i}`).toEqual([]);
      expect(isDeepStrictEqual(again.file, file), `case ${i}: view not read back as is`).toBe(true);
    }
  });
});

describe("executors: the sandbox section", () => {
  const executors = (section: unknown) => read({ executors: section });
  const profile = (entry: unknown) => executors({ network_profiles: [entry] });

  it("a profile id is text or a non-zero integer, trimmed of its white space (U+FEFF stays)", () => {
    const id = (v: unknown) => profile({ id: v, name: "N" }).file.executors.network_profiles[0]?.id;
    expect([" web\t\n", 7, -3, "\u00a0web\u2028", "\ufeffweb", 0, 1.5, true, null].map(id)).toEqual([
      "web",
      "7",
      "-3",
      "web",
      "\ufeffweb",
      "",
      "",
      "",
      "",
    ]);
  });

  it("a profile name: text as written; an empty value of another kind is no name; any other value is UNREADABLE, traced", () => {
    const name = (v: unknown) => profile({ id: "web", name: v });
    for (const [v, expected] of [
      [" Web ", " Web "],
      [" ", " "],
      ["", ""],
      [null, ""],
      [0, ""],
      [false, ""],
      [[], ""],
      [{}, ""],
    ] as const)
      expect([v, name(v).file.executors.network_profiles[0]?.name, name(v).fallbacks]).toEqual([
        v,
        expected,
        [],
      ]);
    for (const v of [5, true, ["W"], { a: 1 }]) {
      const { file, fallbacks } = name(v);
      expect([v, file.executors.network_profiles[0]?.name, fallbacks]).toEqual([
        v,
        UNREADABLE,
        [{ path: "executors.network_profiles", reason: "expected text", restrictive: true }],
      ]);
    }
  });

  it("an unset section reads as the shipped defaults", () => {
    for (const section of [undefined, null, {}]) {
      const { file } = executors(section);
      expect(file.executors).toMatchObject({
        image: "",
        runtime: "",
        extra_run_args: [],
        exec_user: "10001:10001",
        limits: { memory_mb: 2048, cpu_quota_pct: 100, pids_max: 512, timeout_s: 600 },
        idle_kill_hours: 24,
        force_user_docker: false,
        allow_sudo: true,
        network_profiles: [],
        disk: { warn_pct: 85, refuse_pct: 97 },
      });
    }
  });

  it("a section that does not read starts no sandbox and closes those that run: no network, no repository, no sudo, traced", () => {
    for (const section of ["x", 5, 0, false, [1], []]) {
      const { file, fallbacks } = executors(section);
      expect([section, file.executors.runtime, file.executors.allow_sudo]).toEqual([
        section,
        UNREADABLE,
        false,
      ]);
      expect(file.executors.network_profiles).toEqual([
        expect.objectContaining({ id: "isolated", mode: "none", git_access: "servers", git_servers: [] }),
      ]);
      expect(fallbacks.map((f) => [f.path, f.restrictive])).toEqual([["executors", true]]);
    }
  });

  it("a list of profiles that does not read is the isolated one alone, without a repository, traced", () => {
    for (const list of ["web", 5, { id: "web", name: "Web", mode: "bridge" }]) {
      const { file, fallbacks } = executors({ network_profiles: list });
      expect(file.executors.network_profiles).toEqual([
        expect.objectContaining({ id: "isolated", mode: "none", git_access: "servers", git_servers: [] }),
      ]);
      expect(fallbacks.map((f) => [f.path, f.restrictive])).toEqual([["executors.network_profiles", true]]);
    }
  });

  it("a key unknown to a profile closes it, whatever it was to restrict; one that starts with _ is a comment", () => {
    const web = { id: "web", name: "Web", mode: "bridge", git_access: "all" };
    const read = (extra: object) => {
      const { mode, git_access } = profile({ ...web, ...extra }).file.executors.network_profiles[0]!;
      return [mode, git_access];
    };
    expect(read({})).toEqual(["bridge", "all"]);
    expect(read({ _note: "the team" })).toEqual(["bridge", "all"]);
    expect(read({ block_lann: true })).toEqual(["unknown key block_lann", "servers"]);
  });

  it("ports: integers or integer text read, any other element kept in place as null; a value that is not a list is one unread port", () => {
    const ports = (value: unknown) => profile({ id: "p", name: "P", ports: value });
    expect(
      ports([443, "80", " +22 ", 8080.5, "4_43", true, null, [1], "x"]).file.executors.network_profiles[0]
        ?.ports,
    ).toEqual([443, 80, 22, null, null, null, null, null, null]);
    for (const value of [undefined, null, []])
      expect(ports(value).file.executors.network_profiles[0]?.ports).toEqual([]);
    for (const value of ["443", 443, true, "", " ", {}, { 443: 1 }]) {
      const { file, fallbacks } = ports(value);
      expect([file.executors.network_profiles[0]?.ports, fallbacks]).toEqual([
        [null],
        [{ path: "executors.network_profiles", reason: "expected a list", restrictive: true }],
      ]);
    }
  });

  it("runtime and extra_run_args cannot be read: UNREADABLE, traced as restrictive", () => {
    for (const runtime of [true, 5, [], {}, ["runsc"]]) {
      const { file, fallbacks } = executors({ runtime });
      expect([file.executors.runtime, fallbacks]).toEqual([
        UNREADABLE,
        [{ path: "executors.runtime", reason: "expected text", restrictive: true }],
      ]);
    }
    for (const args of ["--shm-size=1g", 5, {}, ["--dns", null, "192.0.2.1"], ["--shm-size", 5]]) {
      const { file, fallbacks } = executors({ extra_run_args: args });
      expect([file.executors.extra_run_args, fallbacks]).toEqual([
        UNREADABLE,
        [{ path: "executors.extra_run_args", reason: "expected a list of text", restrictive: true }],
      ]);
    }
    expect(executors({ runtime: null, extra_run_args: null }).file.executors).toMatchObject({
      runtime: "",
      extra_run_args: [],
    });
    expect(executors({ extra_run_args: ["--shm-size", "1g", " "] }).file.executors.extra_run_args).toEqual([
      "--shm-size",
      "1g",
      " ",
    ]);
  });

  it("protections and sudo: config.json booleans; any other value takes the restrictive one", () => {
    const blocks = (v: unknown) =>
      profile({ id: "p", name: "P", block_metadata: v, block_lan: v, block_host: v });
    for (const [v, expected] of [
      [true, true],
      ["false", false],
      [0, false],
      [null, true],
      [undefined, true],
      ["oui", true],
    ] as const) {
      const p = blocks(v).file.executors.network_profiles[0];
      expect([v, p?.block_metadata, p?.block_lan, p?.block_host]).toEqual([v, expected, expected, expected]);
    }
    for (const v of [[], {}, 2, "vrai"]) {
      const { file, fallbacks } = blocks(v);
      expect([file.executors.network_profiles[0]?.block_lan, fallbacks.length]).toEqual([true, 3]);
    }
    expect(executors({ allow_sudo: "no" }).file.executors.allow_sudo).toBe(false);
    expect(executors({ allow_sudo: [] }).fallbacks).toEqual([
      { path: "executors.allow_sudo", reason: "expected a boolean", restrictive: true },
    ]);
    expect(executors({ allow_sudo: [] }).file.executors.allow_sudo).toBe(false);
  });

  it("mode and git_access are text as written (no trim, no case folding); a Git rule that is not text reaches the listed servers only", () => {
    const p = (entry: Record<string, unknown>) =>
      profile({ id: "p", name: "P", ...entry }).file.executors.network_profiles[0];
    expect([p({ mode: " Bridge" })?.mode, p({ mode: null })?.mode, p({ mode: 1 })?.mode]).toEqual([
      " Bridge",
      "none",
      "none",
    ]);
    expect([
      p({})?.git_access,
      p({ git_access: null })?.git_access,
      p({ git_access: "" })?.git_access,
    ]).toEqual(["servers", "servers", ""]);
    expect([p({ git_access: " ALL" })?.git_access, p({ git_access: 5 })?.git_access]).toEqual([
      " ALL",
      "servers",
    ]);
  });

  it("10,000 arbitrary sections with profile-shaped entries: no throw, input unchanged, the view read back as is", () => {
    const next = generator(0x5b0c5a);
    const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T;
    const value = (depth: number): unknown => {
      const r = next();
      if (depth > 2 || r < 0.6) return pick(SCALARS);
      if (r < 0.8) return Array.from({ length: Math.floor(next() * 4) }, () => value(depth + 1));
      const o: Record<string, unknown> = {};
      setOwn(o, pick(ODD_KEYS), value(depth + 1));
      return o;
    };
    const PROFILE_KEYS = [
      "id", "name", "description", "mode", "ips", "domains", "dns", "ports", "block_metadata", "block_lan",
      "block_host", "git_access", "git_servers", "__proto__", "constructor",
    ]; // prettier-ignore
    const SECTION_KEYS = [
      "image", "runtime", "extra_run_args", "exec_user", "limits", "idle_kill_hours", "force_user_docker",
      "allow_sudo", "disk", "__proto__",
    ]; // prettier-ignore
    const entry = (): unknown => {
      if (next() < 0.1) return value(1);
      const o: Record<string, unknown> = {};
      for (const key of PROFILE_KEYS) if (next() < 0.4) setOwn(o, key, value(1));
      return o;
    };
    for (let i = 0; i < 10_000; i++) {
      const section: Record<string, unknown> = {};
      for (const key of SECTION_KEYS) if (next() < 0.3) setOwn(section, key, value(0));
      if (next() < 0.8)
        setOwn(section, "network_profiles", Array.from({ length: Math.floor(next() * 4) }, entry));
      const raw = { executors: section };
      const before = snapshot(raw);
      const { file } = parseConfigFile(raw);
      expect(isDeepStrictEqual(raw, before), `case ${i}: input changed`).toBe(true);
      const again = parseConfigFile(file);
      expect(again.fallbacks, `case ${i}`).toEqual([]);
      expect(
        isDeepStrictEqual(again.file.executors, file.executors),
        `case ${i}: view not read back as is`,
      ).toBe(true);
    }
  }, 120_000);
});

describe("session settings and token policy keys (read by packages/auth)", () => {
  const session = (key: string, value: unknown) => read({ security: { session: { [key]: value } } });
  const tokens = (key: string, value: unknown) => read({ mcp: { tokens: { [key]: value } } });

  it("session guards: a missing, null or blank key takes the default; an unreadable value takes the restrictive value, traced", () => {
    expect(read({}).file.security.session).toMatchObject({ idle_timeout_sec: 0, global_min_ts: 0 });
    for (const value of [null, "", " "]) {
      const idle = session("idle_timeout_sec", value);
      expect([idle.file.security.session.idle_timeout_sec, idle.fallbacks]).toEqual([0, []]);
      const floor = session("global_min_ts", value);
      expect([floor.file.security.session.global_min_ts, floor.fallbacks]).toEqual([0, []]);
    }
    for (const value of ["abc", true, [1], "1800.5"]) {
      const idle = session("idle_timeout_sec", value);
      expect(idle.file.security.session.idle_timeout_sec).toBe(1);
      expect(idle.fallbacks.map((f) => [f.path, f.restrictive])).toEqual([
        ["security.session.idle_timeout_sec", true],
      ]);
    }
    for (const value of ["abc", true, "nan", "inf", [1]]) {
      const floor = session("global_min_ts", value);
      expect(floor.file.security.session.global_min_ts).toBe(Number.MAX_SAFE_INTEGER);
      expect(floor.fallbacks.map((f) => f.restrictive)).toEqual([true]);
    }
    expect(session("idle_timeout_sec", "600").file.security.session.idle_timeout_sec).toBe(600);
    const fraction = session("idle_timeout_sec", 1800.5);
    expect([
      fraction.file.security.session.idle_timeout_sec,
      fraction.fallbacks.map((f) => f.restrictive),
    ]).toEqual([1800, [false]]);
    expect(session("max_age_sec", 3600.5).file.security.session.max_age_sec).toBe(3600);
    expect(session("global_min_ts", 1700000000.5).file.security.session.global_min_ts).toBe(1700000000.5);
    expect(session("global_min_ts", "1700000000").file.security.session.global_min_ts).toBe(1700000000);
  });

  it("token policy: defaults, a limit null or blank is unset, unreadable values take the restrictive value", () => {
    expect(read({}).file.mcp.tokens).toEqual({
      tools_enabled: true,
      tools_families: null,
      max_days: 90,
      max_per_user: 20,
    });
    for (const limit of [null, "", " "])
      expect(
        read({ mcp: { tokens: { tools_families: null, max_days: limit, max_per_user: limit } } }),
      ).toMatchObject({ file: { mcp: { tokens: read({}).file.mcp.tokens } }, fallbacks: [] });
    for (const value of ["maybe", "", [], 2, null])
      expect(tokens("tools_enabled", value).file.mcp.tokens.tools_enabled).toBe(false);
    for (const value of ["no", "off", "0", false, 0])
      expect(tokens("tools_enabled", value).fallbacks).toEqual([]);
    for (const value of [5, true, {}, ["fs", 5]]) {
      const r = tokens("tools_families", value);
      expect([r.file.mcp.tokens.tools_families, r.fallbacks.map((f) => f.restrictive)]).toEqual([[], [true]]);
    }
    expect(tokens("tools_families", " fs , shell ,").file.mcp.tokens.tools_families).toEqual(["fs", "shell"]);
    expect(tokens("tools_families", ["fs", " git "]).file.mcp.tokens.tools_families).toEqual(["fs", "git"]);
    expect(tokens("tools_families", "").file.mcp.tokens.tools_families).toEqual([]);
    for (const value of ["1.5", true, "x", [1]]) {
      expect(tokens("max_days", value).file.mcp.tokens.max_days).toBe(1);
      expect(tokens("max_per_user", value).file.mcp.tokens.max_per_user).toBe(1);
    }
    expect(tokens("max_days", 30.5).file.mcp.tokens.max_days).toBe(30);
    expect(tokens("max_days", "30").file.mcp.tokens.max_days).toBe(30);
  });

  it("configFileOf parses a frozen view once, and a mutable object at each call", () => {
    const frozen = Object.freeze({
      security: Object.freeze({ session: Object.freeze({ idle_timeout_sec: 7 }) }),
    });
    const first = configFileOf(frozen);
    expect(first.security.session.idle_timeout_sec).toBe(7);
    expect(configFileOf(frozen)).toBe(first);
    const raw = { security: { session: { idle_timeout_sec: 7 } } };
    expect(configFileOf(raw).security.session.idle_timeout_sec).toBe(7);
    raw.security.session.idle_timeout_sec = 8;
    expect(configFileOf(raw).security.session.idle_timeout_sec).toBe(8);
  });
});

describe("skins: the personal-skin gates and the per-skin choices", () => {
  const skins = (section: unknown) => read({ skins: section });

  it("absent section: the defaults", () => {
    for (const section of [undefined, null, {}, "x", 5, [1]])
      expect(skins(section).file.skins).toEqual({
        dir: null,
        enabled: {},
        default: null,
        enforced: false,
        user_custom: true,
        user_max: 10,
      });
  });

  it("enforced: only a readable yes enforces the default skin", () => {
    for (const value of [true, 1, "yes"]) expect(skins({ enforced: value }).file.skins.enforced).toBe(true);
    for (const value of [undefined, null, false, 0, "", "maybe", [], {}])
      expect(skins({ enforced: value }).file.skins.enforced).toBe(false);
  });

  it("user_custom fails closed: only an absent key is on by default", () => {
    for (const value of [true, 1, "yes", " On "])
      expect(skins({ user_custom: value }).file.skins.user_custom).toBe(true);
    for (const value of [false, 0, "off", null]) {
      const r = skins({ user_custom: value });
      expect([r.file.skins.user_custom, r.fallbacks]).toEqual([false, []]);
    }
    for (const value of ["", " ", "maybe", [], {}, 2]) {
      const r = skins({ user_custom: value });
      expect([r.file.skins.user_custom, r.fallbacks]).toEqual([
        false,
        [{ path: "skins.user_custom", reason: "expected a boolean", restrictive: true }],
      ]);
    }
  });

  it("user_max: absent, null and blank are unset (10); any other unreadable value allows none", () => {
    for (const value of [undefined, null, "", "  "]) {
      const r = skins(value === undefined ? {} : { user_max: value });
      expect([r.file.skins.user_max, r.fallbacks]).toEqual([10, []]);
    }
    for (const [value, expected] of [
      [0, 0],
      [7, 7],
      ["12", 12],
      [-3, -3],
      [2.5, 2],
    ] as const)
      expect(skins({ user_max: value }).file.skins.user_max).toBe(expected);
    for (const value of ["abc", true, [], {}]) {
      const r = skins({ user_max: value });
      expect([r.file.skins.user_max, r.fallbacks.map((f) => [f.path, f.restrictive])]).toEqual([
        0,
        [["skins.user_max", true]],
      ]);
    }
  });

  it("default: text as written, blank included (the slate skin has the empty id); any other form is unset", () => {
    for (const value of ["kiki", "", " ", " kiki "])
      expect(skins({ default: value }).file.skins.default).toBe(value);
    expect(skins({ default: null }).file.skins.default).toBeNull();
    for (const value of [5, true, ["kiki"], {}]) {
      const r = skins({ default: value });
      expect([r.file.skins.default, r.fallbacks.map((f) => f.path)]).toEqual([null, ["skins.default"]]);
    }
  });

  it("enabled: every declared entry is read, and one that does not read is off, traced", () => {
    const r = skins({
      enabled: {
        a: true,
        b: false,
        c: "off",
        d: "Yes",
        e: 1,
        f: 0,
        g: null,
        h: "",
        i: "maybe",
        j: [],
        k: { x: 1 },
      },
    });
    expect(r.file.skins.enabled).toEqual({
      a: true,
      b: false,
      c: false,
      d: true,
      e: true,
      f: false,
      g: false,
      h: false,
      i: false,
      j: false,
      k: false,
    });
    expect(r.fallbacks.map((f) => [f.path, f.restrictive])).toEqual([
      ["skins.enabled", false],
      ["skins.enabled", false],
      ["skins.enabled", false],
    ]);
    for (const value of [5, "x", [true], true]) {
      const t = skins({ enabled: value });
      expect([t.file.skins.enabled, t.fallbacks.map((f) => f.path)]).toEqual([{}, ["skins.enabled"]]);
    }
    expect(skins({ enabled: null }).file.skins.enabled).toEqual({});
  });

  it("enabled: an own __proto__ entry is dropped and listed, and the view reads back as is", () => {
    const raw = JSON.parse('{"skins": {"enabled": {"__proto__": true, "kiki": false}}}') as unknown;
    const { file, fallbacks } = read(raw);
    expect(file.skins.enabled).toEqual({ kiki: false });
    expect(fallbacks.map((f) => f.path)).toEqual(["skins.enabled"]);
  });
});

describe("image section: the engine, its limits and who may generate", () => {
  const image = (section: unknown) => read({ image: section });
  const keyOf = (key: string, value: unknown) => image({ [key]: value });

  it("an unset section reads as the shipped defaults", () => {
    expect(read({}).file.image).toEqual({
      enabled: false,
      provider: "sdcpp",
      url: "",
      model: "",
      api_key_enc: "",
      verify: true,
      ca_pem: "",
      timeout_sec: 180,
      max_concurrent: 1,
      max_n: 4,
      max_side: 2048,
      default_side: 1024,
      size_policy: "free",
      sizes: [],
      edit_mode: "init",
      keep_per_user: 50,
      groups: [],
      tool_max_calls: 4,
      enhance_enabled: true,
    });
    for (const section of [null, "x", [], 5]) expect(image(section).file.image.max_n).toBe(4);
  });

  it("enabled: the boolean family (JSON booleans, 0/1, words); null is off, any other form is off and traced as restrictive", () => {
    for (const [value, expected] of [
      [true, true],
      ["yes", true],
      ["Oui", true],
      [1, true],
      [false, false],
      ["no", false],
      [0, false],
      [null, false],
    ] as const) {
      const r = keyOf("enabled", value);
      expect([r.file.image.enabled, r.fallbacks], JSON.stringify(value)).toEqual([expected, []]);
    }
    for (const value of ["", " ", [], {}, "maybe", 2]) {
      const r = keyOf("enabled", value);
      expect([r.file.image.enabled, r.fallbacks.map((f) => [f.path, f.restrictive])]).toEqual([
        false,
        [["image.enabled", true]],
      ]);
    }
  });

  it("groups: empty is open; a list naming groups without a usable id, and any other form, is administrators only", () => {
    for (const value of [undefined, null, "", [], [3, "4", 3, " 5 "]]) {
      const r = keyOf("groups", value);
      expect(r.file.image.groups).toEqual(
        value === undefined || value === null || value === "" || (value as unknown[]).length === 0
          ? []
          : [3, 4, 5],
      );
    }
    for (const value of [[0], [-1], ["x"], [null], [3.5], [true], [[1]], "1,2", 3, {}]) {
      const r = keyOf("groups", value);
      expect(r.file.image.groups, JSON.stringify(value)).toEqual([0]);
      expect(r.fallbacks.length > 0 || Array.isArray(value), JSON.stringify(value)).toBe(true);
    }
    expect(keyOf("groups", [3, "x", true]).file.image.groups).toEqual([3]);
    expect(
      keyOf(
        "groups",
        Array.from({ length: 205 }, (_, i) => i + 1),
      ).file.image.groups,
    ).toHaveLength(200);
    expect(keyOf("groups", [0, 2]).file.image.groups).toEqual([2]);
  });

  it("limits: unset gives the default, an unreadable value the restrictive one (max_n 1, max_side 256, tool_max_calls 1, max_concurrent 1)", () => {
    const LIMITS: readonly (readonly [string, number, number])[] = [
      ["max_n", 4, 1],
      ["max_side", 2048, 256],
      ["tool_max_calls", 4, 1],
      ["max_concurrent", 1, 1],
    ];
    for (const [key, fallback, restrictive] of LIMITS) {
      expect(keyOf(key, undefined).file.image).toMatchObject({ [key]: fallback });
      expect(keyOf(key, null).file.image).toMatchObject({ [key]: fallback });
      for (const value of ["abc", true, [3], {}, "1e2", "2.5", 1e30, "nan"]) {
        const r = keyOf(key, value);
        expect(r.file.image, `${key} ${JSON.stringify(value)}`).toMatchObject({ [key]: restrictive });
        expect(r.fallbacks.map((f) => [f.path, f.restrictive])).toEqual([[`image.${key}`, true]]);
      }
      expect(keyOf(key, " 3 ").file.image).toMatchObject({ [key]: 3 });
      expect(keyOf(key, 3.9).file.image).toMatchObject({ [key]: 3 });
    }
  });

  it("address and text keys: unreadable text is no address, any other key takes its default", () => {
    for (const key of ["url", "ca_pem"])
      for (const value of [5, true, [], {}]) {
        const r = keyOf(key, value);
        expect(r.file.image, `${key} ${JSON.stringify(value)}`).toMatchObject({ [key]: "" });
        expect(r.fallbacks.map((f) => [f.path, f.restrictive])).toEqual([[`image.${key}`, true]]);
      }
    expect(keyOf("url", " http://h/ ").file.image.url).toBe(" http://h/ ");
    for (const key of ["model", "api_key_enc"]) {
      expect(keyOf(key, 5).file.image).toMatchObject({ [key]: "" });
      expect(keyOf(key, " m ").file.image).toMatchObject({ [key]: " m " });
    }
  });

  it("verify and the other booleans: words and 0/1 as written; unreadable text keeps verification on", () => {
    for (const [value, expected] of [
      [true, true],
      [false, false],
      ["off", false],
      [" N ", false],
      ["non", false],
      [0, false],
      ["oui", true],
      [1, true],
      [null, true],
      ["", true],
    ] as const)
      expect(keyOf("verify", value).file.image.verify, JSON.stringify(value)).toBe(expected);
    for (const value of ["maybe", [], {}, 2]) {
      const r = keyOf("verify", value);
      expect([r.file.image.verify, r.fallbacks.map((f) => [f.path, f.restrictive])]).toEqual([
        true,
        [["image.verify", true]],
      ]);
    }
    expect(keyOf("enhance_enabled", "off").file.image.enhance_enabled).toBe(false);
    expect(keyOf("enhance_enabled", "maybe").file.image.enhance_enabled).toBe(true);
  });

  it("choices: trimmed and in any case; an unknown word takes the default, and an unknown size policy the fixed one", () => {
    expect(keyOf("provider", " OpenAI ").file.image.provider).toBe("openai");
    expect(keyOf("provider", "bad").file.image.provider).toBe("sdcpp");
    expect(keyOf("edit_mode", "REF").file.image.edit_mode).toBe("ref");
    expect(keyOf("edit_mode", 5).file.image.edit_mode).toBe("init");
    expect(keyOf("size_policy", " Fixed").file.image.size_policy).toBe("fixed");
    expect(keyOf("size_policy", "").file.image.size_policy).toBe("free");
    const r = keyOf("size_policy", "fixd");
    expect([r.file.image.size_policy, r.fallbacks.map((f) => f.restrictive)]).toEqual(["fixed", [true]]);
  });

  it("sizes: a list of text; an unreadable element is left out, any other form is an empty list", () => {
    expect(keyOf("sizes", ["1024x1024", 5, null, " ", "x"]).file.image.sizes).toEqual(["1024x1024", "x"]);
    const r = keyOf("sizes", "1024x1024");
    expect([r.file.image.sizes, r.fallbacks.map((f) => f.path)]).toEqual([[], ["image.sizes"]]);
  });

  it("the legacy key and the other values are never in a trace", () => {
    const secret = "sk-very-secret-value";
    const { fallbacks } = image({
      api_key_enc: [secret],
      url: { a: secret },
      groups: secret,
      enabled: secret,
    });
    expect(JSON.stringify(fallbacks)).not.toContain(secret);
  });
});

describe("voice section: the speech services and their limits", () => {
  const voice = (section: unknown) => read({ voice: section });

  it("an unset section reads as the shipped defaults, with no address and the voice off", () => {
    expect(read({}).file.voice).toEqual({
      enabled: false,
      stt: {
        endpoint_url: "",
        model: "",
        token: "",
        timeout_sec: 30,
        verify: true,
        format: "whisper.cpp",
        language: "",
        prompt: "",
        logprob_min: -1,
        max_upload_mb: 10,
        max_utterance_sec: 30,
        max_concurrent: 1,
      },
      tts: {
        endpoint_url: "",
        model: "",
        token: "",
        timeout_sec: 30,
        verify: true,
        format: "elpis-tts",
        voice: "fr_FR-siwis-medium",
        speed: 1,
        max_chars: 4000,
        max_concurrent: 2,
      },
    });
  });

  it("enabled: the boolean family; any other form turns the voice off, traced as restrictive", () => {
    for (const [value, expected] of [
      [true, true],
      ["on", true],
      [1, true],
      ["off", false],
      [null, false],
    ] as const)
      expect(voice({ enabled: value }).file.voice.enabled).toBe(expected);
    for (const value of ["", [], "maybe"]) {
      const r = voice({ enabled: value });
      expect([r.file.voice.enabled, r.fallbacks.map((f) => [f.path, f.restrictive])]).toEqual([
        false,
        [["voice.enabled", true]],
      ]);
    }
  });

  it("limits: unreadable gives the restrictive value (upload 1 MB, utterance 3 s, 200 characters, one slot), a fraction its integer part", () => {
    const LIMITS: readonly (readonly [string, string, number, number])[] = [
      ["stt", "max_upload_mb", 10, 1],
      ["stt", "max_utterance_sec", 30, 3],
      ["stt", "max_concurrent", 1, 1],
      ["tts", "max_chars", 4000, 200],
      ["tts", "max_concurrent", 2, 1],
    ];
    for (const [service, key, fallback, restrictive] of LIMITS) {
      const at = (value: unknown) => voice({ [service]: { [key]: value } }).file.voice;
      expect(at(undefined)[service as "stt"]).toMatchObject({ [key]: fallback });
      for (const value of ["abc", true, [3], "2.5", "1e2", "nan", 1e30]) {
        const r = voice({ [service]: { [key]: value } });
        expect(r.file.voice[service as "stt"], `${key} ${JSON.stringify(value)}`).toMatchObject({
          [key]: restrictive,
        });
        expect(r.fallbacks.map((f) => [f.path, f.restrictive])).toEqual([[`voice.${service}.${key}`, true]]);
      }
      expect(at(" 5 ")[service as "stt"]).toMatchObject({ [key]: 5 });
      expect(at(5.9)[service as "stt"]).toMatchObject({ [key]: 5 });
    }
  });

  it("address and TLS verification: an unreadable address is no address, an unreadable verify keeps verification on", () => {
    for (const service of ["stt", "tts"] as const) {
      const a = voice({ [service]: { endpoint_url: 5 } });
      expect([a.file.voice[service].endpoint_url, a.fallbacks.map((f) => f.restrictive)]).toEqual([
        "",
        [true],
      ]);
      for (const [value, expected] of [
        ["off", false],
        ["n", false],
        [0, false],
        ["oui", true],
        [null, true],
        ["", true],
      ] as const)
        expect(voice({ [service]: { verify: value } }).file.voice[service].verify).toBe(expected);
      const v = voice({ [service]: { verify: "maybe" } });
      expect([v.file.voice[service].verify, v.fallbacks.map((f) => f.restrictive)]).toEqual([true, [true]]);
    }
  });

  it("formats: trimmed and in any case, an unknown word takes the default; decimals are finite numbers or decimal text", () => {
    expect(voice({ stt: { format: " OpenAI " } }).file.voice.stt.format).toBe("openai");
    expect(voice({ stt: { format: "piper-http" } }).file.voice.stt.format).toBe("whisper.cpp");
    expect(voice({ tts: { format: "PIPER-HTTP" } }).file.voice.tts.format).toBe("piper-http");
    expect(voice({ tts: { speed: "1.25" } }).file.voice.tts.speed).toBe(1.25);
    expect(voice({ stt: { logprob_min: "-0.5" } }).file.voice.stt.logprob_min).toBe(-0.5);
    for (const value of ["nan", "inf", true, [1]]) {
      const r = voice({ tts: { speed: value } });
      expect([r.file.voice.tts.speed, r.fallbacks.map((f) => f.path)]).toEqual([1, ["voice.tts.speed"]]);
    }
  });

  it("no value reaches a trace", () => {
    const secret = "tok-very-secret";
    const { fallbacks } = voice({ stt: { token: [secret], endpoint_url: { a: secret } }, enabled: secret });
    expect(JSON.stringify(fallbacks)).not.toContain(secret);
  });
});

describe("keys read by the observability and operations folders of the core", () => {
  it("take their defaults when absent, null or blank", () => {
    for (const raw of [
      {},
      { maintenance: null, metrics: null, app: null },
      { metrics: { scrape_token: " " } },
    ]) {
      const { file, fallbacks } = read(raw);
      expect(file.metrics.scrape_token).toBe("");
      expect(file.app.sandbox_dir).toBe("user_sandboxes");
      expect(fallbacks).toEqual([]);
    }
  });

  it("read a file that still holds the retired daily report keys: they are ignored, with no fallback", () => {
    const { file, fallbacks } = read({
      maintenance: { hour: 3, daily_digest_enabled: true, daily_report_retention_days: 200 },
    });
    expect(file.maintenance.hour).toBe(3);
    expect(file.maintenance).not.toHaveProperty("daily_digest_enabled");
    expect(file.maintenance).not.toHaveProperty("daily_report_retention_days");
    expect(fallbacks).toEqual([]);
  });

  it("keep the scrape token as written and fall back to no token (scraping off) when it is not text", () => {
    expect(read({ metrics: { scrape_token: " tok " } }).file.metrics.scrape_token).toBe(" tok ");
    const bad = read({ metrics: { scrape_token: 12 } });
    expect(bad.file.metrics.scrape_token).toBe("");
    expect(bad.fallbacks).toEqual([
      { path: "metrics.scrape_token", reason: "expected text", restrictive: false },
    ]);
  });

  it("read a file that still holds the retired uploads folder: it is ignored, with no fallback", () => {
    const { file, fallbacks } = read({ app: { upload_dir: "data/up" } });
    expect(file.app).not.toHaveProperty("upload_dir");
    expect(fallbacks).toEqual([]);
  });
});

describe("backup keys read by the operations folder of the core", () => {
  it("default to a remote backup that is off, strict about host keys, and audit included locally", () => {
    const { file, fallbacks } = read({});
    expect(file.backup.include_audit).toBe(true);
    expect(file.backup.remote).toMatchObject({
      enabled: false,
      strict_host_key_checking: true,
      connector: "sftp",
      scope: "full",
      port: 22,
      schedule_every: 1,
      schedule_unit: "days",
      timeout_sec: 300,
      include_audit: false,
    });
    expect(fallbacks).toEqual([]);
  });

  it("read the two protection flags with the restrictive value on an unreadable form", () => {
    const remote = (key: string, value: unknown) => read({ backup: { remote: { [key]: value } } });
    for (const value of [[1], "maybe", " ", {}]) {
      expect(remote("enabled", value).file.backup.remote.enabled).toBe(false);
      expect(remote("strict_host_key_checking", value).file.backup.remote.strict_host_key_checking).toBe(
        true,
      );
    }
    expect(remote("enabled", "true").file.backup.remote.enabled).toBe(true);
    expect(remote("enabled", "false").file.backup.remote.enabled).toBe(false);
    expect(remote("enabled", null).file.backup.remote.enabled).toBe(false);
    expect(remote("strict_host_key_checking", "off").file.backup.remote.strict_host_key_checking).toBe(false);
    expect(remote("strict_host_key_checking", null).file.backup.remote.strict_host_key_checking).toBe(false);
    expect(remote("strict_host_key_checking", "maybe").fallbacks).toEqual([
      { path: "backup.remote.strict_host_key_checking", reason: "expected a boolean", restrictive: true },
    ]);
  });

  it("read the port and the delays as integers, and fall back to the defaults with a trace otherwise", () => {
    const { file, fallbacks } = read({
      backup: { remote: { port: "2200", timeout_sec: "x", schedule_every: 2.9 } },
    });
    expect([
      file.backup.remote.port,
      file.backup.remote.timeout_sec,
      file.backup.remote.schedule_every,
    ]).toEqual([2200, 300, 2]);
    expect(fallbacks.map((f) => f.path).sort()).toEqual([
      "backup.remote.schedule_every",
      "backup.remote.timeout_sec",
    ]);
  });

  it("read database.pending: a saved target, or none", () => {
    expect(read({ database: { pending: { backend: "postgres" } } }).file.database.pending?.backend).toBe(
      "postgres",
    );
    expect(read({ database: { pending: null } }).file.database.pending).toBeNull();
    expect(read({ database: { pending: {} } }).file.database.pending).toBeNull();
  });
});

describe("keys read by the browser package", () => {
  const allowlist = (value: unknown) => read({ browser: { url_allowlist: value } });

  it("read the local-network allowlist as a list of texts or as text split on commas and white space", () => {
    for (const [value, expected] of [
      [undefined, []],
      [null, []],
      ["  ", []],
      [[], []],
      [
        ["a.lan", " B.lan "],
        ["a.lan", "B.lan"],
      ],
      [["a.lan", null, " "], ["a.lan"]],
      ["a.lan,b.lan", ["a.lan", "b.lan"]],
      ["a.lan b.lan", ["a.lan", "b.lan"]],
      [" a.lan ,\tb.lan\n", ["a.lan", "b.lan"]],
    ] as const) {
      const { file, fallbacks } = allowlist(value);
      expect(file.browser.url_allowlist, JSON.stringify(value)).toEqual(expected);
      expect(fallbacks).toEqual([]);
    }
  });

  it("make an allowlist of another form unreadable (its reader refuses the local network), with a trace", () => {
    for (const value of [false, 0, 5, true, {}, { "a.lan": 1 }, ["a.lan", 5], [["a.lan"]]]) {
      const { file, fallbacks } = allowlist(value);
      expect(file.browser.url_allowlist, JSON.stringify(value)).toBe(UNREADABLE);
      expect(fallbacks).toEqual([
        { path: "browser.url_allowlist", reason: "expected a list of texts or text", restrictive: true },
      ]);
    }
  });

  it("read the AX site aliases by port and drop the entries that are not text or an integer", () => {
    const aliases = (value: unknown) => read({ app: { ax_site_aliases: value } });
    expect(aliases(undefined).file.app.ax_site_aliases).toEqual({});
    expect(aliases({ "8443": "portal", "9000": 5 }).file.app.ax_site_aliases).toEqual({
      "8443": "portal",
      "9000": "5",
    });
    for (const entry of [null, "", true, 1.5, ["x"]]) {
      const { file } = aliases({ "8443": entry, "9000": "ok" });
      expect(file.app.ax_site_aliases, JSON.stringify(entry)).toEqual({ "9000": "ok" });
    }
    const bad = aliases(["x"]);
    expect(bad.file.app.ax_site_aliases).toEqual({});
    expect(bad.fallbacks).toEqual([
      { path: "app.ax_site_aliases", reason: "expected an object", restrictive: false },
    ]);
  });

  it("read the AX dedup flag as a boolean, 0/1 or a word, and fall back to off with a trace otherwise", () => {
    const dedup = (value: unknown) => read({ app: { ax_dedup_any_ip: value } });
    for (const [value, expected] of [
      [undefined, false],
      [null, false],
      [true, true],
      [1, true],
      ["oui", true],
      ["false", false],
      [0, false],
    ] as const)
      expect(dedup(value).file.app.ax_dedup_any_ip, JSON.stringify(value)).toBe(expected);
    const bad = dedup([1]);
    expect(bad.file.app.ax_dedup_any_ip).toBe(false);
    expect(bad.fallbacks).toEqual([
      { path: "app.ax_dedup_any_ip", reason: "expected a boolean", restrictive: false },
    ]);
  });
});

describe("database.generation (read by the database start)", () => {
  const generation = (value: unknown) => read({ database: { generation: value } });

  it("reads a whole number, its digits or a fraction's integer part, and defaults to 0 when absent or blank", () => {
    for (const [value, expected] of [
      [undefined, 0],
      [null, 0],
      [" ", 0],
      [3, 3],
      [" 4 ", 4],
      [3.7, 3],
    ] as const)
      expect(generation(value).file.database.generation, JSON.stringify(value)).toBe(expected);
  });

  it("falls back to 0 with a trace for any other form", () => {
    for (const value of ["x", true, [3], { a: 1 }, "1_0"]) {
      const { file, fallbacks } = generation(value);
      expect(file.database.generation, JSON.stringify(value)).toBe(0);
      expect(fallbacks.map((f) => f.path)).toEqual(["database.generation"]);
    }
  });
});
