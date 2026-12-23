// SPDX-License-Identifier: MIT
/** apps/core/src/memory/sessions.ts — index plein texte de l'historique des sessions : écriture, recherche (messages entiers, extraits, lecture par référence) en FTS5 et PostgreSQL (shared_infra/memory/store.py). */
import { caseFold, readEach, readOne, warnThrottled, safeSlice } from "@elpis/common";
import { ciLike } from "@elpis/db";
import type { Base, Dialecte, Executeur, Valeur } from "@elpis/db";

import { journal } from "../journal";
import type { MessageIndexe } from "./ports";
import type { PassageRow } from "./session-rows-schema";
import {
  chatTitleRowSchema,
  passageRowSchema,
  snippetRowSchema,
  titleOnlySchema,
} from "./session-rows-schema";

/** Message to index: missing or empty fields are replaced by defaults (`app` falls back to "chat", etc.). */
export type MessageAIndexer = Partial<Omit<MessageIndexe, "user_id" | "ts">> & {
  user_id: number | null;
  ts?: number | null;
};

const INSERT_MESSAGE =
  "INSERT INTO session_messages(user_id, app, session_id, scope_key, role, content, ts) VALUES(?,?,?,?,?,?,?)";

/** Insert parameters of a message; `null` when its content is empty or its account unknown. */
function insertParams(m: MessageAIndexer, now: number): Valeur[] | null {
  const content = (m.content || "").trim();
  if (!content || m.user_id === null) return null;
  return [
    Math.trunc(m.user_id),
    m.app || "chat",
    m.session_id || "",
    m.scope_key || "",
    m.role || "user",
    content,
    m.ts ?? now,
  ];
}

/** Indexe un message de session ; best-effort : 0 si le contenu est vide, le compte inconnu ou l'écriture en échec. */
export async function sessionIndexMessage(x: Executeur, m: MessageAIndexer): Promise<number> {
  const params = insertParams(m, Date.now() / 1000);
  if (params === null) return 0;
  try {
    return await x.insertId(INSERT_MESSAGE, params);
  } catch (e) {
    journal("memory").debug(`[memory_store] index failed: ${e instanceof Error ? e.message : String(e)}`);
    return 0;
  }
}

/** `session_index_messages`: a batch in one transaction (rows with no content or no account skipped); best-effort: 0 when the write fails. */
export async function sessionIndexMessages(
  x: Base,
  lignes: readonly MessageAIndexer[],
  maintenant: () => number = () => Date.now() / 1000,
): Promise<number> {
  const t = maintenant();
  const params: Valeur[][] = [];
  for (const l of lignes) {
    const p = insertParams(l, t);
    if (p !== null) params.push(p);
  }
  if (!params.length) return 0;
  try {
    return await x.transaction(async (tx) => {
      for (const p of params) await tx.run(INSERT_MESSAGE, p);
      return params.length;
    });
  } catch (e) {
    journal("memory").debug(
      `[memory_store] bulk index failed: ${e instanceof Error ? e.message : String(e)}`,
    );
    return 0;
  }
}

const SNIPPET_TOKENS = 32;
const EXCERPT_CHARS = 220;
export const SEARCH_ROLES: readonly string[] = ["user", "assistant", "tool", "tool_call"];
export const MESSAGE_MAX_CHARS = 6000;

/** Ponctuation ramenée à des espaces avant l'analyse, côté index (`pgFtsDocument`) et côté requête (`FTS_PUNCT` de _schema.py). */
export const PONCTUATION_FTS = "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~«»‘’“”…–—·•";
const PONCTUATION: ReadonlySet<string> = new Set(Array.from(PONCTUATION_FTS));

/** Résultat de `session_search_snippets` : extrait autour des mots trouvés et titre du chat (`""` hors chat). */
export interface ExtraitSession {
  ref: number;
  app: string;
  session_id: string;
  role: string;
  ts: number;
  snippet: string;
  title: string;
}

/** Résultat de `session_message_by_ref` : le passage entier, plafonné à `MESSAGE_MAX_CHARS`. */
export interface MessageSession {
  ref: number;
  app: string;
  session_id: string;
  role: string;
  ts: number;
  content: string;
  truncated: boolean;
  title: string;
}

