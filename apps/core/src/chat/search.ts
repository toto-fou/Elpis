// SPDX-License-Identifier: MIT
/** apps/core/src/chat/search.ts — search in the chats of an account, archived ones included, by title and text; the texts searched live apart from the histories (`chat_texts`) and each search first takes those of the chats written since the last one. */
import { setImmediate as othersFirst } from "node:timers/promises";

import { bestEffort, estDict, parseStoredJson, safeSlice } from "@elpis/common";
import type { FoundChat } from "@elpis/contracts";
import type { Base } from "@elpis/db";

import { contentParts, partText, roleOf, textContent } from "../llm/history-message";
import { parseChatSummaryRow } from "./rows-schema";
import { SUMMARY_COLUMNS } from "./stockage";

const MAX_FOUND = 50;
const MAX_WORDS = 8;
const BEFORE = 30;
const AFTER = 100;
const FILE_START = "--- FILE: ";
const FILE_END = "\n--- END FILE ---";
/** Latin, Greek and Cyrillic letters, the ones an accent can change. */
const ACCENTED = /[\u00c0-\u04ff\u1e00-\u1fff]/g;
const plainLetters = new Map<string, string>();

function plainLetter(letter: string): string {
  let plain = plainLetters.get(letter);
  if (plain === undefined) {
    plain = letter.normalize("NFD").replace(/\p{M}/gu, "");
    if (plain.length !== 1) plain = letter;
    plainLetters.set(letter, plain);
  }
  return plain;
}

/** A text without case nor accents, letter for letter: a place found in it is the same one in the text. */
export function fold(text: string): string {
  return text.replace(ACCENTED, plainLetter).toLowerCase();
}

/** A message without the content of the files it carries: their names stay. */
function withoutFiles(text: string): string {
  let out = "";
  let from = 0;
  for (;;) {
    const start = text.indexOf(FILE_START, from);
    const end = start < 0 ? -1 : text.indexOf(FILE_END, start);
    if (end < 0) return out + text.slice(from);
    const name = text.slice(start + FILE_START.length, text.indexOf("\n", start)).replace(/ ---$/u, "");
    out += text.slice(from, start) + name;
    from = end + FILE_END.length;
  }
}

/** What a reader sees of a chat: its title on the first line, then what both sides wrote. */
export function visibleText(title: string, messages: unknown): string {
  const written = (Array.isArray(messages) ? messages : []).map((m: unknown) => {
    const role = roleOf(m);
    if (role !== "assistant" && role !== "user") return "";
    if (estDict(m) && m["origin"] === "job_wake") return "";
    return withoutFiles(textContent(m) ?? (contentParts(m) ?? []).map((p) => partText(p) ?? "").join(" "));
  });
  const text = [title.replace(/\s+/gu, " "), ...written.filter(Boolean)].join("\n");
  return text.toWellFormed().replaceAll("\0", " ").normalize("NFC");
}

let last: Promise<unknown> = Promise.resolve();

/** Runs the steps of all the searches one after the other, everything else served between two of them. */
function inTurn<T>(step: () => Promise<T>): Promise<T> {
  const done = last.then(step);
  last = done.then(othersFirst, othersFirst);
  return done;
}

/** Takes the text of a chat, a history that cannot be read leaves its title; nothing is written for one deleted or saved again meanwhile. */
async function takeText(base: Base, id: string): Promise<void> {
  const chat = await base.get<{ title: string; updated_at: number; messages_json: string }>(
    "SELECT title, updated_at, messages_json FROM chats WHERE id=?",
    [id],
  );
  if (chat === undefined) return;
  const messages = bestEffort(`[chats] text of ${id}`, () => parseStoredJson(chat.messages_json || "[]"));
  const written = visibleText(chat.title, messages);
  await base.run(
    "INSERT INTO chat_texts(chat_id, chat_updated_at, chat_title, folded, written) " +
      "SELECT id, updated_at, ?, ?, ? FROM chats WHERE id=? AND updated_at=? " +
      "ON CONFLICT(chat_id) DO UPDATE SET chat_updated_at=excluded.chat_updated_at, " +
      "chat_title=excluded.chat_title, folded=excluded.folded, written=excluded.written",
    [chat.title, fold(written), written, id, chat.updated_at],
  );
}

async function takeTexts(base: Base, uid: number): Promise<void> {
  const written = await inTurn(() =>
    base.all<{ id: string }>(
      "SELECT id FROM chats LEFT JOIN chat_texts ON chat_id=id " +
        "WHERE user_id=? AND (chat_id IS NULL OR chat_updated_at<>updated_at OR chat_title<>title)",
      [uid],
    ),
  );
  for (const { id } of written) await inTurn(() => takeText(base, id));
}

const updates = new Map<number, Promise<void>>();

/** Texts of the chats written since the last search; the searches of an account share this work. */
function updateTexts(base: Base, uid: number): Promise<void> {
  const update = updates.get(uid) ?? takeTexts(base, uid).finally(() => updates.delete(uid));
  updates.set(uid, update);
  return update;
}

const oneLine = (text: string): string => text.replace(/\*\*|`|^#+ /gmu, "").replace(/\s+/gu, " ");

type KeptText = { readonly written: string; readonly folded: string };

/** The words around the first place found in a text: the whole query, else a word the title lacks. */
function excerptOf(
  { written, folded }: KeptText,
  query: string,
  words: readonly string[],
): FoundChat["excerpt"] {
  const start = folded.indexOf("\n") + 1;
  const title = folded.slice(0, start || undefined);
  const found = [query, ...words.filter((w) => !title.includes(w))].find((w) => folded.includes(w, start));
  if (found === undefined) return undefined;
  const at = folded.indexOf(found, start);
  const from = Math.max(start, at - BEFORE);
  const before = safeSlice(written, from, at);
  return [
    from > start ? `…${oneLine(before.replace(/^\S*\s/u, ""))}` : oneLine(before),
    written.slice(at, at + found.length),
    oneLine(safeSlice(written, at + found.length, at + found.length + AFTER)),
  ];
}

/** Chats that have every word of the query, active and archived, last used first. */
export async function searchChats(base: Base, uid: number, input: string): Promise<FoundChat[]> {
  const query = fold(input.replaceAll("\0", " ").normalize("NFC")).trim().replace(/\s+/gu, " ");
  if (!query) return [];
  const words = [...new Set(query.split(" "))].slice(0, MAX_WORDS);
  await updateTexts(base, uid);
  const position = base.dialecte === "postgres" ? "strpos" : "instr";
  const rows = await inTurn(() =>
    base.all(
      `SELECT ${SUMMARY_COLUMNS} FROM chats JOIN chat_texts ON chat_id=id ` +
        `WHERE user_id=?${` AND ${position}(folded, ?)>0`.repeat(words.length)} ` +
        "ORDER BY updated_at DESC LIMIT ?",
      [uid, ...words, MAX_FOUND],
    ),
  );
  const found: FoundChat[] = [];
  for (const chat of rows.map(parseChatSummaryRow)) {
    const title = fold(chat.title);
    const inTitle = words.every((w) => title.includes(w));
    const text = inTitle
      ? undefined
      : await inTurn(() =>
          base.get<KeptText>("SELECT written, folded FROM chat_texts WHERE chat_id=?", [chat.id]),
        );
    const excerpt = text && excerptOf(text, query, words);
    found.push({ ...chat, ...(excerpt ? { excerpt } : {}) });
  }
  return found;
}
