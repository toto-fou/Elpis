// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/fs/lines.ts — the lines of a file's text, counted the same way by every tool that shows or takes line numbers. */

/** Line ends of a file's text wherever the tools show or take line numbers (read_file, edit_file, diffs, list_files search, the code tool, git_query read, git_rf; the sandbox agent's grep counts the same): `\r\n`, `\r` or `\n`, the editor convention. */
const LINE_END = /\r\n|\r|\n/gu;

/** Lines of a file's text, split at `LINE_END`; no empty last line. */
export function textLines(text: string): string[] {
  const lines = text.split(LINE_END);
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** Lines of a file's text, each with the `LINE_END` that closes it. */
export function textLinesWithEnds(text: string): string[] {
  const lines: string[] = [];
  let start = 0;
  for (const m of text.matchAll(LINE_END)) {
    const end = m.index + m[0].length;
    lines.push(text.slice(start, end));
    start = end;
  }
  if (start < text.length) lines.push(text.slice(start));
  return lines;
}

/** Offsets where the lines of a file's text start: 0, then the end of each `LINE_END`. */
export function lineStarts(text: string): number[] {
  const starts = [0];
  for (const m of text.matchAll(LINE_END)) starts.push(m.index + m[0].length);
  return starts;
}

/** Index (0…) of the line of a file's text that holds `offset`: the number of `LINE_END` closed at or before it. */
export function lineIndexAt(text: string, offset: number): number {
  let n = 0;
  for (const m of text.matchAll(LINE_END)) {
    if (m.index + m[0].length > offset) break;
    n++;
  }
  return n;
}
