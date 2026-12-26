// SPDX-License-Identifier: MIT
/** packages/office/src/documents/content/figure.ts — what stands in a line of a document: a chart, a picture, or a drawing made of shapes. */
import type { Chart } from "../../charts/chart";
import { labelBox, marksIn, outlineShape } from "../../charts/drawing";
import type { Drawer, Label, Mark } from "../../charts/drawing";
import { CHART_NAMESPACE, embedChart } from "../../sheets/content/embedded-chart";
import { geometry, position } from "../../design/box";
import type { Box } from "../../design/box";
import { EMU, emu, NO_FILL, NO_LINE } from "../../design/paint";
import type { Picture } from "../../input/context";
import type { Fields } from "../../input/fields";
import { descendants, NAMESPACES, path, x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import type { Language } from "../../text/language";
import type { WordFile } from "../document";
import { paragraphProperties, textProperties } from "../design/look";

/** What a screen reader says of a figure. */
interface Meaning {
  name: string;
  alt: string;
}

/** Text of a chart in a document, in points; a drawing is made in a unit of this many points. */
const CHART_TEXT = 9;
const DRAWING_UNIT = 0.8;
const RECTANGLE = geometry("rect");

function drawing(
  document: WordFile,
  { width, height }: { width: number; height: number },
  { name, alt }: Meaning,
  uri: string,
  content: XmlElement,
): XmlElement {
  const id = document.next("wp:docPr");
  return x(
    "w:drawing",
    null,
    x("wp:inline", { distT: 0, distB: 0, distL: 0, distR: 0 }, [
      x("wp:extent", { cx: emu(width), cy: emu(height) }),
      x("wp:docPr", { id, name: `${name} ${id}`, descr: alt || null }),
      x("wp:cNvGraphicFramePr"),
      x("a:graphic", null, x("a:graphicData", { uri }, content)),
    ]),
  );
}

/** Height that suits a chart in a width: bars get room for each of their lines. */
function heightOf(chart: Chart, width: number): number {
  const lines = chart.categories.length * (chart.stack ? 1 : Math.max(1, chart.series.length * 0.7));
  if (chart.kind === "bar") return Math.min(width * 1.2, Math.max(width * 0.3, 40 + lines * 20));
  return width * (chart.kind === "radar" ? 0.6 : 0.42);
}

/** A native chart as wide as asked. */
export async function chartRun(
  document: WordFile,
  chart: Chart,
  alt: string,
  { width, language }: { width: number; language: Language },
): Promise<XmlElement> {
  const { file, main, theme, isOurs } = document;
  const size = { width, height: heightOf(chart, width) };
  const text = Math.max(7, Math.min(CHART_TEXT, (CHART_TEXT * width) / 380));
  const part = await embedChart(file, "word/", chart, {
    theme,
    language,
    size: text,
    ...size,
    ...(isOurs ? {} : { font: theme.bodyFont }),
  });
  const content = x("c:chart", { "r:id": file.relate(main, "chart", part) });
  return x("w:r", null, drawing(document, size, { name: "Chart", alt }, CHART_NAMESPACE, content));
}

/** A picture, no larger than the box it is given. */
export function pictureRun(
  document: WordFile,
  picture: Picture,
  alt: string,
  { width, height }: { width: number; height: number },
  part = document.main,
): XmlElement {
  const { file } = document;
  const scale = Math.min(width / picture.width, height / picture.height);
  const size = { width: picture.width * scale, height: picture.height * scale };
  const id = file.relate(part, "image", file.media("word/media/", picture.bytes, picture.extension));
  const uri = NAMESPACES["pic"] ?? "";
  const content = x("pic:pic", null, [
    x("pic:nvPicPr", null, x("pic:cNvPr", { id: 0, name: "Picture" }), x("pic:cNvPicPr")),
    x("pic:blipFill", null, x("a:blip", { "r:embed": id }), x("a:stretch", null, x("a:fillRect"))),
    x("pic:spPr", null, position("a:xfrm", { x: 0, y: 0, ...size }), RECTANGLE),
  ]);
  return x("w:r", null, drawing(document, size, { name: "Picture", alt }, uri, content));
}

/** A text of a drawing in a box of its own; a vertical one is written so, as few readers turn a box. */
function labelShape(document: WordFile, label: Label): XmlElement[] {
  const { theme } = document;
  const box = labelBox(label, theme.bodyFont);
  const spare = box.width * 0.12;
  const wide = {
    ...box,
    width: box.width + spare,
    x: box.x - (label.align === "l" ? 0 : label.align === "r" ? spare : spare / 2),
  };
  const turn = ((Math.round(label.angle) % 360) + 360) % 360;
  const isUpright = turn === 90 || turn === 270;
  const [cx, cy] = [wide.x + wide.width / 2, wide.y + wide.height / 2];
  const place: Box = isUpright
    ? { x: cx - wide.height / 2, y: cy - wide.width / 2, width: wide.height, height: wide.width }
    : wide;
  const align = { l: "left", ctr: "center", r: "right" } as const;
  return [
    x("wps:cNvSpPr", { txBox: 1 }),
    x("wps:spPr", null, [
      position("a:xfrm", place, isUpright ? 0 : label.angle),
      RECTANGLE,
      NO_FILL,
      NO_LINE,
    ]),
    x(
      "wps:txbx",
      null,
      x(
        "w:txbxContent",
        null,
        x("w:p", null, [
          paragraphProperties({ before: 0, after: 0, line: 1, align: align[label.align] }, theme),
          x(
            "w:r",
            null,
            textProperties(
              { size: label.size, color: label.color, ...(label.bold ? { bold: true } : {}) },
              theme,
            ),
            x("w:t", { "xml:space": "preserve" }, label.text),
          ),
        ]),
      ),
    ),
    x("wps:bodyPr", {
      vert: turn === 270 ? "vert270" : turn === 90 ? "vert" : "horz",
      wrap: "square",
      lIns: 0,
      tIns: 0,
      rIns: 0,
      bIns: 0,
      anchor: "ctr",
    }),
  ];
}

/** Top and bottom of what marks cover. */
function reach(marks: readonly Mark[], font: string): readonly [top: number, bottom: number] {
  const boxes = marks.map((mark) => (mark.form === "outline" ? mark.box : labelBox(mark, font)));
  return [Math.min(...boxes.map((b) => b.y)), Math.max(...boxes.map((b) => b.y + b.height))];
}

/** A chart Office has no form for, as a group of shapes, as high as what it shows. */
export function drawnRun(
  document: WordFile,
  option: Fields,
  alt: string,
  { width, name, plot, language, notes }: { width: number; name: string } & Drawer,
): XmlElement | null {
  const { theme } = document;
  const size = { width, height: width * 0.56 };
  const marks = marksIn(size, option, { name, theme, plot, language, notes, scale: DRAWING_UNIT });
  if (marks.length === 0) return null;
  const [top, bottom] = reach(marks, theme.bodyFont);
  const frame = { x: 0, y: 0, width, height: bottom - top + 4 };
  const within = { ...frame, y: 2 - top };
  let id = 0;
  const shape = (content: XmlElement[]): XmlElement =>
    x("wps:wsp", null, x("wps:cNvPr", { id: ++id, name: `Shape ${id}` }), content);
  const plain = (look: XmlElement[]): XmlElement[] => [
    x("wps:cNvSpPr"),
    x("wps:spPr", null, look),
    x("wps:bodyPr"),
  ];
  const group = x("wpg:wgp", null, [
    x("wpg:cNvGrpSpPr"),
    x(
      "wpg:grpSpPr",
      null,
      x("a:xfrm", null, [
        ...position("a:xfrm", frame).children,
        x("a:chOff", { x: 0, y: 0 }),
        x("a:chExt", { cx: emu(frame.width), cy: emu(frame.height) }),
      ]),
    ),
    // Some readers size a group by its shapes: the first one is as large as the drawing.
    shape(plain([position("a:xfrm", frame), RECTANGLE, NO_FILL, NO_LINE])),
    marks.map((mark) =>
      shape(
        mark.form === "outline"
          ? plain(outlineShape(mark, within, theme))
          : labelShape(document, { ...mark, y: mark.y + within.y }),
      ),
    ),
  ]);
  const uri = NAMESPACES["wpg"] ?? "";
  return x(
    "w:r",
    null,
    x("mc:AlternateContent", null, [
      x("mc:Choice", { Requires: "wpg" }, drawing(document, frame, { name: "Chart", alt }, uri, group)),
      x("mc:Fallback"),
    ]),
  );
}

/** Gives a drawing another width, in points, and all it holds the size that goes with it. */
export function scaleDrawing(drawing: XmlElement, widthFor: (old: number) => number): void {
  // The shapes of a group are drawn at its scale, not their words: Word leaves these at their size.
  const groups = [...descendants(drawing, "wpg:wgp")];
  const extents = [
    ...descendants(drawing, ["wp:extent", "a:ext"], ({ name }) => name !== "wpg:wgp"),
    ...groups.flatMap((group) => path(group, "wpg:grpSpPr", "a:xfrm", "a:ext") ?? []),
  ].filter((e) => e.attributes["cx"]);
  const old = Number(extents[0]?.attributes["cx"] ?? 0);
  const ratio = old > 0 ? emu(widthFor(old / EMU)) / old : 1;
  if (ratio === 1) return;
  const scale = ({ attributes }: XmlElement, name: string): void => {
    attributes[name] = String(Math.max(1, Math.round(Number(attributes[name]) * ratio)));
  };
  for (const extent of extents) for (const side of ["cx", "cy"]) scale(extent, side);
  for (const group of groups) for (const size of descendants(group, ["w:sz", "w:szCs"])) scale(size, "w:val");
}
