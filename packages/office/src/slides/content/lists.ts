// SPDX-License-Identifier: MIT
/** packages/office/src/slides/content/lists.ts — the texts of a slide at a size: the sizes a place takes, the levels of a list, the height it stands in. */
import type { Theme } from "../../design/theme";
import type { Place } from "../design/layouts";
import { heightOf, indentAt } from "../drawing/text";
import type { Paragraph } from "../drawing/text";
import type { Point } from "./forms";

export const TEXT_SIZES: readonly number[] = [24, 22, 20, 18, 16, 15, 14, 13, 12];

/** Size of a level of text when the first one is written in this size: that of the place at its own size, a little less than the first otherwise. */
function sizeAt(size: number, level: number, place: Place | undefined): number {
  const own = place?.levels[level]?.size ?? Infinity;
  return size === place?.size ? own : Math.min(own, Math.max(11, size - Math.min(2, level) * 2));
}

/** A list as paragraphs at one size; `spread` widens the space between its points. */
export function pointParagraphs(
  points: readonly Point[],
  size: number,
  {
    place,
    numbered,
    spread = 0,
  }: { place?: Place | undefined; numbered?: number | undefined; spread?: number } = {},
): Paragraph[] {
  return points.map(({ runs, level }) => ({
    runs,
    level,
    size: sizeAt(size, level, place),
    before: Math.round(level === 0 ? size * 0.5 + spread : size * 0.2 + spread * 0.25),
    ...(numbered && level === 0
      ? { bullet: "number" as const, from: numbered, indent: Math.round(size * 1.7) }
      : {}),
  }));
}

/** Height of a list, with the indents it has from its place. */
export const listHeight = (
  paragraphs: readonly Paragraph[],
  width: number,
  theme: Theme,
  place?: Place,
): number =>
  heightOf(
    paragraphs.map((p) => {
      const level = p.level ?? 0;
      return { ...p, indent: p.indent ?? place?.levels[level]?.indent ?? indentAt(level) };
    }),
    width,
    theme,
  );

/** The sizes a text may take in a place: its own, or smaller ones. */
export const sizesIn = (place: Place | undefined, sizes: readonly number[] = TEXT_SIZES): number[] =>
  place ? [place.size, ...sizes.filter((size) => size < place.size)] : [...sizes];
