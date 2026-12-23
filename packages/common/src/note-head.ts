// SPDX-License-Identifier: MIT
/** packages/common/src/note-head.ts — how a project note is filed: `! Folder / Title` on its first line (`!`: important), details, then a `Keywords:` line. */

const FOLDER_MAX = 40;
const KEYWORDS = /^[ \t]*Keywords:/iu;

export interface NoteParts {
  readonly important: boolean;
  /** `""`: not filed. */
  readonly folder: string;
  readonly title: string;
  readonly body: string;
  readonly keywords: string;
}

export function noteParts(text: string): NoteParts {
  const [first = "", ...rest] = text.trimEnd().split("\n");
  const last = rest.at(-1) ?? "";
  const keywords = KEYWORDS.test(last) ? (rest.pop() ?? "").replace(KEYWORDS, "").trim() : "";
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

/** Folders of every project, as stored; each with the other names it is given (French, near words). */
const FOLDER_NAMES = {
  Decisions: ["Décisions"],
  Rules: ["Règles", "Conventions"],
  Architecture: [],
  Environment: ["Environnement"],
  Procedures: ["Procédures"],
  Incidents: ["Pitfalls", "Pièges"],
  Domain: ["Métier"],
} as const;
export type NoteFolder = keyof typeof FOLDER_NAMES;
export const NOTE_FOLDERS = Object.keys(FOLDER_NAMES) as NoteFolder[];

/** Without case, accents nor plural. */
const plain = (s: string): string =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/gu, " ").trim().replace(/s$/u, "");

const BY_NAME = new Map(
  NOTE_FOLDERS.flatMap((folder) =>
    [folder, ...FOLDER_NAMES[folder]].map((name) => [plain(name), folder] as const),
  ),
);

/** The folder of every project that a name designates. */
export const standardFolder = (name: string): NoteFolder | undefined => BY_NAME.get(plain(name));

/** Same folder whatever its spelling and language. */
export const folderKey = (name: string): string => plain(standardFolder(name) ?? name);

/** The note as it is filed: in a folder of every project, or one the notes already use; another is not created, its name (`refused`) joins the title. */
export function fileNote(text: string, others: readonly string[]): { text: string; refused: string } {
  const { folder } = noteParts(text);
  if (!folder) return { text, refused: "" };
  const known =
    standardFolder(folder) ??
    others.map((o) => noteParts(o).folder).find((f) => f !== "" && folderKey(f) === folderKey(folder));
  if (known === undefined)
    return { text: text.replace(/^[^\n]*/u, (first) => first.replaceAll(" / ", " - ")), refused: folder };
  return { text: text.replace(folder, () => known), refused: "" };
}
