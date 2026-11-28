// SPDX-License-Identifier: MIT
/** apps/core/test/apparence-formes.test.ts — formes lues par les skins : clés `skins.*` de config.json, registres intégrés, manifestes stockés, écritures de l'état. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { config, invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { persoActif, persoMax } from "../src/appearance/comptes-perso";
import { setState } from "../src/appearance/ecritures";
import {
  aliasDe,
  builtinSkins,
  defaultSkin,
  isEnabled,
  listSkins,
  mascotsCatalogue,
  paletteAdmise,
  pluginSkins,
  resolveUserSkin,
  viderCachesSkins,
} from "../src/appearance/skins";

let dossier = "";
let restaurer: (() => void) | null = null;

beforeEach(() => {
  dossier = mkdtempSync(join(tmpdir(), "elpis-formes-skins-"));
  mkdirSync(join(dossier, "user_skins"));
  writeFileSync(join(dossier, "config.json"), "{}");
  restaurer = surchargerConfig({
    CONFIG_JSON_PATH: join(dossier, "config.json"),
    SKINS_DIR: join(dossier, "user_skins"),
  });
  viderCachesSkins();
  invalidateConfigCache();
});

afterEach(() => {
  restaurer?.();
  viderCachesSkins();
  invalidateConfigCache();
  rmSync(dossier, { recursive: true, force: true });
});

function ecrireConfig(skins: unknown): void {
  writeFileSync(config.CONFIG_JSON_PATH, JSON.stringify({ skins }));
  invalidateConfigCache();
}

describe("skins.user_custom et skins.user_max", () => {
  const custom: [string, unknown, boolean][] = [
    ["absent", undefined, true],
    ["true", true, true],
    ["false", false, false],
    ["null", null, true],
    ["0", 0, true],
    ["1", 1, true],
    ["text false", "false", true],
    ["text off", "off", true],
    ["empty text", "", true],
    ["list", [], true],
  ];
  it.each(custom)("user_custom %s", (_nom, valeur, attendu) => {
    ecrireConfig(valeur === undefined ? {} : { user_custom: valeur });
    expect(persoActif()).toBe(attendu);
  });

  const max: [string, unknown, number][] = [
    ["absent", undefined, 10],
    ["0", 0, 0],
    ["5", 5, 5],
    ["1000", 1000, 1000],
    ["negative", -1, 10],
    ["fraction", 2.5, 10],
    ["integral float", 3.0, 3],
    ["text", "5", 10],
    ["null", null, 10],
    ["true", true, 10],
    ["word", "abc", 10],
  ];
  it.each(max)("user_max %s", (_nom, valeur, attendu) => {
    ecrireConfig(valeur === undefined ? {} : { user_max: valeur });
    expect(persoMax()).toBe(attendu);
  });
});

describe("skins.default", () => {
  const defauts: [string, unknown, string][] = [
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
  it.each(defauts)("default %s", (_nom, valeur, attendu) => {
    ecrireConfig(valeur === undefined ? {} : { default: valeur });
    expect(defaultSkin()).toBe(attendu);
  });
});

describe("skins.enabled", () => {
  // kiki is off by default, llamacpp is on by default.
  const choix: [string, unknown, boolean, boolean][] = [
    ["true", true, true, true],
    ["false", false, false, false],
    ["null", null, false, false],
    ["1", 1, true, true],
    ["0", 0, false, false],
    ["text true", "true", true, true],
    ["text false", "false", true, true],
    ["text off", "off", true, true],
    ["empty text", "", false, false],
    ["word", "x", true, true],
    ["empty list", [], false, false],
    ["list", [1], true, true],
    ["empty object", {}, false, false],
    ["object", { a: 1 }, true, true],
  ];
  it.each(choix)("entry %s", (_nom, valeur, kiki, llama) => {
    ecrireConfig({ enabled: { kiki: valeur, llamacpp: valeur } });
    expect([isEnabled("kiki"), isEnabled("llamacpp")]).toEqual([kiki, llama]);
  });

  it("absent entries: built-in defaults; a non-object `enabled` is ignored", () => {
    for (const enabled of [undefined, null, 5, "x", [], ["kiki"]]) {
      ecrireConfig(enabled === undefined ? {} : { enabled });
      expect([isEnabled("kiki"), isEnabled("llamacpp"), isEnabled("")]).toEqual([false, true, true]);
    }
  });

  it("a non-object skins section reads as empty", () => {
    for (const section of [5, "x", [], null, true]) {
      ecrireConfig(section);
      expect([persoActif(), persoMax(), defaultSkin(), isEnabled("kiki")]).toEqual([
        true,
        10,
        "elpis",
        false,
      ]);
    }
  });

  it("a merged old skin that was enabled turns on its target; the default and slate stay on", () => {
    ecrireConfig({ enabled: { parchemin: true, elpis: false, "": false } });
    expect([isEnabled("elpis"), isEnabled("")]).toEqual([true, true]);
    expect(isEnabled("parchemin")).toBe(false);
  });

  it("a stored value other than text for an id of the file is not an unknown skin", () => {
    ecrireConfig({ enabled: { "unknown-skin": true, __proto__x: 1 } });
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
    ecrireConfig({ enabled: { kiki: true, llamacpp: false } });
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

/** Racine d'un projet factice dont les registres intégrés sont donnés. */
function projetAvec(skins: unknown, mascottes?: unknown): () => void {
  const racine = join(dossier, "projet");
  mkdirSync(join(racine, "frontend/css/skins"), { recursive: true });
  mkdirSync(join(racine, "frontend/assets/mascotte"), { recursive: true });
  writeFileSync(join(racine, "frontend/css/skins/skins.json"), JSON.stringify(skins));
  if (mascottes !== undefined)
    writeFileSync(join(racine, "frontend/assets/mascotte/mascottes.json"), JSON.stringify(mascottes));
  viderCachesSkins();
  return surchargerConfig({ PROJECT_ROOT: racine });
}

