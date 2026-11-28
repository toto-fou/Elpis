// SPDX-License-Identifier: MIT
/** apps/core/test/appearance/json-text.test.ts — `skin.json` as the console writes it and as the skin list reads it back (hand-edited forms included), compared on parsed values. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ecrireZip } from "@elpis/common";
import { surchargerConfig } from "@elpis/config";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { importZip, saveFromEditor } from "../../src/appearance/ecritures";
import { listSkins, viderCachesSkins } from "../../src/appearance/skins";

const BOM = String.fromCodePoint(0xfeff);

let dir: string;
let restore: () => void;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "elpis-skins-json-"));
  const config = join(dir, "config.json");
  writeFileSync(config, "{}");
  restore = surchargerConfig({ CONFIG_JSON_PATH: config, SKINS_DIR: join(dir, "user_skins") });
  viderCachesSkins();
});
afterEach(() => {
  restore();
  viderCachesSkins();
  rmSync(dir, { recursive: true, force: true });
});

const manifestPath = (id: string): string => join(dir, "user_skins", id, "skin.json");
const listed = (id: string): Record<string, unknown> | undefined =>
  listSkins(true).find((s) => s["id"] === id);
const pack = (id: string, manifest: string): Buffer =>
  ecrireZip([
    {
      nom: `${id}/skin.json`,
      donnees: Buffer.from(manifest, "utf-8"),
      dateHeure: [2026, 1, 1, 0, 0, 0],
      attributsExternes: (0o600 << 16) >>> 0,
    },
  ]);

describe("skin.json written by the console", () => {
  it("two-space indent, a final newline, non-ASCII text as is", async () => {
    await saveFromEditor({
      id: "brume",
      label: "Brume d'été 日本",
      swatch: ["#111111", "#eeeeee", "#0088ff"],
      tokens: {},
    });
    const text = readFileSync(manifestPath("brume"), "utf-8");
    expect(text.endsWith("}\n")).toBe(true);
    expect(text).toContain('\n  "label": "Brume d\'été 日本"');
    expect(JSON.parse(text)).toMatchObject({ id: "brume", label: "Brume d'été 日本" });
    expect(listed("brume")?.["label"]).toBe("Brume d'été 日本");
  });

  it("an imported manifest is rewritten in the same form", async () => {
    await importZip(
      pack("ardent", '{"id":"ardent","label":"Ardent","swatch":["#111111","#eeeeee","#0088ff"]}'),
    );
    const text = readFileSync(manifestPath("ardent"), "utf-8");
    expect(text.endsWith("}\n")).toBe(true);
    expect(text).toContain('\n  "id": "ardent"');
  });
});

describe("skin.json read back by the skin list", () => {
  it.each([
    ["not JSON", '{"id": "brume"'],
    ["not an object", "[1]"],
    [
      "byte order mark",
      `${BOM}{"id": "brume", "label": "Brume", "swatch": ["#111111", "#eeeeee", "#0088ff"]}`,
    ],
  ])("%s: the skin is ignored", async (_name, text) => {
    await saveFromEditor({
      id: "brume",
      label: "Brume",
      swatch: ["#111111", "#eeeeee", "#0088ff"],
      tokens: {},
    });
    viderCachesSkins();
    writeFileSync(manifestPath("brume"), text, "utf-8");
    expect(listed("brume")).toBeUndefined();
  });

  it("a hand-edited manifest with Python spacing and non-ASCII escapes is read", async () => {
    await saveFromEditor({
      id: "brume",
      label: "Brume",
      swatch: ["#111111", "#eeeeee", "#0088ff"],
      tokens: {},
    });
    viderCachesSkins();
    writeFileSync(
      manifestPath("brume"),
      '{"id": "brume", "label": "Brume d\\u2019\\u00e9t\\u00e9", "swatch": ["#111111", "#eeeeee", "#0088ff"]}',
      "utf-8",
    );
    expect(listed("brume")?.["label"]).toBe("Brume d’été");
  });
});
