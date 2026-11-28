// SPDX-License-Identifier: MIT
/** apps/core/test/apparence-formes.test.ts — forms the skins read and write: the `skins.*` keys of config.json, the built-in registries, stored manifests, the state writes. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { brancherJournal } from "@elpis/common";
import { config, invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { persoActif, persoMax } from "../src/appearance/comptes-perso";
import { parseAliasTable, parseBuiltinRegistry, parseMascotRegistry } from "../src/appearance/skin-schema";
import { setState } from "../src/appearance/ecritures";
import {
  aliasDe,
  builtinSkins,
  defaultSkin,
  isEnabled,
  listSkins,
  mascotsCatalogue,
  normalizeManifest,
  paletteAdmise,
  pluginSkins,
  resolveUserSkin,
  SkinError,
  viderCachesSkins,
} from "../src/appearance/skins";

let workDir = "";
let restore: (() => void) | null = null;

beforeEach(() => {
  workDir = mkdtempSync(join(tmpdir(), "elpis-formes-skins-"));
  mkdirSync(join(workDir, "user_skins"));
  writeFileSync(join(workDir, "config.json"), "{}");
  restore = surchargerConfig({
    CONFIG_JSON_PATH: join(workDir, "config.json"),
    SKINS_DIR: join(workDir, "user_skins"),
  });
  viderCachesSkins();
  invalidateConfigCache();
});

afterEach(() => {
  restore?.();
  viderCachesSkins();
  invalidateConfigCache();
  rmSync(workDir, { recursive: true, force: true });
});

function writeConfig(skins: unknown): void {
  writeFileSync(config.CONFIG_JSON_PATH, JSON.stringify({ skins }));
  invalidateConfigCache();
}

describe("skins.user_custom and skins.user_max", () => {
  const custom: [string, unknown, boolean][] = [
    ["absent", undefined, true],
    ["true", true, true],
    ["false", false, false],
    ["null", null, false],
    ["0", 0, false],
    ["1", 1, true],
    ["text false", "false", false],
    ["text off", "off", false],
    ["text yes", "yes", true],
    ["empty text", "", false],
    ["list", [], false],
    ["object", {}, false],
  ];
  it.each(custom)("user_custom %s", (_name, value, expected) => {
    writeConfig(value === undefined ? {} : { user_custom: value });
    expect(persoActif()).toBe(expected);
  });

  const max: [string, unknown, number][] = [
    ["absent", undefined, 10],
    ["0", 0, 0],
    ["5", 5, 5],
    ["1000", 1000, 1000],
    ["negative", -1, 0],
    ["fraction", 2.5, 2],
    ["integral float", 3.0, 3],
    ["text", "5", 5],
    ["null", null, 0],
    ["true", true, 0],
    ["word", "abc", 0],
  ];
  it.each(max)("user_max %s", (_name, value, expected) => {
    writeConfig(value === undefined ? {} : { user_max: value });
    expect(persoMax()).toBe(expected);
  });
});

describe("skins.default", () => {
  const defaults: [string, unknown, string][] = [
    ["absent", undefined, "elpis"],
    ["elpis", "elpis", "elpis"],
    ["built-in", "kiki", "kiki"],
    ["slate (empty id)", "", ""],
    ["unknown", "nope", "elpis"],
    ["padded", " kiki ", "elpis"],
    ["number", 5, "elpis"],
    ["null", null, "elpis"],
    ["list", ["kiki"], "elpis"],
    ["merged alias", "parchemin", "elpis"],
  ];
  it.each(defaults)("default %s", (_name, value, expected) => {
    writeConfig(value === undefined ? {} : { default: value });
    expect(defaultSkin()).toBe(expected);
  });
});

describe("skins.enabled", () => {
  // kiki is off by default, llamacpp is on by default.
  const choices: [string, unknown, boolean, boolean][] = [
    ["true", true, true, true],
    ["false", false, false, false],
    ["null", null, false, false],
    ["1", 1, true, true],
    ["0", 0, false, false],
    ["text true", "true", true, true],
    ["text false", "false", false, false],
    ["text off", "off", false, false],
    ["empty text", "", false, false],
    ["word", "x", false, false],
    ["empty list", [], false, false],
    ["list", [1], false, false],
    ["empty object", {}, false, false],
    ["object", { a: 1 }, false, false],
  ];
  it.each(choices)("entry %s", (_name, value, kiki, llama) => {
    writeConfig({ enabled: { kiki: value, llamacpp: value } });
    expect([isEnabled("kiki"), isEnabled("llamacpp")]).toEqual([kiki, llama]);
  });

  it("absent entries: built-in defaults; a non-object `enabled` is ignored", () => {
    for (const enabled of [undefined, null, 5, "x", [], ["kiki"]]) {
      writeConfig(enabled === undefined ? {} : { enabled });
      expect([isEnabled("kiki"), isEnabled("llamacpp"), isEnabled("")]).toEqual([false, true, true]);
    }
  });

  it("a non-object skins section reads as empty", () => {
    for (const section of [5, "x", [], null, true]) {
      writeConfig(section);
      expect([persoActif(), persoMax(), defaultSkin(), isEnabled("kiki")]).toEqual([
        true,
        10,
        "elpis",
        false,
      ]);
    }
  });

  it("a merged old skin that was enabled turns on its target; the default and slate stay on", () => {
    writeConfig({ enabled: { parchemin: true, elpis: false, "": false } });
    expect([isEnabled("elpis"), isEnabled("")]).toEqual([true, true]);
    expect(isEnabled("parchemin")).toBe(false);
  });

  it("a stored value other than text for an id of the file is not an unknown skin", () => {
    writeConfig({ enabled: { "unknown-skin": true, __proto__x: 1 } });
    expect(listSkins(true).map((s) => s["id"])).toEqual([
      "elpis",
      "",
      "llamacpp",
      "emeraude",
      "pingouins",
      "alize",
      "kiki",
      "veilleuse",
      "terminal",
    ]);
  });

  it("resolveUserSkin follows the choices", () => {
    writeConfig({ enabled: { kiki: true, llamacpp: false } });
    expect([
      resolveUserSkin("kiki"),
      resolveUserSkin("llamacpp"),
      resolveUserSkin(null),
      resolveUserSkin(undefined),
      resolveUserSkin("parchemin"),
      resolveUserSkin(5),
    ]).toEqual(["kiki", "elpis", "elpis", "elpis", "elpis", "elpis"]);
  });
});

/** A fake project root holding the given built-in registries. */
function projectWith(skins: unknown, mascottes?: unknown): () => void {
  const root = join(workDir, "projet");
  mkdirSync(join(root, "frontend/css/skins"), { recursive: true });
  mkdirSync(join(root, "frontend/assets/mascotte"), { recursive: true });
  writeFileSync(join(root, "frontend/css/skins/skins.json"), JSON.stringify(skins));
  if (mascottes !== undefined)
    writeFileSync(join(root, "frontend/assets/mascotte/mascottes.json"), JSON.stringify(mascottes));
  viderCachesSkins();
  return surchargerConfig({ PROJECT_ROOT: root });
}

