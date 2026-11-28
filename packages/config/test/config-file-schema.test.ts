// SPDX-License-Identifier: MIT
/** packages/config/test/config-file-schema.test.ts — config.json read by its schema: accepted forms, fail-closed keys, fallbacks named by path, traces once while a key keeps failing, and 10,000 arbitrary files that never break the parse. */
import { DOSSIER_TEST } from "./environnement";

import { mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";

import { brancherJournal } from "@elpis/common";

import { configFileSchema, parseConfigFile, UNREADABLE } from "../src/config-file-schema";
import { envFlag, envInt } from "../src/env";
import {
  calculerReglages,
  configFile,
  configFileOf,
  reinitialiserCaches,
  surchargerConfig,
} from "../src/index";

const RACINE = realpathSync(path.resolve(import.meta.dirname, "..", "..", ".."));
const warnings: string[] = [];

beforeEach(() => {
  reinitialiserCaches();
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
  reinitialiserCaches();
});

afterAll(() => {
  rmSync(DOSSIER_TEST, { recursive: true, force: true });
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

  it("office_preview: defaults, integers, and max_mb as a table of megabytes where an unreadable entry is left out", () => {
    const d = read({}).file.office_preview;
    expect([
      d.isolation,
      d.soffice_bin,
      d.cache_dir,
      d.timeout_s,
      d.slots,
      d.max_pages,
      d.cache_ttl_days,
    ]).toEqual(["auto", "", "", 60, 2, 300, 14]);
    expect(d.max_mb).toEqual({});
    const r = read({
      office_preview: { max_pages: "40", slots: 7.5, max_mb: { docx: "5", xlsx: "nan", pdf: 0.5 } },
    });
    expect([r.file.office_preview.max_pages, r.file.office_preview.slots]).toEqual([40, 7]);
    expect(r.file.office_preview.max_mb).toEqual({ docx: 5, pdf: 0.5 });
    expect(r.fallbacks.map((f) => f.path).sort()).toEqual(["office_preview.max_mb", "office_preview.slots"]);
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
});

describe("keys that guard a protection fail closed", () => {
  /** [path, default, restrictive value, an unreadable value]. */
  const GUARDED: readonly (readonly [string, unknown, unknown, unknown])[] = [
    ["security.session.same_site", "lax", "strict", "laxiste"],
    ["database.tls", "off", "require", 5],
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
      "executors.network_profiles",
      false,
      true,
      (v) => ({ executors: { network_profiles: [{ id: "web", name: "W", block_lan: v }] } }),
      (f) => f.executors.network_profiles[0]?.block_lan,
    ],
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
      "security.https.enabled",
      false,
      true,
      (v) => ({ security: { https: { enabled: v } } }),
      (f) => f.security.https.enabled,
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
    restore = surchargerConfig({ CONFIG_JSON_PATH: file });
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
    calculerReglages({ APP_SERVICE: "toolhost" }, { llama: { timeout_sec: SECRET } }, RACINE, file);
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
    reinitialiserCaches();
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

describe("10,000 arbitrary files", () => {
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
    for (const section of [undefined, null, {}, "x", 5, [1]]) {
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
        network_mode: "",
        network_allowlist: [],
        disk: { warn_pct: 85, refuse_pct: 97 },
      });
    }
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
      [null, false],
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
    ]).toEqual(["all", "all", ""]);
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
      "allow_sudo", "network_mode", "network_allowlist", "disk", "__proto__",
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
  });
});

describe("session settings and token policy keys (read by packages/auth)", () => {
  const session = (key: string, value: unknown) => read({ security: { session: { [key]: value } } });
  const tokens = (key: string, value: unknown) => read({ mcp: { tokens: { [key]: value } } });

  it("session guards: a missing key takes the default; null, blank text or an unreadable value take the restrictive value, traced", () => {
    expect(read({}).file.security.session).toMatchObject({ idle_timeout_sec: 0, global_min_ts: 0 });
    for (const value of [null, "", " ", "abc", true, [1], "1800.5"]) {
      const idle = session("idle_timeout_sec", value);
      expect(idle.file.security.session.idle_timeout_sec).toBe(1);
      expect(idle.fallbacks.map((f) => [f.path, f.restrictive])).toEqual([
        ["security.session.idle_timeout_sec", true],
      ]);
    }
    for (const value of [null, "", "abc", true, "nan", "inf", [1]]) {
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

describe("keys read by the observability and operations folders of the core", () => {
  it("take their defaults when absent, null or blank", () => {
    for (const raw of [
      {},
      { maintenance: null, metrics: null, app: null },
      { metrics: { scrape_token: " " } },
    ]) {
      const { file, fallbacks } = read(raw);
      expect(file.metrics.scrape_token).toBe("");
      expect(file.maintenance.daily_digest_enabled).toBe(true);
      expect(file.app.upload_dir).toBe("user_db/uploads");
      expect(fallbacks).toEqual([]);
    }
  });

  it("read the digest flag as a boolean, 0/1 or a word, and fall back to enabled with a trace otherwise", () => {
    const digest = (value: unknown) => read({ maintenance: { daily_digest_enabled: value } });
    for (const [value, expected] of [
      [false, false],
      [0, false],
      ["off", false],
      [" No ", false],
      [1, true],
      ["yes", true],
    ] as const)
      expect(digest(value).file.maintenance.daily_digest_enabled).toBe(expected);
    const bad = digest([1]);
    expect(bad.file.maintenance.daily_digest_enabled).toBe(true);
    expect(bad.fallbacks).toEqual([
      { path: "maintenance.daily_digest_enabled", reason: "expected a boolean", restrictive: false },
    ]);
  });

  it("keep the scrape token as written and fall back to no token (scraping off) when it is not text", () => {
    expect(read({ metrics: { scrape_token: " tok " } }).file.metrics.scrape_token).toBe(" tok ");
    const bad = read({ metrics: { scrape_token: 12 } });
    expect(bad.file.metrics.scrape_token).toBe("");
    expect(bad.fallbacks).toEqual([
      { path: "metrics.scrape_token", reason: "expected text", restrictive: false },
    ]);
  });

  it("fall back to the default uploads folder when upload_dir is not text", () => {
    expect(read({ app: { upload_dir: "data/up" } }).file.app.upload_dir).toBe("data/up");
    expect(read({ app: { upload_dir: ["x"] } }).file.app.upload_dir).toBe("user_db/uploads");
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

  it("read database.pending.backend as text", () => {
    expect(read({ database: { pending: { backend: "postgres" } } }).file.database.pending.backend).toBe(
      "postgres",
    );
    expect(read({ database: { pending: null } }).file.database.pending.backend).toBe("");
  });
});
