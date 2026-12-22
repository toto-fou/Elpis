// SPDX-License-Identifier: MIT
/** packages/common/src/note-head.ts — how a project note is filed: `! Folder / Title` on its first line (`!`: important), details, then a `Keywords:` line. */

const FOLDER_MAX = 40;
const KEYWORDS = /\n[ \t]*Keywords:[ \t]*([^\n]*)\s*$/iu;

export interface NoteParts {
  readonly important: boolean;
  /** `""`: not filed. */
  readonly folder: string;
  readonly title: string;
  readonly body: string;
  readonly keywords: string;
}

export function noteParts(text: string): NoteParts {
  const keywords = KEYWORDS.exec(text)?.[1]?.trim() ?? "";
  const [first = "", ...rest] = text.replace(KEYWORDS, "").split("\n");
  const important = /^\s*!\s/u.test(first);
  const head = first.replace(/^\s*!\s+/u, "").trim();
  const cut = head.indexOf(" / ");
  const filed = cut > 0 && cut <= FOLDER_MAX && head.slice(cut + 3).trim() !== "";
  return {
    important,
    folder: filed ? head.slice(0, cut).trim() : "",
    title: filed ? head.slice(cut + 3).trim() : head,
    body: rest.join("\n").trim(),
    keywords,
  };
}

/** Same folder whatever its case and accents. */
export const folderKey = (folder: string): string =>
  folder.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/gu, " ").trim();

/** The note filed under the folder as the others already spell it. */
export function fileAlike(text: string, others: readonly string[]): string {
  const { folder } = noteParts(text);
  if (!folder) return text;
  const known = others.map((o) => noteParts(o).folder).find((f) => folderKey(f) === folderKey(folder));
  return known === undefined || known === folder ? text : text.replace(folder, () => known);
}