describe("built-in skin registry", () => {
  it("an entry is read as written; the others are skipped", () => {
    const r = projectWith({
      skins: [
        { id: "", label: "Ardoise", desc: "d", sw: ["a", "b", "c"], enabled_by_default: false },
        { id: "one", label: "", sw: ["a"], brand: { name: "Un" }, mascot: "m", palettes: [{ id: "x" }] },
        { id: 5, label: "Bad id" },
        "text",
        null,
        ["list"],
        { label: "No id" },
        { id: "two", enabled_by_default: null },
        { id: "three", enabled_by_default: "false" },
        { id: "four", enabled_by_default: 0 },
      ],
    });
    try {
      expect(builtinSkins().map((s) => [s["id"], s["enabled_by_default"], s["builtin"]])).toEqual([
        ["", false, true],
        ["one", true, true],
        ["two", false, true],
        ["three", false, true],
        ["four", false, true],
      ]);
      expect(
        listSkins(true).map((s) => [s["id"], s["label"], s["desc"], s["darkBase"], s["sw"], s["enabled"]]),
      ).toEqual([
        ["", "Ardoise", "d", false, ["a", "b", "c"], true],
        ["one", "one", "", false, ["a"], true],
        ["two", "two", "", false, [], false],
        ["three", "three", "", false, [], false],
        ["four", "four", "", false, [], false],
      ]);
      expect(listSkins(true)[1]).toMatchObject({
        brand: { name: "Un" },
        mascot: "m",
        palettes: [{ id: "x" }],
      });
    } finally {
      r();
    }
  });

  it("a registry whose skins are not a list, or that has no slate, gives the two fallback skins", () => {
    for (const skins of [
      { skins: {} },
      { skins: "abc" },
      { skins: null },
      {},
      [],
      { skins: [{ id: "x" }] },
    ]) {
      const r = projectWith(skins);
      try {
        expect(builtinSkins().map((s) => s["id"])).toEqual(["elpis", ""]);
      } finally {
        r();
      }
    }
  });

  it("aliases: a valid pair is kept, the others are dropped", () => {
    const r = projectWith({
      skins: [{ id: "", label: "A" }],
      alias: {
        ok: { skin: "elpis", palette: "p" },
        nopalette: { skin: "elpis" },
        badskin: { skin: 5, palette: "p" },
        badpalette: { skin: "elpis", palette: 5 },
        notdict: "x",
        nullentry: null,
      },
    });
    try {
      expect(aliasDe("ok")).toEqual({ skin: "elpis", palette: "p" });
      expect(aliasDe("nopalette")).toEqual({ skin: "elpis", palette: "" });
      for (const k of ["badskin", "badpalette", "notdict", "nullentry", "absent", 5, null])
        expect(aliasDe(k)).toBeNull();
    } finally {
      r();
    }
  });

  it("palettes: an id is admitted only if the skin lists it", () => {
    const r = projectWith({
      skins: [
        { id: "", label: "A" },
        { id: "p", label: "P", palettes: [{ id: "" }, { id: "x" }, "y", null, { id: 5 }] },
        { id: "q", label: "Q", palettes: "x" },
      ],
    });
    try {
      expect([
        paletteAdmise("p", "x"),
        paletteAdmise("p", ""),
        paletteAdmise("p", "y"),
        paletteAdmise("p", 5),
        paletteAdmise("p", null),
        paletteAdmise("q", "x"),
        paletteAdmise("nope", "x"),
      ]).toEqual(["x", "", "", "", "", "", ""]);
    } finally {
      r();
    }
  });

  it("mascots: id and label; an unreadable label gives the id; only `apercu: false` hides", () => {
    const r = projectWith(
      { skins: [{ id: "", label: "A" }] },
      {
        mascottes: [
          { id: "a", label: "A" },
          { id: "b" },
          { id: "c", label: "", apercu: false },
          { id: "d", label: 5, apercu: 0 },
          { id: "", label: "empty id" },
          { id: 5, label: "number id" },
          "text",
          null,
          { id: "e", label: null, apercu: "false" },
        ],
      },
    );
    try {
      expect(mascotsCatalogue()).toEqual([
        { id: "a", label: "A" },
        { id: "b", label: "b" },
        { id: "c", label: "c", apercu: false },
        { id: "d", label: "d" },
        { id: "e", label: "e" },
      ]);
    } finally {
      r();
    }
  });

  it("mascots: a registry with nothing usable gives the five originals", () => {
    for (const m of [{ mascottes: [] }, { mascottes: {} }, { mascottes: [{ label: "x" }] }, {}]) {
      const r = projectWith({ skins: [{ id: "", label: "A" }] }, m);
      try {
        expect(mascotsCatalogue().map((x) => x["id"])).toEqual([
          "boite_or",
          "flamme",
          "flamme_bleue",
          "fantome",
          "elpis",
        ]);
      } finally {
        r();
      }
    }
  });
});

