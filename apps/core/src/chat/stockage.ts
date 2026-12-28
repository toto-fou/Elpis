// SPDX-License-Identifier: MIT
/** apps/core/src/chat/stockage.ts — conversations d'un compte (shared_infra/chat/store.py) : lecture, écriture, meta_json, rétention. */
import {
  estDict,
  parseStoredJson,
  safeSlice,
  Utf8EncodeError,
  warnThrottled,
  integerFromText,
} from "@elpis/common";
import type { Dict } from "@elpis/common";
import { maxRecentChats } from "@elpis/config";
import { ciLike } from "@elpis/db";
import type { Base, Executeur, Valeur } from "@elpis/db";

import { deleteForChats } from "../images/magasin";
import { journal } from "../journal";
import { finiteNumber, wholeNumber } from "../turn/fields";
import { parseChatMeta, parseChatRow, parseChatSummaryRow, readStoredTodos } from "./rows-schema";
import type { MemorySnapshot, StoredTodo } from "./rows-schema";
import type { ChatSummaryRow } from "./rows-schema";

const log = journal("chats");

/** A chat as the store reads it: columns typed, `messages` the decoded originals ("valeurs" mode), meta keys read for meaning. */
export type StoredChat = {
  id: string;
  title: string;
  updated_at: number;
  archived: boolean;
  /** Random id of the project. */
  project_id: string | null;
  messages: unknown;
  tools: unknown[] | null;
  plan_mode: boolean;
  todos: unknown[];
  ctx_pruned_keys: unknown[];
  ctx_usage: Dict | null;
  llm_user_suffixes: Dict;
  secrets?: unknown[];
  memory_snapshot: MemorySnapshot | null;
  head_date: string | null;
};

/** `time.time()`. */
export function maintenant(): number {
  return Date.now() / 1000;
}

/** Valeur liée telle quelle : le moteur refuse ce que sqlite3 ou psycopg refuseraient (liste, dict…). */
export function valeurSql(v: unknown): Valeur {
  return v as Valeur;
}

/** `_purge_images` : après le commit ; une panne ici ne défait pas la suppression (l'entretien rattrape). */
async function purgerImages(base: Base, uid: number, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  try {
    await deleteForChats(base, uid, ids);
  } catch (e) {
    log.warn(
      { err: e },
      `[chats] images of the deleted chats not erased (user_id=${uid}, ${ids.length} chat(s))`,
    );
  }
}

/** Crochets posés par la composition : conversations épargnées par le plafond, suite d'une suppression (tâches de fond). */
interface CrochetsConversations {
  epargnees?(x: Executeur, uid: number): Promise<ReadonlySet<string>>;
  apresSuppression?(uid: number, chatIds: readonly string[]): Promise<void>;
}

let crochets: CrochetsConversations = {};

export function installerCrochetsConversations(c: CrochetsConversations | null): void {
  crochets = c ?? {};
}

/** Après le commit d'une suppression : images, puis le crochet ; une panne ici ne défait pas la suppression. */
export async function apresSuppression(base: Base, uid: number, ids: readonly string[]): Promise<void> {
  await purgerImages(base, uid, ids);
  if (ids.length === 0 || crochets.apresSuppression === undefined) return;
  try {
    await crochets.apresSuppression(uid, ids);
  } catch (e) {
    log.warn({ err: e }, `[chats] deletion follow-up failed (user_id=${uid}, ${ids.length} chat(s))`);
  }
}

/** `_chat_meta`: `meta_json` decoded as stored (writers rewrite this object); blank, not JSON or not an object reads as `{}`. */
export function metaDe(brut: unknown): Dict {
  if (typeof brut !== "string" || brut === "") return {};
  try {
    const d = parseStoredJson(brut);
    return estDict(d) ? d : {};
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    warnThrottled("[chats] meta_json is not JSON: read as empty", e);
    return {};
  }
}

