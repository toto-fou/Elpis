// SPDX-License-Identifier: MIT
/** packages/office/src/charts/drawn/marks.ts — the marks an SVG draws, one by one: outlines with their fill and their line, and texts; many of one look become one. */
import type { Box } from "../../design/box";
import { readColor } from "../../design/color";
import type { Hex } from "../../design/color";
import { childElements, descendants, textOf } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { boxAround, matrixOf, numbersIn, shapeOf, stepsOf } from "./path";
import type { Geometry, Matrix, Step } from "./path";

/** One colour, or several from one end to the other of a line at this angle. */
interface Fill {
  readonly stops: readonly { at: number; color: Hex; opacity: number }[];
  readonly angle: number;
}
export interface Outline {
  readonly form: "outline";
  readonly shape: Geometry;
  readonly steps: readonly Step[];
  readonly box: Box;
  readonly fill: Fill | null;
  readonly line: { color: Hex; opacity: number; width: number; dashed: boolean } | null;
}
/** A text beside a point: `align` says on which side of it. */
export interface Label {
  readonly form: "label";
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly angle: number;
  readonly align: "l" | "ctr" | "r";
  readonly size: number;
  readonly bold: boolean;
  readonly color: Hex;
}
export type Mark = Outline | Label;

/** Above this many marks, those of one look become one shape. */
const MARKS_MOST = 400;
const STOPS_MOST = 9;

const share = (text: string | undefined): number => (text === undefined ? 1 : Number(text));

/** Fills defined once and named by the marks: from one colour to another. */
function gradientsOf(root: XmlElement): Map<string, Fill> {
  return new Map(
    [...descendants(root, "linearGradient")].map((gradient) => {
      const { id = "", x1 = "0", y1 = "0", x2 = "0", y2 = "0" } = gradient.attributes;
      const all = childElements(gradient, "stop").map(({ attributes }) => ({
        at: Number.parseFloat(attributes["offset"] ?? "0") / (attributes["offset"]?.endsWith("%") ? 100 : 1),
        color: readColor(attributes["stop-color"]) ?? "000000",
        opacity: share(attributes["stop-opacity"]),
      }));
      const every = Math.max(1, Math.ceil(all.length / STOPS_MOST));
      const stops = all.filter((_, i) => i % every === 0 || i === all.length - 1);
      const angle = (Math.atan2(Number(y2) - Number(y1), Number(x2) - Number(x1)) * 180) / Math.PI;
      return [id, { stops, angle }];
    }),
  );
}

function fillOf(
  text: string | undefined,
  opacity: number,
  gradients: ReadonlyMap<string, Fill>,
): Fill | null {
  const [, id] = /url\(#([^)]+)\)/u.exec(text ?? "") ?? [];
  const named = id === undefined ? undefined : gradients.get(id);
  if (named) return { ...named, stops: named.stops.map((s) => ({ ...s, opacity: s.opacity * opacity })) };
  const color = text === "none" || text === "transparent" ? null : readColor(text);
  const own = share(/^rgba\(.*,\s*([\d.]+)\)$/u.exec(text ?? "")?.[1]);
  return color && opacity * own > 0 ? { angle: 0, stops: [{ at: 0, color, opacity: opacity * own }] } : null;
}

/** A gradient follows the turn of the shape it fills. */
const turned = (fill: Fill | null, radians: number): Fill | null =>
  fill && { ...fill, angle: fill.angle + (radians * 180) / Math.PI };

/** The marks of a drawing, `placed` in the box they go to. */
export function readMarks(root: XmlElement, placed: Matrix): Mark[] {
  const gradients = gradientsOf(root);
  const marks: Mark[] = [];
  const visit = (element: XmlElement, outer: Matrix): void => {
    const { name, attributes: at } = element;
    if (["defs", "style", "clipPath", "title", "desc"].includes(name)) return;
    const matrix = matrixOf(at["transform"], outer);
    if (name === "g" || name === "svg") {
      for (const inside of childElements(element)) visit(inside, matrix);
      return;
    }
    const [a, b] = matrix;
    const grown = Math.hypot(a, b);
    const all = share(at["opacity"]);
    if (name === "text") {
      const [x, y] = [Number(at["x"] ?? 0), Number(at["y"] ?? 0)];
      const style = at["style"] ?? "";
      const size = Number.parseFloat(/(?:font-size:|font:[^;]*?)\s*([\d.]+px)/u.exec(style)?.[1] ?? "12");
      const up = at["dominant-baseline"] === "central" ? 0 : -0.35 * size;
      const color = readColor(at["fill"]) ?? "000000";
      if (!textOf(element).trim() || all * share(at["fill-opacity"]) === 0) return;
      marks.push({
        form: "label",
        text: textOf(element),
        x: a * x + matrix[2] * (y + up) + matrix[4],
        y: b * x + matrix[3] * (y + up) + matrix[5],
        angle: (Math.atan2(b, a) * 180) / Math.PI,
        align: at["text-anchor"] === "middle" ? "ctr" : at["text-anchor"] === "end" ? "r" : "l",
        size: size * grown,
        bold: /font(?:-weight)?:[^;]*(?:bold|[6-9]00)/u.test(style),
        color,
      });
      return;
    }
    const points = numbersIn(at["points"] ?? "").join(" ");
    const [w = "0", h = "0"] = [at["width"], at["height"]];
    const path =
      name === "rect"
        ? `M${at["x"] ?? 0} ${at["y"] ?? 0}h${w}v${h}h${-Number(w)}Z`
        : name === "path"
          ? (at["d"] ?? "")
          : `M${points}${name === "polygon" ? "Z" : ""}`;
    const steps = stepsOf(path, matrix);
    if (steps.length < 2) return;
    const box = boxAround(steps);
    const width = Number(at["stroke-width"] ?? 1) * grown;
    const [line] = fillOf(at["stroke"] ?? "none", all * share(at["stroke-opacity"]), gradients)?.stops ?? [];
    const mark: Outline = {
      form: "outline",
      shape: shapeOf(steps, box),
      steps,
      box,
      fill: turned(fillOf(at["fill"], all * share(at["fill-opacity"]), gradients), Math.atan2(b, a)),
      line: line && width > 0 ? { ...line, width, dashed: Boolean(at["stroke-dasharray"]) } : null,
    };
    if (mark.fill || mark.line) marks.push(mark);
  };
  visit(root, placed);
  return joined(marks);
}

/** What makes two marks look the same. */
const lookOf = ({ fill, line }: Outline): string => JSON.stringify([fill, line]);

/** The marks with fewer shapes: the lines of a grid are one, and so are the cells of one colour when there are many. */
function joined(marks: readonly Mark[]): Mark[] {
  const isCrowded = marks.length > MARKS_MOST;
  const result: Mark[] = [];
  const known = new Map<string, number>();
  for (const mark of marks) {
    const look = mark.form === "outline" && (isCrowded || !mark.fill) ? lookOf(mark) : "";
    const last = known.get(look);
    const before = last === undefined ? undefined : result[last];
    if (
      !look ||
      last === undefined ||
      before?.form !== "outline" ||
      (!isCrowded && last < result.length - 1)
    ) {
      if (look) known.set(look, result.length);
      result.push(mark);
    } else {
      const steps = [...before.steps, ...(mark as Outline).steps];
      result[last] = { ...before, shape: "free", steps, box: boxAround(steps) };
    }
  }
  return result;
}
