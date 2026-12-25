// SPDX-License-Identifier: MIT
/** packages/office/src/documents/content/lists.ts — the list some points belong to, and their look: that of the lists of the file, else ours. */
import type { Tokens } from "marked";

import type { WordFile } from "../document";
import type { ParagraphLook } from "../design/look";
import { LIST_STEP, listStyle } from "../design/styles";

export interface Points {
  kind: "bullet" | "number";
  id: number;
  look: ParagraphLook;
}
/** Word has nine levels. */
const DEEPEST = 8;

/** The points of a list of Markdown; those at the first level go on with the list they are beside, if it is of their kind. */
export function pointsOf(
  { styles, habits }: WordFile,
  { ordered, start }: Tokens.List,
  deep: number,
  parent?: Points,
): Points {
  const { numbering } = styles;
  const level = Math.min(deep, DEEPEST);
  const kind = ordered ? "number" : "bullet";
  if (level === 0 && parent?.kind === kind) return parent;
  const habit = habits.list(kind, level);
  const style = habit ? habit.style : styles.id(listStyle(ordered ? "Number" : "Bullet", level));
  const styled = styles.listIn(style);
  // The list of a file may have a sign for its first level only.
  const known = [habit?.list, styled?.id].find((id) => id && numbering.signOf(id, level) !== null);
  const usual = known ?? numbering.own(kind);
  if (!ordered) {
    const isStyled = styled?.id === usual && styled.level === level;
    const look = { style, ...(isStyled ? {} : { numbering: { id: usual, level } }) };
    if (known !== undefined || !habit) return { kind, id: usual, look };
    const left = numbering.leftOf(habit.list, 0) + LIST_STEP * level;
    return { kind, id: usual, look: { ...look, left, hanging: LIST_STEP } };
  }
  if (parent?.kind === "number")
    return { kind, id: parent.id, look: { style, numbering: { id: parent.id, level } } };
  const id = numbering.restart(usual, start === "" ? 1 : Number(start));
  const look = { style, numbering: { id, level: 0 } };
  // Numbers under signs start at 1, as they were typed, and not at a.
  const left = LIST_STEP * (level + 1);
  return { kind, id, look: level > 0 ? { ...look, left, hanging: LIST_STEP } : look };
}
