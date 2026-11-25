// SPDX-License-Identifier: MIT
/** packages/skills/test/error-paths.test.ts — path probes keep their fallbacks, now narrowed to OS and Python-style errors. */
import { chmodSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { brancherJournal } from "@elpis/common";

import { estDossier, estFichier, estSous, existe, rglob } from "../src/chemins";

describe("skills path probes", () => {
  it("a missing path is absent, not an error", async () => {
    expect(await existe("/nonexistent-elpis-probe")).toBe(false);
    expect(await estDossier("/nonexistent-elpis-probe")).toBe(false);
  });

  it("an unlistable root yields no entries", async () => {
    expect(await rglob("/nonexistent-elpis-probe", () => true)).toEqual([]);
  });

  it("a path with a NUL byte is never under a base", () => {
    expect(estSous("/tmp/a\0b", "/tmp")).toBe(false);
  });

  it("a path with a NUL byte probes as absent", async () => {
    expect(await existe("/tmp/a\0b")).toBe(false);
    expect(await estFichier("/tmp/a\0b")).toBe(false);
    expect(await estDossier("/tmp/a\0b")).toBe(false);
  });

  it("a permission failure probes as absent and is warned", async () => {
    if (process.getuid?.() === 0) return;
    const lignes: string[] = [];
    const w = (...a: unknown[]): void => void lignes.push(a.join(" "));
    brancherJournal(() => ({ debug: w, info: w, warn: w, error: w }));
    const dir = mkdtempSync(path.join(tmpdir(), "skills-"));
    try {
      mkdirSync(path.join(dir, "locked"));
      chmodSync(path.join(dir, "locked"), 0o000);
      expect(await existe(path.join(dir, "locked", "x"))).toBe(false);
      expect(lignes.join("\n")).toMatch(/path probe.*EACCES/u);
    } finally {
      chmodSync(path.join(dir, "locked"), 0o700);
      rmSync(dir, { recursive: true, force: true });
      brancherJournal(null);
    }
  });
});
