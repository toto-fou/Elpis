// SPDX-License-Identifier: MIT
/** frontend/test/css/style-parties.test.ts — style.css is an ordered list of `@import`s: every part exists and is listed once, in a served location, and the list holds nothing else (the order is the cascade). */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { readSheet } from "./feuille";

const CSS = join(import.meta.dirname, "../../css");
const LISTE = readFileSync(join(CSS, "style.css"), "utf8");
const PARTIES = [...LISTE.matchAll(/^@import "([^"]+)";$/gm)].map((m) => m[1] ?? "");

describe("style.css en parties", () => {
  it("ne contient que des @import (hors commentaires) : aucune règle hors des parties", () => {
    const reste = LISTE.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^@import "[^"]+";$/gm, "");
    expect(reste.trim()).toBe("");
    expect(PARTIES.length).toBeGreaterThan(10);
  });

  it("chaque partie existe, une seule fois, à côté de style.css et sans sous-dossier", () => {
    expect(new Set(PARTIES).size).toBe(PARTIES.length);
    for (const p of PARTIES) {
      expect(p, p).toMatch(/^[a-z][a-z0-9-]*\.css$/);
      expect(existsSync(join(CSS, p)), p).toBe(true);
    }
  });

  it("aucune partie orpheline : tout fichier de css/ est listé, une feuille de skin ou une feuille générée", () => {
    const connus = new Set([...PARTIES, "style.css", "style.tailwind.css", "editeur.css"]);
    expect(
      readdirSync(CSS)
        .filter((f) => f.endsWith(".css") && !connus.has(f))
        .sort(),
    ).toEqual([]);
  });

  it("les parties ne s'importent pas entre elles, chacune est de commentaires et d'accolades équilibrés", () => {
    for (const p of PARTIES) {
      const texte = readFileSync(join(CSS, p), "utf8");
      const sans = texte.replace(/\/\*[\s\S]*?\*\//g, "");
      expect(sans, p).not.toContain("@import");
      expect(sans.split("{").length, p).toBe(sans.split("}").length);
      expect(texte.split("/*").length, p).toBe(texte.split("*/").length);
    }
    expect(readSheet(join(CSS, "style.css")).replace(/\/\*[\s\S]*?\*\//g, "")).not.toContain("@import");
  });
});
