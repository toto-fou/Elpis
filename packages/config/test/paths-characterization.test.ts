// SPDX-License-Identifier: MIT
/** packages/config/test/paths-characterization.test.ts — where the settings put the instance's files (config.json, base, key files, data folders, prompts) for odd spellings, links and `..`, and how the config readers treat missing, looping or undecodable files. */
import { DOSSIER_TEST } from "./environnement";

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { readJsonFile, resolveConfigJsonPath, resolvePath, resolveRel } from "../src/brut";
import { lireConfigDisque, mettreAJourConfigJson } from "../src/config-json";
import { surchargerConfig } from "../src/index";
import { calculerReglages, lireJetonLocal } from "../src/reglages";
import { dbPassword, writeTextAtomic } from "../src/vivant";

/** Tree of each test, written `{T}` in the rows: `real/inner`, `real/db`, `root` (`{R}`) holding `deep` → ../real/inner and `link` → ../real; at the top `deep` → real/inner, `link` → real, `loop` → itself. */
let T = "";
const R = (): string => path.join(T, "root");
const INVALID_UTF8 = Buffer.from([0x61, 0xff, 0x62]);

beforeEach(() => {
  T = realpathSync(mkdtempSync(path.join(DOSSIER_TEST, "paths-")));
  mkdirSync(path.join(T, "real", "inner"), { recursive: true });
  mkdirSync(path.join(T, "real", "db"), { recursive: true });
  mkdirSync(path.join(T, "root"));
  symlinkSync("../real/inner", path.join(T, "root", "deep"));
  symlinkSync("../real", path.join(T, "root", "link"));
  symlinkSync("real/inner", path.join(T, "deep"));
  symlinkSync("real", path.join(T, "link"));
  symlinkSync("loop", path.join(T, "loop"));
});

afterAll(() => {
  rmSync(DOSSIER_TEST, { recursive: true, force: true });
});

const withT = (s: string): string => s.replaceAll("{T}", T);
const withoutT = (s: string): string => s.replaceAll(T, "{T}");

describe("resolveRel: absolute value kept as written (empty and `.` parts dropped), relative one resolved under the root", () => {
  const rows: [string, string][] = [
    ["", ""],
    ["/abs//x/./y/", "/abs/x/y"],
    ["//abs/x", "/abs/x"],
    ["{T}/deep/../x", "{T}/deep/../x"],
    ["x/./y//", "{T}/root/x/y"],
    ["deep/../x", "{T}/real/x"],
    ["../x", "{T}/x"],
    ["link", "{T}/real"],
  ];
  it.each(rows)("%j → %j", (given, expected) => {
    expect(withoutT(resolveRel(withT(given), R()))).toBe(expected);
  });
});

describe("resolvePath: the value (or the default) resolved physically, relative to the root", () => {
  const rows: [string, string, string][] = [
    ["", "d/./e", "{T}/root/d/e"],
    ["/abs//x/./", "d", "/abs/x"],
    ["{T}/deep/../x", "d", "{T}/real/x"],
    ["deep/../x", "d", "{T}/real/x"],
    ["/{T}/link", "d", "{T}/real"],
    ["{T}/loop/x", "d", "{T}/loop/x"],
  ];
  it.each(rows)("%j (default %j) → %j", (given, fallback, expected) => {
    expect(withoutT(resolvePath(withT(given), fallback, R()))).toBe(expected);
  });
});

describe("resolveConfigJsonPath: APP_CONFIG_PATH, else <root>/config.json, links followed", () => {
  const rows: [Record<string, string>, string, string][] = [
    [{}, "{T}/root", "{T}/root/config.json"],
    [{ APP_CONFIG_PATH: "{T}/link/c.json" }, "{T}/root", "{T}/real/c.json"],
    [{ APP_CONFIG_PATH: "" }, "{T}/link", "{T}/real/config.json"],
  ];
  it.each(rows)("%j under %j → %j", (env, root, expected) => {
    const e = Object.fromEntries(Object.entries(env).map(([k, v]) => [k, withT(v)]));
    expect(withoutT(resolveConfigJsonPath(e, withT(root)))).toBe(expected);
  });
});

