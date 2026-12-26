// SPDX-License-Identifier: MIT
/** packages/office/test/documents/review.test.ts — a document read over by several people: comments, changes tracked, accepted or rejected, two versions compared. */
import { beforeAll, describe, expect, it } from "vitest";

import { editDocument } from "../../src/documents/edit";
import type { Fields } from "../../src/input/fields";
import { Notes } from "../../src/input/fields";
import { OfficePackage } from "../../src/ooxml/package";
import { contextOf } from "../context";
import type { Made } from "../context";
import { refusal } from "../sheets/tools";
import {
  around,
  blockOf,
  complex,
  create,
  edit,
  elsewhere,
  GUIDE,
  line,
  linesOf,
  paragraph,
  read,
  said,
  xmlOf,
} from "./tools";

let guide: Uint8Array;
beforeAll(async () => {
  guide = (await create(GUIDE)).bytes;
});
const at = (text: string): number => blockOf(guide, text);

async function tracked(track: unknown, ...ops: Fields[]): Promise<Made> {
  const notes = new Notes();
  const made = await editDocument(guide, { ops, track }, contextOf({}), notes);
  return { ...made, fixes: notes.fixes, warnings: notes.warnings };
}

it("tracks a cell written again inside its paragraph, whatever its words", async () => {
  const cell = { op: "set_cell", table: at("Install"), row: 2, col: 2, text: "Never" };
  const [, row = ""] =
    xmlOf((await tracked(true, cell)).bytes)
      .split("Never")[0]
      ?.split(/.*<w:tc>/su) ?? [];
  expect(row).toContain("<w:delText");
  expect(row.match(/<w:p>|<w:p /gu)).toHaveLength(1);
});

describe("comments", () => {
  it("stand on a block, signed, and are read with it", async () => {
    const { bytes } = await edit(
      guide,
      { op: "comment", block: at("Done."), text: "Is it?", author: "Ana Diaz" },
      { op: "comment", block: at("Install"), text: "Which **server**?" },
    );
    expect(Object.values(read(bytes)["comments"] as Fields).sort()).toEqual([
      "Ana Diaz: Is it?",
      "Elpis: Which **server**?",
    ]);
    expect(xmlOf(bytes, "word/comments.xml")).toContain('w:initials="AD"');
  });

  it("are removed, one or all, with their marks", async () => {
    const { bytes } = await edit(guide, { op: "comment", block: at("Done."), text: "Is it?" });
    const [id] = Object.keys(read(bytes)["comments"] as Fields);
    const cleared = await edit(bytes, { op: "comment", remove: id });
    expect(read(cleared.bytes)["comments"]).toBeUndefined();
    expect(xmlOf(cleared.bytes)).not.toContain("comment");
    expect(await refusal(edit(guide, { op: "comment", remove: 4 }))).toMatchObject({ code: "not_found" });
  });
});

describe("tracked changes", () => {
  const OPS = [
    { op: "replace", find: "for the team", replace: "for the new team" },
    { op: "insert", after: "Installing", content: "Read this first." },
  ];

  it("are word by word, signed, and leave the rest as it was", async () => {
    const { bytes } = await tracked("Ana Diaz", ...OPS);
    const changed = around(bytes, "This guide is");
    expect(changed).toContain("<w:ins w:id=");
    expect(changed).toContain('w:author="Ana Diaz"');
    expect(changed).not.toContain("<w:del ");
    expect(read(bytes)["tracked_changes"]).toMatch(/by Ana Diaz$/u);
    expect(around(bytes, "Stop the service")).not.toContain("w:ins");
  });

  it("are accepted: the text of the change; rejected: the text of before", async () => {
    const ops = [
      ...OPS,
      { op: "delete", block: at("Save the data") },
      { op: "set", block: at("Done."), text: "All is done, at last." },
      { op: "set_cell", table: at("Install"), row: 2, col: 2, text: "20 min" },
      { op: "add_row", table: at("Install"), values: ["Clean", "1 min"] },
    ];
    const plain = await edit(guide, ...ops);
    const { bytes } = await tracked(true, ...ops);
    const accepted = await edit(bytes, { op: "accept" });
    expect(linesOf(accepted.bytes)).toEqual(linesOf(plain.bytes));
    const rejected = await edit(bytes, { op: "reject" });
    expect(linesOf(rejected.bytes)).toEqual(linesOf(guide));
    for (const one of [accepted, rejected]) {
      expect(read(one.bytes)["tracked_changes"]).toBeUndefined();
      expect(xmlOf(one.bytes)).not.toMatch(/<w:(?:ins|del|\w+Change|delText)\b/u);
    }
  });

  it("say that a look changed", async () => {
    const { bytes } = await tracked(true, { op: "format", block: at("Done."), align: "center" });
    expect(around(bytes, "Done.")).toContain("<w:pPrChange");
    const rejected = await edit(bytes, { op: "reject" });
    expect(around(rejected.bytes, "Done.")).not.toContain("center");
  });

  it("are refused when none waits", async () => {
    expect(await refusal(edit(guide, { op: "accept" }))).toMatchObject({ code: "not_found" });
  });

  it("tell a version from another", async () => {
    const newer = (await edit(guide, ...OPS, { op: "delete", block: at("Done.") })).bytes;
    const made = await editDocument(
      newer,
      { ops: [{ op: "compare", with: "old.docx" }] },
      contextOf({ "old.docx": guide }),
      new Notes(),
    );
    const rejected = await edit(made.bytes, { op: "reject" });
    expect(linesOf(rejected.bytes)).toEqual(linesOf(guide));
    const accepted = await edit(made.bytes, { op: "accept" });
    expect(linesOf(accepted.bytes)).toEqual(linesOf(newer));
  });
});

