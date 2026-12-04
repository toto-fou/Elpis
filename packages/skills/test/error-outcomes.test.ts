// SPDX-License-Identifier: MIT
/** packages/skills/test/error-outcomes.test.ts — a skill file path that cannot be resolved gives its sentence; a path test answers false. */
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { estSous } from "../src/chemins";
import { fichierSousSkill } from "../src/resolution";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "elpis-skills-erreurs-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("skill file path that cannot be resolved", () => {
  it("a lone surrogate in the relative path is reported in plain English", () => {
    expect(fichierSousSkill(root, "a\ud800b")).toEqual({ erreur: "path contains a lone surrogate" });
  });

  it("a NUL byte is refused before any resolution", () => {
    expect(fichierSousSkill(root, "a\0b")).toEqual({ erreur: "path required" });
  });

  it("estSous answers false for a path that cannot be resolved, true for one below", () => {
    expect(estSous(`${root}/a\ud800b`, root)).toBe(false);
    expect(estSous(`${root}/a\0b`, root)).toBe(false);
    expect(estSous(`${root}/a`, root)).toBe(true);
  });
});
