// SPDX-License-Identifier: MIT
/** packages/office/test/documents/tools.ts — builds, edits and reads documents in one line, and files as other programs write them, for the tests of this folder. */
import { createDocument } from "../../src/documents/create";
import { editDocument } from "../../src/documents/edit";
import { readDocument } from "../../src/documents/read";
import { Notes } from "../../src/input/fields";
import type { Fields } from "../../src/input/fields";
import { OfficePackage } from "../../src/ooxml/package";
import { parseXml } from "../../src/ooxml/xml";
import { BAR, contextOf } from "../context";
import type { Made } from "../context";

export async function create(
  request: Fields | string,
  files: Readonly<Record<string, Uint8Array>> = {},
): Promise<Made> {
  const notes = new Notes();
  const given = typeof request === "string" ? { content: request, lang: "en" } : request;
  const made = await createDocument(given, contextOf(files), notes);
  return { ...made, fixes: notes.fixes, warnings: notes.warnings };
}

export async function edit(bytes: Uint8Array, ...ops: Fields[]): Promise<Made> {
  const notes = new Notes();
  const made = await editDocument(bytes, { ops }, contextOf({}), notes);
  return { ...made, fixes: notes.fixes, warnings: notes.warnings };
}

export const read = (bytes: Uint8Array, request: Fields = {}): Fields => readDocument(bytes, request);

/** The blocks of a document that say something, in order. */
export const linesOf = (bytes: Uint8Array): (string | string[][])[] =>
  Object.values(read(bytes)["content"] as Record<string, string | string[][]>);

/** The number of the block that says something. */
export function blockOf(bytes: Uint8Array, text: string): number {
  const found = Object.entries(read(bytes)["content"] as Fields).find(([, said]) =>
    JSON.stringify(said).includes(text),
  );
  if (found === undefined) throw new Error(`no block says ${text}`);
  return Number(found[0]);
}

export const xmlOf = (bytes: Uint8Array, part = "word/document.xml"): string =>
  OfficePackage.open(bytes).text(part);

/** The XML of the paragraph, or of the table, around a text. */
export function around(bytes: Uint8Array, text: string, name = "w:p"): string {
  const xml = xmlOf(bytes);
  const at = xml.indexOf(text);
  const start = Math.max(xml.lastIndexOf(`<${name}>`, at), xml.lastIndexOf(`<${name} `, at));
  return at < 0 ? "" : xml.slice(start, xml.indexOf(`</${name}>`, at));
}

const NAMESPACES =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const WORDML = "application/vnd.openxmlformats-officedocument.wordprocessingml.";

/** A document as another program makes it, from the XML of its body, of its styles and of its other parts. */
export async function elsewhere(
  body: string,
  styles = "",
  others: Readonly<Record<string, string>> = {},
): Promise<Uint8Array> {
  const file = new OfficePackage();
  const main = "word/document.xml";
  const add = (kind: string, content: string): string =>
    file.set(`word/${kind}.xml`, parseXml(content), `${WORDML}${kind}+xml`);
  file.relate("", "officeDocument", main);
  file.set(
    main,
    parseXml(
      `<w:document ${NAMESPACES}><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1417" w:right="1417" w:bottom="1417" w:left="1417" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    ),
    `${WORDML}document.main+xml`,
  );
  file.relate(main, "styles", add("styles", `<w:styles ${NAMESPACES}>${styles}</w:styles>`));
  for (const [kind, content] of Object.entries(others))
    file.relate(main, kind, add(kind, `<w:${kind} ${NAMESPACES}>${content}</w:${kind}>`));
  return file.write();
}

/** A paragraph of another program: its text, its properties, those of its words. */
export const line = (text: string, properties = "", words = ""): string =>
  `<w:p><w:pPr>${properties}</w:pPr><w:r><w:rPr>${words}</w:rPr><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;

/** The document most tests start from. */
export const GUIDE = `# Setup guide

This guide is for the team.[^who] The steps are in @tbl:steps.

[^who]: Those who install.

## Before you start

- a server
- a name:
  - with its certificate
  - and its key

Table: Steps {#tbl:steps}

| Step | Time |
|---|---:|
| Install | 15 min |
| Check | 5 min |

> [!TIP] Go faster
> Take the default values.

## Installing

1. Stop the service.
2. Save the data.
3. Start again.

!${BAR}

Done.`;

/** The parts of a paragraph as Word stores them: words, a field in several runs, the paragraph around them. */
export const run = (content: string): string => `<w:r>${content}</w:r>`;
export const said = (text: string): string => run(`<w:t xml:space="preserve">${text}</w:t>`);
export const mark = (type: "begin" | "separate" | "end"): string =>
  run(`<w:fldChar w:fldCharType="${type}"/>`);
export const opened = (instruction: string): string =>
  mark("begin") + run(`<w:instrText xml:space="preserve"> ${instruction} </w:instrText>`) + mark("separate");
export const complex = (instruction: string, shown: string): string =>
  opened(instruction) + said(shown) + mark("end");
export const paragraph = (content: string, properties = ""): string =>
  `<w:p><w:pPr>${properties}</w:pPr>${content}</w:p>`;

/** A table of another program: each cell is a text, or its properties and its content. */
export const tableOf = (...rows: (string | readonly [properties: string, content: string])[][]): string => {
  const cell = (given: string | readonly [string, string]): string => {
    const [properties, content] = typeof given === "string" ? ["", paragraph(said(given))] : given;
    return `<w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/>${properties}</w:tcPr>${content}</w:tc>`;
  };
  const count = Math.max(...rows.map((row) => row.length));
  const lines = rows.map((row) => `<w:tr>${row.map(cell).join("")}</w:tr>`).join("");
  return `<w:tbl><w:tblPr/><w:tblGrid>${'<w:gridCol w:w="2000"/>'.repeat(count)}</w:tblGrid>${lines}</w:tbl>`;
};

/** The styles of headings and of a table of contents, under the names Word gives them. */
export const OUTLINE = [
  ["H1", "heading 1", '<w:pPr><w:outlineLvl w:val="0"/></w:pPr>'],
  ["T1", "toc 1", ""],
  ["TF", "table of figures", ""],
  ["Cap", "caption", ""],
]
  .map(
    ([id, name, look]) =>
      `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/>${look}</w:style>`,
  )
  .join("");
export const styled = (style: string): string => `<w:pStyle w:val="${style}"/>`;
