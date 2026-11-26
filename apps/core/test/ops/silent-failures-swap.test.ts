// SPDX-License-Identifier: MIT
/** apps/core/test/ops/silent-failures-swap.test.ts — a database file swap whose rollback fails says which files to put back. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type * as FsModule from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("node:fs", async (original) => {
  const m = await original<typeof FsModule>();
  return { ...m, renameSync: vi.fn(m.renameSync) };
});

import * as fs from "node:fs";

import { echangerFichiers } from "../../src/ops/bascule";

let dossier = "";

beforeEach(() => {
  dossier = mkdtempSync(join(tmpdir(), "silent-swap-"));
});
afterEach(() => {
  vi.mocked(fs.renameSync).mockReset();
  rmSync(dossier, { recursive: true, force: true });
});

describe("echangerFichiers", () => {
  it("a failed swap with a working rollback rethrows the original error", () => {
    const e = {
      live: join(dossier, "app.db"),
      fresh: join(dossier, "absent.new"),
      bak: join(dossier, "app.db.bak-1"),
    };
    writeFileSync(e.live, "old");
    vi.mocked(fs.renameSync).mockImplementation(((a: string, b: string) =>
      renommerVraiment(a, b)) as typeof fs.renameSync);
    expect(() => echangerFichiers(e)).toThrow(/ENOENT/u);
    expect(fs.readFileSync(e.live, "utf8")).toBe("old");
    expect(fs.existsSync(e.bak)).toBe(false);
  });

  it("a rollback that fails names the files left under their backup name", () => {
    const e = {
      live: join(dossier, "app.db"),
      fresh: join(dossier, "absent.new"),
      bak: join(dossier, "app.db.bak-1"),
    };
    writeFileSync(e.live, "old");
    vi.mocked(fs.renameSync).mockImplementation(((a: string, b: string) => {
      if (String(a).includes(".bak-")) throw new Error("EXDEV simulated");
      return renommerVraiment(a, b);
    }) as typeof fs.renameSync);
    let erreur: unknown;
    try {
      echangerFichiers(e);
    } catch (x) {
      erreur = x;
    }
    expect(erreur).toBeInstanceOf(Error);
    expect((erreur as Error).message).toContain(`${e.bak}`);
    expect(((erreur as Error).cause as Error).message).toMatch(/ENOENT/u);
  });
});

let renommerVraiment: (a: string, b: string) => void;
beforeEach(async () => {
  const m = await vi.importActual<typeof FsModule>("node:fs");
  renommerVraiment = (a, b) => m.renameSync(a, b);
});
