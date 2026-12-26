// SPDX-License-Identifier: MIT
/** packages/office/src/slides/design/grid.ts — the sizes of a page, and the lines everything on it is built on. */
import type { Box } from "../../design/box";
import { isFooter, mainPlaces, pickLayout, roomOf, titlePlace } from "./layouts";
import type { Layout } from "./layouts";

/** Width and height of the pages, in points. */
export const SIZES = {
  "16:9": [960, 540],
  "4:3": [720, 540],
  "16:10": [960, 600],
  a4: [595.3, 841.9],
  a4_landscape: [841.9, 595.3],
} as const;

/** The lines a page is built on. */
export interface PageGrid {
  width: number;
  height: number;
  margin: number;
  title: Box;
  /** Where the content of a slide goes. */
  body: Box;
  footer: Box;
}

export function gridOf([width, height]: readonly [number, number]): PageGrid {
  const margin = width >= 800 ? 48 : 40;
  const inner = width - margin * 2;
  return {
    width,
    height,
    margin,
    title: { x: margin, y: 28, width: inner, height: 70 },
    body: { x: margin, y: 114, width: inner, height: height - 114 - 54 },
    footer: { x: margin, y: height - 36, width: inner, height: 18 },
  };
}

/** The part of a box above what a layout has at the foot of its slides. */
export function aboveFeet(box: Box, { places }: Layout): Box {
  const feet = places.flatMap(({ type, box: foot }) => {
    const isUnder =
      foot.y > box.y + box.height / 2 && foot.x < box.x + box.width && foot.x + foot.width > box.x;
    return isFooter(type) && isUnder ? [foot.y] : [];
  });
  return { ...box, height: Math.min(box.height, ...feet.map((y) => y - box.y)) };
}

/** Where the content of a slide goes; up to the top when it has no title. */
export function regionOf(
  { layouts, size }: { layouts: readonly Layout[]; size: readonly [number, number] },
  isTitled = true,
): Box {
  const layout = pickLayout(layouts, ["content"]);
  const [main] = mainPlaces(layout, 1);
  const box = main ? roomOf(main) : gridOf(size).body;
  const top = isTitled ? box.y : Math.min(box.y, titlePlace(layout)?.box.y ?? box.y);
  return aboveFeet({ ...box, y: top, height: box.height + box.y - top }, layout);
}