describe("files placed beside the base: APP_DB_PATH spelling → base, local token, data folders, session secret", () => {
  type Row = [string, Record<string, string>];
  const rows: Row[] = [
    [
      "{T}/deep/../db//./app.db",
      {
        DB_PATH: "{T}/deep/../db/app.db",
        LOCAL_MCP_TOKEN_FILE: "{T}/real/db/.local_mcp_token",
        MCP_SERVERS_DIR: "{T}/real/db/mcp_custom_servers",
        USER_SKILLS_DIR: "{T}/real/db/user_skills",
        SKINS_DIR: "{T}/real/db/user_skins",
        secret: "{T}/real/db/.session_secret",
      },
    ],
    [
      "deep/../db/app.db",
      {
        DB_PATH: "{T}/real/db/app.db",
        LOCAL_MCP_TOKEN_FILE: "{T}/real/db/.local_mcp_token",
        MCP_SERVERS_DIR: "{T}/real/db/mcp_custom_servers",
        USER_SKILLS_DIR: "{T}/real/db/user_skills",
        SKINS_DIR: "{T}/real/db/user_skins",
        secret: "{T}/real/db/.session_secret",
      },
    ],
    [
      "{T}/real/db/app.db/",
      {
        DB_PATH: "{T}/real/db/app.db",
        LOCAL_MCP_TOKEN_FILE: "{T}/real/db/.local_mcp_token",
        MCP_SERVERS_DIR: "{T}/real/db/mcp_custom_servers",
        USER_SKILLS_DIR: "{T}/real/db/user_skills",
        SKINS_DIR: "{T}/real/db/user_skins",
        secret: "{T}/real/db/.session_secret",
      },
    ],
    [
      "/{T}/real/db/app.db",
      {
        DB_PATH: "{T}/real/db/app.db",
        LOCAL_MCP_TOKEN_FILE: "{T}/real/db/.local_mcp_token",
        MCP_SERVERS_DIR: "{T}/real/db/mcp_custom_servers",
        USER_SKILLS_DIR: "{T}/real/db/user_skills",
        SKINS_DIR: "{T}/real/db/user_skins",
        secret: "{T}/real/db/.session_secret",
      },
    ],
    [
      "user_db/app.db",
      {
        DB_PATH: "{T}/root/user_db/app.db",
        LOCAL_MCP_TOKEN_FILE: "{T}/root/user_db/.local_mcp_token",
        MCP_SERVERS_DIR: "{T}/mcp_custom_servers",
        USER_SKILLS_DIR: "{T}/root/user_skills",
        SKINS_DIR: "{T}/root/user_skins",
        secret: "{T}/root/user_db/.session_secret",
      },
    ],
    [
      "{T}/real/db/.",
      {
        DB_PATH: "{T}/real/db",
        LOCAL_MCP_TOKEN_FILE: "{T}/real/.local_mcp_token",
        MCP_SERVERS_DIR: "{T}/real/mcp_custom_servers",
        USER_SKILLS_DIR: "{T}/real/user_skills",
        SKINS_DIR: "{T}/real/user_skins",
        secret: "{T}/real/.session_secret",
      },
    ],
  ];
  it.each(rows)("%j", (db, expected) => {
    mkdirSync(path.join(R(), "user_db"));
    const { reglages } = calculerReglages({ APP_DB_PATH: withT(db) }, {}, R(), path.join(T, "config.json"));
    const got: Record<string, string> = {
      DB_PATH: reglages.DB_PATH,
      LOCAL_MCP_TOKEN_FILE: reglages.LOCAL_MCP_TOKEN_FILE,
      MCP_SERVERS_DIR: reglages.MCP_SERVERS_DIR,
      USER_SKILLS_DIR: reglages.USER_SKILLS_DIR,
      SKINS_DIR: reglages.SKINS_DIR,
    };
    const secret = expected["secret"] ?? "";
    expect(Object.fromEntries(Object.entries(got).map(([k, v]) => [k, withoutT(v)]))).toEqual({
      ...expected,
      secret: undefined,
    });
    expect(existsSync(withT(secret)), secret).toBe(true);
  });

  it("a prompt file: line ends brought to `\\n`; undecodable or missing: empty", () => {
    writeFileSync(path.join(T, "p.md"), "a\r\nb\rc\n");
    writeFileSync(path.join(T, "bad.md"), INVALID_UTF8);
    const prompt = (file: string): string =>
      calculerReglages(
        { APP_DB_PATH: path.join(T, "real", "db", "app.db"), APP_SYSTEM_PROMPT_DEFAULT: path.join(T, file) },
        {},
        R(),
        path.join(T, "config.json"),
      ).reglages.SYSTEM_PROMPT_DEFAULT;
    expect(prompt("p.md")).toBe("a\nb\nc\n");
    expect(prompt("bad.md")).toBe("");
    expect(prompt("absent.md")).toBe("");
  });
});