export async function getChatTodos(x: Executeur, uid: number, chatId: string): Promise<StoredTodo[]> {
  const r = await x.get<{ meta_json: unknown }>("SELECT meta_json FROM chats WHERE id=? AND user_id=?", [
    chatId,
    uid,
  ]);
  return r ? readStoredTodos(parseChatMeta(metaDe(r.meta_json)).todos) : [];
}

export async function getChatPlanMode(x: Executeur, uid: number, chatId: string): Promise<boolean> {
  if (!chatId) return false;
  const r = await x.get<{ meta_json: unknown }>("SELECT meta_json FROM chats WHERE id=? AND user_id=?", [
    chatId,
    uid,
  ]);
  return r ? parseChatMeta(metaDe(r.meta_json)).plan_mode : false;
}

/** `project_id`: random id of the project, its number stays inside the server. */
const SUMMARY_COLUMNS =
  "id, title, updated_at, archived, (SELECT p.public_id FROM projects p WHERE p.id=chats.project_id) AS project_id";

/** `get_chat` : la conversation et ses réglages par chat, `null` si elle n'est pas à ce compte. */
export async function getChat(x: Executeur, uid: number, chatId: string): Promise<StoredChat | null> {
  const r = await x.get(
    `SELECT ${SUMMARY_COLUMNS}, messages_json, meta_json FROM chats WHERE id=? AND user_id=?`,
    [chatId, uid],
  );
  if (!r) return null;
  const row = parseChatRow(r);
  const meta = parseChatMeta(metaDe(row.meta_json));
  return {
    id: row.id,
    title: row.title,
    updated_at: row.updated_at,
    archived: row.archived,
    project_id: row.project_id,
    messages: parseStoredJson(row.messages_json === "" ? "[]" : row.messages_json),
    tools: meta.tools,
    plan_mode: meta.plan_mode,
    todos: meta.todos,
    ctx_pruned_keys: meta.ctx_pruned_keys,
    ctx_usage: meta.ctx_usage,
    llm_user_suffixes: meta.llm_user_suffixes,
    ...(meta.secrets ? { secrets: meta.secrets } : {}),
    memory_snapshot: meta.memory_snapshot,
    head_date: meta.head_date,
  };
}

/** Chats of a list, newest first; the cap on active chats only counts those outside a project. */
export async function listChats(x: Executeur, uid: number, archived: number): Promise<ChatSummaryRow[]> {
  // The number, as for the cap that archives: a chat whose project is gone still has it, and stays listed.
  const lignes = await x.all(
    `SELECT ${SUMMARY_COLUMNS}, project_id AS project_key FROM chats WHERE user_id=? AND archived=? ORDER BY updated_at DESC`,
    [uid, archived],
  );
  const cap = maxRecentChats();
  let outside = 0;
  return lignes
    .filter((c) => archived !== 0 || c["project_key"] !== null || outside++ < cap)
    .map(parseChatSummaryRow);
}

/** `d` without its `key`, or `d` itself when it has none. */
function withoutKey(d: Dict, key: string): Dict {
  if (!Object.hasOwn(d, key)) return d;
  const out = { ...d };
  delete out[key];
  return out;
}

/** Reasoning is kept for the live view only: neither `thinking` nor `metrics.thinking` is stored; any other item is stored as it is. */
function withoutReasoning(messages: unknown): unknown[] {
  if (!Array.isArray(messages)) throw new TypeError(`chat messages must be a list, not ${typeof messages}`);
  return messages.map((m: unknown) => {
    if (!estDict(m)) return m;
    const message = withoutKey(m, "thinking");
    const metrics = message["metrics"];
    return estDict(metrics) && Object.hasOwn(metrics, "thinking")
      ? { ...message, metrics: withoutKey(metrics, "thinking") }
      : message;
  });
}

/** A chat id that already belongs to another account: the save is refused. */
export class ChatIdCollisionError extends Error {
  constructor(chatId: string) {
    super(`chat_id collision: chat '${chatId}' exists for a different user`);
    this.name = "ChatIdCollisionError";
  }
}

