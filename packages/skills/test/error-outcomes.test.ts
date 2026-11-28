// SPDX-License-Identifier: MIT
/** packages/skills/test/error-outcomes.test.ts — a skill file path that cannot be resolved gives its sentence; a path test answers false. */
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { estSous } from "../src/chemins";
import { fichierSousSkill } from "../src/resolution";

const racine = realpathSync(mkdtempSync(path.join(tmpdir(), "elpis-skills-erreurs-")));
afterAll(() => rmSync(racine, { recursive: true, force: true }));

describe("skill file path that cannot be resolved", () => {
  it("a lone surrogate in the relative path is reported with the encoder's sentence", () => {
    const r = fichierSousSkill(racine, "a\ud800b");
    expect(r).toEqual({
      erreur: `'utf-8' codec can't encode character '\\ud800' in position ${racine.length + 2}: surrogates not allowed`,
    });
  });

  it("a NUL byte is refused before any resolution", () => {
    expect(fichierSousSkill(racine, "a\0b")).toEqual({ erreur: "path required" });
  });

  it("estSous answers false for a path that cannot be resolved, true for one below", () => {
    expect(estSous(`${racine}/a\ud800b`, racine)).toBe(false);
    expect(estSous(`${racine}/a\0b`, racine)).toBe(false);
    expect(estSous(`${racine}/a`, racine)).toBe(true);
  });
});
