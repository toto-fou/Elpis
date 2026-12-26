// SPDX-License-Identifier: MIT
/** packages/office/test/slides/kept.test.ts — what a change must leave right in the decks of other programs: frames that grow, tables that fit, looks, diagrams, what a model draws. */
import { describe, expect, it } from "vitest";

import { OfficePackage } from "../../src/ooxml/package";
import { altered, create, edit, partsIn, slideAt } from "./tools";

const SLIDE = "ppt/slides/slide1.xml";
const xmlOf = (bytes: Uint8Array, part = SLIDE): string => OfficePackage.open(bytes).text(part);
const LONG = "Livraison reportée au 15 mars : les trois sites du sud attendent encore les pièces.";

describe("a frame as high as its text", () => {
  const box = (id: number, y: number, words: string): string =>
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="B${id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="914400" y="${y}"/><a:ext cx="4572000" cy="369332"/></a:xfrm><a:prstGeom prst="rect"/></p:spPr><p:txBody><a:bodyPr wrap="square"><a:spAutoFit/></a:bodyPr><a:p><a:r><a:rPr sz="1800"/><a:t>${words}</a:t></a:r></a:p></p:txBody></p:sp>`;
  const rewritten = async (under: string) => {
    const { bytes } = await create({ lang: "fr", slides: [{ title: "T", bullets: ["x"] }] });
    const drawn = await altered(bytes, SLIDE, (xml) =>
      xml.replace("</p:spTree>", `${box(80, 2_286_000, "Une ligne")}${under}</p:spTree>`),
    );
    const { shape } = slideAt(drawn, 1).shapes.find(({ text }) => text === "Une ligne") ?? {};
    const made = await edit(drawn, { op: "set", slide: 1, shape, text: `${LONG} ${LONG}` });
    const height = /id="80".*?<a:ext cx="4572000" cy="(\d+)"/su.exec(xmlOf(made.bytes))?.[1];
    return { ...made, height: Number(height) };
  };

  it("grows with it, and says what it now covers", async () => {
    const alone = await rewritten("");
    expect(alone.height).toBeGreaterThan(1_000_000);
    expect(alone.warnings).toEqual([]);
    expect((await rewritten(box(81, 2_743_200, "Dessous"))).warnings).toHaveLength(1);
  });
});

it("says that a table goes below the slide once its cells are longer", async () => {
  const rows = Array.from({ length: 7 }, (_, i) => [`Action ${i + 1}`, "En cours"]);
  const { bytes } = await create({
    lang: "fr",
    slides: [{ title: "Suivi", table: { header: ["Action", "Statut"], rows } }],
  });
  const set = async (text: string): Promise<string[]> =>
    (await edit(bytes, { op: "set", slide: 1, shape: 2, row: 2, column: 2, text })).warnings;
  expect(await set("Terminé")).toEqual([]);
  expect(await set(`${LONG} `.repeat(4).trim())).toEqual([
    expect.stringContaining("the table goes below the slide"),
  ]);
});

describe("the words of a shape written again", () => {
  it("lose what marked the old ones: struck, raised, in the font of a code", async () => {
    const { bytes } = await create({
      lang: "fr",
      slides: [
        { title: "T", bullets: ["~~100 €~~ 80 €"] },
        { title: "U", bullets: ["`npm ci` installe"] },
      ],
    });
    const made = await edit(
      bytes,
      { op: "set", slide: 1, shape: 2, text: "Prix final" },
      { op: "set", slide: 2, shape: 2, text: "La commande installe tout" },
    );
    const lookOf = (slide: number, words: string): string => {
      const xml = xmlOf(made.bytes, `ppt/slides/slide${slide}.xml`).split(`<a:t>${words}`)[0] ?? "";
      return xml.slice(xml.lastIndexOf("<a:r>"));
    };
    expect(lookOf(1, "Prix final")).not.toContain("strike");
    expect(lookOf(2, "La commande")).not.toContain("latin");
  });

  it("break where they ask, and shrink by a whole number", async () => {
    const { bytes } = await create({ lang: "fr", slides: [{ title: "T", bullets: ["Un"] }] });
    const set = async (text: string): Promise<string> =>
      xmlOf((await edit(bytes, { op: "set", slide: 1, shape: 2, text })).bytes);
    expect(await set("Autre<br>ligne")).toMatch(/Autre<\/a:t><\/a:r><a:br>.*ligne/su);
    const scales = [50, 55, 60, 66, 72].map(async (times) =>
      /fontScale="([^"]*)"/u.exec(await set(`${LONG} `.repeat(times / 2).trim())),
    );
    for (const found of await Promise.all(scales)) expect(found?.[1] ?? "0").toMatch(/^\d+$/u);
  });
});

