// SPDX-License-Identifier: MIT
/** apps/core/src/memory/turn-memory.ts — memory of a turn: the notes shown to the model at its start, its messages indexed at its end. */
import path from "node:path";

import { bestEffort, errorMessage, noteParts, safeSlice } from "@elpis/common";
import { config } from "@elpis/config";
import { neutraliserMarqueursTour } from "@elpis/security";

import { journal } from "../journal";
import { origins } from "./journal";
import { joinLines } from "./magasin";
import type { ShownNote } from "./magasin";
import { isProjectFolder, storeFor } from "./portee";
import { comptesMemoire, indexSessions } from "./ports";
import { isoDay } from "./time";

const log = (): ReturnType<typeof journal> => journal("memory");

/** The dates are the journal's; a note older than the journal has none. */
const NOTES_GUIDE =
  "Dates (and Git commits) before notes are added by the system: never write them. When the files or the user contradict a note, correct the note.";

/** Characters of a project's notes shown whole, then as titles: the announcement of a change stays under `ANNONCE_MEMOIRE_MAX`. */
const WHOLE_BUDGET = 3000;
const TITLES_BUDGET = 2500;
const TITLE_MAX = 120;

/** Notes of a project within a budget: the important ones then the latest are whole, the others by their first line, grouped by folder, the rest is counted. */
function showWithinBudget(notes: readonly ShownNote[]): string {
  const latest = notes
    .map((n, i) => ({ ...noteParts(n.text), line: n.line, day: n.mark.slice(0, 10), i }))
    .sort((a, b) => Number(b.important) - Number(a.important) || b.day.localeCompare(a.day) || b.i - a.i);
  const whole = new Set<number>();
  const titles: { title: string; folder: string }[] = [];
  let left = WHOLE_BUDGET;
  let room = TITLES_BUDGET;
  let hidden = 0;
  for (const { line, i, folder } of latest) {
    const first = line.split("\n", 1)[0] ?? "";
    const title = first.length > TITLE_MAX ? `${safeSlice(first, 0, TITLE_MAX)}…` : first;
    if (line.length <= left) {
      whole.add(i);
      left -= line.length;
    } else if (title.length <= room) {
      titles.push({ title, folder });
      room -= title.length;
    } else hidden += 1;
  }
  const shown = joinLines(notes.filter((_, i) => whole.has(i)).map((n) => n.line));
  const more = hidden ? `\n(${hidden} older notes not listed)` : "";
  return titles.length + hidden === 0
    ? shown
    : `${shown}\n\nOther notes, by title only; open one with \`memory\` action=read before you use or replace it:\n${titles
        .sort((a, b) => a.folder.localeCompare(b.folder))
        .map((x) => x.title)
        .join("\n")}${more}`;
}

/** Day each note was written, and commit of the project then; `""` when the journal does not know. */
async function noteMarks(memDir: string, kind: string, entries: readonly string[]): Promise<string[]> {
  return (await origins(memDir, kind, entries)).map((o) => {
    const day = isoDay(o?.ts);
    return day && o?.commit ? `${day}, commit ${o.commit}` : day;
  });
}

/** USER.md (of the account) then MEMORY.md (of the scope) as one block, turn markers made inert; `""` when both are empty, or unreadable twice (logged: an empty block tells the model that its memory was emptied). */
export async function turnMemoryBlock(username: string, scopeKey: string): Promise<string> {
  const limits = { memoryLimit: config.MEMORY_MD_CHAR_LIMIT, userLimit: config.USER_MD_CHAR_LIMIT };
  const render = (kind: string): Promise<string> => {
    const store = storeFor(kind, username, scopeKey, config.MEMORY_DIR, limits);
    const folder = path.dirname(store.path);
    return store.renderBlock(
      (entries) => noteMarks(folder, kind, entries),
      isProjectFolder(folder) ? showWithinBudget : undefined,
    );
  };
  const read = (): Promise<string | undefined> =>
    bestEffort("[memory] notes of the turn", async () => {
      const parts = [await render("user"), await render("memory")].filter((p) => p);
      return parts.length === 0
        ? ""
        : neutraliserMarqueursTour(`# Memory (snapshot)\n\n${NOTES_GUIDE}\n\n${parts.join("\n\n")}`).trim();
    });
  return (await read()) ?? (await read()) ?? "";
}

/** A finished turn: its two messages enter the full-text index of the sessions (nothing for an unknown account; a failure is logged, never thrown). */
export async function indexTurn(
  username: string,
  scopeKey: string,
  sessionId: string,
  user: string,
  assistant: string,
): Promise<void> {
  const messages = [
    { role: "user", content: user.trim() },
    { role: "assistant", content: assistant.trim() },
  ].filter((m) => m.content);
  if (messages.length === 0) return;
  let uid: number | null = null;
  try {
    uid = await comptesMemoire().idUtilisateur(username);
  } catch (e) {
    log().debug(`user id unavailable: ${errorMessage(e)}`);
  }
  if (uid === null) return;
  const target = {
    user_id: uid,
    app: "chat",
    session_id: sessionId,
    scope_key: scopeKey === "user" ? "" : scopeKey,
  };
  for (const m of messages)
    try {
      await indexSessions().indexerMessage({ ...target, ...m, ts: Date.now() / 1000 });
    } catch (e) {
      log().debug(`session index failed: ${errorMessage(e)}`);
    }
}
