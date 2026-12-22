// SPDX-License-Identifier: MIT
/** apps/core/src/memory/outil.ts — corps des outils `memory` et `session_search` (requête, bornes, erreurs guidées, portée du compte) en fonctions à brancher sur le socle MCP, port de llm_core/tools/memory_tools.py. */
import { createHash } from "node:crypto";
import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";

import {
  bestEffort,
  estErreurAnnulation,
  fileAlike,
  isFolderNameAlnum,
  journalDe,
  noteParts,
  safeSlice,
  trimKeyText,
  utf8Lossy,
} from "@elpis/common";
import type { Dict } from "@elpis/common";
import { config, reloadMemoryConfigFromDisk } from "@elpis/config";
import type { Executeur } from "@elpis/db";
import type { z } from "zod";

import * as memoryJournal from "./journal";
import type { memoryArgumentsSchema, sessionSearchArgumentsSchema } from "./memory-arguments-schema";
import { entryIds, sanitizeEntryText, StoreBusyError } from "./magasin";
import type { MarkdownStore, StoreOpResult } from "./magasin";
import { isProjectFolder, safeUsername, scopeFolder, storeFor } from "./portee";
import { migrateLegacyMemory } from "./migration";
import { rank } from "./ranking";
import { queryWords, SEARCH_ROLES, sessionMessageByRef, sessionSearchSnippets } from "./sessions";

/** Word cap of a `session_search` query (SQL blocks the main loop: 50,000 words = 4 s). */
export const MAX_MOTS_REQUETE = 1000;
const ENTRY_EXCERPT_CHARS = 60;

/** Identité de l'appel telle que l'a résolue le socle (jeton, puis `_meta`, puis `guest`), jamais lue dans les arguments du modèle. */
export interface IdentiteAppel {
  username: string;
  chatId: string;
}

/** Arguments of the `memory` tool, read by its schema. */
export type ArgsMemoire = z.output<typeof memoryArgumentsSchema>;

/** Arguments of the `session_search` tool, read by its schema. */
export type ArgsSessionSearch = z.output<typeof sessionSearchArgumentsSchema>;

export interface DependancesMemoire {
  /** `root_base` : dossier des bacs à sable, le magasin vit sous `<racine>/<compte>/memory`. */
  racine: string;
  /** `_memory_limits` : (memory, user), relues sur disque à chaque appel ; absent : celles de la config. */
  limites?: () => [number, number];
  /** Fabrique du magasin (tests : magasin en panne) ; absent : `storeFor`. */
  magasin?: (kind: string, username: string, scope: string, limites: [number, number]) => MarkdownStore;
  /** Scope of the `memory` store: that of the chat's project; absent: the account. */
  scope?: () => Promise<string>;
  /** Commit of the project folder, joined to the journal line of a write; `null`: none. */
  commit?: () => Promise<string | null>;
  /** Horloge de l'audit (`time.time()`). */
  horloge?: () => number;
  /** `ctx.info`. */
  info?: (message: string) => void | Promise<void>;
}

export interface DependancesSessionSearch {
  /** Base lue pour `session_messages` et les titres des chats. */
  base: Executeur;
  /** `get_user(username)["id"]`, `null` si le compte n'existe pas. */
  idUtilisateur(username: string): Promise<number | null>;
  /** Project of the calling chat: only its chats are searched; absent or `null`: every chat of the account. */
  project?: (uid: number) => Promise<number | null>;
  /** Memory folder of a project, whose notes are searched too. */
  notes?: (projectId: number) => MarkdownStore;
}

const gardeSurs = (s: string): string =>
  Array.from(s)
    .filter((c) => isFolderNameAlnum(c) || c === "-" || c === "_")
    .join("");

/** `_safe_username` de memory_tools : lettres et chiffres Unicode, `-` et `_` gardés, « guest » si rien ne reste. */
export function safeUsernameOutil(username: string | null | undefined): string {
  return gardeSurs(username ?? "") || "guest";
}