const BASE = { id: "brume", label: "Brume", swatch: ["#111111", "#eeeeee", "#3366ff"] };

/** An imported skin put on disk as given: what `pluginSkins` reads of it. */
function readStored(manifest: unknown, css?: string): Record<string, unknown> | null {
  const d = join(workDir, "user_skins", "brume");
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, "skin.json"), typeof manifest === "string" ? manifest : JSON.stringify(manifest));
  if (css !== undefined) writeFileSync(join(d, "skin.css"), css);
  viderCachesSkins();
  return pluginSkins()[0] ?? null;
}

describe("manifest of an imported skin read back from disk", () => {
  it("a complete manifest", () => {
    const e = readStored(
      {
        ...BASE,
        description: " Gris ",
        version: "2.0",
        author: "Moi",
        license: "MIT",
        darkBase: true,
        tokens: { light: { "--a": " 1 " }, dark: { "--b": "2" } },
        brand: { name: " K " },
        css: "skin.css",
      },
      "body { color: red; }",
    );
    expect(e).toMatchObject({
      id: "brume",
      label: "Brume",
      desc: "Gris",
      darkBase: true,
      sw: ["#111111", "#eeeeee", "#3366ff"],
      builtin: false,
      enabled_by_default: false,
      version: "2.0",
      author: "Moi",
      license: "MIT",
      tokens: { light: { "--a": "1" }, dark: { "--b": "2" } },
      has_css: true,
      has_editeur: false,
      brand: { name: "K" },
    });
  });

  const readable: [string, Record<string, unknown>, Record<string, unknown>][] = [
    ["minimal", {}, { desc: "", version: "1.0.0", author: "", license: "", darkBase: false, has_css: false }],
    ["alias desc", { desc: "d" }, { desc: "d" }],
    ["description null beats desc", { description: null, desc: "d" }, { desc: "" }],
    ["alias sw", { swatch: undefined, sw: ["#1", "#2", "#3"] }, { sw: ["#1", "#2", "#3"] }],
    ["darkBase 1", { darkBase: 1 }, { darkBase: true }],
    ["darkBase 0", { darkBase: 0 }, { darkBase: false }],
    ["tokens empty list", { tokens: [] }, { tokens: { light: {}, dark: {} } }],
    [
      "tokens null mode",
      { tokens: { light: null, dark: { "--a": "b" } } },
      { tokens: { light: {}, dark: { "--a": "b" } } },
    ],
    ["version empty", { version: "" }, { version: "1.0.0" }],
    ["brand empty", { brand: {} }, {}],
    ["brand blank", { brand: "" }, {}],
    ["brand without name", { brand: { name: "" } }, {}],
    ["css empty", { css: "" }, { has_css: false }],
    ["unknown fields", { extra: 5, mascot: "x" }, {}],
  ];
  it.each(readable)("%s", (_name, extra, expected) => {
    const m: Record<string, unknown> = { ...BASE, ...extra };
    for (const k of Object.keys(m)) if (m[k] === undefined) delete m[k];
    expect(readStored(m)).toMatchObject(expected);
  });

  const absentFields: [string, Record<string, unknown>, Record<string, unknown>][] = [
    ["description number", { description: 5 }, { desc: "" }],
    ["author number", { author: 5 }, { author: "" }],
    ["author control char", { author: "a\u0001" }, { author: "" }],
    ["license bad", { license: "MIT!" }, { license: "" }],
    ["license too long", { license: "M".repeat(41) }, { license: "" }],
    ["version bad", { version: "1 0" }, { version: "1.0.0" }],
    ["version too long", { version: "v".repeat(21) }, { version: "1.0.0" }],
    ["darkBase text", { darkBase: "x" }, { darkBase: false }],
    ["darkBase list", { darkBase: [1] }, { darkBase: false }],
    ["brand list", { brand: [] }, {}],
    ["brand text", { brand: "x" }, {}],
    ["brand name number", { brand: { name: 5 } }, {}],
  ];
  it.each(absentFields)("a skin whose %s is listed with that field absent", (_name, extra, expected) => {
    const e = readStored({ ...BASE, ...extra });
    expect(e).toMatchObject(expected);
    expect(e).not.toHaveProperty("brand");
  });

  it("a field that does not read is traced with the skin and the field, never the value", () => {
    const warnings: string[] = [];
    brancherJournal(() => ({
      debug: () => undefined,
      info: () => undefined,
      warn: (...a: unknown[]) => void warnings.push(a.join(" ")),
      error: () => undefined,
    }));
    try {
      const d = join(workDir, "user_skins", "trace-skin");
      mkdirSync(d);
      writeFileSync(
        join(d, "skin.json"),
        JSON.stringify({
          ...BASE,
          id: "trace-skin",
          author: 987654321,
          tokens: { light: { "--a": "url(secret)" } },
        }),
      );
      viderCachesSkins();
      expect(pluginSkins().map((e) => e.id)).toEqual(["trace-skin"]);
      expect(warnings.filter((w) => w.includes("trace-skin"))).toHaveLength(2);
      expect(warnings.join("\n")).toContain("[skins] skin trace-skin: field author unreadable");
      expect(warnings.join("\n")).toContain("[skins] skin trace-skin: a token of Jetons clairs unreadable");
      expect(warnings.join("\n")).not.toMatch(/987654321|secret/u);
    } finally {
      brancherJournal(null);
    }
  });

  it("tokens: what does not read is left out, the rest is kept", () => {
    const tokensOf = (tokens: unknown): unknown => readStored({ ...BASE, tokens })?.["tokens"];
    expect(tokensOf("x")).toEqual({ light: {}, dark: {} });
    expect(tokensOf({ light: {}, dark: {}, extra: { "--a": "1" } })).toEqual({ light: {}, dark: {} });
    expect(tokensOf({ light: "x", dark: { "--d": "4" } })).toEqual({ light: {}, dark: { "--d": "4" } });
    expect(
      tokensOf({ light: { "--a": "1", bad: "x", "--b": "url(x)", "--n": 5, "--c": "3" }, dark: [] }),
    ).toEqual({ light: { "--a": "1", "--c": "3" }, dark: {} });
    const nombreux = Object.fromEntries(Array.from({ length: 301 }, (_, i) => [`--t${i}`, "x"]));
    expect(Object.keys((tokensOf({ light: nombreux }) as { light: object }).light)).toHaveLength(301);
  });

  const notListed: [string, Record<string, unknown>][] = [
    ["css other", { css: "other.css" }],
    ["css number", { css: 5 }],
    ["css announced but absent", { css: "skin.css" }],
    ["swatch two", { swatch: ["#1", "#2"] }],
    ["swatch value", { swatch: ["#1", "url(x)", "#3"] }],
    ["swatch number", { swatch: ["#1", 2, "#3"] }],
    ["swatch null with sw", { swatch: null, sw: ["#1", "#2", "#3"] }],
    ["label missing", { label: undefined }],
    ["label blank", { label: "  " }],
    ["label number", { label: 5 }],
    ["label control char", { label: "a\tb" }],
    ["id other", { id: "autre" }],
    ["id number", { id: 5 }],
    ["id reserved", { id: "self" }],
  ];
  it.each(notListed)("a skin whose %s is not listed", (_name, extra) => {
    const m: Record<string, unknown> = { ...BASE, ...extra };
    for (const k of Object.keys(m)) if (m[k] === undefined) delete m[k];
    expect(readStored(m)).toBeNull();
  });

  it("not an object, not JSON, or too big: not listed", () => {
    for (const m of ["[]", '"x"', "null", "5", "{ pas du json", "{}"]) expect(readStored(m), m).toBeNull();
    expect(readStored(JSON.stringify({ ...BASE, description: "x".repeat(300 * 1024) }))).toBeNull();
  });

  it("limits of the editor do not apply to a stored skin", () => {
    const e = readStored({
      ...BASE,
      label: "L".repeat(60),
      description: "D".repeat(300),
      author: "A".repeat(120),
      brand: { name: "B".repeat(60) },
      swatch: ["#" + "1".repeat(80), "#2", "#3"],
      tokens: { light: { "--a": "x".repeat(250) } },
    });
    expect(e).toMatchObject({ label: "L".repeat(60), author: "A".repeat(120) });
    expect(e?.["brand"]).toEqual({ name: "B".repeat(60) });
  });
});