/** `_fts_terms` : phrases entre guillemets reliées par OR (FTS5, guillemets doublés) ou « or » (PostgreSQL, ponctuation de l'index retirée) ; aucun mot de la requête n'est un opérateur. */
export function ftsTerms(rawTokens: readonly string[], dialecte: Dialecte): string {
  if (dialecte === "postgres") {
    const phrases = rawTokens.map((t) =>
      queryWords(
        Array.from(t)
          .map((c) => (PONCTUATION.has(c) ? " " : c))
          .join(""),
      ).join(" "),
    );
    return phrases
      .filter((p) => p)
      .map((p) => `"${p}"`)
      .join(" or ");
  }
  return rawTokens.map((t) => `"${t.replaceAll('"', '""')}"`).join(" OR ");
}

/** Search limited to the chats of a project, `except` one of them. */
interface ProjectSearch {
  readonly projectId?: number | null;
  readonly except?: string;
}

/** Restricts messages (`sm`) to the chats of a project and their subagents (`<chat>#task-…`), as filed now. */
function inProject({ projectId, except }: ProjectSearch): [string, Valeur[]] {
  if (projectId === null || projectId === undefined) return ["", []];
  return [
    " AND EXISTS (SELECT 1 FROM chats c WHERE c.user_id = sm.user_id AND c.project_id = ? " +
      "AND (c.id = sm.session_id OR c.id || '#task-' = substr(sm.session_id, 1, length(c.id) + 6))) " +
      "AND sm.session_id <> ?",
    [projectId, except ?? ""],
  ];
}

/** `_fts_snippet_sql` : extraits (`snippet()` en FTS5, `ts_headline` en PostgreSQL), mots trouvés entre « ». */
export function ftsSnippetSql(
  rawTokens: readonly string[],
  userId: number,
  roles: readonly string[],
  lim: number,
  dialecte: Dialecte,
  within: ProjectSearch = {},
): [string, Valeur[]] {
  const q = ftsTerms(rawTokens, dialecte);
  const ph = roles.map(() => "?").join(",");
  const [only, project] = inProject(within);
  if (dialecte === "postgres") {
    const opts =
      `StartSel=«, StopSel=», MaxWords=${SNIPPET_TOKENS}, MinWords=12, ` +
      'MaxFragments=1, FragmentDelimiter=" … "';
    return [
      "SELECT sm.id, sm.app, sm.session_id, sm.role, sm.ts, " +
        "ts_headline('elpis_simple', sm.content, websearch_to_tsquery('elpis_simple', ?), " +
        `'${opts}') AS snip ` +
        "FROM session_messages sm " +
        "WHERE sm.content_tsv @@ websearch_to_tsquery('elpis_simple', ?) " +
        `AND sm.user_id = ? AND sm.role IN (${ph})${only} ` +
        "ORDER BY ts_rank_cd(sm.content_tsv, websearch_to_tsquery('elpis_simple', ?)) DESC " +
        "LIMIT ?",
      [q, q, userId, ...roles, ...project, q, lim],
    ];
  }
  return [
    "SELECT sm.id, sm.app, sm.session_id, sm.role, sm.ts, " +
      `snippet(session_messages_fts, 0, '«', '»', ' … ', ${SNIPPET_TOKENS}) AS snip ` +
      "FROM session_messages_fts " +
      "JOIN session_messages sm ON sm.id = session_messages_fts.rowid " +
      `WHERE session_messages_fts MATCH ? AND sm.user_id = ? AND sm.role IN (${ph})${only} ` +
      "ORDER BY bm25(session_messages_fts) LIMIT ?",
    [q, userId, ...roles, ...project, lim],
  ];
}

/** The words of a text: runs of Unicode white space separate them, no empty word. */
export function queryWords(text: string): string[] {
  return text.split(/\p{White_Space}+/u).filter((w) => w !== "");
}

/** The text with each run of white space replaced by one space, ends trimmed. */
function replier(texte: string): string {
  return queryWords(texte).join(" ");
}

/** Manual excerpt: fallback without full text, ~220 characters around the first occurrence (positions of the folded form applied to the text). */
export function manualExcerpt(content: string, tokens: readonly string[]): string {
  const text = replier(content);
  const low = caseFold(text);
  let pos = -1;
  for (const t of tokens) {
    pos = low.indexOf(caseFold(t));
    if (pos >= 0) break;
  }
  if (pos < 0) pos = 0;
  const start = Math.max(0, pos - Math.floor(EXCERPT_CHARS / 2));
  const end = Math.min(text.length, start + EXCERPT_CHARS);
  const out = safeSlice(text, start, end).trim();
  return (start > 0 ? "… " : "") + out + (end < text.length ? " …" : "");
}

