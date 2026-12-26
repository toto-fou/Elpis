// SPDX-License-Identifier: MIT
/** apps/core/src/web/html.ts — text in the pages the server writes: escaping, and catalogue sentences with HTML parts. */

const ENTITIES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#x27;",
};

/** Text safe in an element or an attribute. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/gu, (c) => ENTITIES[c] ?? c);
}

/** Sentence whose parameters are HTML: `write` puts a mark in place of each one, the text is escaped, then the marks give way to the HTML. */
export function htmlSentence<K extends string>(
  parts: Readonly<Record<K, string>>,
  write: (marks: Record<K, string>) => string,
): string {
  const names = Object.keys(parts) as K[];
  const mark = (i: number): string => String.fromCharCode(1 + i);
  const marks = Object.fromEntries(names.map((name, i) => [name, mark(i)])) as Record<K, string>;
  return names.reduce(
    (html, name, i) => html.replaceAll(mark(i), () => parts[name]),
    escapeHtml(write(marks)),
  );
}