describe("readers of key and settings files", () => {
  it("lireJetonLocal: first line, trimmed; undecodable, missing or a folder: empty", () => {
    writeFileSync(path.join(T, "tok"), " tok-1 \r\nsecond");
    writeFileSync(path.join(T, "bad"), INVALID_UTF8);
    expect(lireJetonLocal(path.join(T, "tok"))).toBe("tok-1");
    expect(lireJetonLocal(path.join(T, "bad"))).toBe("");
    expect(lireJetonLocal(path.join(T, "absent"))).toBe("");
    expect(lireJetonLocal(path.join(T, "real"))).toBe("");
  });

  it("dbPassword: `.db_password` beside DB_PATH, `..` applied after the link", () => {
    writeFileSync(path.join(T, "real", "db", ".db_password"), " pw\r\n");
    mkdirSync(path.join(T, "db"));
    writeFileSync(path.join(T, "db", ".db_password"), "lexical");
    const restore = surchargerConfig({ DB_PATH: `${T}/deep/../db/app.db` });
    const previous = process.env["APP_DB_PASSWORD"];
    delete process.env["APP_DB_PASSWORD"];
    try {
      expect(dbPassword()).toBe("pw");
      writeFileSync(path.join(T, "real", "db", ".db_password"), INVALID_UTF8);
      expect(() => dbPassword()).toThrow();
      rmSync(path.join(T, "real", "db", ".db_password"));
      expect(dbPassword()).toBe("");
    } finally {
      restore();
      if (previous !== undefined) process.env["APP_DB_PASSWORD"] = previous;
    }
  });

  it("readJsonFile: missing, a folder, undecodable, BOM or not an object → {}; CRLF read; a link loop throws", () => {
    const write = (name: string, data: string | Buffer): string => {
      writeFileSync(path.join(T, name), data);
      return path.join(T, name);
    };
    expect(readJsonFile(path.join(T, "absent.json"))).toEqual({});
    expect(readJsonFile(path.join(T, "real"))).toEqual({});
    expect(() => readJsonFile(path.join(T, "loop"))).toThrow(expect.objectContaining({ code: "ELOOP" }));
    expect(readJsonFile(write("bad.json", INVALID_UTF8))).toEqual({});
    expect(readJsonFile(write("bom.json", '\ufeff{"a": 1}'))).toEqual({});
    expect(readJsonFile(write("list.json", "[1]"))).toEqual({});
    expect(readJsonFile(write("crlf.json", '{\r\n"a": "x"\r\n}'))).toEqual({ a: "x" });
  });

  it("config.json read from disk: missing, undecodable, blank, not an object (lax and strict); a link loop throws", () => {
    const file = path.join(T, "config.json");
    const restore = surchargerConfig({ CONFIG_JSON_PATH: file });
    try {
      const both = (): [unknown, unknown] => [lireConfigDisque(), lireConfigDisque(true)];
      expect(both()).toEqual([{}, null]);
      writeFileSync(file, INVALID_UTF8);
      expect(both()).toEqual([null, null]);
      writeFileSync(file, "  ");
      expect(both()).toEqual([null, null]);
      writeFileSync(file, "[1]");
      expect(both()).toEqual([{}, null]);
      writeFileSync(file, '{"a": 1}');
      expect(both()).toEqual([{ a: 1 }, { a: 1 }]);
      rmSync(file);
      symlinkSync("config.json", file);
      expect(() => lireConfigDisque()).toThrow(expect.objectContaining({ code: "ELOOP" }));
      expect(() => lireConfigDisque(true)).toThrow(expect.objectContaining({ code: "ELOOP" }));
    } finally {
      restore();
    }
  });

  it("config.json updated: undecodable refused, missing created", async () => {
    const file = path.join(T, "config.json");
    const restore = surchargerConfig({ CONFIG_JSON_PATH: file });
    try {
      const unreadable = (m: string): Error => new Error(`unreadable: ${m}`);
      await mettreAJourConfigJson((c) => Object.assign(c, { a: 1 }), unreadable);
      expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ a: 1 });
      writeFileSync(file, INVALID_UTF8);
      await expect(mettreAJourConfigJson((c) => Object.assign(c, { b: 2 }), unreadable)).rejects.toThrow();
      expect(readFileSync(file)).toEqual(INVALID_UTF8);
    } finally {
      restore();
    }
  });

  it("writeTextAtomic: written where the file system puts it (`..` after a link), no temporary left", () => {
    writeTextAtomic(`${T}/deep/../w/f.txt`, "x");
    expect(readFileSync(path.join(T, "real", "w", "f.txt"), "utf8")).toBe("x");
    expect(readdirSync(path.join(T, "real", "w"))).toEqual(["f.txt"]);
  });
});