/** `_toolkit._safe_chat_id` : `[A-Za-z0-9_-]` gardés, « default » si rien ne reste. */
function safeChatIdToolkit(chatId: string | null | undefined): string {
  if (!chatId) return "default";
  return String(chatId).replace(/[^A-Za-z0-9_-]/gu, "") || "default";
}

/** `_safe_chat_id` de memory_tools : identifiant sûr inchangé, sinon sa partie sûre suivie de 8 caractères du SHA-1 de l'original. */
export function safeChatIdOutil(chatId: string | null | undefined): string {
  if (!chatId) return "default";
  const brut = String(chatId);
  const sortie = gardeSurs(brut);
  if (!sortie) return "default";
  if (sortie === brut) return sortie;
  return `${sortie}_${createHash("sha1").update(utf8Lossy(brut)).digest("hex").slice(0, 8)}`;
}

/** `_identity` : (compte, chat) de l'appel, nettoyés comme `get_username`/`get_chat_id` du toolkit puis comme memory_tools. */
export function identiteMemoire(id: IdentiteAppel): [string, string] {
  return [safeUsernameOutil(safeUsername(id.username)), safeChatIdOutil(safeChatIdToolkit(id.chatId))];
}

/** `_memory_limits` : limites relues sur disque (config illisible : celles du process). */
export function limitesMemoire(): [number, number] {
  bestEffort("[memory] config reload", reloadMemoryConfigFromDisk);
  return limitesCourantes();
}

function limitesCourantes(): [number, number] {
  return [Math.trunc(config.MEMORY_MD_CHAR_LIMIT), Math.trunc(config.USER_MD_CHAR_LIMIT)];
}

/** `ErrEnvelope(...).model_dump()` : champs dans l'ordre du modèle, absents à `null`. */
export function errEnvelope(
  error: string,
  message: string | null = null,
  extra: { fix?: string | null; retryable?: boolean | null } = {},
): Dict {
  return {
    ok: false,
    error,
    message,
    fix: extra.fix ?? null,
    next_action: null,
    retryable: extra.retryable ?? null,
  };
}

/** `_fmt_entry` : `[id] (Nc) première ligne tronquée`. */
export function fmtEntry(eid: string, text: string, maxChars = ENTRY_EXCERPT_CHARS): string {
  const full = text.trim();
  let first = full.split(/\r\n|[\r\n]/u)[0] ?? "";
  if (first.length > maxChars) first = safeSlice(first, 0, maxChars).trimEnd() + "…";
  else if (full.includes("\n")) first += " …";
  return `[${eid}] (${full.length}c) ${first}`;
}

function fmtEntries(res: StoreOpResult): string[] {
  return res.entries.map((txt, i) => fmtEntry(res.entry_ids[i] ?? "", txt));
}

function fmtIndex(res: StoreOpResult, i: number | null): string | null {
  if (i === null || !(i >= 0 && i < res.entries.length)) return null;
  return fmtEntry(res.entry_ids[i] ?? "", res.entries[i] ?? "");
}

/** `_fix_for` : geste correctif selon le code d'échec du magasin. */
function fixFor(res: StoreOpResult): string | null {
  const code = res.error_code;
  if (!code) return null;
  if (code === "no_match") {
    const c = fmtIndex(res, res.closest_index);
    const base = "Reuse the exact bracketed id from entries.";
    return c ? `${base} Likely candidate: ${c}` : base;
  }
  if (code === "ambiguous") {
    const cands = res.candidate_indexes
      .map((i) => fmtIndex(res, i))
      .filter((c) => c)
      .join(" ; ");
    return `Several entries match — narrow down with ONE id: ${cands}`;
  }
  if (code === "over_limit")
    return (
      `Budget full (${res.chars}/${res.limit}c). Consolidate: remove/replace an ` +
      "entry, or action=rewrite to rewrite the whole store shorter."
    );
  if (code === "empty_content")
    return "Pass the text in content (for rewrite: entries separated by a --- line).";
  return null;
}

