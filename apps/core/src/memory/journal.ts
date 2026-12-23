// SPDX-License-Identifier: MIT
/** apps/core/src/memory/journal.ts — journal JSONL borné des écritures mémoire (avant/après, annulation, origine des notes), port de llm_core/memory/_journal.py. */
import { randomBytes } from "node:crypto";
import { appendFile, mkdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

import { estDict, isErrno, bestEffort, readEach, warnThrottled } from "@elpis/common";
import { avecVerrou } from "@elpis/locks";
import type { Dict } from "@elpis/common";

import { journalRecordSchema, undoLinkSchema } from "./journal-schema";
import type { JournalRecord } from "./journal-schema";
import { readTextLf } from "./magasin";
import { isProjectFolder } from "./portee";

export const JOURNAL_NAME = ".journal.jsonl";
export const MAX_RECORDS = 200;
/** Rognage amorti : le fichier n'est réécrit qu'au-delà de cette taille. */
const TRIM_AT = MAX_RECORDS + 50;
/** A project keeps its history: short lines, that date its notes and hold the replaced ones. */
const MAX_PROJECT_RECORDS = 5000;

const sources = {
  horloge: (): number => Date.now() / 1000,
  jeton: (): string => randomBytes(4).toString("hex"),
};

/** Aide de test : horloge et jetons d'op déterministes ; rend la fonction qui remet les vrais. */
export function reglerJournalPourTests(remplacement: Partial<typeof sources>): () => void {
  const avant = { ...sources };
  Object.assign(sources, remplacement);
  return () => {
    Object.assign(sources, avant);
  };
}

export function journalPath(memDir: string): string {
  return path.posix.join(memDir, JOURNAL_NAME);
}

/** Absent file or a path through a non-directory: the journal simply does not exist. */
function isMissing(e: unknown): boolean {
  return isErrno(e, "ENOENT") || isErrno(e, "ENOTDIR");
}

async function lireLignes(chemin: string): Promise<string[]> {
  const texte = await bestEffort("[memory] journal read", () => readTextLf(chemin), isMissing);
  return texte === undefined ? [] : texte.split("\n").filter((l) => l.trim() !== "");
}

const LINE_SKIPPED = "[memory] journal line skipped";

/** The lines that are JSON objects; any other is skipped (one trace a minute) and never removed from the file. */
async function objectLines(memDir: string): Promise<Dict[]> {
  const out: Dict[] = [];
  for (const ligne of await lireLignes(journalPath(memDir))) {
    let rec: unknown;
    try {
      rec = JSON.parse(ligne);
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e;
      warnThrottled(LINE_SKIPPED, new Error("not JSON"));
      continue;
    }
    if (estDict(rec)) out.push(rec);
    else warnThrottled(LINE_SKIPPED, new Error("not an object"));
  }
  return out;
}

/** Every readable line (a write named by its `op`), oldest first; a line with a field that does not read is skipped with a trace naming the field. */
export async function records(memDir: string): Promise<JournalRecord[]> {
  return readEach(journalRecordSchema, await objectLines(memDir), LINE_SKIPPED);
}

export async function get(memDir: string, op: string): Promise<JournalRecord | null> {
  const token = op.trim().toLowerCase();
  if (!token) return null;
  return (await records(memDir)).findLast((r) => r.op === token) ?? null;
}

/** An undo line for `op` exists; a line whose other fields do not read counts too: it stays declared. */
export async function isUndone(memDir: string, op: string): Promise<boolean> {
  return (await objectLines(memDir)).some((rec) => {
    const link = undoLinkSchema.safeParse(rec);
    return link.success && link.data.undo_of === op;
  });
}

export interface Ecriture {
  action: string;
  store: string;
  before: Iterable<string>;
  after: Iterable<string>;
  source?: string;
  chat_id?: string | null;
  title?: string | null;
  undo_of?: string | null;
  commit?: string | null;
}

/** Ajoute une écriture et rend son `op` ; `null` si rien n'a changé (un ajout idempotent n'est pas une écriture). */
export async function append(memDir: string, e: Ecriture): Promise<string | null> {
  const avant = [...e.before];
  const apres = [...e.after];
  if (avant.length === apres.length && avant.every((x, i) => x === apres[i])) return null;
  const op = sources.jeton();
  const delta = isProjectFolder(memDir);
  const change = delta ? diff({ before: avant, after: apres }) : { removed: avant, added: apres };
  const rec: Dict = {
    op,
    ts: sources.horloge(),
    source: e.source ?? "tool",
    action: e.action,
    store: e.store,
    chat_id: e.chat_id || null,
    title: e.title || null,
    ...(delta ? { delta } : {}),
    before: change.removed,
    after: change.added,
  };
  if (e.undo_of) rec["undo_of"] = e.undo_of;
  if (e.commit) rec["commit"] = e.commit;
  const ligne = JSON.stringify(rec) + "\n";
  const chemin = journalPath(memDir);
  await avecVerrou(`${chemin}.lock`, {}, async () => {
    await mkdir(memDir, { recursive: true });
    await appendFile(chemin, ligne, "utf8");
    const lignes = await lireLignes(chemin);
    if (lignes.length > (delta ? MAX_PROJECT_RECORDS + 50 : TRIM_AT)) {
      const kept = delta ? MAX_PROJECT_RECORDS : MAX_RECORDS;
      await writeFile(`${chemin}.tmp`, lignes.slice(-kept).join("\n") + "\n", "utf8");
      await rename(`${chemin}.tmp`, chemin);
    }
  });
  return op;
}

/** Entries added and removed (multiset difference, order kept): a `replace` is one removed and one added. */
export function diff(rec: Pick<JournalRecord, "before" | "after">): { added: string[]; removed: string[] } {
  const without = (from: readonly string[], removed: readonly string[]): string[] => {
    const rest = [...removed];
    const out: string[] = [];
    for (const x of from) {
      const i = rest.indexOf(x);
      if (i >= 0) rest.splice(i, 1);
      else out.push(x);
    }
    return out;
  };
  return { added: without(rec.after, rec.before), removed: without(rec.before, rec.after) };
}

/** The entries once the write is undone; `null` when they changed in a way that forbids it. */
export function reverted(rec: JournalRecord, current: readonly string[]): string[] | null {
  if (!rec.delta)
    return current.length === rec.after.length && current.every((e, i) => e === rec.after[i])
      ? [...rec.before]
      : null;
  const rest = diff({ before: rec.after, after: [...current] }).added;
  const back = rec.before.filter((e) => !rest.includes(e));
  if (rest.length !== current.length - rec.after.length || back.length + rec.after.length === 0) return null;
  const at = rec.after.length ? current.indexOf(rec.after[0] ?? "") : rest.length;
  return [...rest.slice(0, at), ...back, ...rest.slice(at)];
}

/** Notes the assistant replaced, latest first; not the removed ones, by it or by the user, nor their earlier texts. */
export async function archived(
  memDir: string,
  store: string,
  current: readonly string[],
): Promise<{ text: string; ts: unknown }[]> {
  const out = new Map<string, { text: string; ts: unknown }>();
  const erased = new Set<string>();
  for (const rec of (await records(memDir)).toReversed()) {
    if (rec.store !== store) continue;
    const { added, removed } = diff(rec);
    const gone = rec.source !== "tool" || !added.length || added.some((text) => erased.has(text));
    for (const text of removed) {
      if (current.includes(text) || out.has(text) || erased.has(text)) continue;
      if (gone) erased.add(text);
      else out.set(text, { text, ts: rec.ts });
    }
  }
  return [...out.values()];
}

/** The write that made a note appear: its date (as the file holds it), source, chat, `op`, and commit of the project folder when known. */
export interface Origin {
  ts: unknown;
  source: string | null;
  chat_id: string | null;
  op: string;
  commit?: string;
}

/** For each current entry, the write that made it appear; `null` when it predates the journal. */
export async function origins(
  memDir: string,
  store: string,
  entries: readonly string[],
): Promise<(Origin | null)[]> {
  const recs = (await records(memDir)).filter((r) => r.store === store).toReversed();
  return entries.map((texte) => {
    let trouve: Origin | null = null;
    for (const rec of recs) {
      if (!rec.after.includes(texte) || rec.before.includes(texte)) continue;
      const candidat: Origin = {
        ts: rec.ts ?? null,
        source: rec.source,
        chat_id: rec.chat_id,
        op: rec.op,
        ...(rec.commit ? { commit: rec.commit } : {}),
      };
      if (rec.source !== "undo") return candidat;
      trouve ??= candidat;
    }
    return trouve;
  });
}

/** Supprime le journal sous son verrou (effacement complet de la mémoire) ; faux s'il n'y avait rien. */
export async function purge(memDir: string): Promise<boolean> {
  try {
    if (!(await stat(memDir)).isDirectory()) return false;
  } catch (e) {
    if (isMissing(e)) return false;
    throw e;
  }
  const chemin = journalPath(memDir);
  return avecVerrou(`${chemin}.lock`, {}, async () => {
    try {
      await unlink(chemin);
      return true;
    } catch (e) {
      if ((e as { code?: unknown }).code === "ENOENT") return false;
      throw e;
    }
  });
}
