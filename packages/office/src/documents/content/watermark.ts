// SPDX-License-Identifier: MIT
/** packages/office/src/documents/content/watermark.ts — a word written across a page, in the old drawings Word itself makes it with. */
import { x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { textWidth as measured } from "../../text/measure";
import { pageOf, textWidth } from "../document";
import type { WordFile } from "../document";

/** The word written across each page, as Word itself does. */
export function watermarkRun(document: WordFile, text: string, id: number): XmlElement {
  const page = pageOf(document.section);
  const font = document.theme.bodyFont;
  const ratio = (measured(text, { size: 100, font }) / 100) * 0.77;
  // The word leans: what counts is what it covers across the page.
  const width = (textWidth(page) * Math.SQRT2) / (1 + 1 / ratio);
  const style = {
    position: "absolute",
    "margin-left": 0,
    "margin-top": 0,
    width: `${width.toFixed(0)}pt`,
    height: `${(width / ratio).toFixed(0)}pt`,
    rotation: 315,
    "z-index": -251658752,
    "mso-position-horizontal": "center",
    "mso-position-horizontal-relative": "margin",
    "mso-position-vertical": "center",
    "mso-position-vertical-relative": "margin",
  };
  const formulas = [
    "sum #0 0 10800",
    "prod #0 2 1",
    "sum 21600 0 @1",
    "sum 0 0 @2",
    "sum 21600 0 @3",
    "if @0 @3 0",
    "if @0 21600 @1",
    "if @0 0 @2",
    "if @0 @4 21600",
    "mid @5 @6",
    "mid @8 @5",
    "mid @7 @8",
    "mid @6 @7",
    "sum @6 0 @5",
  ];
  return x("w:r", null, [
    x("w:rPr", null, x("w:noProof")),
    x("w:pict", null, [
      x(
        "v:shapetype",
        {
          id: "_x0000_t136",
          coordsize: "21600,21600",
          "o:spt": 136,
          adj: 10800,
          path: "m@7,l@8,m@5,21600l@6,21600e",
        },
        [
          x(
            "v:formulas",
            null,
            formulas.map((eqn) => x("v:f", { eqn })),
          ),
          x("v:path", {
            textpathok: "t",
            "o:connecttype": "custom",
            "o:connectlocs": "@9,0;@10,10800;@11,21600;@12,10800",
            "o:connectangles": "270,180,90,0",
          }),
          x("v:textpath", { on: "t", fitshape: "t" }),
        ],
      ),
      x(
        "v:shape",
        {
          id: `PowerPlusWaterMarkObject${id}`,
          "o:spid": `_x0000_s${2048 + id}`,
          type: "#_x0000_t136",
          style: Object.entries(style)
            .map(([name, value]) => `${name}:${value}`)
            .join(";"),
          "o:allowincell": "f",
          fillcolor: "#d0d0d0",
          stroked: "f",
        },
        x("v:fill", { opacity: ".5" }),
        x("v:textpath", { style: `font-family:"${font}";font-size:1pt`, string: text }),
      ),
    ]),
  ]);
}