/** `_saved_result` : retour court d'une écriture réussie (id de l'entrée écrite, remplissage, consigne de fin). */
function savedResult(
  act: string,
  store: string,
  res: StoreOpResult,
  content: string | null,
  op: string | null,
): Dict {
  let eid = "";
  if (act === "add" || act === "replace") {
    // `trimKeyText`: looked up among stored entries, which the store trimmed the same way.
    const txt = sanitizeEntryText(trimKeyText(content ?? ""));
    const i = res.entries.indexOf(txt);
    if (i >= 0) eid = res.entry_ids[i] ?? "";
  }
  const usage =
    `${res.usage_pct.toFixed(1)}% · ${res.chars}/${res.limit} chars · ` +
    `${res.n_entries} entr${res.n_entries === 1 ? "y" : "ies"}`;
  let note: string;
  if (res.unchanged) note = `Already stored as [${eid}] (identical text): nothing written.`;
  else if (act === "add") note = "Saved. Done — do not repeat this call.";
  else if (act === "replace") note = "Updated. Done — do not repeat this call.";
  else if (act === "remove") note = "Removed. Done — do not repeat this call.";
  else
    note = `Store rewritten (${res.n_entries} entries, new ids next turn). Done — do not repeat this call.`;
  return { ok: true, action: act, store, id: eid, op: op ?? "", usage, note };
}

/** A note without folder is kept; the model is told how to file it. */
function unfiled(act: string, content: string): string {
  return act === "remove" || noteParts(content).folder
    ? ""
    : " It has no folder: replace it once with `Folder / Title` as its first line.";
}

/** Notes about the same subject as the one just written: the system finds them, the model tells a duplicate or a contradiction. */
function closeNotes(res: StoreOpResult, content: string): string {
  const written = sanitizeEntryText(trimKeyText(content));
  const { title, body } = noteParts(written);
  const others = res.entries.map((text, i) => ({ text, id: res.entry_ids[i] ?? "" }));
  const close = rank(
    `${title}\n${body}`,
    others.filter((n) => n.text !== written),
    { gate: 0.35, limit: 2 },
  );
  if (!written || !close.length) return "";
  const list = close.map(({ item }) => fmtEntry(item.id, item.text, 160)).join(" ; ");
  return ` Close notes: ${list}. Only if one now says the same or is no longer true: replace or remove it.`;
}

/** Écrit une ligne d'audit JSONL à côté du magasin ; best-effort. */
async function auditer(
  memDir: string,
  horloge: () => number,
  act: string,
  store: string,
  scope: string,
  res: StoreOpResult,
): Promise<void> {
  try {
    await mkdir(memDir, { recursive: true });
    const ligne = JSON.stringify({
      ts: horloge(),
      action: act,
      store,
      scope,
      ok: Boolean(res.ok),
      error: res.error,
      error_code: res.error_code,
      chars: res.chars,
      limit: res.limit,
      usage_pct: res.usage_pct,
      n_entries: res.n_entries,
    });
    await appendFile(path.posix.join(memDir, ".audit.jsonl"), ligne + "\n", "utf8");
  } catch (e) {
    if (estErreurAnnulation(e)) throw e;
    journalDe("memory").error(
      `[memory] audit write failed after a successful write (${e instanceof Error ? e.name : "non-error"})`,
    );
  }
}