describe("writing the state into config.json", () => {
  const fileContent = (): unknown => JSON.parse(readFileSync(config.CONFIG_JSON_PATH, "utf-8"));

  it("an entry that cannot be read is left as it is, the others are changed", async () => {
    const entries = { kiki: [1, { a: null }], llamacpp: "maybe", emeraude: null, __odd: { x: 1 } };
    writeConfig({ enabled: entries, user_max: "7", user_custom: "no", dir: "autre", futur: { a: 1 } });
    await setState({ alize: false });
    expect(fileContent()).toEqual({
      skins: {
        enabled: { ...entries, alize: false },
        user_max: "7",
        user_custom: "no",
        dir: "autre",
        futur: { a: 1 },
      },
    });
  });

  it("the default is set and enabled; an unreadable current default is only read to decide", async () => {
    writeConfig({ enabled: { kiki: "weird" }, default: 5 });
    await setState({ llamacpp: false });
    expect(fileContent()).toEqual({ skins: { enabled: { kiki: "weird", llamacpp: false }, default: 5 } });
    await setState(null, "kiki");
    expect(fileContent()).toEqual({ skins: { enabled: { kiki: true, llamacpp: false }, default: "kiki" } });
  });

  it("disabling the default is refused and writes nothing", async () => {
    writeConfig({ enabled: { kiki: "weird" }, default: "kiki" });
    const before = readFileSync(config.CONFIG_JSON_PATH, "utf-8");
    await expect(setState({ kiki: false })).rejects.toThrow("Le skin par défaut ne peut pas être désactivé.");
    expect(readFileSync(config.CONFIG_JSON_PATH, "utf-8")).toBe(before);
  });

  it("a section that is not an object, or an `enabled` that is not, is replaced", async () => {
    writeConfig(5);
    await setState({ alize: true });
    expect(fileContent()).toEqual({ skins: { enabled: { alize: true } } });
    writeConfig({ enabled: [1], default: "kiki" });
    await setState({ alize: true });
    expect(fileContent()).toEqual({ skins: { enabled: { alize: true }, default: "kiki" } });
  });
});

