// SPDX-License-Identifier: MIT
/** apps/core/test/images/rows-schema.test.ts — the readers of `generated_images` rows: what an unreadable row never costs, and the one read that must fail. */
import { describe, expect, it } from "vitest";

import { readIdRows, readKnownPaths, readStaleRows } from "../../src/images/rows-schema";

describe("rows of generated_images", () => {
  it("the files of a row are known whatever else in the row cannot be read, each column on its own", () => {
    expect(
      readKnownPaths([
        { rel_path: "1/a.png", thumb_rel_path: 5 },
        { rel_path: 7, thumb_rel_path: "1/b.thumb.webp" },
        { rel_path: "1/c.png", thumb_rel_path: null },
        { rel_path: "", thumb_rel_path: "" },
      ]),
    ).toEqual(["1/a.png", "1/b.thumb.webp", "1/c.png"]);
  });

  it("a stale row that does not read is left out, never returned for deletion", () => {
    expect(
      readStaleRows([
        { id: "a", rel_path: "x", thumb_rel_path: "" },
        { id: 5, rel_path: "y" },
      ]),
    ).toEqual([{ id: "a", rel_path: "x", thumb_rel_path: "", parent_id: null }]);
  });

  it("an account id that does not read throws: no folder is removed as a deleted account's", () => {
    expect(readIdRows([{ id: 1 }, { id: 2 }])).toEqual([1, 2]);
    expect(() => readIdRows([{ id: 1 }, { id: "x" }])).toThrow();
    expect(() => readIdRows([{ id: null }])).toThrow();
  });
});
