// SPDX-License-Identifier: MIT
/** apps/core/test/apparence-css-non-utf8.test.ts — a skin whose skin.css or editeur.css is not UTF-8 on disk: what the listing, the generated sheet, the editor sheet and the detail give. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ecrireZip } from "@elpis/common";
import type { EntreeZipEcrite } from "@elpis/common";
import { surchargerConfig } from "@elpis/config";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { importZip } from "../src/appearance/ecritures";
import { listSkins, renderCss, renderEditeur, skinDetail, viderCachesSkins } from "../src/appearance/skins";

const JSON_SKIN = JSON.stringify({ id: "brume", label: "Brume", swatch: ["#111111", "#eeeeee", "#0088ff"] });
const FEUILLE = ".elpis-skin-self .ed2--encre { --ed-code-bg: #102030; --ed-plan: #102030; }";
const CSS = "body.elpis-skin-brume { --color-accent: #0088ff; }";
const NON_UTF8 = Buffer.from([0x61, 0xff, 0x62]);

function paquet(fichiers: Record<string, string>): Buffer {
  const entrees: EntreeZipEcrite[] = Object.entries(fichiers).map(([nom, texte]) => ({
    nom: `brume/${nom}`,
    donnees: Buffer.from(texte, "utf-8"),
    dateHeure: [2026, 1, 1, 0, 0, 0],
    attributsExternes: (0o600 << 16) >>> 0,
  }));
  return ecrireZip(entrees);
}

let dir: string;
let undo: () => void;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "elpis-skins-utf8-"));
  const config = join(dir, "config.json");
  writeFileSync(config, "{}");
  undo = surchargerConfig({ CONFIG_JSON_PATH: config, SKINS_DIR: join(dir, "user_skins") });
  viderCachesSkins();
  await importZip(paquet({ "skin.json": JSON_SKIN, "skin.css": CSS, "editeur.css": FEUILLE }));
});

afterEach(() => {
  undo();
  viderCachesSkins();
  rmSync(dir, { recursive: true, force: true });
});

describe("skin files that are not UTF-8", () => {
  it("editeur.css: the editor sheet is ignored, the skin keeps the classic editor, the detail has no editor text", () => {
    writeFileSync(join(dir, "user_skins", "brume", "editeur.css"), NON_UTF8);
    viderCachesSkins();
    expect(renderEditeur("brume")).toBeNull();
    expect(skinDetail("brume")["editeur_css"]).toBeUndefined();
    expect(listSkins(true).find((s) => s["id"] === "brume")?.["editor_css_url"]).toBeUndefined();
  });

  it("skin.css: the generated sheet is served without it", () => {
    const avant = renderCss("brume");
    writeFileSync(join(dir, "user_skins", "brume", "skin.css"), NON_UTF8);
    viderCachesSkins();
    const apres = renderCss("brume");
    expect(typeof apres).toBe("string");
    expect(apres).not.toBe(avant);
    expect(apres).toBe("/* Skin « brume » — feuille générée par Elpis. */\n");
  });
});
