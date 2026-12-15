// SPDX-License-Identifier: MIT
/** apps/frontend/src/utils/minimal-edit.ts — minimal edit of a Monaco model: one operation over the changed window of lines. */

export interface EditRange {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
}

interface MinimalEdit {
  range: EditRange;
  text: string;
  startLine: number;
  endLine: number;
  changed: number;
}

/** End column of a line in Monaco's sense (the \r of a CRLF is not part of it). */
function maxCol(line: string | undefined): number {
  let s = line || "";
  if (s.charCodeAt(s.length - 1) === 13) s = s.slice(0, -1);
  return s.length + 1;
}

/** Smallest single edit turning `before` into `after`; null when they are equal. */
export function compute(before: unknown, after: unknown): MinimalEdit | null {
  const oldText = String(before == null ? "" : before);
  const newText = String(after == null ? "" : after);
  if (oldText === newText) return null;
  const oldLines = oldText.split("\n");
  const newLines = newText.split("\n");
  let top = 0;
  while (top < oldLines.length && top < newLines.length && oldLines[top] === newLines[top]) top++;
  let oldBot = oldLines.length - 1;
  let newBot = newLines.length - 1;
  while (oldBot >= top && newBot >= top && oldLines[oldBot] === newLines[newBot]) {
    oldBot--;
    newBot--;
  }
  const oldEmpty = oldBot < top;
  const newEmpty = newBot < top;
  const mid = newLines.slice(top, newBot + 1).join("\n");
  let range: EditRange;
  let text: string;
  if (!oldEmpty && !newEmpty) {
    range = {
      startLineNumber: top + 1,
      startColumn: 1,
      endLineNumber: oldBot + 1,
      endColumn: maxCol(oldLines[oldBot]),
    };
    text = mid;
  } else if (oldEmpty) {
    if (top < oldLines.length) {
      range = { startLineNumber: top + 1, startColumn: 1, endLineNumber: top + 1, endColumn: 1 };
      text = mid + "\n";
    } else {
      const col = maxCol(oldLines[top - 1]);
      range = { startLineNumber: top, startColumn: col, endLineNumber: top, endColumn: col };
      text = "\n" + mid;
    }
  } else {
    if (oldBot + 1 < oldLines.length) {
      range = { startLineNumber: top + 1, startColumn: 1, endLineNumber: oldBot + 2, endColumn: 1 };
    } else if (top > 0) {
      range = {
        startLineNumber: top,
        startColumn: maxCol(oldLines[top - 1]),
        endLineNumber: oldBot + 1,
        endColumn: maxCol(oldLines[oldBot]),
      };
    } else {
      range = {
        startLineNumber: 1,
        startColumn: 1,
        endLineNumber: oldBot + 1,
        endColumn: maxCol(oldLines[oldBot]),
      };
    }
    text = "";
  }
  const changed = newEmpty ? 0 : newBot - top + 1;
  return { range, text, startLine: top + 1, endLine: top + 1 + Math.max(0, changed - 1), changed };
}

/** Reference application on a string (LF line endings, Monaco-style columns). */
export function apply(before: unknown, edit: Pick<MinimalEdit, "range" | "text"> | null | undefined): string {
  const oldText = String(before);
  if (!edit) return oldText;
  const lines = oldText.split("\n");
  const offset = (line: number, col: number): number => {
    let o = 0;
    for (let i = 0; i < line - 1; i++) o += (lines[i] ?? "").length + 1;
    return o + (col - 1);
  };
  const r = edit.range;
  const a = offset(r.startLineNumber, r.startColumn);
  const b = offset(r.endLineNumber, r.endColumn);
  return oldText.slice(0, a) + edit.text + oldText.slice(b);
}
