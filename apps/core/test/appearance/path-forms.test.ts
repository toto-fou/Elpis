// SPDX-License-Identifier: MIT
/** apps/core/test/appearance/path-forms.test.ts — skin files as the appearance code reads them: line breaks and BOM of a sheet, a sheet that is not UTF-8, links that loop inside the skins folder, images reached through links, and an account's personal skins folder. */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { ecrireZip } from "@elpis/common";
import { surchargerConfig } from "@elpis/config";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { dossierCompte, listerPerso, supprimerPerso } from "../../src/appearance/comptes-perso";
import { importZip } from "../../src/appearance/ecritures";
import {
  assetPath,
  listSkins,
  renderCss,
  renderEditeur,
  skinDetail,
  viderCachesSkins,
} from "../../src/appearance/skins";

const MANIFEST = JSON.stringify({ id: "brume", label: "Brume", swatch: ["#111111", "#eeeeee", "#0088ff"] });
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

/** Temporary root, written `{T}` in the rows. */
let T = "";
let undo: () => void = () => undefined;

const skinsRoot = (): string => path.join(T, "user_skins");
const brume = (...parts: string[]): string => path.join(skinsRoot(), "brume", ...parts);

function pack(files: Record<string, string | Buffer>): Buffer {
  return ecrireZip(
    Object.entries(files).map(([nom, data]) => ({
      nom: `brume/${nom}`,
      donnees: typeof data === "string" ? Buffer.from(data, "utf-8") : data,
      dateHeure: [2026, 1, 1, 0, 0, 0] as [number, number, number, number, number, number],
      attributsExternes: (0o600 << 16) >>> 0,
    })),
  );
}

beforeEach(async () => {
  T = realpathSync.native(mkdtempSync(path.join(tmpdir(), "elpis-skin-paths-")));
  writeFileSync(path.join(T, "config.json"), "{}");
  undo = surchargerConfig({ CONFIG_JSON_PATH: path.join(T, "config.json"), SKINS_DIR: skinsRoot() });
  viderCachesSkins();
  await importZip(pack({ "skin.json": MANIFEST, "assets/ok.png": PNG }));
});

afterEach(() => {
  undo();
  viderCachesSkins();
  rmSync(T, { recursive: true, force: true });
});

const plugin = (): Record<string, unknown> | undefined => listSkins(true).find((s) => s["id"] === "brume");

describe("sheet text: line breaks, BOM, bytes that are not UTF-8", () => {
  const rows: [string, string | Buffer, string][] = [
    ["CR LF", "body{\r\n  color: red;\r\n}\r\n", "body{\n  color: red;\n}\n"],
    ["CR alone", "body{\r  color: red;\r}", "body{\n  color: red;\n}"],
    ["BOM", "﻿body{color: red;}", "﻿body{color: red;}"],
  ];
  it.each(rows)("%s: the detail's text", (_name, sheet, expected) => {
    writeFileSync(brume("skin.css"), sheet);
    writeFileSync(brume("editeur.css"), sheet);
    writeFileSync(brume("skin.json"), JSON.stringify({ ...JSON.parse(MANIFEST), css: "skin.css" }));
    viderCachesSkins();
    const detail = skinDetail("brume");
    expect([detail["css"], detail["editeur_css"]]).toEqual([expected, expected]);
  });

  it("CR LF: the generated sheet and the editor sheet carry LF only", () => {
    writeFileSync(brume("skin.css"), ".elpis-skin-self .x {\r\n  color: red;\r\n}\r\n");
    writeFileSync(brume("editeur.css"), ".elpis-skin-self .y {\r\n  color: blue;\r\n}\r\n");
    writeFileSync(brume("skin.json"), JSON.stringify({ ...JSON.parse(MANIFEST), css: "skin.css" }));
    viderCachesSkins();
    expect(renderCss("brume")).toBe(
      "/* Skin « brume » — feuille générée par Elpis. */\n\n.elpis-skin-brume .x {\n  color: red;\n}\n",
    );
    expect(renderEditeur("brume")).toBe(".elpis-skin-brume .y {\n  color: blue;\n}\n");
  });

  it("a skin.css that is not UTF-8 fails the detail", () => {
    writeFileSync(brume("skin.css"), Buffer.from([0x61, 0xff, 0x62]));
    writeFileSync(brume("skin.json"), JSON.stringify({ ...JSON.parse(MANIFEST), css: "skin.css" }));
    viderCachesSkins();
    let thrown: unknown;
    try {
      skinDetail("brume");
    } catch (e) {
      thrown = e;
    }
    expect(thrown instanceof Error ? [thrown.name, thrown.message] : thrown).toEqual([
      "ErreurDecodage",
      "'utf-8' codec can't decode byte 0xff in position 1: invalid start byte",
    ]);
  });
});

describe("links that loop inside the skins folder are left out", () => {
  it("a folder entry, a skin.css, an editeur.css and an image", () => {
    symlinkSync("zz", path.join(skinsRoot(), "zz"));
    symlinkSync("skin.css", brume("skin.css"));
    symlinkSync("editeur.css", brume("editeur.css"));
    symlinkSync("zz.png", brume("assets", "zz.png"));
    viderCachesSkins();
    expect(
      listSkins(true)
        .filter((s) => s["builtin"] === false)
        .map((s) => s["id"]),
    ).toEqual(["brume"]);
    expect(plugin()?.["editor_css_url"]).toBeUndefined();
    const detail = skinDetail("brume");
    expect([detail["css"], detail["editeur_css"], detail["assets"]]).toEqual(["", undefined, ["ok.png"]]);
  });
});

describe("assetPath: an image of a plugin, reached through links", () => {
  it("inside, through a link that leaves the assets folder, and with the assets folder itself a link", () => {
    mkdirSync(path.join(T, "outside"));
    writeFileSync(path.join(T, "outside", "evil.png"), PNG);
    symlinkSync(path.join(T, "outside", "evil.png"), brume("assets", "evil.png"));
    const back = (p: string | null): string | null => (p === null ? null : p.replaceAll(T, "{T}"));
    expect([back(assetPath("brume", "ok.png")), assetPath("brume", "evil.png")]).toEqual([
      "{T}/user_skins/brume/assets/ok.png",
      null,
    ]);
    rmSync(brume("assets"), { recursive: true });
    symlinkSync(path.join(T, "outside"), brume("assets"));
    expect(back(assetPath("brume", "evil.png"))).toBe("{T}/outside/evil.png");
  });
});

describe("personal skins folder of an account", () => {
  it("its place, a refused account id, an id that leaves the folder, a link that loops", async () => {
    expect(dossierCompte(3).replaceAll(T, "{T}")).toBe("{T}/user_skins/_comptes/3");
    expect(() => dossierCompte(-1)).toThrow("identifiant de compte invalide");
    mkdirSync(dossierCompte(7), { recursive: true });
    symlinkSync("zz", path.join(dossierCompte(7), "zz"));
    expect(listerPerso(7)).toEqual([]);
    expect([await supprimerPerso(7, "zz"), await supprimerPerso(7, "../x")]).toEqual([false, false]);
  });
});
