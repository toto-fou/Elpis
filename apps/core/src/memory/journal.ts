// SPDX-License-Identifier: MIT
/** apps/core/src/memory/journal.ts — journal JSONL borné des écritures mémoire (avant/après, annulation, origine des notes), port de llm_core/memory/_journal.py. */
import { randomBytes } from "node:crypto";
import { appendFile, mkdir, rename, stat, unlink, writeFile } from "node:fs/promises";

import {
  FlottantPy,
  pyJsonDumps,
  pyJsonLoads,
  estDict,
  splitlinesPy,
  isErrno,
  bestEffort,
  warnThrottled,
} from "@elpis/common";
import { avecVerrou } from "@elpis/locks";
import type { Dict } from "@elpis/common";

import { journalRecordSchema, undoLinkSchema } from "./journal-schema";
import type { JournalRecord } from "./journal-schema";
import { exigerUtf8, lireTextePy } from "./magasin";
import { cheminPy } from "./portee";

export const JOURNAL_NAME = ".journal.jsonl";
export const MAX_RECORDS = 200;
/** Rognage amorti : le fichier n'est réécrit qu'au-delà de cette taille. */
const TRIM_AT = MAX_RECORDS + 50;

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
  return cheminPy(memDir, JOURNAL_NAME);
}

/** Absent file or a path through a non-directory: the journal simply does not exist. */
function isMissing(e: unknown): boolean {
  return isErrno(e, "ENOENT") || isErrno(e, "ENOTDIR");
}

async function lireLignes(chemin: string): Promise<string[]> {
  const texte = await bestEffort("[memory] journal read", () => lireTextePy(chemin), isMissing);
  return texte === undefined ? [] : splitlinesPy(texte).filter((l) => l.trim() !== "");
}

const LINE_SKIPPED = "[memory] journal line skipped";

/** The lines that are JSON objects; any other is skipped (one trace a minute) and never removed from the file. */
async function objectLines(memDir: string): Promise<Dict[]> {
  const out: Dict[] = [];
  for (const ligne of await lireLignes(journalPath(memDir))) {
    let rec: unknown;
    try {
      rec = pyJsonLoads(ligne);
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
  const out: JournalRecord[] = [];
  for (const rec of await objectLines(memDir)) {
    const r = journalRecordSchema.safeParse(rec);
    if (r.success) out.push(r.data);
    else warnThrottled(LINE_SKIPPED, new Error(`unreadable at ${r.error.issues[0]?.path.join(".") ?? "?"}`));
  }
  return out;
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
}

/** Ajoute une écriture et rend son `op` ; `null` si rien n'a changé (un ajout idempotent n'est pas une écriture). */
export async function append(memDir: string, e: Ecriture): Promise<string | null> {
  const avant = [...e.before];
  const apres = [...e.after];
  if (avant.length === apres.length && avant.every((x, i) => x === apres[i])) return null;
  const op = sources.jeton();
  const rec: Dict = {
    op,
    ts: new FlottantPy(sources.horloge()),
    source: e.source ?? "tool",
    action: e.action,
    store: e.store,
    chat_id: e.chat_id || null,
    title: e.title || null,
    before: avant,
    after: apres,
  };
  if (e.undo_of) rec["undo_of"] = e.undo_of;
  const ligne = pyJsonDumps(rec, { ensureAscii: false }) + "\n";
  exigerUtf8(ligne);
  const chemin = journalPath(memDir);
  await avecVerrou(`${chemin}.lock`, {}, async () => {
    await mkdir(memDir, { recursive: true });
    await appendFile(chemin, ligne, "utf8");
    const lignes = await lireLignes(chemin);
    if (lignes.length > TRIM_AT) {
      await writeFile(`${chemin}.tmp`, lignes.slice(-MAX_RECORDS).join("\n") + "\n", "utf8");
      await rename(`${chemin}.tmp`, chemin);
    }
  });
  return op;
}

/** Entries added and removed (multiset difference, order kept): a `replace` is one removed and one added. */
export function diff(rec: JournalRecord): { added: string[]; removed: string[] } {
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

/** The write that made a note appear: its date (as the file holds it), source, chat and `op`. */
export interface Origin {
  ts: unknown;
  source: string | null;
  chat_id: string | null;
  op: string;
}

/** For each current entry, the write that made it appear; `null` when it predates the journal. */
export async function origins(
  memDir: string,
  store: string,
  entries: readonly string[],
): Promise<(Origin | null)[]> {
  const recs = (await records(memDir)).filter((r) => r.store === store);
  return entries.map((texte) => {
    let trouve: Origin | null = null;
    for (const rec of recs.toReversed()) {
      if (!rec.after.includes(texte) || rec.before.includes(texte)) continue;
      const candidat: Origin = { ts: rec.ts ?? null, source: rec.source, chat_id: rec.chat_id, op: rec.op };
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