/** A save the callers answer by another chat id or a 409: the id belongs to another account, or the text holds a lone surrogate that the database layer refuses. */
export function isChatSaveRefusal(e: unknown): e is Error {
  return e instanceof ChatIdCollisionError || e instanceof Utf8EncodeError;
}

/** `upsert_chat` : vrai si écrit, faux sur conflit de la garde optimiste ou chat supprimé depuis la lecture (jamais recréé) ; un `chat_id` d'un autre compte lève `ChatIdCollisionError`. */
export async function upsertChat(
  x: Executeur,
  uid: number,
  chatId: string,
  title: Valeur,
  messages: unknown,
  updatedAt: number,
  expectedUpdatedAt: number | null = null,
): Promise<boolean> {
  const mj = JSON.stringify(withoutReasoning(messages));
  const r =
    expectedUpdatedAt === null
      ? await x.run(
          "INSERT INTO chats(id, user_id, title, messages_json, updated_at, archived) VALUES (?, ?, ?, ?, ?, 0) " +
            "ON CONFLICT(id) DO UPDATE SET title = excluded.title, messages_json= excluded.messages_json, " +
            "updated_at = excluded.updated_at WHERE chats.user_id = excluded.user_id",
          [chatId, uid, title, mj, updatedAt],
        )
      : await x.run(
          "UPDATE chats SET title=?, messages_json=?, updated_at=? WHERE id=? AND user_id=? AND updated_at=?",
          [title, mj, updatedAt, chatId, uid, expectedUpdatedAt],
        );
  if (r.changes !== 0) return true;
  if (await x.get("SELECT 1 FROM chats WHERE id=? AND user_id=?", [chatId, uid]))
    return expectedUpdatedAt === null;
  if (expectedUpdatedAt !== null && !(await x.get("SELECT 1 FROM chats WHERE id=?", [chatId]))) return false;
  throw new ChatIdCollisionError(chatId);
}

/** `_merge_meta_json` : lecture, `muter` en place et réécriture sous un même verrou d'écriture ; faux si le chat n'est pas à ce compte. */
export async function mergeMetaJson(
  base: Base,
  uid: number,
  chatId: string,
  muter: (meta: Dict) => void,
): Promise<boolean> {
  return base.ecriture(async (tx) => {
    const r = await tx.get<{ meta_json: unknown }>("SELECT meta_json FROM chats WHERE id=? AND user_id=?", [
      chatId,
      uid,
    ]);
    if (!r) return false;
    const meta = metaDe(r.meta_json);
    muter(meta);
    const u = await tx.run("UPDATE chats SET meta_json=? WHERE id=? AND user_id=?", [
      JSON.stringify(meta),
      chatId,
      uid,
    ]);
    return u.changes > 0;
  });
}

/** Non-blank names of a tool selection, each cut to 64 code points, `max` at most. */
function outilsPropres(tools: readonly unknown[], max: number): string[] {
  const names: string[] = [];
  for (const t of tools) if (typeof t === "string" && t.trim()) names.push(safeSlice(t, 0, 64));
  return names.slice(0, max);
}

/** `set_chat_tools` : catégories et exclusions d'outils du chat (192 au plus), sans toucher à `updated_at`. */
export async function setChatTools(
  base: Base,
  uid: number,
  chatId: string,
  tools: readonly unknown[],
): Promise<boolean> {
  const names = outilsPropres(tools, 192);
  return mergeMetaJson(base, uid, chatId, (meta) => {
    meta["tools"] = names;
  });
}

export async function setChatPlanMode(
  base: Base,
  uid: number,
  chatId: string,
  planMode: boolean,
): Promise<boolean> {
  return mergeMetaJson(base, uid, chatId, (meta) => {
    meta["plan_mode"] = planMode;
  });
}

/** Prune keys merged without duplicates in arrival order, the last `cap` kept; stored entries stay as they are. */
function fusionnerClesElaguees(meta: Dict, cles: readonly unknown[], cap: number): void {
  const stored = meta["ctx_pruned_keys"];
  let merged = Array.isArray(stored) ? [...stored] : [];
  const seen = new Set(merged);
  for (const k of cles) {
    if (typeof k === "string" && k && !seen.has(k)) {
      merged.push(k);
      seen.add(k);
    }
  }
  if (merged.length > cap) merged = merged.slice(-cap);
  meta["ctx_pruned_keys"] = merged;
}

