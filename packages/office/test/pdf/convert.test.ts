// SPDX-License-Identifier: MIT
/** packages/office/test/pdf/convert.test.ts — the pages of a file, and what is too large to be printed. */
import { describe, expect, it } from "vitest";

import { createDocument } from "../../src/documents/create";
import { editDocument } from "../../src/documents/edit";
import { Notes } from "../../src/input/fields";
import { OfficePackage } from "../../src/ooxml/package";
import { numberContents } from "../../src/pdf/contents";
import { toPdf } from "../../src/pdf/convert";
import { BAR, contextOf, NOW } from "../context";
import { create } from "../sheets/tools";

const rows = (count: number, width: number): number[][] =>
  Array.from({ length: count }, (_, row) => Array.from({ length: width }, (_, column) => row + column));
const workbook = async (count: number, width: number): Promise<Uint8Array> => {
  const columns = Array.from({ length: width }, (_, column) => `C${column}`);
  return (await create({ sheets: [{ name: "S", columns, rows: rows(count, width) }] })).bytes;
};
const isPdf = (bytes: Uint8Array): boolean => Buffer.from(bytes).subarray(0, 5).toString() === "%PDF-";

describe("the pages of a file", () => {
  it("counts those of a document, the same bytes each time", async () => {
    const content = "First page.\n\n<!-- pagebreak -->\n\nSecond page.";
    const { bytes } = await createDocument({ content }, contextOf(), new Notes());
    const made = await toPdf(bytes, NOW);
    expect(isPdf(made.pdf)).toBe(true);
    expect(made.pages).toBeGreaterThan(0);
    expect(made.isCut).toBe(false);
    expect(Buffer.from((await toPdf(bytes, NOW)).pdf).equals(made.pdf)).toBe(true);
  });

  it("shows the first cells of a workbook only where a limit is given", async () => {
    const bytes = await workbook(400, 5);
    const whole = await toPdf(bytes, NOW);
    const head = await toPdf(bytes, NOW, 500);
    expect([whole.isCut, head.isCut]).toEqual([false, true]);
    expect(head.pages).toBeLessThan(whole.pages);
  });

  it("refuses a workbook that is too large to be printed", async () => {
    await expect(toPdf(await workbook(10_001, 10), NOW)).rejects.toMatchObject({ code: "too_large" });
  });

  /** A workbook whose only sheet is this XML. */
  const sheetOf = async (xml: string, type?: string): Promise<Uint8Array> => {
    const file = OfficePackage.open(await workbook(1, 1));
    const name = file.names().find((one) => one.includes("worksheets/sheet")) ?? "";
    file.set(name, Buffer.from(xml), type ?? file.contentType(name));
    return file.write();
  };
  const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";

  it("counts the cells of one long row, under any prefix, in a sheet of any type", async () => {
    const cells = '<x-y:c r="A1"/>'.repeat(100_001);
    const rows = `<x-y:row r="1">${cells}</x-y:row>`;
    const xml = `<x-y:worksheet xmlns:x-y="${MAIN}"><x-y:sheetData>${rows}</x-y:sheetData></x-y:worksheet>`;
    await expect(toPdf(await sheetOf(xml), NOW)).rejects.toMatchObject({ code: "too_large" });
    const other = await sheetOf(xml, "application/xml");
    await expect(toPdf(other, NOW)).rejects.toMatchObject({ code: "too_large" });
  });

  it("never leaves out what a sheet says without telling it", async () => {
    const row = (index: number): string => `<row r="${index}"><c r="A${index}"><v>1</v></c></row>`;
    const rows = row(1) + row(100_002);
    const bytes = await sheetOf(`<worksheet xmlns="${MAIN}"><sheetData>${rows}</sheetData></worksheet>`);
    await expect(toPdf(bytes, NOW)).rejects.toMatchObject({ code: "too_large" });
    expect((await toPdf(bytes, NOW, 25_000)).isCut).toBe(true);
  });

  it("refuses what does not open, and what opens but has no document", async () => {
    await expect(toPdf(Buffer.from("x"), NOW)).rejects.toMatchObject({ code: "bad_file" });
    const file = OfficePackage.open(await workbook(1, 1));
    file.set("xl/workbook.xml", Buffer.from("<workbook"), file.contentType("xl/workbook.xml"));
    await expect(toPdf(await file.write(), NOW)).rejects.toMatchObject({ name: "OfficeError" });
  });
});

const made = async (content: string, more = {}): Promise<Uint8Array> =>
  (await createDocument({ content, ...more }, contextOf(), new Notes())).bytes;

it("counts the pages of a table of contents, and those a change moves", async () => {
  const content = "# One\n\n<!-- pagebreak -->\n\n# Two";
  const pagesOf = (bytes: Uint8Array): string[] =>
    [
      ...OfficePackage.open(bytes)
        .text("word/document.xml")
        .matchAll(/PAGEREF .*?<w:t>(\d+)</gu),
    ].map(([, page = ""]) => page);
  const notes = new Notes();
  const first = await numberContents(await made(content, { toc: true }), NOW, notes);
  expect(pagesOf(first)).toEqual(["1", "2"]);
  const ops = [{ op: "insert", before: "One", content: "Text\n\n<!-- pagebreak -->" }];
  const { bytes } = await editDocument(first, { ops }, contextOf(), notes);
  expect(pagesOf(await numberContents(bytes, NOW, notes))).toEqual(["2", "3"]);
  const plain = await made(content);
  expect(await numberContents(plain, NOW, notes)).toBe(plain);
  expect(notes.warnings).toEqual([]);
});

it("names the signs no font draws", async () => {
  expect((await toPdf(await made("Plain text"), NOW)).lacks).toEqual([]);
  expect((await toPdf(await made("Sign \u{1F9FF}\u{1FAE0}"), NOW)).lacks.join()).toContain("\u{1FAE0}");
});

it("says what is left out of the pages: a picture too large to be decoded, a trend line", async () => {
  const seen = await toPdf(await made("![Site](site.png)"), NOW);
  expect(seen.lacks).toEqual([]);
  const file = OfficePackage.open(await made("![Site](site.png)"));
  const picture = Buffer.from(file.data("word/media/image1.png"));
  picture.writeUInt32BE(60_000, 16);
  picture.writeUInt32BE(60_000, 20);
  file.set("word/media/image1.png", picture, "image/png");
  const { lacks } = await toPdf(await file.write(), NOW);
  expect(lacks).toEqual(["in the pages, a picture is left out: PNG: image too large to decode"]);

  const charted = OfficePackage.open(await made(`!${BAR}`));
  const chart = charted.names().find((name) => name.startsWith("word/charts/chart")) ?? "";
  const trend = '<c:trendline><c:trendlineType val="linear"/></c:trendline><c:cat>';
  charted.set(chart, Buffer.from(charted.text(chart).replace("<c:cat>", trend)), charted.contentType(chart));
  expect((await toPdf(await charted.write(), NOW)).lacks.join()).toContain(
    "trend lines of a chart are left out",
  );
});
