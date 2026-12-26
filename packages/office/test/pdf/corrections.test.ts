// SPDX-License-Identifier: MIT
/** packages/office/test/pdf/corrections.test.ts — what tools/patch-reamkit.mts corrects in the installed reamkit: numbers and dates in the language of their format, the indent of the lines of a code, the names of a legend, fields in one run, tables, margins and outlines. */
import { describe, expect, it } from "vitest";

import { createDocument } from "../../src/documents/create";
import { Notes } from "../../src/input/fields";
import type { Fields } from "../../src/input/fields";
import { OfficePackage } from "../../src/ooxml/package";
import { machineFonts } from "../../src/pdf/fonts";
import { contextOf } from "../context";
import { elsewhere, line, paragraph } from "../documents/tools";
import { create } from "../sheets/tools";
import { altered, create as createDeck, partsIn } from "../slides/tools";

// Not one of its entry points: the function is reached by its file.
const { applyNumberFormat } = (await import(
  new URL("../../../../node_modules/reamkit/dist/esm/core/number-format.js", import.meta.url).href
)) as { applyNumberFormat: (value: string, id: number, formats: ReadonlyMap<number, string>) => string };

describe("a number format that names its language", () => {
  it.each([
    ["8420", "[$-40C]#,##0", "8\u00a0420"],
    ["1234.5", "[$-407]#,##0.00", "1.234,50"],
    ["1234.5", "#,##0.00", "1,234.50"],
    ["46037", "[$-fr-FR]mmm yy", "janv. 26"],
    ["46037", "mmm yy", "Jan 26"],
  ])("%s as %s", (value, format, shown) => {
    expect(applyNumberFormat(value, 200, new Map([[200, format]]))).toBe(shown);
  });
});

async function drawn(bytes: Uint8Array): Promise<string> {
  const { Ream } = await import("reamkit");
  return Buffer.from(await Ream.parse(bytes).convert("svg", { fontProviders: [machineFonts] })).toString();
}
/** The texts drawn on the pages of a file. */
const textsOf = async (bytes: Uint8Array): Promise<string[]> =>
  [...(await drawn(bytes)).matchAll(/<text[^>]*>(.*?)<\/text>/gsu)].map(([, text = ""]) => text);

it("indents the lines of a code after a break", async () => {
  const { bytes } = await createDocument({ content: "```\na:\n    b\n```" }, contextOf(), new Notes());
  expect(await textsOf(bytes)).toEqual(expect.arrayContaining(["a:", "    b"]));
});

it("reads the field of a page number held in one run", async () => {
  const mark = (type: string): string => `<w:fldChar w:fldCharType="${type}"/>`;
  const field = `<w:r>${mark("begin")}<w:instrText> PAGE </w:instrText>${mark("separate")}<w:t>9</w:t>${mark("end")}</w:r>`;
  const text = '<w:r><w:t xml:space="preserve">Page </w:t></w:r>';
  const texts = await textsOf(await elsewhere(paragraph(text + field) + line("Text")));
  expect(texts.join("|")).toContain("Page 1");
});

describe("a slide", () => {
  const SLIDE = "ppt/slides/slide1.xml";
  const deck = async (slide: Fields): Promise<Uint8Array> =>
    (await createDeck({ lang: "en", slides: [slide] })).bytes;
  /** Where a text starts on the page: how far from its left, then from its top. */
  const placeOf = async (bytes: Uint8Array, text: string): Promise<number[]> => {
    const found = new RegExp(`<text x="([\\d.]+)" y="([\\d.]+)"[^>]*>${text}<`, "u").exec(await drawn(bytes));
    return (found?.slice(1) ?? []).map(Number);
  };

  it("keeps on it the rows of a table that is too high", async () => {
    const rows = Array.from({ length: 6 }, (_, i) => [`Line ${i}`]);
    const bytes = await deck({ title: "T", table: { header: ["A"], rows } });
    const high = await altered(bytes, SLIDE, (xml) => xml.replace(/<a:tr h="\d+"/gu, '<a:tr h="1270000"'));
    const tops = await Promise.all([0, 1, 5].map((row) => placeOf(high, `Line ${row}`)));
    const [first = 0, second = 0, last = 0] = tops.map(([, top]) => top);
    expect([second - first, last - first]).toEqual([100, 500]);
  });

  it("sets its texts in by the margins of its layout", async () => {
    const bytes = await deck({ title: "Title", bullets: ["x"] });
    let wide = bytes;
    for (const part of partsIn(bytes, "ppt/slideLayouts/"))
      if (OfficePackage.open(bytes).text(part).includes('name="Title and Content"'))
        wide = await altered(bytes, part, (xml) =>
          xml.replace(/(type="title".*?<a:bodyPr)[^>]*/su, '$1 lIns="1270000"'),
        );
    const [[before = 0], [after = 0]] = [await placeOf(bytes, "Title"), await placeOf(wide, "Title")];
    // The margin of a frame is 7.2 points when nothing says it.
    expect(after - before).toBeCloseTo(100 - 7.2, 1);
  });
});

it("draws no frame around a picture that has an empty outline", async () => {
  const { bytes } = await createDocument({ content: "![Site](site.png)" }, contextOf(), new Notes());
  const framed = async (outline: string): Promise<number> => {
    const file = await altered(bytes, "word/document.xml", (xml) =>
      xml.replace("</pic:spPr>", `${outline}</pic:spPr>`),
    );
    return (await drawn(file)).split("stroke=").length - 1;
  };
  const full = '<a:ln w="12700"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:ln>';
  expect(await framed("<a:ln/>")).toBeLessThan(await framed(full));
});

it("names each area of a chart once", async () => {
  const data = [
    { M: "Jan", A1: 1, B1: 2 },
    { M: "Feb", A1: 2, B1: 3 },
  ];
  const charts = [{ type: "area", x: "M", y: ["A1", "B1"] }];
  const texts = await textsOf((await create({ sheets: [{ name: "S", data, charts }] })).bytes);
  // In the header of the table, then in the legend.
  expect(["A1", "B1"].map((name) => texts.filter((text) => text === name).length)).toEqual([2, 2]);
});
