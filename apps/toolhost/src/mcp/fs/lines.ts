// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/fs/lines.ts — the lines of a file's text, counted the same way by every tool that shows or takes line numbers. */

/** Characters that end a line, as a regular expression class: \n, \v, \f, \r, the separators U+001C to U+001E, U+0085, U+2028 and U+2029. */
const LINE_END_CHARS = "\\n\\v\\f\\r\\x1c-\\x1e\\x85\\u2028\\u2029";

/** Line ends of a file's text wherever the tools show or take line numbers (read_file, edit_file, diffs, a file searched by list_files, the code tool, git_query read, git_rf): they must all count the same lines. `\r\n` is one end. */
const LINE_END = new RegExp(`\\r\\n|[${LINE_END_CHARS}]`, "gu");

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