/** Seeded generator (mulberry32). */
function generator(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** An arbitrary JSON value; `keys` are the names the readers look at, so that arbitrary values land on them. */
function arbitrary(next: () => number, keys: readonly string[], depth: number): unknown {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)] as T;
  const r = next();
  if (r < 0.3 || depth >= 3)
    return pick<unknown>([
      "",
      "x",
      " a ",
      "MIT",
      "skin.css",
      "--a",
      "url(x)",
      0,
      1,
      2.5,
      -1,
      true,
      false,
      null,
    ]);
  if (r < 0.5) return Array.from({ length: Math.floor(next() * 4) }, () => arbitrary(next, keys, depth + 1));
  const o: Record<string, unknown> = {};
  for (const k of [...keys, "constructor", "__proto__x", "1"])
    if (next() < 0.5) o[k] = arbitrary(next, keys, depth + 1);
  return o;
}

function deepFreeze(v: unknown): unknown {
  if (typeof v === "object" && v !== null) {
    Object.freeze(v);
    for (const x of Object.values(v)) deepFreeze(x);
  }
  return v;
}

const READ_KEYS = [
  "skins",
  "alias",
  "mascottes",
  "id",
  "label",
  "desc",
  "darkBase",
  "sw",
  "enabled_by_default",
  "brand",
  "mascot",
  "palettes",
  "version",
  "author",
  "license",
  "skin",
  "palette",
  "apercu",
  "name",
];