export async function addChatPrunedKeys(
  base: Base,
  uid: number,
  chatId: string,
  cles: readonly unknown[],
  cap = 500,
): Promise<boolean> {
  if (cles.length === 0) return true;
  return mergeMetaJson(base, uid, chatId, (meta) => fusionnerClesElaguees(meta, cles, cap));
}

/** `clean_ctx_usage`: `{used, total, pct, model, ts}` of a context usage report (real occupancy, only `pct` bounded), `null` when it cannot be used; an absent, zero or non-finite instant becomes now. */
export function cleanCtxUsage(brut: unknown): Dict | null {
  if (!estDict(brut)) return null;
  const used = wholeNumber(brut["used"]);
  const total = wholeNumber(brut["total"]);
  if (used === null || total === null || used <= 0 || total <= 0) return null;
  const given = wholeNumber(brut["pct"]);
  const pct =
    given !== null && given >= 0 && given <= 100 ? given : Math.min(100, Math.round((used / total) * 100));
  const ts = finiteNumber(brut["ts"]);
  const model = brut["model"];
  return {
    used,
    total,
    pct,
    model: typeof model === "string" && model ? safeSlice(model, 0, 120) : "",
    ts: ts !== null && ts !== 0 ? ts : maintenant(),
  };
}

export async function clearChatCtxUsage(base: Base, uid: number, chatId: string): Promise<boolean> {
  return mergeMetaJson(base, uid, chatId, (meta) => {
    delete meta["ctx_usage"];
  });
}

interface FinTour {
  prunedKeys?: readonly unknown[] | null;
  tools?: readonly unknown[] | null;
  planModeOff?: boolean;
  cap?: number;
  ctxUsage?: unknown;
  userSuffixes?: Dict | null;
  suffixDropFromRank?: number | null;
  /** Absent: kept; `null`: removed. */
  memorySnapshot?: MemorySnapshot | null;
  headDate?: string | null;
}

/** Longueur enregistrée d'un suffixe LLM de question (au-delà, coupé : le tour doit envoyer la même borne). */
export const SUFFIXE_LLM_MAX = 24_000;
/** Above the questions a context holds between two compactions: one lost sooner would change the prompt already read. */
const SUFFIXES_MAX = 200;

/** Suffixes LLM des questions : rangs réécrits retirés, ajouts et retraits, les plus récents gardés. */
function fusionnerSuffixes(
  meta: Dict,
  ajouts: Dict | null | undefined,
  depuisRang: number | null | undefined,
): void {
  const actuels = meta["llm_user_suffixes"];
  const fusion = new Map<string, unknown>(estDict(actuels) ? Object.entries(actuels) : []);
  if (depuisRang !== null && depuisRang !== undefined) {
    for (const k of [...fusion.keys()]) {
      const rank = integerFromText(k.split(":", 1)[0] ?? "", { trim: false, sign: "none", unbounded: true });
      if (rank !== undefined && rank >= Math.trunc(depuisRang)) fusion.delete(k);
    }
  }
  if (ajouts) {
    for (const [k, v] of Object.entries(ajouts)) {
      if (!k) continue;
      fusion.delete(k);
      if (typeof v === "string" && v) fusion.set(safeSlice(k, 0, 64), safeSlice(v, 0, SUFFIXE_LLM_MAX));
    }
  }
  meta["llm_user_suffixes"] = Object.fromEntries([...fusion].slice(-SUFFIXES_MAX));
}

