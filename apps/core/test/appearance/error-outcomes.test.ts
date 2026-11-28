// SPDX-License-Identifier: MIT
/** apps/core/test/appearance/error-outcomes.test.ts — skins: what an import answers, and what the scan does, with a manifest or a stylesheet that does not read (bad JSON, more than 4300 digits, invalid UTF-8). */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ecrireZip } from "@elpis/common";
import type { EntreeZipEcrite } from "@elpis/common";
import { surchargerConfig } from "@elpis/config";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { importZip } from "../../src/appearance/ecritures";
import { assetPath, listSkins, viderCachesSkins } from "../../src/appearance/skins";

const JSON_SKIN = JSON.stringify({ id: "brume", label: "Brume", swatch: ["#111111", "#eeeeee", "#0088ff"] });
const INVALIDE = Buffer.from([0xff, 0xfe, 0x41]);

function paquet(fichiers: Record<string, Buffer | string>): Buffer {
  const entrees: EntreeZipEcrite[] = Object.entries(fichiers).map(([nom, contenu]) => ({
    nom: `brume/${nom}`,
    donnees: typeof contenu === "string" ? Buffer.from(contenu, "utf-8") : contenu,
    dateHeure: [2026, 1, 1, 0, 0, 0],
    attributsExternes: (0o600 << 16) >>> 0,
  }));
  return ecrireZip(entrees);
}

const ids = (): string[] => listSkins(true).map((s) => String(s["id"]));

let dossier: string;
let restaurer: () => void;

beforeEach(() => {
  dossier = mkdtempSync(join(tmpdir(), "elpis-skins-errors-"));
  const config = join(dossier, "config.json");
  writeFileSync(config, "{}");
  restaurer = surchargerConfig({ CONFIG_JSON_PATH: config, SKINS_DIR: join(dossier, "user_skins") });
  viderCachesSkins();
});

afterEach(() => {
  restaurer();
  viderCachesSkins();
  rmSync(dossier, { recursive: true, force: true });
});

describe("import of a skin package", () => {
  const refus = async (fichiers: Record<string, Buffer | string>): Promise<string> => {
    try {
      await importZip(paquet(fichiers));
    } catch (e) {
      return `${(e as Error).name}: ${(e as Error).message}`;
    }
    return "accepted";
  };

  it("a manifest that is not JSON, holds an integer of more than 4300 digits, or is not UTF-8 is refused with one sentence", async () => {
    const phrase = "SkinError: skin.json : JSON invalide.";
    expect(await refus({ "skin.json": "{not json" })).toBe(phrase);
    expect(await refus({ "skin.json": `{"id": "brume", "n": ${"9".repeat(4301)}}` })).toBe(phrase);
    expect(await refus({ "skin.json": INVALIDE })).toBe(phrase);
    expect(ids()).not.toContain("brume");
  });

  it("an integer of 4300 digits is read: the manifest is judged on its content", async () => {
    expect(await refus({ "skin.json": `{"id": "brume", "label": "B", "n": ${"9".repeat(4300)}}` })).not.toBe(
      "SkinError: skin.json : JSON invalide.",
    );
  });

  it("a stylesheet or an editor stylesheet that is not UTF-8 is refused and named", async () => {
    expect(await refus({ "skin.json": JSON_SKIN, "skin.css": INVALIDE })).toBe(
      "SkinError: skin.css : UTF-8 attendu.",
    );
    expect(await refus({ "skin.json": JSON_SKIN, "editeur.css": INVALIDE })).toBe(
      "SkinError: editeur.css : UTF-8 attendu.",
    );
    expect(ids()).not.toContain("brume");
  });
});

describe("scan of the skins folder", () => {
  const poser = (fichiers: Record<string, Buffer | string>): void => {
    const dir = join(dossier, "user_skins", "brume");
    mkdirSync(dir, { recursive: true });
    for (const [nom, contenu] of Object.entries(fichiers)) writeFileSync(join(dir, nom), contenu);
    viderCachesSkins();
  };

  it("a hand-placed skin whose manifest is not JSON, not UTF-8 or too big in digits is ignored", () => {
    for (const manifeste of ["{not json", INVALIDE, `{"id": "brume", "n": ${"9".repeat(4301)}}`]) {
      poser({ "skin.json": manifeste });
      expect(ids(), String(manifeste).slice(0, 20)).not.toContain("brume");
    }
  });

  it("the same skin with a readable manifest is listed", () => {
    poser({ "skin.json": JSON_SKIN });
    expect(ids()).toContain("brume");
  });

  it("assetPath answers null for a name or an identifier its patterns refuse, whatever the characters", () => {
    for (const nom of ["a\ud800.png", "a\0.png", "é.png", "../x.png", ""])
      expect(assetPath("brume", nom), nom).toBeNull();
    for (const id of ["é", "a\0", "Brume", ""]) expect(assetPath(id, "a.png"), id).toBeNull();
  });
});