describe("registre des skins intégrés", () => {
  it("an entry is read as written; the others are skipped", () => {
    const r = projetAvec({
      skins: [
        { id: "", label: "Ardoise", desc: "d", sw: ["a", "b", "c"], enabled_by_default: false },
        { id: "un", label: "", sw: ["a"], brand: { name: "Un" }, mascot: "m", palettes: [{ id: "x" }] },
        { id: 5, label: "Bad id" },
        "text",
        null,
        ["list"],
        { label: "No id" },
        { id: "deux", enabled_by_default: null },
        { id: "trois", enabled_by_default: "false" },
        { id: "quatre", enabled_by_default: 0 },
      ],
    });
    try {
      expect(builtinSkins().map((s) => [s["id"], s["enabled_by_default"], s["builtin"]])).toEqual([
        ["", false, true],
        ["un", true, true],
        ["deux", false, true],
        ["trois", true, true],
        ["quatre", false, true],
      ]);
      expect(
        listSkins(true).map((s) => [s["id"], s["label"], s["desc"], s["darkBase"], s["sw"], s["enabled"]]),
      ).toEqual([
        ["", "Ardoise", "d", false, ["a", "b", "c"], true],
        ["un", "un", "", false, ["a"], true],
        ["deux", "deux", "", false, [], false],
        ["trois", "trois", "", false, [], true],
        ["quatre", "quatre", "", false, [], false],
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
      const r = projetAvec(skins);
      try {
        expect(builtinSkins().map((s) => s["id"])).toEqual(["elpis", ""]);
      } finally {
        r();
      }
    }
  });

  it("aliases: a valid pair is kept, the others are dropped", () => {
    const r = projetAvec({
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
    const r = projetAvec({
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
      ]).toEqual(["x", "", "", 5, null, "", ""]);
    } finally {
      r();
    }
  });

  it("mascots: id and label; an unreadable label gives the id; only `apercu: false` hides", () => {
    const r = projetAvec(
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
        { id: "d", label: "5" },
        { id: "e", label: "e" },
      ]);
    } finally {
      r();
    }
  });

  it("mascots: a registry with nothing usable gives the five originals", () => {
    for (const m of [{ mascottes: [] }, { mascottes: {} }, { mascottes: [{ label: "x" }] }, {}]) {
      const r = projetAvec({ skins: [{ id: "", label: "A" }] }, m);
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

/** Skin importé posé tel quel sur disque : ce que `pluginSkins` en lit. */
function lireStocke(manifeste: unknown, css?: string): Record<string, unknown> | null {
  const d = join(dossier, "user_skins", "brume");
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, "skin.json"), typeof manifeste === "string" ? manifeste : JSON.stringify(manifeste));
  if (css !== undefined) writeFileSync(join(d, "skin.css"), css);
  viderCachesSkins();
  return pluginSkins()[0] ?? null;
}

describe("manifeste d'un skin importé relu sur disque", () => {
  it("a complete manifest", () => {
    const e = lireStocke(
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

  const lisibles: [string, Record<string, unknown>, Record<string, unknown>][] = [
    ["minimal", {}, { desc: "", version: "1.0.0", author: "", license: "", darkBase: false, has_css: false }],
    ["alias desc", { desc: "d" }, { desc: "d" }],
    ["description null beats desc", { description: null, desc: "d" }, { desc: "" }],
    ["alias sw", { swatch: undefined, sw: ["#1", "#2", "#3"] }, { sw: ["#1", "#2", "#3"] }],
    ["darkBase 1", { darkBase: 1 }, { darkBase: true }],
    ["darkBase 0", { darkBase: 0 }, { darkBase: false }],
    ["darkBase text", { darkBase: "x" }, { darkBase: true }],
    ["darkBase list", { darkBase: [] }, { darkBase: false }],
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
  it.each(lisibles)("%s", (_nom, ajout, attendu) => {
    const m: Record<string, unknown> = { ...BASE, ...ajout };
    for (const k of Object.keys(m)) if (m[k] === undefined) delete m[k];
    expect(lireStocke(m)).toMatchObject(attendu);
  });

  const ignores: [string, Record<string, unknown>][] = [
    ["description number", { description: 5 }],
    ["author number", { author: 5 }],
    ["author control char", { author: "a\u0001" }],
    ["license bad", { license: "MIT!" }],
    ["license too long", { license: "M".repeat(41) }],
    ["version bad", { version: "1 0" }],
    ["version too long", { version: "v".repeat(21) }],
    ["tokens text", { tokens: "x" }],
    ["tokens extra key", { tokens: { light: {}, dark: {}, extra: {} } }],
    ["tokens mode text", { tokens: { light: "x" } }],
    ["token name", { tokens: { light: { accent: "#fff" } } }],
    ["token value number", { tokens: { light: { "--a": 5 } } }],
    ["token value url", { tokens: { light: { "--a": "url(x)" } } }],
    [
      "too many tokens",
      { tokens: { light: Object.fromEntries(Array.from({ length: 301 }, (_, i) => [`--t${i}`, "x"])) } },
    ],
    ["brand list", { brand: [] }],
    ["brand text", { brand: "x" }],
    ["brand name number", { brand: { name: 5 } }],
    ["css other", { css: "other.css" }],
    ["css announced but absent", { css: "skin.css" }],
    ["swatch two", { swatch: ["#1", "#2"] }],
    ["swatch value", { swatch: ["#1", "url(x)", "#3"] }],
    ["swatch number", { swatch: ["#1", 2, "#3"] }],
    ["swatch null with sw", { swatch: null, sw: ["#1", "#2", "#3"] }],
    ["label missing", { label: undefined }],
    ["label blank", { label: "  " }],
    ["label number", { label: 5 }],
    ["id other", { id: "autre" }],
    ["id number", { id: 5 }],
    ["id reserved", { id: "self" }],
  ];
  it.each(ignores)("a skin whose %s is not listed", (_nom, ajout) => {
    const m: Record<string, unknown> = { ...BASE, ...ajout };
    for (const k of Object.keys(m)) if (m[k] === undefined) delete m[k];
    expect(lireStocke(m)).toBeNull();
  });

  it("not an object, not JSON, or too big: not listed", () => {
    for (const m of ["[]", '"x"', "null", "5", "{ pas du json", "{}"]) expect(lireStocke(m), m).toBeNull();
    expect(lireStocke(JSON.stringify({ ...BASE, description: "x".repeat(300 * 1024) }))).toBeNull();
  });

  it("limits of the editor do not apply to a stored skin", () => {
    const e = lireStocke({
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

describe("écriture de l'état dans config.json", () => {
  const lire = (): unknown => JSON.parse(readFileSync(config.CONFIG_JSON_PATH, "utf-8"));

  it("an entry that cannot be read is left as it is, the others are changed", async () => {
    const entrees = { kiki: [1, { a: null }], llamacpp: "maybe", emeraude: null, __odd: { x: 1 } };
    ecrireConfig({ enabled: entrees, user_max: "7", user_custom: "no", dir: "autre", futur: { a: 1 } });
    await setState({ alize: false });
    expect(lire()).toEqual({
      skins: {
        enabled: { ...entrees, alize: false },
        user_max: "7",
        user_custom: "no",
        dir: "autre",
        futur: { a: 1 },
      },
    });
  });

  it("the default is set and enabled; an unreadable current default is only read to decide", async () => {
    ecrireConfig({ enabled: { kiki: "weird" }, default: 5 });
    await setState({ llamacpp: false });
    expect(lire()).toEqual({ skins: { enabled: { kiki: "weird", llamacpp: false }, default: 5 } });
    await setState(null, "kiki");
    expect(lire()).toEqual({ skins: { enabled: { kiki: true, llamacpp: false }, default: "kiki" } });
  });

  it("disabling the default is refused and writes nothing", async () => {
    ecrireConfig({ enabled: { kiki: "weird" }, default: "kiki" });
    const avant = readFileSync(config.CONFIG_JSON_PATH, "utf-8");
    await expect(setState({ kiki: false })).rejects.toThrow("Le skin par défaut ne peut pas être désactivé.");
    expect(readFileSync(config.CONFIG_JSON_PATH, "utf-8")).toBe(avant);
  });

  it("a section that is not an object, or an `enabled` that is not, is replaced", async () => {
    ecrireConfig(5);
    await setState({ alize: true });
    expect(lire()).toEqual({ skins: { enabled: { alize: true } } });
    ecrireConfig({ enabled: [1], default: "kiki" });
    await setState({ alize: true });
    expect(lire()).toEqual({ skins: { enabled: { alize: true }, default: "kiki" } });
  });
});
