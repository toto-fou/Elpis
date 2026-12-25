// SPDX-License-Identifier: MIT
/** packages/office/src/documents/operations/pages.ts — changes to the pages of a document: their size and margins, and what stands around the text. */
import { flag, isEmpty } from "../../input/fields";
import type { Aliases } from "../../input/fields";
import { descendants } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { twips } from "../design/look";
import { scaleDrawing } from "../content/figure";
import { furnish } from "../content/furniture";
import { PAGE_FIELDS, readPage, resize } from "../content/sections";
import { pageOf, textWidth } from "../document";
import type { WordFile } from "../document";
import { operation } from "./editor";

const AROUND = {
  header: ["en_tete", "entete"],
  footer: ["pied", "pied_de_page"],
  page_numbers: ["numbering", "page_number", "numeros_de_page", "numbers"],
  watermark: ["filigrane"],
} satisfies Aliases;
/** The names of a table of names. */
const namesOf = <Name extends string>(fields: Aliases<Name>): Name[] => Object.keys(fields) as Name[];
const EXAMPLE = {
  op: "page",
  footer: "ACME",
  page_numbers: true,
  watermark: "DRAFT",
  orientation: "landscape",
};

/** Moves what was set for the old width of the text: the number at the right of a footer, a figure now too wide. */
function follow({ file, main, body }: WordFile, from: number, to: number): void {
  for (const { kind, target } of file.relations(main)) {
    if (kind !== "header" && kind !== "footer") continue;
    const isEdge = ({ attributes }: XmlElement): boolean =>
      attributes["w:val"] === "right" && Math.abs(Number(attributes["w:pos"]) - twips(from)) < 60;
    if (![...descendants(file.xml(target), "w:tab")].some(isEdge)) continue;
    for (const tab of descendants(file.edit(target), "w:tab"))
      if (isEdge(tab)) tab.attributes["w:pos"] = String(twips(to));
  }
  if (to >= from) return;
  for (const inline of descendants(body, "wp:inline")) scaleDrawing(inline, (old) => Math.min(old, to));
}

const page = operation({
  names: ["page_setup", "set_page", "layout", "header_footer", "mise_en_page"],
  fields: { ...AROUND, ...PAGE_FIELDS },
  signs: [...namesOf(AROUND), ...namesOf(PAGE_FIELDS)],
  run: async ({ document, language, notes, context }, asked) => {
    const { fields } = asked;
    const sized = namesOf(PAGE_FIELDS).filter((name) => asked.has(name));
    const given = [...namesOf(AROUND).filter((name) => fields[name] !== undefined), ...sized];
    if (given.length === 0) throw asked.refuse("nothing to change", { example: EXAMPLE });
    if (sized.length > 0) {
      const wanted = Object.fromEntries(sized.map((name) => [name, fields[name]]));
      for (const section of descendants(document.edit(), "w:sectPr")) {
        const old = pageOf(section);
        const now = readPage(wanted, notes, old);
        resize(section, old, now);
        follow(document, textWidth(old), textWidth(now));
      }
    }
    // An empty text takes away what is there.
    const text = (name: keyof typeof AROUND): string | undefined =>
      fields[name] === undefined ? undefined : fields[name] === false ? "" : asked.text(name);
    await furnish(
      document,
      {
        header: text("header"),
        footer: text("footer"),
        numbered: isEmpty(fields["page_numbers"]) ? undefined : flag(fields["page_numbers"]),
        watermark: text("watermark"),
      },
      language,
      context,
      notes,
    );
    return `${given.join(", ")} set`;
  },
});

export const pageOperations = { page };
