// SPDX-License-Identifier: MIT
/** packages/office/test/slides/read.test.ts — what a model sees of a deck: one line per shape on the overview, everything on one slide, the places of a text. */
import { beforeAll, describe, expect, it } from "vitest";

import { readDeck } from "../../src/slides/read";
import { refusal } from "../sheets/tools";
import { create, edit, REVIEW, slideAt } from "./tools";

let deck: Uint8Array;
beforeAll(async () => {
  deck = (await create(REVIEW)).bytes;
});

describe("reading a deck", () => {
  it("shows each slide in a few lines", () => {
    const shown = readDeck(deck, {});
    expect(shown).toMatchObject({ slides_total: 5, size: "33.9 x 19.1 cm" });
    const slides = shown["slides"] as { shapes: string[] }[];
    expect(slides[2]?.shapes).toEqual(["2 text: Revenue (k€)", "3 chart bar: 2025, 2026"]);
    expect(slides[3]?.shapes).toEqual(["2 table 4x2: Region | Sales"]);
    expect(JSON.stringify(shown).length).toBeLessThan(1400);
  });

  it("shows one slide in full, with the numbers an edit takes", () => {
    expect(slideAt(deck, 5).shapes).toEqual([
      { shape: 1, kind: "title" },
      { shape: 2, kind: "picture", text: "Site" },
      { shape: 3, kind: "text", text: "Open in May" },
    ]);
  });

  it("shows and finds all that one slide holds, however long", async () => {
    const rows = Array.from({ length: 46 }, (_, i) => [`r${i}`, i === 45 ? "needle" : "x"]);
    const { bytes } = await edit(
      deck,
      { op: "set", slide: 4, shape: 2, rows },
      { op: "notes", slide: 1, text: `${"word ".repeat(400)}hidden` },
    );
    expect(slideAt(bytes, 4).shapes[1]?.rows).toHaveLength(46);
    expect(readDeck(bytes, { find: "needle" })).toMatchObject({
      found: 1,
      matches: [{ slide: 4, shape: 2 }],
    });
    const [{ text }] = readDeck(bytes, { find: "hidden" })["matches"] as [{ text: string }];
    expect(text).toMatch(/word hidden$/u);
    expect(text.length).toBeLessThanOrEqual(160);
    for (const find of ["2025", "Q1"])
      expect(readDeck(bytes, { find })).toMatchObject({ found: 1, matches: [{ slide: 3, shape: 3 }] });
  });

  it("finds a text whatever its case, and refuses a slide that does not exist", async () => {
    expect(readDeck(deck, { find: "NORTH" })).toMatchObject({
      found: 1,
      matches: [{ slide: 4, shape: 2, text: "North" }],
    });
    const wrong = await refusal(Promise.resolve().then(() => readDeck(deck, { slide: 9 })));
    expect(wrong.code).toBe("bad_index");
  });
});
