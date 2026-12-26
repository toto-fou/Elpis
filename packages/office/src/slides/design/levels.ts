// SPDX-License-Identifier: MIT
/** packages/office/src/slides/design/levels.ts — how the levels of a text look in the master and in its layouts. */
import type { Hex } from "../../design/color";
import { emu, paint } from "../../design/paint";
import type { Theme } from "../../design/theme";
import { x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { bulletMark } from "../drawing/text";

/** How a level of text looks. */
interface Level {
  size: number;
  color: Hex;
  bold?: boolean;
  heading?: boolean;
  bullet?: string;
  margin?: number;
  hang?: number;
  before?: number;
  align?: "ctr" | "r";
}

export function level(theme: Theme, n: number, look: Level): XmlElement {
  const {
    size,
    color,
    bold = false,
    heading = false,
    bullet,
    margin = 0,
    hang = 0,
    before = 0,
    align,
  } = look;
  return x(`a:lvl${n}pPr`, { marL: emu(margin), indent: emu(-hang), algn: align ?? "l" }, [
    x("a:lnSpc", null, x("a:spcPct", { val: 100_000 })),
    x("a:spcBef", null, x("a:spcPts", { val: before * 100 })),
    bullet ? bulletMark(theme, x("a:buChar", { char: bullet })) : x("a:buNone"),
    x("a:defRPr", { sz: size * 100, b: bold }, [
      paint(theme, color),
      x("a:latin", { typeface: heading ? "+mj-lt" : "+mn-lt" }),
      x("a:ea", { typeface: heading ? "+mj-ea" : "+mn-ea" }),
      x("a:cs", { typeface: heading ? "+mj-cs" : "+mn-cs" }),
    ]),
  ]);
}

export const levels = (theme: Theme, ...looks: Level[]): XmlElement =>
  x(
    "a:lstStyle",
    null,
    looks.map((look, i) => level(theme, i + 1, look)),
  );

/** The bulleted levels of a body whose first one has this size. */
export const bulleted = (theme: Theme, size: number): Level[] => [
  { size, color: theme.ink, bullet: "•", margin: 18, hang: 18, before: 10 },
  { size: size - 2, color: theme.inkSoft, bullet: "–", margin: 38, hang: 20, before: 5 },
  { size: size - 4, color: theme.inkSoft, bullet: "•", margin: 56, hang: 16, before: 4 },
  { size: size - 4, color: theme.inkSoft, bullet: "–", margin: 74, hang: 18, before: 4 },
  { size: size - 4, color: theme.inkSoft, bullet: "•", margin: 90, hang: 16, before: 4 },
];
