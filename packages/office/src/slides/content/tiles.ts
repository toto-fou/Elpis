// SPDX-License-Identifier: MIT
/** packages/office/src/slides/content/tiles.ts — key figures in cards: the value first and large, what it measures and how it changed under it. */
import { newsOf } from "../../charts/chart";
import type { Tile } from "../../charts/chart";
import { columnsOf, rowsOf } from "../../design/box";
import type { Box } from "../../design/box";
import type { Theme } from "../../design/theme";
import { inlineRuns, withoutMarks } from "../../text/inline";
import { fitSize, LINE_HEIGHT, textWidth } from "../../text/measure";
import { heightOf } from "../drawing/text";
import type { Paragraph } from "../drawing/text";
import type { Page } from "./page";

/** Space between cards. */
export const GAP = 20;
const VALUE_SIZES = [88, 80, 72, 64, 56, 52, 48, 44, 40, 36, 32, 28, 24, 20, 18];

function textOf(tile: Tile, theme: Theme, large: number, small: number): Paragraph[] {
  const { value, label, change, tone } = tile;
  const color = { good: theme.positive, bad: theme.negative, neutral: theme.inkSoft }[tone];
  const news = newsOf(tile);
  return [
    { runs: inlineRuns(value), size: large, bold: true, heading: true, color: theme.accentInk },
    ...(label ? [{ runs: inlineRuns(label), size: small, color: theme.ink, before: small * 0.1 }] : []),
    ...(news.length > 0
      ? [{ runs: news, size: small - 1, color: change ? color : theme.muted, before: small * 0.5 }]
      : []),
  ];
}

/** Draws figures in cards, all their values on one line; `isCompact` fills a box that is low. */
export function drawTiles(page: Page, tiles: readonly Tile[], box: Box, isCompact = false): void {
  const { theme, canvas } = page;
  const most = Math.max(1, Math.floor((box.width + GAP) / (165 + GAP)));
  const lines = Math.ceil(tiles.length / most);
  const across = Math.ceil(tiles.length / lines);
  const tallest = isCompact ? box.height : across === 1 ? 250 : lines === 1 ? 210 : 170;
  const height = Math.min(tallest, (box.height - GAP * (lines - 1)) / lines);
  const all = height * lines + GAP * (lines - 1);
  const width = across === 1 ? Math.min(box.width, 520) : box.width;
  const area = { ...box, width, y: box.y + (box.height - all) * 0.4, height: all };
  const cards = rowsOf(area, lines, GAP).flatMap((row) => columnsOf(row, across, GAP));
  const pad = Math.min(20, height * 0.12);
  const room = (cards[0]?.width ?? 0) - pad * 2 - 4;
  const largest = [88, 64][across - 1] ?? 56;
  const sizes = VALUE_SIZES.filter((size) => size <= largest);
  const values = tiles.map((tile) => withoutMarks(tile.value));
  const widest = (size: number): number =>
    Math.max(...values.map((value) => textWidth(value, { size, bold: true, font: theme.headingFont })));
  const large = fitSize(sizes, room, (size) =>
    size * LINE_HEIGHT > height * 0.42 ? Infinity : widest(size),
  );
  const small = Math.max(12, Math.min(across === 1 ? 22 : 18, Math.round(height * 0.1)));
  const texts = tiles.map((tile) => textOf(tile, theme, large, small));
  const needed = Math.max(...texts.map((text) => heightOf(text, room, theme)));
  page.hold(needed, height, small);
  const top = Math.max(pad * 0.6, (height - needed) / 2);
  for (const [i, text] of texts.entries()) {
    const look = { name: "Card", fill: theme.surface, text, insets: [pad + 4, top, pad, 0] } as const;
    canvas.marked(cards[i] ?? area, "Key Figure", look);
  }
}