/** Titres des chats de ce compte parmi `ids` ; `{}` si la table manque ou la requête échoue. */
async function titresDesChats(
  x: Executeur,
  userId: number,
  ids: readonly string[],
): Promise<Map<string, string>> {
  try {
    const rows = await x.all(
      `SELECT id, title FROM chats WHERE user_id = ? AND id IN (${ids.map(() => "?").join(",")})`,
      [userId, ...ids],
    );
    return new Map(readEach(chatTitleRowSchema, rows, "[memory] chat title row").map((r) => [r.id, r.title]));
  } catch (e) {
    warnThrottled("[memory] chat titles lookup", e);
    return new Map();
  }
}

/** `session_search_snippets` : extraits (et référence `ref` pour lire le passage entier) des messages de ce compte, avec le titre du chat ; `[]` si la requête est vide ou tout échoue. */
export async function sessionSearchSnippets(
  x: Executeur,
  userId: number | null | undefined,
  query: string,
  limit = 5,
  roles: readonly string[] | null = SEARCH_ROLES,
  within: ProjectSearch = {},
): Promise<ExtraitSession[]> {
  if (!query || !query.trim() || userId === null || userId === undefined) return [];
  const lim = Math.max(1, Math.min(50, limit));
  const brut = queryWords(query);
  if (!brut.length) return [];
  const rolesRetenus = roles && roles.length ? roles : SEARCH_ROLES;
  const uid = userId;
  const [only, project] = inProject(within);
  const out: Omit<ExtraitSession, "title">[] = [];
  const ligne = (
    r: { id: number; app: string; session_id: string; role: string; ts: number },
    snippet: string,
  ): Omit<ExtraitSession, "title"> => ({
    ref: r.id,
    app: r.app,
    session_id: r.session_id,
    role: r.role,
    ts: r.ts,
    snippet,
  });
  try {
    const [sql, params] = ftsSnippetSql(brut, uid, rolesRetenus, lim, x.dialecte, within);
    for (const r of readEach(snippetRowSchema, await x.all(sql, params), "[memory] snippet row"))
      out.push(ligne(r, replier(r.snip)));
  } catch (e) {
    warnThrottled("[memory] full-text snippet search", e);
    try {
      const rows = await x.all(
        "SELECT id, app, session_id, role, content, ts FROM session_messages sm " +
          `WHERE user_id = ? AND ${ciLike("content", x.dialecte)} AND role IN (${rolesRetenus.map(() => "?").join(",")})${only} ` +
          "ORDER BY ts DESC LIMIT ?",
        [uid, `%${query.trim()}%`, ...rolesRetenus, ...project, lim],
      );
      out.length = 0;
      for (const r of readEach(passageRowSchema, rows, "[memory] snippet row"))
        out.push(ligne(r, manualExcerpt(r.content, brut)));
    } catch (e2) {
      warnThrottled("[memory] snippet search", e2);
      return [];
    }
  }
  const ids = [...new Set(out.filter((o) => o.app === "chat").map((o) => o.session_id))];
  const titres = ids.length ? await titresDesChats(x, uid, ids) : new Map<string, string>();
  return out.map((o) => ({ ...o, title: o.app === "chat" ? (titres.get(o.session_id) ?? "") : "" }));
}

/** `session_message_by_ref` : texte entier (plafonné) d'un passage de CE compte ; `null` pour une référence invalide, inconnue ou d'un autre compte. */
export async function sessionMessageByRef(
  x: Executeur,
  userId: number | null | undefined,
  ref: number,
  projectId?: number | null,
): Promise<MessageSession | null> {
  if (userId === null || userId === undefined || ref <= 0) return null;
  const uid = userId;
  const [only, project] = inProject({ projectId });
  let r: PassageRow | null;
  try {
    const row = await x.get(
      `SELECT id, app, session_id, role, content, ts FROM session_messages sm WHERE id = ? AND user_id = ?${only}`,
      [ref, uid, ...project],
    );
    r = row === undefined ? null : readOne(passageRowSchema, row, "[memory] session message row");
  } catch (e) {
    warnThrottled("[memory] session message read", e);
    return null;
  }
  if (!r) return null;
  let title = "";
  if (r.app === "chat") {
    try {
      const row = await x.get("SELECT title FROM chats WHERE user_id = ? AND id = ?", [uid, r.session_id]);
      title =
        (row === undefined ? null : readOne(titleOnlySchema, row, "[memory] chat title row"))?.title ?? "";
    } catch {
      title = "";
    }
  }
  return {
    ref: r.id,
    app: r.app,
    session_id: r.session_id,
    role: r.role,
    ts: r.ts,
    content: safeSlice(r.content, 0, MESSAGE_MAX_CHARS),
    truncated: r.content.length > MESSAGE_MAX_CHARS,
    title,
  };
}
