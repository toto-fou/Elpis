// SPDX-License-Identifier: MIT
/** packages/office/src/slides/design/plans.ts — the layouts of a new deck: the places each offers, and what is drawn behind them. */
import { columnsOf, outset } from "../../design/box";
import type { Hex } from "../../design/color";
import type { Theme } from "../../design/theme";
import type { XmlElement } from "../../ooxml/xml";
import type { Canvas, PlaceholderLook } from "../drawing/canvas";
import type { Paragraph } from "../drawing/text";
import type { PageGrid } from "./grid";
import { INSETS } from "./layouts";
import { bulleted, levels } from "./levels";

/** Adds a placeholder; a box is that of its text. */
export function put(canvas: Canvas, text: readonly Paragraph[], look: PlaceholderLook): void {
  canvas.placeholder(text, look.box && !look.insets ? { ...look, box: outset(look.box, INSETS) } : look);
}

const PROMPTS = [
  "Click to edit Master text styles",
  "Second level",
  "Third level",
  "Fourth level",
  "Fifth level",
];
export const prompt = (count: number) =>
  PROMPTS.slice(0, count).map((text, level) => ({ runs: [{ text }], level }));
export const TITLE = [{ runs: [{ text: "Click to edit Master title style" }] }];

interface LayoutPlan {
  name: string;
  type?: string;
  background?: Hex;
  /** Its footer and number are shown. */
  numbered?: boolean;
  /** Without the mark of the master. */
  bare?: boolean;
  draw: (canvas: Canvas) => void;
}

