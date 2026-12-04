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

/** Tree of each test, written `{T}` in the rows: `reel/sous`, `reel/db`, `racine` (`{R}`) holding `profond` → ../reel/sous and `lien` → ../reel; at the top `profond` → reel/sous, `lien` → reel, `boucle` → itself. */
let T = "";
const R = (): string => path.join(T, "racine");
const INVALID_UTF8 = Buffer.from([0x61, 0xff, 0x62]);

beforeEach(() => {
  T = realpathSync(mkdtempSync(path.join(DOSSIER_TEST, "paths-")));
  mkdirSync(path.join(T, "reel", "sous"), { recursive: true });
  mkdirSync(path.join(T, "reel", "db"), { recursive: true });
  mkdirSync(path.join(T, "racine"));
  symlinkSync("../reel/sous", path.join(T, "racine", "profond"));
  symlinkSync("../reel", path.join(T, "racine", "lien"));
  symlinkSync("reel/sous", path.join(T, "profond"));
  symlinkSync("reel", path.join(T, "lien"));
  symlinkSync("boucle", path.join(T, "boucle"));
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
    ["//abs/x", "//abs/x"],
    ["{T}/profond/../x", "{T}/profond/../x"],
    ["x/./y//", "{T}/racine/x/y"],
    ["profond/../x", "{T}/reel/x"],
    ["../x", "{T}/x"],
    ["lien", "{T}/reel"],
  ];
  it.each(rows)("%j → %j", (given, expected) => {
    expect(withoutT(resolveRel(withT(given), R()))).toBe(expected);
  });
});

describe("resolvePath: the value (or the default) resolved physically, relative to the root", () => {
  const rows: [string, string, string][] = [
    ["", "d/./e", "{T}/racine/d/e"],
    ["/abs//x/./", "d", "/abs/x"],
    ["{T}/profond/../x", "d", "{T}/reel/x"],
    ["profond/../x", "d", "{T}/reel/x"],
    ["/{T}/lien", "d", "{T}/reel"],
    ["{T}/boucle/x", "d", "{T}/boucle/x"],
  ];
  it.each(rows)("%j (default %j) → %j", (given, fallback, expected) => {
    expect(withoutT(resolvePath(withT(given), fallback, R()))).toBe(expected);
  });
});

