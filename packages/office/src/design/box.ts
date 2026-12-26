// SPDX-License-Identifier: MIT
/** packages/office/src/design/box.ts — rectangles in points: cut into columns and rows, and written as DrawingML places a shape. */
import { x } from "../ooxml/xml";
import type { XmlElement } from "../ooxml/xml";
import { emu, turn } from "./paint";

/** A rectangle, in points. */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Space between the border of a box and what it holds. */
export type Insets = readonly [left: number, top: number, right: number, bottom: number];

/** The room inside a box, within its insets. */
export const inset = ({ x: left, y: top, width, height }: Box, [l, t, r, b]: Insets): Box => ({
  x: left + l,
  y: top + t,
  width: width - l - r,
  height: height - t - b,
});

/** The box whose room, within these insets, is this one. */
export const outset = (room: Box, [l, t, r, b]: Insets): Box => inset(room, [-l, -t, -r, -b]);

/** Equal parts of a box side by side, `gap` apart. */
export function columnsOf(box: Box, count: number, gap: number): Box[] {
  const width = (box.width - gap * (count - 1)) / count;
  return Array.from({ length: count }, (_, i) => ({ ...box, x: box.x + i * (width + gap), width }));
}

/** Equal parts of a box one above the other. */
export function rowsOf(box: Box, count: number, gap: number): Box[] {
  const height = (box.height - gap * (count - 1)) / count;
  return Array.from({ length: count }, (_, i) => ({ ...box, y: box.y + i * (height + gap), height }));
}

/** The largest box of this shape (width / height) inside another, in its middle. */
export function fitted(box: Box, ratio: number): Box {
  const width = Math.min(box.width, box.height * ratio);
  const height = width / ratio;
  return { x: box.x + (box.width - width) / 2, y: box.y + (box.height - height) / 2, width, height };
}

/** Where a shape stands. */
export const position = (name: string, { x: left, y: top, width, height }: Box, angle = 0): XmlElement =>
  x(
    name,
    { rot: angle ? turn(angle) : null },
    x("a:off", { x: emu(left), y: emu(top) }),
    x("a:ext", { cx: emu(Math.max(0, width)), cy: emu(Math.max(0, height)) }),
  );

/** The outline of a shape: one of those Office knows by name; `adjust` is the value of its first handle, in thousandths of the shorter side. */
export const geometry = (name: string, adjust?: number): XmlElement =>
  x(
    "a:prstGeom",
    { prst: name },
    x("a:avLst", null, adjust === undefined ? null : x("a:gd", { name: "adj", fmla: `val ${adjust * 100}` })),
  );
