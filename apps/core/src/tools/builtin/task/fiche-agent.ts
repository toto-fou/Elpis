// SPDX-License-Identifier: MIT
/** apps/core/src/tools/builtin/task/fiche-agent.ts — fiche d'un agent du compte (`custom_agents`) : bornes, nom libre, description, budget, catégories et serveurs MCP normalisés. */
import { ErreurPython, intPy, warnThrottled, splitPy, texteOu, safeSlice } from "@elpis/common";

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

/** Nom d'agent ou slug normalisé (blancs retirés, minuscules). */
export const nomDe = (v: unknown): string => texteOu(v, "").trim().toLowerCase();

/** Description sur UNE ligne (blancs repliés), bornée. */
export function normDesc(raw: unknown): string {
  return safeSlice(splitPy(texteOu(raw, "")).join(" "), 0, CUSTOM_DESC_MAX);
}

/** Nom libre dérivé d'un nom devenu réservé. */
export function freeAgentName(base: string, taken: ReadonlySet<string>): string {
  const sansBords = (s: string): string => s.replace(/[-_]+$/u, "");
  const stem = sansBords(safeSlice(base || "agent", 0, 24)) || "agent";
  for (const cand of [`${stem}-custom`, ...Array.from({ length: 18 }, (_, i) => `${stem}-custom${i + 2}`)])
    if (!taken.has(cand) && !RESERVED_AGENT_NAMES.has(cand)) return cand;
  return `${sansBords(safeSlice(stem, 0, 20)) || "agent"}-${tokenHex(3)}`;
}

/** Iteration budget of an agent being saved, bounded to 1..200; `null` = follow the default, for text or a number that is not a usable integer; an infinity raises the overflow error. */
export function normMaxItersStrict(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  let v: number;
  try {
    v = intPy(raw);
  } catch (e) {
    if (e instanceof ErreurPython && e.type !== "OverflowError") return null;
    throw e;
  }
  return v <= 0 ? null : Math.min(v, CUSTOM_ITERS_MAX);
}

/** Iteration budget read from a stored agent: as `normMaxItersStrict`, and an infinity gives the default with one trace. */
export function normMaxIters(raw: unknown): number | null {
  try {
    return normMaxItersStrict(raw);
  } catch (e) {
    if (!(e instanceof ErreurPython)) throw e;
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

/** Serveurs MCP lus en fermant (ids non vides, bornés, sans doublon). */
export function mcpIdsOf(raw: unknown): string[] {
  const ids: string[] = [];
  for (const s of Array.isArray(raw) ? raw.slice(0, CUSTOM_MCP_MAX) : []) {
    const sid = texteOu(s, "").trim();
    if (sid && sid.length <= 64 && !ids.includes(sid)) ids.push(sid);
  }
  return ids;
}
