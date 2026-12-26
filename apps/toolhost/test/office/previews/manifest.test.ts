// SPDX-License-Identifier: MIT
/** apps/toolhost/test/office/previews/manifest.test.ts — what the cache keeps of a preview: read back whole or not at all, changed one change at a time, told to the front. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { cacheKey, changeManifest, readManifest } from "../../../src/office/previews/cache";
import type { Manifest } from "../../../src/office/previews/manifest-schema";
import { payload } from "../../../src/office/previews/prepare";

const KEY = "a".repeat(40);
const sheet = { name: "S", hidden: false, rows: 9, cols: 3, chunks: 0, truncated: false, widths: [6] };
const manifest = (over: object = {}): Manifest => ({
  ...{ v: 1, key: KEY, rel: "docs/Rapport final.v2.xlsx", kind: "xlsx", size: 12, mtime: 1.5, created: 2 },
  grid: { chunk: 200, sheets: [1, 2, 3].map(() => ({ ...sheet, complete: false })), truncated: false },
  ...over,
});

let folder = "";
beforeAll(() => {
  folder = mkdtempSync(path.join(tmpdir(), "elpis-manifest-"));
});
afterAll(() => rmSync(folder, { recursive: true, force: true }));

async function readBack(content: unknown): Promise<Manifest | null> {
  writeFileSync(path.join(folder, "manifest.json"), JSON.stringify(content));
  return readManifest(folder);
}

describe("the manifest of a preview", () => {
  it("is read back as it was written, and not at all when a part of it is of another shape", async () => {
    expect(await readBack(manifest())).toEqual(manifest());
    for (const over of [{ v: 2 }, { key: 5 }, { rel: null }, { pages: { count: "3" } }, { grid: [1] }])
      expect(await readBack(manifest(over)), JSON.stringify(over)).toBeNull();
    expect(await readBack([1])).toBeNull();
    writeFileSync(path.join(folder, "manifest.json"), "");
    expect(await readManifest(folder)).toBeNull();
  });

  it("keeps every change of those made together", async () => {
    const d = path.join(folder, "together");
    mkdirSync(d);
    await changeManifest(d, () => manifest());
    await Promise.all([
      ...[0, 1, 2].map((index) =>
        changeManifest(d, (known) => {
          Object.assign(known?.grid?.sheets[index] ?? {}, { complete: true });
          return known;
        }),
      ),
      changeManifest(d, (known) => known && { ...known, pages: { count: 4, truncated: true } }),
    ]);
    const m = await readManifest(d);
    expect(m?.grid?.sheets.map(({ complete }) => complete)).toEqual([true, true, true]);
    expect(m?.pages).toEqual({ count: 4, truncated: true });
  });

  it("is told to the front by the view asked for", () => {
    const m = manifest({ pages: { count: 3, truncated: false } });
    const url = `/api/sandbox/office/pdf/${KEY}/Rapport%20final.v2.pdf`;
    const has = { pages: true, grid: true };
    expect(payload(m, "pages")).toMatchObject({
      pages: { url, count: 3, truncated: false },
      grid: null,
      has,
    });
    expect(payload(m, "grid")).toMatchObject({ pages: null, grid: m.grid, has });
    const urlOf = (rel: string): string | undefined => payload({ ...m, rel }, "pages").pages?.url;
    expect(urlOf("docs/R!'()* x.docx")).toMatch(/\/R!'\(\)\*%20x\.pdf$/u);
    expect(urlOf("docs/notes")).toMatch(/\/notes\.pdf$/u);
    expect(urlOf(".docx")).toMatch(/\/\.docx\.pdf$/u);
  });

  it("is under a key of its own for each account, path, version of the file and drawing program", () => {
    const st = { size: 4, mtimeNs: "3", mtime: 3e-9, dev: 1, ino: "2" };
    const keys = [
      cacheKey(7, "a.docx", st, "t"),
      cacheKey(8, "a.docx", st, "t"),
      cacheKey(7, "b.docx", st, "t"),
      cacheKey(7, "a\udc80.docx", st, "t"),
      cacheKey(7, "a\udc81.docx", st, "t"),
      cacheKey(7, "a.docx", { ...st, mtimeNs: "4" }, "t"),
      cacheKey(7, "a.docx", st, "u"),
    ];
    expect(new Set(keys).size).toBe(keys.length);
    for (const key of keys) expect(key).toMatch(/^[0-9a-f]{40}$/u);
    expect(cacheKey(7, "a.docx", st, "t")).toBe(keys[0]);
  });
});