it("keeps what is added above the feet of a template", async () => {
  const { bytes } = await create({ lang: "fr", footer: "ACME", slides: [{ title: "T", bullets: ["x"] }] });
  let high = bytes;
  // A model whose feet are higher than ours.
  for (const part of [...partsIn(bytes, "ppt/slideLayouts/"), ...partsIn(bytes, "ppt/slideMasters/")])
    high = await altered(high, part, (xml) =>
      xml.replaceAll(
        /(type="(?:sldNum|ftr|dt)"(?:(?!<\/p:sp>).)*?<a:off x="\d+" y=")\d+/gsu,
        (_, before: string) => `${before}5400000`,
      ),
    ).catch(() => high);
  const rows = Array.from({ length: 9 }, (_, i) => [`L${i}`, String(i)]);
  const made = await edit(high, {
    op: "add_slides",
    slides: [{ title: "T", table: { header: ["A", "B"], rows } }],
  });
  const frame = /<p:graphicFrame>.*?<a:off x="\d+" y="(\d+)"\/><a:ext cx="\d+" cy="(\d+)"/su;
  const [, y, height] = frame.exec(xmlOf(made.bytes, "ppt/slides/slide2.xml")) ?? [];
  expect(Number(y) + Number(height)).toBeLessThanOrEqual(5_400_000);
});

it("replaces the words of a diagram, and those a model draws on its slides", async () => {
  const { bytes } = await create({
    lang: "en",
    slides: [{ title: "Plan 2025", bullets: ["For {{client}}"] }],
  });
  const [master = ""] = partsIn(bytes, "ppt/slideMasters/");
  const drawn = await altered(bytes, master, (xml) =>
    xml.replace(
      "</p:spTree>",
      '<p:sp><p:nvSpPr><p:cNvPr id="91" name="Foot"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p><a:r><a:t>ACME 2025</a:t></a:r></a:p></p:txBody></p:sp></p:spTree>',
    ),
  );
  const file = OfficePackage.open(drawn);
  const names =
    'xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
  const words = `<dgm:dataModel ${names}><dgm:ptLst><dgm:pt modelId="1"><dgm:t><a:p><a:r><a:t>Budget 2025 {{client}}</a:t></a:r></a:p></dgm:t></dgm:pt></dgm:ptLst></dgm:dataModel>`;
  const type = "application/vnd.openxmlformats-officedocument.drawingml.diagramData+xml";
  file.relate(SLIDE, "diagramData", file.set("ppt/diagrams/data1.xml", Buffer.from(words), type));
  const made = await edit(
    await file.write(),
    { op: "replace", find: "2025", replace: "2026" },
    { op: "fill", values: { client: "ACME" } },
  );
  expect(made.answer["done"]).toEqual(["'2025' replaced 3 time(s)", "2 field(s) filled"]);
  expect(xmlOf(made.bytes, "ppt/diagrams/data1.xml")).toContain("Budget 2026 ACME");
  expect(xmlOf(made.bytes, master)).toContain("ACME 2026");
});
