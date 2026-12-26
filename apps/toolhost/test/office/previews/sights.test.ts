// SPDX-License-Identifier: MIT
/** apps/toolhost/test/office/previews/sights.test.ts — what is said of the pages of a document: words over one another, but not over a watermark; a page read in part is left aside. */
import { expect, it } from "vitest";

import { sightsIn } from "../../../src/office/previews/sights";

const line = (text: string, top: number, height: number, left = 50): string =>
  `<line xMin="${left}" yMin="${top}" xMax="${left + 300}" yMax="${top + height}"><word>${text}</word></line>`;
const page = (...lines: string[]): string => `<page width="595" height="842">${lines.join("")}</page>`;
const TEXT = [100, 120, 140, 160, 180, 300, 500].map((top) => line("Some words", top, 12));

it("leaves a watermark alone, whole or in pieces, and tells of texts that touch", () => {
  const marked = page(
    ...TEXT,
    line("Pro", 434, 157, 4),
    line("jet", 290, 114, 160),
    line("BR", 640, 210, 400),
  );
  expect(sightsIn(marked, true, new Set())).toEqual([]);
  const over = page(...TEXT, line("l&apos;autre", 122, 12));
  expect(sightsIn(over, true, new Set())).toEqual(["page 1 'Some words' is written over 'l'autre'"]);
});

it("reads a page of thousands of lines at once, and only the pages told whole", () => {
  const many = Array.from({ length: 20_000 }, (_, i) => line(`w${i}`, 100 + (i % 600), 12, i * 400));
  const start = performance.now();
  expect(sightsIn(page(...many), true, new Set())[0]).toContain("goes out of the page");
  expect(performance.now() - start).toBeLessThan(2_000);
  const cut = page(...TEXT) + page(line("Alone", 90, 12)).replace("</page>", "");
  expect(sightsIn(cut, true, new Set())).toEqual([]);
});
