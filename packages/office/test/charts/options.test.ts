// SPDX-License-Identifier: MIT
/** packages/office/test/charts/options.test.ts — the charts as the core really makes them (options.golden.json, kept in step by apps/core/test/charts/office-options.test.ts) go into a document and a deck without a remark. */
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { createDeck, createDocument, Notes } from "../../src/index";
import type { Fields } from "../../src/input/fields";
import { contextOf } from "../context";

const OPTIONS = Object.values(
  JSON.parse(readFileSync(new URL("options.golden.json", import.meta.url), "utf8")) as Record<string, Fields>,
);
const ID = "a1b2c3d4e5f6";
/** Office has no chart of this kind. */
const SHAPES = `chart 'sankey' is drawn as shapes: Office has no chart of this kind, its data cannot be edited there`;

describe("a chart made by the core", () => {
  it.each(OPTIONS.map((option, i) => [`${i} ${String((option["_elpis"] as Fields)["kind"])}`, option]))(
    "%s",
    async (name, option) => {
      const context = { ...contextOf(), chart: () => option };
      const expected = name.endsWith("sankey") ? [SHAPES] : [];
      const text = new Notes();
      await createDocument({ content: `Words.\n\n!${ID}` }, context, text);
      expect(text.warnings).toEqual(expected);
      const slides = new Notes();
      await createDeck({ slides: [{ type: "chart", title: "One", chart: `!${ID}` }] }, context, slides);
      expect(slides.warnings).toEqual(expected);
    },
  );
});