/** `finalize_turn_meta` : écritures de fin de tour en une transaction ; chaque volet absent reste intact. */
export async function finalizeTurnMeta(
  base: Base,
  uid: number,
  chatId: string,
  fin: FinTour = {},
): Promise<boolean> {
  const tools = fin.tools === undefined || fin.tools === null ? null : outilsPropres(fin.tools, 64);
  const usage = fin.ctxUsage === undefined || fin.ctxUsage === null ? null : cleanCtxUsage(fin.ctxUsage);
  const cap = fin.cap ?? 500;
  return mergeMetaJson(base, uid, chatId, (meta) => {
    if (fin.prunedKeys && fin.prunedKeys.length > 0) fusionnerClesElaguees(meta, fin.prunedKeys, cap);
    if (tools !== null) meta["tools"] = tools;
    if (fin.planModeOff) meta["plan_mode"] = false;
    if (usage !== null) meta["ctx_usage"] = usage;
    const ajouts = fin.userSuffixes && Object.keys(fin.userSuffixes).length > 0 ? fin.userSuffixes : null;
    if (ajouts || (fin.suffixDropFromRank !== null && fin.suffixDropFromRank !== undefined))
      fusionnerSuffixes(meta, ajouts, fin.suffixDropFromRank);
    if (fin.memorySnapshot === null) delete meta["memory_snapshot"];
    else if (fin.memorySnapshot !== undefined) meta["memory_snapshot"] = fin.memorySnapshot;
    if (fin.headDate) meta["head_date"] ??= fin.headDate;
  });
}

/** `set_chat_todos` : liste remplacée (50 au plus, champs bornés), sans toucher à `updated_at`. */
export async function setChatTodos(
  base: Base,
  uid: number,
  chatId: string,
  todos: readonly StoredTodo[],
): Promise<boolean> {
  const propres: StoredTodo[] = todos
    .slice(0, 50)
    .filter((t) => t.content.trim() !== "")
    .map((t) => ({
      content: safeSlice(t.content, 0, 300),
      status: safeSlice(t.status || "pending", 0, 16),
      priority: safeSlice(t.priority || "medium", 0, 8),
    }));
  return mergeMetaJson(base, uid, chatId, (meta) => {
    meta["todos"] = propres;
  });
}

/** `delete_chats_by_ids` : une transaction, `IN` par tranches de 500 ; rend le nombre de lignes supprimées. */
export async function deleteChatsByIds(base: Base, uid: number, chatIds: readonly string[]): Promise<number> {
  const ids = chatIds.filter((c) => c !== "");
  if (ids.length === 0) return 0;
  const total = await base.transaction(async (tx) => {
    let n = 0;
    for (let i = 0; i < ids.length; i += 500) {
      const tranche = ids.slice(i, i + 500);
      const r = await tx.run(
        `DELETE FROM chats WHERE user_id=? AND id IN (${tranche.map(() => "?").join(",")})`,
        [uid, ...tranche],
      );
      n += r.changes;
    }
    return n;
  });
  await apresSuppression(base, uid, ids);
  return total;
}

export async function deleteAllChats(base: Base, uid: number, archived = 0): Promise<number> {
  const [ids, n] = await base.transaction(async (tx) => {
    const lignes = await tx.all<{ id: string }>("SELECT id FROM chats WHERE user_id=? AND archived=?", [
      uid,
      archived,
    ]);
    const r = await tx.run("DELETE FROM chats WHERE user_id=? AND archived=?", [uid, archived]);
    return [lignes.map((l) => l.id), r.changes] as const;
  });
  await apresSuppression(base, uid, ids);
  return n;
}

/** Active chats beyond the cap, newest first; a chat of a project is never counted. */
async function chatsBeyondCap(x: Executeur, uid: number): Promise<string[]> {
  const rows = await x.all<{ id: string }>(
    "SELECT id FROM chats WHERE user_id=? AND archived=0 AND project_id IS NULL ORDER BY updated_at DESC",
    [uid],
  );
  return rows.slice(maxRecentChats()).map((r) => r.id);
}

/** Archives the active chats beyond the cap (chats that left a project must not be deleted by it); returns their number. */
export async function archiveChatsBeyondCap(tx: Executeur, uid: number): Promise<number> {
  const ids = await chatsBeyondCap(tx, uid);
  for (const id of ids) await archiveChat(tx, uid, id);
  return ids.length;
}