/** The layouts of the master, the ones PowerPoint knows by their type first. */
export function layoutsOf(theme: Theme, grid: PageGrid): LayoutPlan[] {
  const { width, height, margin, body } = grid;
  const light = theme.dark ? theme.ink : theme.background;
  const deep = theme.accentDeep;
  const tint = theme.dark ? theme.inkSoft : theme.accentSoft;
  const [left = body, right = body] = columnsOf(body, 2, 28);
  const heading = 34;
  const cover = (canvas: Canvas): void => {
    canvas.shape(
      { x: width - 72, y: 0, width: 72, height },
      { name: "Band", fill: theme.accent, decorative: true },
    );
    const wide = width - margin * 2 - 96;
    const top = height * 0.2;
    const label = { levels: levels(theme, { size: 22, color: tint }) };
    put(canvas, TITLE, {
      type: "ctrTitle",
      box: { x: margin, y: top, width: wide, height: height * 0.32 },
      anchor: "b",
      levels: levels(theme, { size: 44, color: light, bold: true, heading: true }),
    });
    put(canvas, prompt(1), {
      ...label,
      type: "subTitle",
      idx: "1",
      box: { x: margin, y: top + height * 0.32 + 14, width: wide, height: height * 0.18 },
    });
    put(canvas, prompt(1), {
      type: "body",
      idx: "13",
      box: { x: margin, y: height - 84, width: wide, height: 48 },
      anchor: "b",
      levels: levels(theme, { size: 16, color: tint }),
    });
  };
  return [
    { name: "Title Slide", type: "title", background: deep, bare: true, draw: cover },
    {
      name: "Title and Content",
      type: "obj",
      numbered: true,
      draw: (canvas) => {
        put(canvas, TITLE, { type: "title" });
        put(canvas, prompt(5), { idx: "1", box: body });
      },
    },
    {
      name: "Section Header",
      type: "secHead",
      background: theme.accentSoft,
      bare: true,
      draw: (canvas) => {
        canvas.shape({ x: 0, y: 0, width: 24, height }, { name: "Band", fill: deep, decorative: true });
        const x0 = margin + 24;
        const wide = width - x0 - margin * 2;
        put(canvas, TITLE, {
          type: "title",
          box: { x: x0, y: height * 0.3, width: wide, height: height * 0.24 },
          anchor: "b",
          levels: levels(theme, {
            size: 40,
            color: theme.dark ? theme.ink : deep,
            bold: true,
            heading: true,
          }),
        });
        put(canvas, prompt(1), {
          type: "body",
          idx: "1",
          box: { x: x0, y: height * 0.54 + 12, width: wide, height: height * 0.2 },
          levels: levels(theme, { size: 22, color: theme.inkSoft }),
        });
      },
    },
    {
      name: "Two Content",
      type: "twoObj",
      numbered: true,
      draw: (canvas) => {
        put(canvas, TITLE, { type: "title" });
        const list = { levels: levels(theme, ...bulleted(theme, 20)) };
        put(canvas, prompt(5), { ...list, idx: "1", box: left });
        put(canvas, prompt(5), { ...list, idx: "2", box: right });
      },
    },
    {
      name: "Comparison",
      type: "twoTxTwoObj",
      numbered: true,
      draw: (canvas) => {
        const head = {
          type: "body",
          fill: theme.accentSoft,
          anchor: "ctr" as const,
          insets: [14, 0, 14, 0] as const,
          levels: levels(theme, { size: 20, color: theme.dark ? theme.ink : deep, bold: true }),
        };
        const list = {
          fill: theme.surface,
          insets: [14, 12, 14, 12] as const,
          levels: levels(theme, ...bulleted(theme, 20)),
        };
        put(canvas, TITLE, { type: "title" });
        for (const [i, side] of [left, right].entries()) {
          put(canvas, prompt(1), { ...head, idx: String(i * 2 + 1), box: { ...side, height: heading } });
          const under = { ...side, y: side.y + heading, height: side.height - heading };
          put(canvas, prompt(5), { ...list, idx: String(i * 2 + 2), box: under });
        }
      },
    },
    {
      name: "Title Only",
      type: "titleOnly",
      numbered: true,
      draw: (canvas) => put(canvas, TITLE, { type: "title" }),
    },
    { name: "Blank", type: "blank", bare: true, numbered: true, draw: () => undefined },
    {
      name: "Quote",
      background: theme.accentFaint,
      bare: true,
      numbered: true,
      draw: (canvas) => {
        const top = height * 0.27;
        const box = { x: margin * 2 + 40, width: width - margin * 4 - 40 };
        canvas.text({ x: margin, y: top - 34, width: 80, height: 130 }, [
          { runs: [{ text: "“" }], size: 130, color: theme.accent, heading: true, bold: true },
        ]);
        put(canvas, TITLE, {
          type: "title",
          box: { ...box, y: top, height: height * 0.4 },
          levels: levels(theme, { size: 36, color: theme.dark ? theme.ink : deep, heading: true }),
        });
        put(canvas, prompt(1), {
          type: "body",
          idx: "1",
          box: { ...box, y: height * 0.7, height: 48 },
          levels: levels(theme, { size: 18, color: theme.inkSoft }),
        });
      },
    },
    { name: "Closing", background: deep, bare: true, draw: cover },
  ];
}

/** The date, the footer and the number of a page, where the master or a layout puts them. */
export function footers(canvas: Canvas, theme: Theme, { footer }: PageGrid): void {
  const look = { anchor: "ctr" as const };
  const small = (align?: "r"): XmlElement =>
    levels(theme, { size: 11, color: theme.muted, ...(align ? { align } : {}) });
  put(canvas, [{ runs: [] }], {
    ...look,
    type: "ftr",
    idx: "11",
    box: { ...footer, width: footer.width * 0.62 },
    levels: small(),
  });
  put(canvas, [{ runs: [] }], {
    ...look,
    type: "dt",
    idx: "10",
    box: { ...footer, x: footer.x + footer.width * 0.64, width: footer.width * 0.24 },
    levels: small("r"),
  });
  canvas.slideNumber("12", {
    ...look,
    box: outset({ ...footer, x: footer.x + footer.width * 0.9, width: footer.width * 0.1 }, INSETS),
    levels: small("r"),
  });
}