describe("changes in documents of other programs", () => {
  const words = (...texts: string[]): string => texts.map((text) => line(text)).join("");
  const compare = async (newer: Uint8Array, older: Uint8Array): Promise<Made> => {
    const notes = new Notes();
    const ops = [{ op: "compare", with: "old.docx" }];
    const made = await editDocument(newer, { ops }, contextOf({ "old.docx": older }), notes);
    return { ...made, fixes: notes.fixes, warnings: notes.warnings };
  };
  const paragraphs = (count: number): string[] =>
    Array.from({ length: count }, (_, i) => `Clause ${i} of the contract says ${i * 7}`);

  it("stay few in a long text", async () => {
    const texts = paragraphs(2100);
    const long = await elsewhere(words(...texts));
    const ops = [
      { op: "insert", before: "start", content: "First." },
      { op: "insert", after: "end", content: "Last." },
    ];
    const made = await editDocument(long, { ops, track: true }, contextOf({}), new Notes());
    expect(xmlOf(made.bytes).match(/<w:(?:ins|del) /gu)?.length).toBeLessThan(10);
  });

  it("are found in a control, and told when they are around the text", async () => {
    const control = `<w:sdt><w:sdtPr><w:alias w:val="A"/></w:sdtPr><w:sdtContent>${line("In 2025")}${line("Other")}</w:sdtContent></w:sdt>`;
    const file = await elsewhere(control + line("End"), "", { header: line("Year 2025") });
    const notes = new Notes();
    const ops = [{ op: "replace", find: "2025", replace: "2026" }];
    const { bytes } = await editDocument(file, { ops, track: true }, contextOf({}), notes);
    expect(around(bytes, "In ")).toContain("<w:ins ");
    expect(notes.warnings.join()).toContain("not tracked");
    const gone = await editDocument(bytes, { ops: [{ op: "reject" }] }, contextOf({}), new Notes());
    expect(linesOf(gone.bytes)).toEqual(["In 2025", "Other", "End"]);
  });

  it("take a formula with its paragraph", async () => {
    const formula = `<w:p><m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:r><m:t>x=1</m:t></m:r></m:oMath></w:p>`;
    const file = await elsewhere(formula + line("Next"));
    const made = await editDocument(
      file,
      { ops: [{ op: "delete", block: 1 }], track: true },
      contextOf({}),
      new Notes(),
    );
    const accepted = await edit(made.bytes, { op: "accept" });
    expect(xmlOf(accepted.bytes)).not.toContain("x=1");
  });

  it("are those of the texts once accepted, without what the other file leads to", async () => {
    const newest = `xmlns:w16du="http://schemas.microsoft.com/office/word/2023/wordml/word16du" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"`;
    const older = await elsewhere(
      `<w:p ${newest} w16du:dateUtc="x"><w:r><mc:AlternateContent><a:blip r:embed="rId99"/></mc:AlternateContent><w:t>Gone</w:t></w:r></w:p>${line("Hello big world")}`,
    );
    const newer = await elsewhere(
      '<w:p><w:r><w:t xml:space="preserve">Hello </w:t></w:r><w:del w:id="1" w:author="A"><w:r><w:delText xml:space="preserve">big </w:delText></w:r></w:del><w:r><w:t>world</w:t></w:r></w:p>',
    );
    const { bytes, warnings } = await compare(newer, older);
    expect(warnings.join()).toContain("accepted");
    expect(xmlOf(bytes)).not.toMatch(/rId99|w16du/u);
    const rejected = await edit(bytes, { op: "reject" });
    expect(linesOf(rejected.bytes)).toEqual(["Gone", "Hello big world"]);
  });

  it("are none between a document and itself, whatever it draws", async () => {
    const drawing =
      '<w:r><w:drawing><a:blip xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" r:embed="rId5"><a:ext uri="{28A0092B}"><a14:useLocalDpi xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main" val="0"/></a:ext></a:blip></w:drawing></w:r>';
    const bytes = await elsewhere(line("Before") + paragraph(drawing) + line("After"));
    const made = await compare(bytes, bytes);
    expect(made.warnings).toEqual([]);
    expect(xmlOf(made.bytes)).not.toMatch(/<w:(?:ins|del) /u);
    expect(xmlOf(made.bytes)).toContain("a14:useLocalDpi");
  });

  it("are told when they are beside the text: notes, footers, charts", async () => {
    const version = async (days: number, footer: string): Promise<Uint8Array> =>
      (
        await create({
          lang: "en",
          footer,
          content: `Firm offer[^1].\n\n\`\`\`chart bar Sales\nQ1: 10\nQ2: ${days}\n\`\`\`\n\n[^1]: Valid ${days} days`,
        })
      ).bytes;
    const { warnings } = await compare(await version(90, "Public"), await version(30, "Private"));
    expect(warnings).toEqual([expect.stringMatching(/^footers, notes, charts differ from old\.docx too/u)]);
  });

  it("are not the number of pages Word counted, nor a header without words", async () => {
    const version = (pages: string, others: Readonly<Record<string, string>> = {}): Promise<Uint8Array> =>
      elsewhere(line("Text"), "", {
        ...others,
        footer: paragraph(said("Pages: ") + complex("NUMPAGES", pages)),
      });
    expect((await compare(await version("4", { header: line("") }), await version("3"))).warnings).toEqual(
      [],
    );
  });

  it("give back the words of a reference, and say what stays in the other file", async () => {
    const { bytes: older } = await create(
      "A [link](https://example.org) and a note[^1].\n\nTable: Things {#tbl:t}\n\n| A |\n|---|\n| 1 |\n\nSee @tbl:t for more.\n\n[^1]: Its text.",
    );
    const { bytes: newer } = await edit(
      older,
      { op: "set", block: 1, text: "Nothing of the kind." },
      { op: "set", block: blockOf(older, "See"), text: "Read on without it." },
    );
    const made = await compare(newer, older);
    expect(made.warnings).toEqual([expect.stringContaining("the links, notes of the old text")]);
    const { bytes } = await edit(made.bytes, { op: "reject" });
    expect(linesOf(bytes)).toContain("See Table 1 for more.");
  });

  it("are accepted around the text too, and those of a chart are told", async () => {
    const { bytes } = await create({
      lang: "en",
      content: "Text\n\n```chart bar Sales\nQ1: 10\n```",
      footer: "A",
    });
    const file = OfficePackage.open(bytes);
    const part = file.names().find((name) => name.startsWith("word/footer")) ?? "";
    const added = '<w:ins w:id="1" w:author="A"><w:r><w:t>Added</w:t></w:r></w:ins></w:p>';
    file.set(part, Buffer.from(file.text(part).replace("</w:p>", added)), file.contentType(part));
    const waiting = await file.write();
    const { bytes: made, answer } = await edit(waiting, { op: "accept" });
    expect(answer["done"]).toEqual(["1 change(s) accepted"]);
    expect(xmlOf(made, part)).not.toContain("<w:ins");
    const notes = new Notes();
    const ops = [{ op: "replace", find: "Q1", replace: "Q2" }];
    await editDocument(bytes, { ops, track: true }, contextOf({}), notes);
    expect(notes.warnings.join()).toContain("charts and diagrams are made, but not tracked");
  });

  it("are rejected in a section without losing its header", async () => {
    const section =
      '<w:p><w:pPr><w:sectPr><w:headerReference w:type="default" r:id="rId9"/><w:pgSz w:w="9000" w:h="9000"/><w:sectPrChange w:id="1" w:author="A"><w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:sectPrChange></w:sectPr></w:pPr></w:p>';
    const file = await elsewhere(
      `${section}<w:p><w:ins w:id="2" w:author="A"><w:r><w:t>New</w:t></w:r></w:ins></w:p>`,
    );
    const { bytes } = await edit(file, { op: "reject" });
    expect(xmlOf(bytes)).toMatch(/<w:headerReference [^>]*\/><w:pgSz w:w="11906"/u);
  });
});
