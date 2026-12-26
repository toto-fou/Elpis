// SPDX-License-Identifier: MIT
/** packages/office/test/ooxml/package.test.ts — the parts of an Office file: what is not changed keeps its bytes, damaged files are refused in words. */
import { beforeAll, describe, expect, it } from "vitest";

import { OfficeError } from "../../src/input/error";
import { OfficePackage } from "../../src/ooxml/package";
import { child, childElements, elementText, parseXml, textOf, x, xmlText } from "../../src/ooxml/xml";
import { create, SALES } from "../sheets/tools";

let sales: Uint8Array;
beforeAll(async () => {
  sales = (await create(SALES)).bytes;
});

describe("a package", () => {
  it("writes back the parts nobody changed, byte for byte", async () => {
    const file = OfficePackage.open(sales);
    file.edit("docProps/core.xml").children.push(x("dc:description", null, "changed"));
    const after = OfficePackage.open(await file.write());
    const before = OfficePackage.open(sales);
    const changed = before
      .names()
      .filter((name) => !Buffer.from(before.data(name)).equals(Buffer.from(after.data(name))));
    expect(changed).toEqual(["docProps/core.xml"]);
  });

  it("is not written with more parts than it reads", async () => {
    const file = OfficePackage.open(sales);
    for (let i = 0; i < 5000; i++) file.set(`xl/extra/${i}.xml`, new Uint8Array([1]));
    await expect(file.write()).rejects.toMatchObject({ code: "too_large" });
  });

  it("removes with a part everything only it used", () => {
    const file = OfficePackage.open(sales);
    const link = file.relations("xl/worksheets/sheet1.xml").find((r) => r.kind === "drawing");
    file.unrelate("xl/worksheets/sheet1.xml", link?.id ?? "");
    file.prune();
    expect(file.names().filter((name) => /drawing|chart/u.test(name))).toEqual([]);
    expect(file.has("xl/worksheets/sheet2.xml")).toBe(true);
  });

  it("makes a plain file of one with macros, which leaves with what only they used", () => {
    const file = OfficePackage.open(sales);
    const main = "xl/workbook.xml";
    file.retype(main, "application/vnd.ms-excel.sheet.macroEnabled.main+xml");
    file.relate(
      main,
      "http://schemas.microsoft.com/office/2006/relationships/vbaProject",
      file.set("xl/vbaProject.bin", new Uint8Array([1])),
    );
    file.relate(
      "xl/vbaProject.bin",
      "http://schemas.microsoft.com/office/2006/relationships/vbaProjectSignature",
      file.set("xl/vbaProjectSignature.bin", new Uint8Array([2])),
    );
    file.makePlain();
    expect(file.contentType(main)).toMatch(/spreadsheetml\.sheet\.main\+xml$/u);
    expect(file.names().filter((name) => name.includes("vba"))).toEqual([]);
    expect(file.relations(main).map((r) => r.kind)).not.toContain("vbaProject");
  });

  it("leaves parts that name one another with the macros", () => {
    const file = OfficePackage.open(sales);
    const [main, macros, data] = ["xl/workbook.xml", "xl/vbaProject.bin", "xl/vbaData.bin"];
    file.retype(main, "application/vnd.ms-excel.sheet.macroEnabled.main+xml");
    file.relate(main, "vbaProject", file.set(macros, new Uint8Array([1])));
    file.relate(macros, "vbaData", file.set(data, new Uint8Array([2])));
    file.relate(data, "vbaProject", macros);
    file.makePlain();
    expect([file.has(macros), file.has(data)]).toEqual([false, false]);
  });

  it("finds a part whose link is spelled another way, and keeps it", async () => {
    const file = OfficePackage.open(sales);
    const main = "xl/workbook.xml";
    file.set("xl/Media/my image.png", new Uint8Array([1]));
    file.relate(main, "image", "xl/media/my%20image.png");
    const after = OfficePackage.open(await file.write());
    after.prune();
    expect(after.first(main, "image")).toBe("xl/Media/my image.png");
  });

  it("copies a part without an extension", () => {
    const file = OfficePackage.open(sales);
    file.set("xl/embeddings/data", new Uint8Array([1]), "application/octet-stream");
    expect(file.copy("xl/embeddings/data", new Set())).toBe("xl/embeddings/data1");
  });

  it("keeps one copy of an image used twice", () => {
    const file = OfficePackage.open(sales);
    const image = new Uint8Array([137, 80, 78, 71]);
    expect(file.media("xl/media", image, "png")).toBe(file.media("xl/media", image, "png"));
  });

  it.each([
    ["nothing", new Uint8Array()],
    ["a text", new TextEncoder().encode("hello")],
    ["an old .xls", new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])],
  ])("refuses %s", (_, bytes) => {
    expect(() => OfficePackage.open(bytes)).toThrow(OfficeError);
  });

  it("refuses a file cut or altered anywhere, never with an internal error", () => {
    let refused = 0;
    for (let i = 0; i < 120; i++) {
      const bytes = Uint8Array.from(sales);
      const at = Math.floor((sales.length * (i + 0.5)) / 120);
      const damaged = i % 2 ? bytes.subarray(0, at) : bytes;
      if (i % 2 === 0) damaged.fill(0xff, at, at + 24);
      try {
        const file = OfficePackage.open(damaged);
        for (const name of file.names()) if (name.endsWith(".xml")) file.xml(name);
      } catch (error) {
        expect(error).toBeInstanceOf(OfficeError);
        refused += 1;
      }
    }
    expect(refused).toBeGreaterThan(100);
  });
});

describe("XML", () => {
  it("reads and writes texts, attributes, comments and raw sections", () => {
    const root = parseXml(
      '<?xml version="1.0"?><!-- note --><a:p xmlns:a="u" n="1 &lt; 2 &#233;"><a:t>x &amp; y</a:t><a:t><![CDATA[<raw>]]></a:t><a:br/></a:p>',
    );
    expect(root.attributes["n"]).toBe("1 < 2 é");
    expect(childElements(root, "a:t").map(textOf)).toEqual(["x & y", "<raw>"]);
    expect(elementText(child(root, "a:t") ?? root)).toBe("<a:t>x &amp; y</a:t>");
  });

  it("escapes what it writes and drops the characters XML forbids", () => {
    const text = xmlText(x("p:sld", { name: 'a "b" <c>' }, x("a:t", null, "1 < 2 & \u0001\ud800end")));
    expect(text).toMatch(/name="a &quot;b&quot; &lt;c(?:>|&gt;)"/u);
    expect(text).toContain("1 &lt; 2 &amp; ");
    expect(textOf(child(parseXml(text), "a:t") ?? "")).toMatch(/^1 < 2 & .?end$/u);
  });

  it("reads and writes many namespaces declared again and again", () => {
    const declared = Array.from({ length: 3000 }, (_, i) => `xmlns:n${i}="u${i}"`).join(" ");
    const source = `<a ${declared}>${'<b xmlns:z="z" z:c="1"/>'.repeat(3000)}</a>`;
    const start = performance.now();
    expect(xmlText(parseXml(source))).toContain('<b xmlns:z="z" z:c="1"/>');
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it.each([
    "<a>&constructor;</a>",
    "<a><b></a>",
    "<a",
    "",
    "plain",
    '<!DOCTYPE a [<!ENTITY e "x">]><a>&e;</a>',
  ])("refuses %j", (source) => {
    expect(() => parseXml(source)).toThrow(OfficeError);
  });
});
