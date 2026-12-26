// SPDX-License-Identifier: MIT
/** packages/office/src/charts/drawing.ts — a chart Office has no form for, as shapes: the SVG it is drawn in, read mark by mark. */
import { geometry, position } from "../design/box";
import type { Box } from "../design/box";
import { emu, NO_FILL, NO_LINE, paint, stroke, turn } from "../design/paint";
import type { Theme } from "../design/theme";
import type { Plotter } from "../input/context";
import type { Fields, Notes } from "../input/fields";
import { parseXml, x } from "../ooxml/xml";
import type { XmlElement } from "../ooxml/xml";
import type { Language } from "../text/language";
import { LINE_HEIGHT, textWidth } from "../text/measure";
import { readMarks } from "./drawn/marks";
import type { Label, Mark, Outline } from "./drawn/marks";
import { boxAround } from "./drawn/path";
import type { Step } from "./drawn/path";
import { tokensOf } from "./drawn/tokens";

export type { Label, Mark, Outline } from "./drawn/marks";

/** The box of a text, before it turns around its middle. */
export function labelBox({ text, angle, align, size, bold, ...at }: Label, font: string): Box {
  const [width, height] = [textWidth(text, { size, bold, font }) + size / 2, size * LINE_HEIGHT];
  const away = align === "ctr" ? 0 : ((align === "l" ? 1 : -1) * width) / 2;
  const turn = (angle * Math.PI) / 180;
  const [x0, y0] = [at.x + away * Math.cos(turn), at.y + away * Math.sin(turn)];
  return { x: x0 - width / 2, y: y0 - height / 2, width, height };
}

/** What draws a chart, in which language, and where to tell what it cannot. */
export interface Drawer {
  plot: Plotter;
  language: Language;
  notes: Notes;
}

/** Room a chart keeps above it for its title, which the slide or the document writes itself. */
const TITLE_ROOM = 44;

/** The marks of a chart in the middle of a box, from its corner; none, and why is told, when it cannot be drawn. `scale` is the size of its unit in points. */
export function marksIn(
  { width, height }: Pick<Box, "width" | "height">,
  option: Fields,
  { name, theme, plot, language, scale, notes }: { name: string; theme: Theme; scale: number } & Drawer,
): Mark[] {
  const size = { width: Math.round(width / scale), height: Math.round(height / scale) + TITLE_ROOM };
  const result = plot({ ...size, option, tokens: tokensOf(theme), language });
  const root = "svg" in result ? parseXml(result.svg) : x("svg");
  const corners = readMarks(root, [1, 0, 0, 1, 0, 0]).map((mark): Step => {
    if (mark.form === "outline") {
      const { x: left, y: top, width: w, height: h } = mark.box;
      return ["L", left, top, left + w, top + h];
    }
    const box = labelBox(mark, theme.bodyFont);
    const [cos, sin] = [Math.cos((mark.angle * Math.PI) / 180), Math.sin((mark.angle * Math.PI) / 180)].map(
      Math.abs,
    );
    const [w, h] = [
      box.width * (cos ?? 1) + box.height * (sin ?? 0),
      box.width * (sin ?? 0) + box.height * (cos ?? 1),
    ];
    const [x0, y0] = [box.x + box.width / 2, box.y + box.height / 2];
    return ["L", x0 - w / 2, y0 - h / 2, x0 + w / 2, y0 + h / 2];
  });
  if (corners.length === 0) {
    const why = "error" in result ? `cannot be drawn (${result.error})` : "draws nothing";
    notes.warn(`chart ${name} ${why}: check its data; a grey frame marks its place`);
    return [];
  }
  const drawn = boxAround(corners);
  const grown = Math.min(scale, width / drawn.width, height / drawn.height);
  const [left, top] = [(width - drawn.width * grown) / 2, (height - drawn.height * grown) / 2];
  return readMarks(root, [grown, 0, 0, grown, left - drawn.x * grown, top - drawn.y * grown]);
}

/** The points of a path from the corner of its box, as DrawingML writes them. */
function pathElement({ steps, box }: Outline): XmlElement {
  const points = (values: readonly number[]): XmlElement[] =>
    values.flatMap((v, i) =>
      i % 2 === 0 ? [x("a:pt", { x: emu(v - box.x), y: emu((values[i + 1] ?? 0) - box.y) })] : [],
    );
  const names = { M: "a:moveTo", L: "a:lnTo", C: "a:cubicBezTo", Z: "a:close" };
  return x(
    "a:path",
    { w: Math.max(1, emu(box.width)), h: Math.max(1, emu(box.height)) },
    steps.map(([name, ...values]) => x(names[name], null, points(values))),
  );
}

/** What a mark looks like and where it stands, from the corner of `within`: the same in a slide and in a document. */
export function outlineShape(mark: Outline, within: Box, theme: Theme): XmlElement[] {
  const { shape, box, fill, line } = mark;
  const [first] = fill?.stops ?? [];
  const [from = [], to = []] = mark.steps.map(([, ...points]) => points);
  const isRising = shape === "line" && ((to[0] ?? 0) - (from[0] ?? 0)) * ((to[1] ?? 0) - (from[1] ?? 0)) < 0;
  const place = position("a:xfrm", { ...box, x: within.x + box.x, y: within.y + box.y });
  if (isRising) place.attributes["flipV"] = "1";
  return [
    place,
    shape === "free"
      ? x("a:custGeom", null, [
          x("a:avLst"),
          x("a:gdLst"),
          x("a:ahLst"),
          x("a:cxnLst"),
          x("a:rect", { l: "0", t: "0", r: "r", b: "b" }),
          x("a:pathLst", null, pathElement(mark)),
        ])
      : geometry(shape),
    fill && fill.stops.length > 1
      ? x("a:gradFill", { rotWithShape: 1 }, [
          x(
            "a:gsLst",
            null,
            fill.stops.map((s) =>
              x("a:gs", { pos: Math.round(s.at * 100_000) }, paint(theme, s.color, s.opacity * 100).children),
            ),
          ),
          x("a:lin", { ang: turn(fill.angle), scaled: 0 }),
        ])
      : first && shape !== "line"
        ? paint(theme, first.color, first.opacity * 100)
        : NO_FILL,
    line
      ? stroke(theme, line.color, line.width, line.dashed ? "dash" : undefined, line.opacity * 100)
      : NO_LINE,
  ];
}
