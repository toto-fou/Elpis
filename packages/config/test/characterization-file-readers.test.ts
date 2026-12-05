// SPDX-License-Identifier: MIT
/** packages/config/test/characterization-file-readers.test.ts — how the package reads the local token file, words the database backend messages, copies config.json for a writer and assigns the hot settings on a reload. */
import { DOSSIER_TEST } from "./environnement";

import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { parseConfigFile } from "../src/config-file-schema";
import {
  config,
  readConfigJson,
  reinitialiserCaches,
  reloadCompressionConfigFromDisk,
  reloadDesktopConfigFromDisk,
  reloadMemoryConfigFromDisk,
  surchargerConfig,
} from "../src/index";
import {
  calculerReglages,
  compressionHotSettings,
  desktopHotSettings,
  lireJetonLocal,
  memoryHotSettings,
  retiredBackendMessage,
} from "../src/reglages";

let folder = "";
let file = "";
let restore: () => void = () => undefined;

beforeEach(() => {
  folder = realpathSync(mkdtempSync(path.join(DOSSIER_TEST, "readers-")));
  file = path.join(folder, "config.json");
  writeFileSync(file, "{}");
  restore = surchargerConfig({ CONFIG_JSON_PATH: file });
  reinitialiserCaches();
});

afterEach(() => {
  restore();
  reinitialiserCaches();
  vi.restoreAllMocks();
});

afterAll(() => {
  rmSync(DOSSIER_TEST, { recursive: true, force: true });
});

describe("local token file: its first line, trimmed", () => {
  /** File text → the token read. */
  const ROWS: [string, string][] = [
    ["tok\n", "tok"],
    ["tok", "tok"],
    ["", ""],
    ["\ntok", ""],
    ["  tok  \nsecond", "tok"],
    ["tok\r\nsecond", "tok"],
    ["tok\rsecond", "tok"],
    ["tok\u000bsecond", "tok\u000bsecond"],
    ["tok\u000csecond", "tok\u000csecond"],
    ["tok\u001csecond", "tok\u001csecond"],
    ["tok\u0085second", "tok\u0085second"],
    [`tok${String.fromCharCode(0x2028)}second`, `tok${String.fromCharCode(0x2028)}second`],
    ["tok\u001fsecond", "tok\u001fsecond"],
  ];
  it("per file text", () => {
    const read = ROWS.map(([text], i) => {
      const tokenFile = path.join(folder, `token-${i}`);
      writeFileSync(tokenFile, text);
      return lireJetonLocal(tokenFile);
    });
    expect(read).toEqual(ROWS.map(([, token]) => token));
  });
});

describe("database backend messages", () => {
  it("a retired backend is quoted in the message", () => {
    expect(retiredBackendMessage("mysql").split(" (")[0]).toBe('moteur de base "mysql"');
    expect(retiredBackendMessage("mariadb").split(" (")[0]).toBe('moteur de base "mariadb"');
  });

  it("an unknown backend: one warning quoting it, SQLite used", () => {
    const lines: string[] = [];
    vi.spyOn(process.stderr, "write").mockImplementation((chunk: string | Uint8Array) => {
      lines.push(String(chunk));
      return true;
    });
    const env = {
      ...process.env,
      APP_DB_BACKEND: "Oracle",
      APP_SESSION_SECRET: "a-session-secret-long-enough-for-the-check-0123456789",
    };
    const { reglages: settings } = calculerReglages(env, {}, folder, file);
    expect(settings.DB_BACKEND).toBe("sqlite");
    expect(lines.filter((l) => l.includes("inconnu"))).toEqual([
      '[config] database.backend="oracle" inconnu — SQLite utilisé.\n',
    ]);
  });
});

describe("readConfigJson: a writable copy of the file as read", () => {
  it("own keys in file order (integer keys first), a key named __proto__ kept as an own key, non-finite numbers kept", () => {
    writeFileSync(file, '{"b": 1, "2": {"k": [1, {"x": 2}]}, "__proto__": {"p": 1}, "n": NaN}');
    reinitialiserCaches();
    const copy = readConfigJson();
    expect(Object.keys(copy)).toEqual(["2", "b", "__proto__", "n"]);
    expect(Object.hasOwn(copy, "__proto__")).toBe(true);
    expect(Object.getPrototypeOf(copy)).toBe(Object.prototype);
    expect(Number.isNaN(copy["n"])).toBe(true);
    expect(JSON.stringify(copy)).toBe('{"2":{"k":[1,{"x":2}]},"b":1,"__proto__":{"p":1},"n":null}');
    expect(Object.isFrozen(copy) || Object.isFrozen(copy["2"])).toBe(false);
  });
});

describe("hot reloads assign every key of their group, and only those", () => {
  const FILE = {
    vision: { endpoint_url: "http://v", format: "LLM-Chat", passes: 3, response_map: { a: "b" } },
    desktop: { agent_timeout_sec: 40, targets: [{ name: "pc", agent_url: "http://pc/" }] },
    llm: {
      compression: { enabled: false, keep_recent_turns: 9, endpoint_url: "http://c" },
      compaction: { threshold_pct: 70, buffer_tokens: 100 },
      prune: { enabled: false, min_tokens: 50 },
    },
    memory: { enabled: false, memory_char_limit: 900, user_char_limit: 800 },
  };
  const GROUPS: [string, () => boolean, Record<string, unknown>][] = [
    [
      "desktop",
      () => reloadDesktopConfigFromDisk(true),
      desktopHotSettings(process.env, parseConfigFile(FILE).file),
    ],
    [
      "compression",
      () => reloadCompressionConfigFromDisk(true),
      compressionHotSettings(process.env, parseConfigFile(FILE).file),
    ],
    [
      "memory",
      () => reloadMemoryConfigFromDisk(true),
      memoryHotSettings(process.env, parseConfigFile(FILE).file),
    ],
  ];
  it.each(GROUPS)("%s", (_name, reload, group) => {
    writeFileSync(file, JSON.stringify(FILE));
    reinitialiserCaches();
    const before: Record<string, unknown> = { ...config };
    expect(reload()).toBe(true);
    const after: Record<string, unknown> = { ...config };
    const changed = Object.keys(after).filter((k) => JSON.stringify(after[k]) !== JSON.stringify(before[k]));
    expect(changed.every((k) => Object.hasOwn(group, k))).toBe(true);
    for (const [k, v] of Object.entries(group)) expect(after[k], k).toEqual(v);
    Object.assign(config, before);
  });
});