/** Corps de l'outil `memory` : `model_dump()` de MemorySaved, MemoryResult ou ErrEnvelope. */
export async function memory(
  dep: DependancesMemoire,
  identite: IdentiteAppel,
  args: ArgsMemoire,
): Promise<Dict> {
  const [username, chat] = identiteMemoire(identite);
  const limites = (dep.limites ?? limitesMemoire)();
  const { title, target, store } = args;
  let { content } = args;
  const oldText = args.old_text;
  let memDir: string;
  let scope = "user";
  let md: MarkdownStore;
  try {
    // The user profile is common to every project.
    if (store === "memory" && dep.scope) scope = await dep.scope();
    memDir = scopeFolder(await migrateLegacyMemory(dep.racine, username), scope);
    md = (dep.magasin ?? defautMagasin(dep.racine))(store, username, scope, limites);
  } catch (e) {
    return errEnvelope("memory_store_unavailable", `memory store unavailable: ${messageDe(e)}`, {
      retryable: true,
    });
  }
  const act = args.action;
  const tgt = trimKeyText(target || oldText || "");
  if ((act === "replace" || act === "remove") && !tgt)
    return errEnvelope("target_required", `${act} requires target`, {
      fix: "Pass target = the [xxxx] id shown before the entry, or an exact excerpt.",
    });
  if (act === "rewrite" && !trimKeyText(content || ""))
    return errEnvelope("content_required", "rewrite requires content", {
      fix: "Pass the ENTIRE new store content in content, entries separated by a --- line.",
    });
  if (act === "rewrite" && isProjectFolder(memDir))
    return errEnvelope("rewrite_refused", "a project memory is not rewritten as a whole", {
      fix: "There is room for every note: add, replace or remove ONE note at a time.",
    });
  const ofProject = isProjectFolder(memDir);
  if (ofProject && content && (act === "add" || act === "replace"))
    content = fileAlike(trimKeyText(content), await md.entries());
  let res: StoreOpResult;
  let op: string | null = null;
  // Read before the write: nothing slow between the store and its journal.
  const commit =
    store === "memory" && dep.commit ? await bestEffort("[memory] project commit", dep.commit) : null;
  try {
    if (act === "add") res = await md.add(content || "");
    else if (act === "replace") res = await md.replace(tgt, content || "");
    else if (act === "remove") res = await md.remove(tgt);
    else res = await md.rewrite(content || "");
    await auditer(memDir, dep.horloge ?? (() => Date.now() / 1000), act, store, scope, res);
    if (res.ok && !res.unchanged) {
      try {
        op = await memoryJournal.append(memDir, {
          action: act,
          store,
          before: res.before,
          after: res.entries,
          source: "tool",
          chat_id: chat && chat !== "default" ? chat : null,
          title,
          commit: commit ?? null,
        });
      } catch {
        op = null;
      }
    }
  } catch (e) {
    if (!(e instanceof StoreBusyError)) throw e;
    return errEnvelope("store_busy", `memory temporarily locked: ${e.message}`, {
      retryable: true,
      fix: "Retry in a moment.",
    });
  }
  if (res.ok) {
    await dep.info?.(
      `memory ${act} on ${store} for ${username} (${res.usage_pct.toFixed(1)}% · ${res.chars}/${res.limit})`,
    );
    const saved = savedResult(act, store, res, content, op);
    const close =
      ofProject && !res.unchanged ? unfiled(act, content ?? "") + closeNotes(res, content ?? "") : "";
    return close ? { ...saved, note: `${String(saved["note"])}${close}` } : saved;
  }
  return {
    ok: res.ok,
    action: res.action,
    store,
    error: res.error_code,
    message: res.error,
    fix: fixFor(res),
    closest: fmtIndex(res, res.closest_index),
    chars: res.chars,
    limit: res.limit,
    usage_pct: res.usage_pct,
    n_entries: res.n_entries,
    entries: fmtEntries(res),
  };
}

function defautMagasin(racine: string): NonNullable<DependancesMemoire["magasin"]> {
  return (kind, username, scope, [memoryLimit, userLimit]) =>
    storeFor(kind, username, scope, racine, { memoryLimit, userLimit });
}