describe("arbitrary values", () => {
  it("the registry readers return a value or the declared TypeError, and leave their input untouched", () => {
    const next = generator(0x51c1);
    let read = 0;
    for (let i = 0; i < 10_000; i++) {
      const doc = deepFreeze(arbitrary(next, READ_KEYS, 0));
      for (const parse of [parseBuiltinRegistry, parseAliasTable, parseMascotRegistry]) {
        try {
          expect(parse(doc)).toBeDefined();
          read++;
        } catch (e) {
          expect(e, `case ${i}`).toBeInstanceOf(TypeError);
        }
      }
    }
    expect(read).toBeGreaterThan(2000);
  });

  it("a manifest being created gives a manifest or a SkinError, and its input is untouched", () => {
    const next = generator(0x77a1);
    const keys = [
      "id",
      "label",
      "swatch",
      "sw",
      "description",
      "desc",
      "version",
      "author",
      "license",
      "darkBase",
      "tokens",
      "css",
      "brand",
      "light",
      "dark",
      "name",
    ];
    let accepted = 0;
    for (let i = 0; i < 10_000; i++) {
      const base: Record<string, unknown> = { id: "brume", label: "Brume", swatch: ["#1", "#2", "#3"] };
      const m = deepFreeze({ ...base, ...(arbitrary(next, keys, 1) as object) });
      try {
        normalizeManifest(m, { hasCss: next() < 0.5 });
        accepted++;
      } catch (e) {
        expect(e, `case ${i}`).toBeInstanceOf(SkinError);
      }
    }
    expect(accepted).toBeGreaterThan(500);
  });

  it("stored manifests: every skin that lists has typed fields, and none makes the listing throw", () => {
    const next = generator(0x9e37);
    const keys = [
      "description",
      "desc",
      "version",
      "author",
      "license",
      "darkBase",
      "tokens",
      "css",
      "brand",
      "light",
      "dark",
      "name",
      "--a",
    ];
    for (let i = 0; i < 300; i++) {
      const id = `s${i}`;
      const m = { id, label: "Nom", swatch: ["#1", "#2", "#3"], ...(arbitrary(next, keys, 1) as object) };
      mkdirSync(join(workDir, "user_skins", id), { recursive: true });
      writeFileSync(join(workDir, "user_skins", id, "skin.json"), JSON.stringify({ ...m, id }));
    }
    viderCachesSkins();
    const listed = pluginSkins();
    expect(listed.length).toBeGreaterThan(30);
    for (const e of listed) {
      expect([
        typeof e.label,
        typeof e.desc,
        typeof e.darkBase,
        typeof e.version,
        typeof e.author,
        typeof e.license,
      ]).toEqual(["string", "string", "boolean", "string", "string", "string"]);
      for (const mode of [e.tokens?.light ?? {}, e.tokens?.dark ?? {}])
        for (const [k, v] of Object.entries(mode))
          expect([/^--[a-z0-9-]{1,48}$/.test(k), typeof v]).toEqual([true, "string"]);
    }
  });
});
