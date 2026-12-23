// SPDX-License-Identifier: MIT
/** apps/core/src/memory/reading.ts — notes read on demand, as files: by id, by folder, by words; the titles of all without a target. */
import path from "node:path";

import { folderKey, noteParts, safeSlice } from "@elpis/common";
import type { Dict } from "@elpis/common";

import * as memoryJournal from "./journal";
import { entryIds } from "./magasin";
import type { MarkdownStore } from "./magasin";
import { rank } from "./ranking";
import { isoDay } from "./time";

/** Text returned by one reading: beyond it, the notes left are given by title. */
const READ_MAX_CHARS = 16_000;
const SEARCH_LIMIT = 5;
const TITLE_MAX = 120;
const TARGET_MAX = 1000;

interface StoredNote {
  readonly text: string;
  /** `""`: replaced. */
  readonly id: string;
  readonly day: string;
}

/** The notes of a store with their id and the day of their last write. */
export async function currentNotes(store: MarkdownStore, kind: string): Promise<StoredNote[]> {
  const entries = await store.entries();
  const ids = entryIds(entries);
  const origins = await memoryJournal.origins(path.dirname(store.path), kind, entries);
  return entries.map((text, i) => ({ text, id: ids[i] ?? "", day: isoDay(origins[i]?.ts) }));
}

/** Notes that answer words, whole: current ones first, then those that were replaced. */
export async function searchNotes(
  store: MarkdownStore,
  kind: string,
  query: string,
  limit: number,
  notes?: readonly StoredNote[],
): Promise<StoredNote[]> {
  const current = notes ?? (await currentNotes(store, kind));
  const texts = current.map((n) => n.text);
  const old = (await memoryJournal.archived(path.dirname(store.path), kind, texts)).map((n) => ({
    text: n.text,
    id: "",
    day: isoDay(n.ts),
  }));
  return [current, old].flatMap((list) => rank(query, list, { gate: 0.3, limit }).map((r) => r.item));
}

const heading = (n: StoredNote): string =>
  `${n.id ? `[${n.id}]` : "[replaced, no longer true]"}${n.day ? ` (${n.day})` : ""}`;
const titleLine = (n: StoredNote): string => {
  const title = n.text.split("\n", 1)[0] ?? "";
  return `${heading(n)} ${title.length > TITLE_MAX ? `${safeSlice(title, 0, TITLE_MAX)}…` : title}`;
};
const byFolder = (notes: readonly StoredNote[]): StoredNote[] =>
  [...notes].sort((a, b) => noteParts(a.text).folder.localeCompare(noteParts(b.text).folder));

/** Notes named by `target`: ids, else a folder or a full title, else words. */
async function find(
  store: MarkdownStore,
  kind: string,
  target: string,
  notes: readonly StoredNote[],
): Promise<StoredNote[]> {
  const ids = target
    .toLowerCase()
    .split(/[\s,;[\]]+/u)
    .filter(Boolean);
  const byId = notes.filter((n) => ids.includes(n.id));
  if (byId.length && ids.every((id) => /^[\da-f]{4,12}$/u.test(id))) return byId;
  const asked = noteParts(target.replace(/\s*\/\s*$/u, ""));
  const same = (a: string, b: string): boolean => a !== "" && folderKey(a) === folderKey(b);
  const named = notes.filter((n) => {
    const { folder, title } = noteParts(n.text);
    if (asked.folder) return same(folder, asked.folder) && same(title, asked.title);
    return same(folder, asked.title) || same(title, asked.title);
  });
  return named.length ? named : searchNotes(store, kind, target, SEARCH_LIMIT, notes);
}

/** Result of `memory` action=read. */
export async function readNotes(store: MarkdownStore, kind: string, target: string): Promise<Dict> {
  const done = (entries: string[], message: string | null): Dict => ({
    ok: true,
    action: "read",
    store: kind,
    entries,
    n_entries: entries.length,
    message,
  });
  const notes = await currentNotes(store, kind);
  const all = (): string[] => byFolder(notes).map(titleLine);
  if (!target) return done(all(), "Titles only: read a note by its id, or a folder by its name.");
  const found = await find(store, kind, target.slice(0, TARGET_MAX), notes);
  if (!found.length) return done(all(), "No note matches: here are the titles of all.");
  let left = READ_MAX_CHARS;
  let cut = false;
  const entries = found.map((n, i) => {
    left -= n.text.length;
    if (left >= 0 || i === 0) return `${heading(n)} ${n.text}`;
    cut = true;
    return titleLine(n);
  });
  return done(entries, cut ? "Too long to give whole: the last ones are by title, read them by id." : null);
}
