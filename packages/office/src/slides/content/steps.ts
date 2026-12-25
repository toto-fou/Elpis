// SPDX-License-Identifier: MIT
/** packages/office/src/slides/content/steps.ts — steps that follow one another: dated on a line, or in cards. */
import { columnsOf } from "../../design/box";
import type { Box } from "../../design/box";
import type { Theme } from "../../design/theme";
import { inlineRuns } from "../../text/inline";
import { fitSize, textWidth } from "../../text/measure";
import { heightOf } from "../drawing/text";
import type { Paragraph } from "../drawing/text";
import type { Step } from "./forms";
import type { Page } from "./page";
import { GAP } from "./tiles";

/** The words of a step at a size: its date or its number, its title, its text. */
function textOf(step: Step, rank: number, isDated: boolean, size: number, theme: Theme): Paragraph[] {
  const small = { size: size * 0.82 };
  const date = { ...small, runs: inlineRuns(step.date), bold: true, color: theme.accentInk };
  const number = {
    runs: [{ text: String(rank + 1) }],
    size: size * 1.6,
    bold: true,
    heading: true,
    color: theme.accent,
  };
  const lead = isDated ? date : number;
  return [
    ...(lead.runs.length > 0 ? [lead] : []),
    { runs: inlineRuns(step.title), size, bold: true, color: theme.ink, before: size * 0.15 },
    ...(step.text
      ? [{ ...small, runs: inlineRuns(step.text), color: theme.inkSoft, before: size * 0.3 }]
      : []),
  ];
}

export function drawSteps(page: Page, steps: readonly Step[], form: "timeline" | "process", box: Box): void {
  const { theme, canvas } = page;
  const isDated = form === "timeline";
  const [gap, pad, head] = isDated ? [GAP, 0, 40] : [30, 18, 0];
  const lines = Math.ceil(steps.length / Math.max(1, Math.floor((box.width + GAP) / (145 + GAP))));
  const across = Math.ceil(steps.length / lines);
  const width = (columnsOf(box, across, gap)[0]?.width ?? box.width) - pad * 2;
  const room = (box.height - GAP * (lines - 1)) / lines - head - pad * 2;
  const texts = (size: number): Paragraph[][] =>
    steps.map((step, i) => textOf(step, i, isDated, size, theme));
  const tallest = (size: number): number =>
    Math.max(...texts(size).map((text) => heightOf(text, width, theme)));
  const words = steps.flatMap((s) => `${s.date} ${s.title} ${s.text}`.split(/\s+/u));
  const isCut = (size: number): boolean =>
    words.some((word) => textWidth(word, { size, bold: true, font: theme.bodyFont }) > width);
  const size = fitSize([24, 22, 20, 19, 18, 17, 16, 15, 14, 13, 12], room, (s) =>
    isCut(s) ? Infinity : tallest(s),
  );
  const needed = tallest(size);
  page.hold(needed, room, size);
  // Cards keep some height of their own, so that short steps do not look lost.
  const height =
    Math.min(room, isDated || lines > 1 ? needed : Math.max(needed, box.height * 0.42)) + pad * 2;
  // Lines of steps stay close together, whatever the height left.
  const free = Math.max(0, box.height - (head + height) * lines);
  const between = lines > 1 ? Math.min(GAP * 2, free / (lines - 1)) : 0;
  const top = box.y + (free - between * (lines - 1)) * 0.4;
  const paragraphs = texts(size);
  for (let line = 0; line < lines; line++) {
    const y = top + line * (head + height + between);
    const cells = columnsOf({ ...box, y: y + head, height }, across, gap);
    const here = steps.slice(line * across, (line + 1) * across);
    if (isDated) drawTrack(page, here, cells, y + 11);
    for (const [i, cell] of cells.slice(0, here.length).entries()) {
      const text = paragraphs[line * across + i] ?? [];
      if (isDated) canvas.text(cell, text);
      else canvas.shape(cell, { name: "Step", fill: theme.surface, text, insets: [pad, pad, pad, pad] });
      if (isDated || i === here.length - 1) continue;
      const middle = { x: cell.x + cell.width + gap / 2, y: cell.y + cell.height / 2 };
      canvas.shape(
        { x: middle.x - 6, y: middle.y - 9, width: 12, height: 18 },
        { name: "Arrow", geometry: "chevron", adjust: 700, fill: theme.accent, decorative: true },
      );
    }
  }
}

/** The line of a timeline and its marks: full once the step is done. */
function drawTrack({ theme, canvas }: Page, steps: readonly Step[], cells: readonly Box[], y: number): void {
  const [first, last] = [cells[0], cells[steps.length - 1]];
  if (!first || !last) return;
  const done = steps.findLastIndex((s) => s.done);
  const end = last.x + last.width;
  canvas.line([first.x, y], [end, y], theme.quiet, 3);
  if (done >= 0) canvas.line([first.x, y], [cells[done + 1]?.x ?? end, y], theme.accent, 3);
  for (const [i, step] of steps.entries())
    canvas.shape(
      { x: cells[i]?.x ?? 0, y: y - 10, width: 20, height: 20 },
      {
        name: "Milestone",
        geometry: "ellipse",
        fill: step.done ? theme.accent : theme.background,
        line: [theme.accent, 3],
        decorative: true,
      },
    );
}