describe("resolveConfigJsonPath: APP_CONFIG_PATH, else <root>/config.json, links followed", () => {
  const rows: [Record<string, string>, string, string][] = [
    [{}, "{T}/racine", "{T}/racine/config.json"],
    [{ APP_CONFIG_PATH: "{T}/lien/c.json" }, "{T}/racine", "{T}/reel/c.json"],
    [{ APP_CONFIG_PATH: "" }, "{T}/lien", "{T}/reel/config.json"],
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
      "{T}/profond/../db//./app.db",
      {
        DB_PATH: "{T}/profond/../db/app.db",
        LOCAL_MCP_TOKEN_FILE: "{T}/reel/db/.local_mcp_token",
        MCP_SERVERS_DIR: "{T}/reel/db/mcp_custom_servers",
        USER_SKILLS_DIR: "{T}/reel/db/user_skills",
        SKINS_DIR: "{T}/reel/db/user_skins",
        secret: "{T}/reel/db/.session_secret",
      },
    ],
    [
      "profond/../db/app.db",
      {
        DB_PATH: "{T}/reel/db/app.db",
        LOCAL_MCP_TOKEN_FILE: "{T}/reel/db/.local_mcp_token",
        MCP_SERVERS_DIR: "{T}/reel/db/mcp_custom_servers",
        USER_SKILLS_DIR: "{T}/reel/db/user_skills",
        SKINS_DIR: "{T}/reel/db/user_skins",
        secret: "{T}/reel/db/.session_secret",
      },
    ],
    [
      "{T}/reel/db/app.db/",
      {
        DB_PATH: "{T}/reel/db/app.db",
        LOCAL_MCP_TOKEN_FILE: "{T}/reel/db/.local_mcp_token",
        MCP_SERVERS_DIR: "{T}/reel/db/mcp_custom_servers",
        USER_SKILLS_DIR: "{T}/reel/db/user_skills",
        SKINS_DIR: "{T}/reel/db/user_skins",
        secret: "{T}/reel/db/.session_secret",
      },
    ],
    [
      "/{T}/reel/db/app.db",
      {
        DB_PATH: "/{T}/reel/db/app.db",
        LOCAL_MCP_TOKEN_FILE: "{T}/reel/db/.local_mcp_token",
        MCP_SERVERS_DIR: "{T}/reel/db/mcp_custom_servers",
        USER_SKILLS_DIR: "{T}/reel/db/user_skills",
        SKINS_DIR: "{T}/reel/db/user_skins",
        secret: "{T}/reel/db/.session_secret",
      },
    ],
    [
      "user_db/app.db",
      {
        DB_PATH: "{T}/racine/user_db/app.db",
        LOCAL_MCP_TOKEN_FILE: "{T}/racine/user_db/.local_mcp_token",
        MCP_SERVERS_DIR: "{T}/mcp_custom_servers",
        USER_SKILLS_DIR: "{T}/racine/user_skills",
        SKINS_DIR: "{T}/racine/user_skins",
        secret: "{T}/racine/user_db/.session_secret",
      },
    ],
    [
      "{T}/reel/db/.",
      {
        DB_PATH: "{T}/reel/db",
        LOCAL_MCP_TOKEN_FILE: "{T}/reel/.local_mcp_token",
        MCP_SERVERS_DIR: "{T}/reel/mcp_custom_servers",
        USER_SKILLS_DIR: "{T}/reel/user_skills",
        SKINS_DIR: "{T}/reel/user_skins",
        secret: "{T}/reel/.session_secret",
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
        { APP_DB_PATH: path.join(T, "reel", "db", "app.db"), APP_SYSTEM_PROMPT_DEFAULT: path.join(T, file) },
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
    expect(lireJetonLocal(path.join(T, "reel"))).toBe("");
  });

  it("dbPassword: `.db_password` beside DB_PATH, `..` applied after the link", () => {
    writeFileSync(path.join(T, "reel", "db", ".db_password"), " pw\r\n");
    mkdirSync(path.join(T, "db"));
    writeFileSync(path.join(T, "db", ".db_password"), "lexical");
    const restore = surchargerConfig({ DB_PATH: `${T}/profond/../db/app.db` });
    const previous = process.env["APP_DB_PASSWORD"];
    delete process.env["APP_DB_PASSWORD"];
    try {
      expect(dbPassword()).toBe("pw");
      writeFileSync(path.join(T, "reel", "db", ".db_password"), INVALID_UTF8);
      expect(() => dbPassword()).toThrow();
      rmSync(path.join(T, "reel", "db", ".db_password"));
      expect(dbPassword()).toBe("");
    } finally {
      restore();
      if (previous !== undefined) process.env["APP_DB_PASSWORD"] = previous;
    }
  });

  it("readJsonFile: missing, a folder, a link loop, undecodable, BOM or not an object → {}; CRLF read", () => {
    const write = (name: string, data: string | Buffer): string => {
      writeFileSync(path.join(T, name), data);
      return path.join(T, name);
    };
    expect(readJsonFile(path.join(T, "absent.json"))).toEqual({});
    expect(readJsonFile(path.join(T, "reel"))).toEqual({});
    expect(readJsonFile(path.join(T, "boucle"))).toEqual({});
    expect(readJsonFile(write("bad.json", INVALID_UTF8))).toEqual({});
    expect(readJsonFile(write("bom.json", '﻿{"a": 1}'))).toEqual({});
    expect(readJsonFile(write("list.json", "[1]"))).toEqual({});
    expect(readJsonFile(write("crlf.json", '{\r\n"a": "x"\r\n}'))).toEqual({ a: "x" });
  });

  it("config.json read from disk: missing, link loop, undecodable, blank, not an object (lax and strict)", () => {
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
      expect(both()).toEqual([{}, null]);
    } finally {
      restore();
    }
  });

  it("config.json updated: undecodable refused, missing created", async () => {
    const file = path.join(T, "config.json");
    const restore = surchargerConfig({ CONFIG_JSON_PATH: file });
    try {
      const illisible = (m: string): Error => new Error(`unreadable: ${m}`);
      await mettreAJourConfigJson((c) => Object.assign(c, { a: 1 }), illisible);
      expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ a: 1 });
      writeFileSync(file, INVALID_UTF8);
      await expect(mettreAJourConfigJson((c) => Object.assign(c, { b: 2 }), illisible)).rejects.toThrow();
      expect(readFileSync(file)).toEqual(INVALID_UTF8);
    } finally {
      restore();
    }
  });

  it("writeTextAtomic: written where the file system puts it (`..` after a link), no temporary left", () => {
    writeTextAtomic(`${T}/profond/../w/f.txt`, "x");
    expect(readFileSync(path.join(T, "reel", "w", "f.txt"), "utf8")).toBe("x");
    expect(readdirSync(path.join(T, "reel", "w"))).toEqual(["f.txt"]);
  });
});