/** DELETES the active chats beyond the cap. */
export async function enforceRecentChatsCap(base: Base, uid: number): Promise<void> {
  const aSupprimer = await base.transaction(async (tx) => {
    const ids = await chatsBeyondCap(tx, uid);
    if (ids.length === 0) return [];
    const epargnees = crochets.epargnees ? await crochets.epargnees(tx, uid) : null;
    const surplus = ids.filter((id) => !epargnees?.has(id));
    if (surplus.length === 0) return [];
    await tx.run(
      `DELETE FROM chats WHERE user_id=? AND archived=0 AND id IN (${surplus.map(() => "?").join(",")})`,
      [uid, ...surplus],
    );
    return surplus;
  });
  await apresSuppression(base, uid, aSupprimer);
}

/** A chat title as stored: trimmed, 60 characters at most. */
export function storedTitle(title: string): string {
  return safeSlice(title.trim(), 0, 60);
}

export async function renameChat(x: Executeur, uid: number, chatId: string, title: string): Promise<boolean> {
  const titre = storedTitle(title);
  if (!titre) return false;
  const r = await x.run("UPDATE chats SET title=?, updated_at=? WHERE id=? AND user_id=?", [
    titre,
    maintenant(),
    chatId,
    uid,
  ]);
  return r.changes > 0;
}

/** Title set only over an empty one or the turn's `provisional` one (a rename wins), `updated_at` left alone. */
export async function setTitleIfDefault(
  x: Executeur,
  uid: number,
  chatId: string,
  title: string,
  provisional = "",
): Promise<boolean> {
  const stored = storedTitle(title);
  if (!stored) return false;
  const r = await x.run("UPDATE chats SET title=? WHERE id=? AND user_id=? AND (title='' OR title=?)", [
    stored,
    chatId,
    uid,
    storedTitle(provisional),
  ]);
  return r.changes > 0;
}

export async function deleteChat(base: Base, uid: number, chatId: string): Promise<boolean> {
  const r = await base.run("DELETE FROM chats WHERE id=? AND user_id=?", [chatId, uid]);
  if (r.changes > 0) await apresSuppression(base, uid, [chatId]);
  return r.changes > 0;
}

export async function archiveChat(x: Executeur, uid: number, chatId: string): Promise<boolean> {
  const r = await x.run("UPDATE chats SET archived=1, archived_at=? WHERE id=? AND user_id=?", [
    maintenant(),
    chatId,
    uid,
  ]);
  return r.changes > 0;
}

export async function unarchiveChat(x: Executeur, uid: number, chatId: string): Promise<boolean> {
  const r = await x.run("UPDATE chats SET archived=0 WHERE id=? AND user_id=?", [chatId, uid]);
  return r.changes > 0;
}

/** `search_chats` : titre seul (indexé), ou titre et contenu si `deep` et au moins 3 caractères ; plafond max(50, liste). */
export async function searchChats(
  x: Executeur,
  uid: number,
  query: string,
  archived = 0,
  deep = false,
): Promise<ChatSummaryRow[]> {
  const q = (query || "").trim();
  if (!q) return [];
  const cap = Math.max(50, maxRecentChats());
  const motif = `%${q}%`;
  const lignes =
    deep && q.length >= 3
      ? await x.all(
          `SELECT ${SUMMARY_COLUMNS} FROM chats ` +
            `WHERE user_id=? AND archived=? AND (${ciLike("title", x.dialecte)} OR ${ciLike("messages_json", x.dialecte)}) ` +
            "ORDER BY updated_at DESC LIMIT ?",
          [uid, archived, motif, motif, cap],
        )
      : await x.all(
          `SELECT ${SUMMARY_COLUMNS} FROM chats ` +
            `WHERE user_id=? AND archived=? AND ${ciLike("title", x.dialecte)} ORDER BY updated_at DESC LIMIT ?`,
          [uid, archived, motif, cap],
        );
  return lignes.map(parseChatSummaryRow);
}
