// SPDX-License-Identifier: MIT
/** apps/core/src/tools/builtin/task/fiche-agent.ts — fiche d'un agent du compte (`custom_agents`) : bornes, nom libre, description, budget, catégories et serveurs MCP normalisés. */
import { integerFromText, warnThrottled, safeSlice } from "@elpis/common";

import { tokenHex } from "../../../loop/ports";
import { manifesteMcp } from "../../ports";

export const AGENT_NAME_RE = /^[a-z0-9](?:[a-z0-9_-]{0,30}[a-z0-9])?$/u;
export const RESERVED_AGENT_NAMES: ReadonlySet<string> = new Set(["task"]);
export const CUSTOM_AGENTS_MAX = 30;
const CUSTOM_DESC_MAX = 200;
export const CUSTOM_ITERS_MAX = 200;
export const CUSTOM_PROMPT_MAX = 16000;
export const CUSTOM_CATS_MAX = 12;
export const CUSTOM_MCP_MAX = 8;
export const CAT_SLUG_RE = /^[a-z0-9_-]{1,32}$/u;
export const CUSTOM_DEFAULT_CATEGORIES: readonly string[] = ["fs", "shell", "git"];

/** Socle d'un agent qui n'en demande aucune : `default_on` du manifeste, sinon fs/shell/git. */
export function customDefaultCategories(): string[] {
  let actives: string[];
  try {
    actives = [...manifesteMcp().defaultOnCategories()];
  } catch {
    actives = [];
  }
  return actives.length ? [...new Set(actives)].sort() : [...CUSTOM_DEFAULT_CATEGORIES];
}

/** Nom d'agent ou slug normalisé (blancs retirés, minuscules) ; ce qui n'est pas du texte vaut "". */
export const nomDe = (v: unknown): string => (typeof v === "string" ? v.trim().toLowerCase() : "");

/** Description sur UNE ligne (blancs repliés), bornée ; ce qui n'est pas du texte vaut "". */
export function normDesc(raw: unknown): string {
  const words = typeof raw === "string" ? raw.split(/\p{White_Space}+/u).filter((m) => m !== "") : [];
  return safeSlice(words.join(" "), 0, CUSTOM_DESC_MAX);
}

/** Nom libre dérivé d'un nom devenu réservé. */
export function freeAgentName(base: string, taken: ReadonlySet<string>): string {
  const sansBords = (s: string): string => s.replace(/[-_]+$/u, "");
  const stem = sansBords(safeSlice(base || "agent", 0, 24)) || "agent";
  for (const cand of [`${stem}-custom`, ...Array.from({ length: 18 }, (_, i) => `${stem}-custom${i + 2}`)])
    if (!taken.has(cand) && !RESERVED_AGENT_NAMES.has(cand)) return cand;
  return `${sansBords(safeSlice(stem, 0, 20)) || "agent"}-${tokenHex(3)}`;
}

/** Iteration budget of an agent being saved, bounded to 1..200: a number truncated or integer text; `null` = follow the default for anything else (NaN included); an infinity throws a RangeError. */
export function normMaxItersStrict(raw: unknown): number | null {
  let v: number | undefined;
  if (typeof raw === "number") {
    if (raw === Infinity || raw === -Infinity) throw new RangeError("max_iters is not a finite number");
    v = Number.isNaN(raw) ? undefined : Math.trunc(raw);
  } else if (typeof raw === "string") v = integerFromText(raw, { unbounded: true });
  return v === undefined || v <= 0 ? null : Math.min(v, CUSTOM_ITERS_MAX);
}

/** Iteration budget read from a stored agent: as `normMaxItersStrict`, and an infinity gives the default with one trace. */
export function normMaxIters(raw: unknown): number | null {
  try {
    return normMaxItersStrict(raw);
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
    warnThrottled("[task_tool] max_iters ignored: not a finite number", e);
    return null;
  }
}

/** Catégories d'outils lues en fermant (slugs valides, sans doublon). */
export function catsOf(raw: unknown): string[] {
  const cats: string[] = [];
  for (const c of Array.isArray(raw) ? raw : []) {
    const slug = nomDe(c);
    if (CAT_SLUG_RE.test(slug) && !cats.includes(slug)) cats.push(slug);
  }
  return cats;
}

/** An item of `mcp_server_ids`: the id (trimmed text of 1 to 64 characters, or a whole number as its digits: a server row may hold its id as a number), `null` for an item that names no server (blank or longer text, `null`), `undefined` for an item of another form, which does not read. */
export function serverIdOf(v: unknown): string | null | undefined {
  if (v === null) return null;
  if (typeof v === "number") return Number.isSafeInteger(v) ? String(v) : undefined;
  if (typeof v !== "string") return undefined;
  const id = v.trim();
  return id !== "" && id.length <= 64 ? id : null;
}

/** MCP servers of a stored agent read item by item (no duplicate), and whether an item did not read: it is skipped, with one warning naming the agent and never the value. */
export function mcpIdsOf(raw: unknown, agent: string): { ids: string[]; unread: boolean } {
  const ids: string[] = [];
  let unread = 0;
  for (const s of Array.isArray(raw) ? raw.slice(0, CUSTOM_MCP_MAX) : []) {
    const sid = serverIdOf(s);
    if (sid === undefined) unread += 1;
    else if (sid !== null && !ids.includes(sid)) ids.push(sid);
  }
  if (unread > 0)
    warnThrottled(
      "[task_tool] custom agent MCP server ids skipped",
      new Error(`agent '${agent}': ${unread} item(s) of mcp_server_ids do not read`),
    );
  return { ids, unread: unread > 0 };
}