function messageDe(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** `_iso_day`: local day YYYY-MM-DD of a timestamp in seconds, `""` when it is not a date. */
export function isoDay(ts: number): string {
  const d = new Date(ts * 1000);
  if (Number.isNaN(d.getTime())) return "";
  const deux = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${deux(d.getMonth() + 1)}-${deux(d.getDate())}`;
}

function correspondance(r: { ref: number; ts: number; title: string; role: string; excerpt: string }): Dict {
  return {
    ref: r.ref,
    date: isoDay(r.ts),
    chat: r.title,
    role: r.role,
    excerpt: r.excerpt,
  };
}

/** Notes of a project that answer a search, whole: current ones first, then those that were replaced or removed. */
async function projectNotes(store: MarkdownStore, query: string, limit: number): Promise<Dict[]> {
  const folder = path.dirname(store.path);
  const entries = await store.entries();
  const ids = entryIds(entries);
  const origins = await memoryJournal.origins(folder, "memory", entries);
  const current = entries.map((text, i) => ({ text, ts: origins[i]?.ts, role: `note [${ids[i] ?? ""}]` }));
  const old = (await memoryJournal.archived(folder, "memory", entries)).map((n) => ({
    ...n,
    role: "archived note, no longer current",
  }));
  return [current, old].flatMap((notes) =>
    rank(query, notes, { gate: 0.3, limit }).map(({ item }) => ({
      ref: 0,
      date: typeof item.ts === "number" ? isoDay(item.ts) : "",
      chat: "",
      role: item.role,
      excerpt: item.text,
    })),
  );
}

/** Corps de l'outil `session_search` : `model_dump()` de SessionSearchResult ou ErrEnvelope ; seul le compte de l'identité est lu. */
export async function sessionSearch(
  dep: DependancesSessionSearch,
  identite: IdentiteAppel,
  args: ArgsSessionSearch,
): Promise<Dict> {
  const [username] = identiteMemoire(identite);
  const q = args.query.trim();
  const { ref } = args;
  if (ref !== null) {
    let hit;
    try {
      const uid = await dep.idUtilisateur(username);
      hit = uid !== null ? await sessionMessageByRef(dep.base, uid, ref, await dep.project?.(uid)) : null;
    } catch (e) {
      return errEnvelope("search_failed", `search failed: ${messageDe(e)}`, { retryable: true });
    }
    if (!hit)
      return errEnvelope("unknown_ref", `no passage with ref ${ref}`, {
        fix: "Use a ref returned by a previous session_search.",
      });
    const m = correspondance({
      ref: hit.ref,
      ts: hit.ts,
      title: hit.title,
      role: hit.role,
      excerpt: hit.content + (hit.truncated ? " … [truncated]" : ""),
    });
    return { ok: true, query: "", matches: [m], count: 1, error: null };
  }
  if (!q) return errEnvelope("empty_query", "query is empty", { fix: "Pass keywords to search for." });
  let rows;
  let notes: Dict[] = [];
  try {
    const uid = await dep.idUtilisateur(username);
    if (uid === null) return { ok: true, query: q, matches: [], count: 0, error: null };
    const lim = Math.max(1, Math.min(20, args.limit));
    const mots = queryWords(q);
    const cherchee = mots.length > MAX_MOTS_REQUETE ? mots.slice(0, MAX_MOTS_REQUETE).join(" ") : q;
    const projectId = await dep.project?.(uid);
    if (projectId && dep.notes) notes = await projectNotes(dep.notes(projectId), cherchee, lim);
    rows = await sessionSearchSnippets(dep.base, uid, cherchee, lim, SEARCH_ROLES, projectId);
  } catch (e) {
    return errEnvelope("search_failed", `search failed: ${messageDe(e)}`, { retryable: true });
  }
  const passages = rows.map((r) =>
    correspondance({
      ref: Math.trunc(Number(r.ref || 0)),
      ts: r.ts,
      title: r.title,
      role: r.role,
      excerpt: r.snippet,
    }),
  );
  const matches = [...notes, ...passages];
  return { ok: true, query: q, matches, count: matches.length, error: null };
}
