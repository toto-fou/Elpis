// SPDX-License-Identifier: MIT
/** packages/office/test/documents/read.test.ts — what a document says to who will change it: numbers from 1, words with their marks, what waits to be written, whoever made the file. */
import { beforeAll, describe, expect, it } from "vitest";

import { refusal } from "../sheets/tools";
import { create, elsewhere, GUIDE, line, linesOf, read } from "./tools";

const LONG = Array.from({ length: 260 }, (_, i) =>
  i % 50 === 0 ? `# Part ${i / 50 + 1}` : `Text ${i}`,
).join("\n\n");

describe("the blocks of a document", () => {
  let guide: Uint8Array;
  beforeAll(async () => {
    guide = (await create(GUIDE)).bytes;
  });

  it("have a number from 1; an empty line keeps its own and is not told", () => {
    const { blocks, content } = read(guide) as { blocks: number; content: Record<string, unknown> };
    expect(blocks).toBe(19);
    expect(content["1"]).toBe("[title] Setup guide");
    expect(content["2"]).toBeUndefined();
    expect(content["10"]).toEqual([
      ["Step", "Time"],
      ["Install", "15 min"],
      ["Check", "5 min"],
    ]);
  });

  it("are told page after page, the plan and the rest with the first", async () => {
    const { bytes } = await create({ title: "Long", content: LONG, footer: "ACME" });
    const first = read(bytes, { limit: 100 });
    expect(first).toMatchObject({ blocks: 262, more: "start=101 for the next blocks, up to 262" });
    expect(Object.values(first["outline"] as object)).toHaveLength(7);
    const next = read(bytes, { start: 101, limit: 100 });
    expect(Object.keys(next)).toEqual(["content", "more"]);
    expect(read(bytes, { start: 201, limit: 100 })["more"]).toBeUndefined();
  });

  it("are found by their words, wherever these are", async () => {
    expect(read(guide, { find: "INSTALL" })).toEqual({
      found: 3,
      matches: { "10 row 2 col 1": "Install", 13: "# Installing", "notes 1": "Those who install." },
    });
    expect(read(guide, { find: "nothing like it" })).toEqual({ found: 0 });
  });

  it("of a long table are read in parts", async () => {
    const rows = Array.from({ length: 130 }, (_, i) => `| Row ${i + 1} | ${i} |`).join("\n");
    const { bytes } = await create(`| Name | Value |\n|---|---|\n${rows}`);
    const [table] = Object.values(read(bytes)["content"] as object) as { rows: unknown[]; more: string }[];
    expect(table?.rows).toHaveLength(40);
    expect(table?.more).toBe("table=1, start=41 for the next rows, up to 131");
    const more = read(bytes, { table: 1, start: 101 });
    expect(Object.keys(more["rows"] as object).slice(0, 2)).toEqual(["101", "102"]);
    expect(more["rows_total"]).toBe(131);
  });

  it("that are no table are refused with the numbers of those that are", async () => {
    const two = (await create("| A |\n|---|\n| 1 |\n\nText\n\n| B |\n|---|\n| 2 |")).bytes;
    expect(await refusal(Promise.resolve().then(() => read(two, { table: 2 })))).toMatchObject({
      code: "bad_index",
      fix: "the tables are blocks 1, 3",
    });
    expect(read(guide, { table: 1 })).toMatchObject({ table: 10 });
  });
});

describe("a document made elsewhere", () => {
  it("is read with the numbers Word gives its lists and its headings", async () => {
    const level = (n: number, format: string, text: string): string =>
      `<w:lvl w:ilvl="${n}"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${text}"/></w:lvl>`;
    const numbering =
      `<w:abstractNum w:abstractNumId="4">${level(0, "decimal", "%1.")}${level(1, "decimal", "%1.%2")}${level(2, "lowerLetter", "%3)")}</w:abstractNum>` +
      '<w:num w:numId="9"><w:abstractNumId w:val="4"/></w:num>';
    const point = (text: string, n: number): string =>
      line(text, `<w:numPr><w:ilvl w:val="${n}"/><w:numId w:val="9"/></w:numPr>`);
    const heading = '<w:style w:type="paragraph" w:styleId="H"><w:name w:val="heading 2"/></w:style>';
    const bytes = await elsewhere(
      point("One", 0) +
        point("Under", 1) +
        point("Again", 1) +
        point("Deep", 2) +
        point("Two", 0) +
        line("Scope", '<w:pStyle w:val="H"/><w:numPr><w:ilvl w:val="1"/><w:numId w:val="9"/></w:numPr>'),
      heading,
      { numbering },
    );
    expect(linesOf(bytes)).toEqual([
      "1. One",
      "[1.1] Under",
      "[1.2] Again",
      "[a)] Deep",
      "2. Two",
      "## [2.1] Scope",
    ]);
  });

  it("tells what waits: fields, instructions, changes, comments", async () => {
    const instruction = `[${"Describe the scope of the work and who it is for, ".repeat(2)}then sign]`;
    const bytes = await elsewhere(
      line("Dear {{client}}, of [Company name]") +
        line(instruction) +
        `<w:p><w:r><w:t>Kept </w:t></w:r><w:ins w:id="1" w:author="Ann"><w:r><w:t>added</w:t></w:r></w:ins><w:del w:id="2" w:author="Ann"><w:r><w:delText>gone</w:delText></w:r></w:del></w:p>` +
        `<w:p><w:r><w:t>Said</w:t></w:r><w:r><w:commentReference w:id="7"/></w:r></w:p>`,
      "",
      { comments: '<w:comment w:id="7" w:author="Bob"><w:p><w:r><w:t>Why?</w:t></w:r></w:p></w:comment>' },
    );
    expect(read(bytes)).toMatchObject({
      content: { 3: "Kept added", 4: "Said" },
      placeholders: ["client", "[Company name]"],
      unfinished: { 2: expect.stringMatching(/^\[Describe the scope.*…$/u) },
      tracked_changes: "2 by Ann",
      comments: { 7: "Bob: Why?" },
    });
  });

  it("is refused when it is no document of Word", async () => {
    const bytes = new TextEncoder().encode("not a file of Office");
    expect(await refusal(Promise.resolve().then(() => read(bytes)))).toHaveProperty("code");
  });
});
