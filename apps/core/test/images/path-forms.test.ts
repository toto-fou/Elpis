// SPDX-License-Identifier: MIT
/** apps/core/test/images/path-forms.test.ts — the image store's root from the database path, and the file a stored relative path designates (absolute, `..`, a link that leaves the store, a missing tail). */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { surchargerConfig } from "@elpis/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { absolu, root } from "../../src/images/magasin";

/** Temporary root, written `{T}` in the rows: store `db/generated_images` with `1/a.png` and `1/lnk` → `out/sub`, and `out/a.png` beside it. */
let T = "";

const at = (s: string): string => s.replaceAll("{T}", T);
const back = (s: string | null): string | null => (s === null ? null : s.replaceAll(T, "{T}"));

beforeAll(() => {
  T = realpathSync.native(mkdtempSync(path.join(tmpdir(), "elpis-image-paths-")));
  mkdirSync(path.join(T, "db", "generated_images", "1"), { recursive: true });
  mkdirSync(path.join(T, "out", "sub"), { recursive: true });
  writeFileSync(path.join(T, "db", "generated_images", "1", "a.png"), "png");
  writeFileSync(path.join(T, "out", "a.png"), "png");
  symlinkSync(path.join(T, "out", "sub"), path.join(T, "db", "generated_images", "1", "lnk"));
});

afterAll(() => {
  rmSync(T, { recursive: true, force: true });
});

describe("root: database path → image store", () => {
  const rows: [string, string][] = [
    ["{T}/db/app.db", "{T}/db/generated_images"],
    ["app.db", "generated_images"],
    ["", "generated_images"],
    ["{T}/db/sub/../app.db", "{T}/db/sub/../generated_images"],
  ];
  it.each(rows)("%j → %j", (dbPath, expected) => {
    const undo = surchargerConfig({ DB_PATH: at(dbPath) });
    try {
      expect(back(root())).toBe(expected);
    } finally {
      undo();
    }
  });
});

describe("absolu: stored relative path → file under the store, or null", () => {
  let undo: () => void = () => undefined;
  beforeAll(() => {
    undo = surchargerConfig({ DB_PATH: path.join(T, "db", "app.db") });
  });
  afterAll(() => {
    undo();
  });

  const rows: [string, string | null][] = [
    ["1/a.png", "{T}/db/generated_images/1/a.png"],
    ["1//a.png", "{T}/db/generated_images/1/a.png"],
    ["1/../1/a.png", "{T}/db/generated_images/1/a.png"],
    ["1/missing/x.png", "{T}/db/generated_images/1/missing/x.png"],
    ["{T}/db/generated_images/1/a.png", "{T}/db/generated_images/1/a.png"],
    ["{T}/out/a.png", null],
    ["../app.db", null],
    ["1/lnk/x.png", null],
    ["1/lnk/../a.png", null],
    ["", null],
  ];
  it.each(rows)("%j → %j", (rel, expected) => {
    expect(back(absolu(at(rel)))).toBe(expected);
  });
});
