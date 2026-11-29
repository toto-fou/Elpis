// SPDX-License-Identifier: MIT
/** apps/frontend/test/css/style-parts.test.ts — style.css is an ordered list of `@import`s: every part exists and is listed once, in a served location, and the list holds nothing else (the order is the cascade). */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { readSheet } from "./sheet";

const CSS = join(import.meta.dirname, "../../css");
const LIST = readFileSync(join(CSS, "style.css"), "utf8");
const PARTS = [...LIST.matchAll(/^@import "([^"]+)";$/gm)].map((m) => m[1] ?? "");

describe("style.css in parts", () => {
  it("holds only @imports (comments aside): no rule outside the parts", () => {
    const rest = LIST.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^@import "[^"]+";$/gm, "");
    expect(rest.trim()).toBe("");
    expect(PARTS.length).toBeGreaterThan(10);
  });

  it("every part exists, once, next to style.css and not in a subfolder", () => {
    expect(new Set(PARTS).size).toBe(PARTS.length);
    for (const p of PARTS) {
      expect(p, p).toMatch(/^[a-z][a-z0-9-]*\.css$/);
      expect(existsSync(join(CSS, p)), p).toBe(true);
    }
  });

  it("no orphan part: every file of css/ is listed, an editor sheet or a generated sheet", () => {
    const connus = new Set([...PARTS, "style.css", "style.tailwind.css", "editeur.css"]);
    expect(
      readdirSync(CSS)
        .filter((f) => f.endsWith(".css") && !connus.has(f))
        .sort(),
    ).toEqual([]);
  });

  it("parts do not import each other and each has balanced comments and braces", () => {
    for (const p of PARTS) {
      const texte = readFileSync(join(CSS, p), "utf8");
      const sans = texte.replace(/\/\*[\s\S]*?\*\//g, "");
      expect(sans, p).not.toContain("@import");
      expect(sans.split("{").length, p).toBe(sans.split("}").length);
      expect(texte.split("/*").length, p).toBe(texte.split("*/").length);
    }
    expect(readSheet(join(CSS, "style.css")).replace(/\/\*[\s\S]*?\*\//g, "")).not.toContain("@import");
  });
});
