// SPDX-License-Identifier: MIT
/** apps/core/src/executions/chronologie.ts — chronologie d'une exécution (tours LLM, appels d'outils, exécutions filles) et export aux secrets masqués (port de shared_infra/observability/runs_timeline.py). */
import {
  bestEffort,
  estDict,
  parseJsonLongInts,
  readEach,
  readOne,
  safeSlice,
  stringifyExactInts,
} from "@elpis/common";
import type { Dict } from "@elpis/common";
import type { Executeur } from "@elpis/db";

import { getChat } from "../chat/stockage";
import { getRun, numberColumns } from "./registre";
import {
  historyEntrySchema,
  readToolCalls,
  runViewSchema,
  toolTimesSchema,
  usageTimesSchema,
} from "./run-schema";
import type { RunView } from "./run-schema";

const PROFONDEUR_MAX = 4;
const ENFANTS_MAX = 200;
const EVENEMENTS_MAX = 2000;
const ARGUMENT_MAX = 240;
const RESULTAT_MAX = 600;
const CLES_PRINCIPALES = [
  "command",
  "cmd",
  "path",
  "file_path",
  "paths",
  "query",
  "url",
  "pattern",
  "action",
  "name",
  "repo",
  "target",
] as const;

/** The columns of a run row the code reads; `null` (traced) when the row does not read. */
function viewOf(run: Dict): RunView | null {
  return readOne(runViewSchema, run, "[executions] run row");
}

/** The run exists and belongs to the account (or the caller is an admin): the identifier alone never suffices. */
export function runAccessible(run: Dict | null, userId: number, isAdmin = false): boolean {
  if (run === null) return false;
  if (isAdmin) return true;
  const view = viewOf(run);
  return view !== null && view.user_id !== null && view.user_id === userId;
}

/** `_enfants` : exécutions filles, récursives jusqu'à `PROFONDEUR_MAX`. */
export async function enfants(x: Executeur, runId: string, profondeur = 0): Promise<Dict[]> {
  if (profondeur >= PROFONDEUR_MAX) return [];
  const ids = await x.all<{ id: string }>(
    "SELECT id FROM runs WHERE parent_id = ? ORDER BY started_at LIMIT ?",
    [runId, ENFANTS_MAX],
  );
  const rendu: Dict[] = [];
  for (const r of ids) {
    const d = await getRun(x, r.id);
    if (d !== null) {
      d["children"] = await enfants(x, r.id, profondeur + 1);
      rendu.push(d);
    }
  }
  return rendu;
}

/** `_argument_principal` : l'argument qui résume l'appel (commande, chemin, requête…), tronqué ; un entier au-delà de 2^53 garde ses chiffres. */
export function argumentPrincipal(argumentsBruts: unknown): string {
  if (argumentsBruts === null || argumentsBruts === undefined) return "";
  const args = bestEffort(
    "[executions] parse tool arguments",
    () => (typeof argumentsBruts === "string" ? parseJsonLongInts(argumentsBruts) : argumentsBruts),
    (e) => e instanceof SyntaxError || e instanceof RangeError,
  );
  if (args === undefined) return safeSlice(String(argumentsBruts), 0, ARGUMENT_MAX);
  if (!estDict(args)) {
    if (args === null) return "";
    return safeSlice(typeof args === "string" ? args : stringifyExactInts(args), 0, ARGUMENT_MAX);
  }
  for (const cle of CLES_PRINCIPALES) {
    const v = args[cle];
    if (v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0)) continue;
    return safeSlice(`${cle}: ` + (typeof v === "string" ? v : stringifyExactInts(v)), 0, ARGUMENT_MAX);
  }
  return safeSlice(stringifyExactInts(args), 0, ARGUMENT_MAX);
}

/** `_appels_du_message`: `{call_id: {name, argument, result}}` from the `tool_history` of the message that carries `runId`; an entry that does not read is skipped. */
async function appelsDuMessage(
  x: Executeur,
  userId: number,
  chatId: string,
  runId: string,
): Promise<Map<string, Dict>> {
  const rendu = new Map<string, Dict>();
  if (!chatId) return rendu;
  const lu = await bestEffort("[executions] read chat for timeline", () => getChat(x, userId, chatId));
  if (lu === undefined) return rendu;
  const chat: Dict = lu ?? {};
  const entree = (id: string): Dict => {
    let d = rendu.get(id);
    if (d === undefined) rendu.set(id, (d = {}));
    return d;
  };
  for (const m of Array.isArray(chat["messages"]) ? chat["messages"] : []) {
    if (!estDict(m)) continue;
    const runIds = m["run_ids"];
    if (!(Array.isArray(runIds) ? runIds : []).includes(runId)) continue;
    const history: unknown[] = Array.isArray(m["tool_history"]) ? m["tool_history"] : [];
    for (const h of readEach(historyEntrySchema, history, "[executions] timeline history entry")) {
      if (h.role === "assistant") {
        for (const tc of readToolCalls(h.tool_calls ?? [])) {
          if (!tc.id) continue;
          Object.assign(entree(tc.id), {
            name: tc.function?.name || "",
            argument: argumentPrincipal(tc.function?.arguments),
          });
        }
      } else if (h.role === "tool" && h.tool_call_id) {
        const texte = typeof h.content === "string" ? h.content : JSON.stringify(h.content);
        entree(h.tool_call_id)["result"] = safeSlice(texte || "", 0, RESULTAT_MAX);
      }
    }
  }
  return rendu;
}

/** `timeline`: events sorted by instant (LLM turns, tool calls, children), then the child runs; a row that does not read is skipped. */
export async function timeline(x: Executeur, run: Dict): Promise<Dict> {
  const view = viewOf(run);
  if (view === null) throw new Error("run row unreadable");
  const rid = view.id;
  const evenements: { at: number; event: Dict }[] = [];
  const llmSql =
    "SELECT ts, source, model, connector, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens, thinking_tokens, tool_tokens, duration_ms, iterations, status, error_kind FROM usage_events WHERE run_id = ? ORDER BY ts LIMIT ?";
  for (const u of (await x.all(llmSql, [rid, EVENEMENTS_MAX])).map(numberColumns)) {
    const t = readOne(usageTimesSchema, u, "[executions] usage row");
    if (t === null) continue;
    const debut = t.ts - Math.trunc(t.duration_ms) / 1000.0;
    evenements.push({
      at: debut,
      event: { type: "llm", at: debut, ...u },
    });
  }
  const appels =
    view.user_id === null
      ? new Map<string, Dict>()
      : await appelsDuMessage(x, view.user_id, view.chat_id ?? "", rid);
  const toolSql =
    "SELECT call_id, started_at, ts, tool_name, category, status, duration_ms, exit_code, args_bytes, result_bytes, error_short FROM tool_call_metrics WHERE run_id = ? ORDER BY ts LIMIT ?";
  for (const r of (await x.all(toolSql, [rid, EVENEMENTS_MAX])).map(numberColumns)) {
    const t = readOne(toolTimesSchema, r, "[executions] tool call row");
    if (t === null) continue;
    const debut = t.started_at || t.ts - Math.trunc(t.duration_ms) / 1000.0;
    const detail = appels.get(t.call_id || "") ?? {};
    evenements.push({
      at: debut,
      event: {
        type: "tool",
        at: debut,
        ...r,
        argument: detail["argument"] ?? "",
        result: detail["result"] ?? "",
      },
    });
  }
  const filles = await enfants(x, rid);
  for (const e of filles) {
    const child = viewOf(e);
    if (child === null) continue;
    const debut = child.started_at;
    const fin = child.ended_at || debut;
    evenements.push({
      at: debut,
      event: {
        type: "child",
        at: debut,
        run_id: child.id,
        kind: child.kind,
        status: child.status,
        duration_ms: Math.trunc((fin - debut) * 1000),
      },
    });
  }
  evenements.sort((a, b) => a.at - b.at);
  return { run, events: evenements.map((e) => e.event), children: filles };
}

// ── Export : secrets masqués ────────────────────────────────────────────────
/** Gap around the `:` or `=` of a sensitive pair: white space or a separator U+001C–U+001F, so a pair split by one is still masked. */
const GAP = "[\\p{White_Space}\\x1c-\\x1f]";
const DEBUT_MOT = "(?<![\\p{L}\\p{N}_])";
/** `[a-z0-9_]` under the `i` flag: capitals, the Kelvin sign and the long s included, plus the dotted and dotless i. */
const ALNUM_I = "[a-zA-Z0-9_\\u212a\\u017f\\u0130\\u0131]";
/** The letter i of a key word: the dotted capital I and the dotless i are spellings of it. */
const I = "[i\\u0130\\u0131]";
const SECRETS = [
  new RegExp(
    `${DEBUT_MOT}(proxy-author${I}zat${I}on|author${I}zat${I}on)${GAP}*[:=]${GAP}*(bearer|bas${I}c|token)?${GAP}*[^\\p{White_Space}"',;]+`,
    "giu",
  ),
  new RegExp(
    `${DEBUT_MOT}(${ALNUM_I}*(?:token|secret|password|passwd|ap${I}[_-]?key|access[_-]?key)${ALNUM_I}*)` +
      `(\\\\?["']?${GAP}*[:=]${GAP}*)` +
      `(\\\\?"(?:[^"\\\\]|\\\\(?!"))*\\\\?"|'[^']*'|[^\\p{White_Space}"',;&\\\\]+)`,
    "giu",
  ),
  new RegExp(
    `${DEBUT_MOT}(?:pcr|ept|evt|ghp|gho|ghs|glpat|xox[abp]|sk|sk-ant)[-_][A-Za-z0-9_\\-]{12,}`,
    "gu",
  ),
  new RegExp(`(http[s\\u017f]?://)[^/\\p{White_Space}:@]+:[^/\\p{White_Space}@]+@`, "giu"),
  /-----BEGIN [A-Z ]*PRIVATE KEY-----(?:[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----|[\s\S]*$)/gu,
] as const;

/** `masquer` : en-têtes d'authentification, `clé=valeur` sensibles, jetons connus, identifiants d'URL et clés privées remplacés. */
export function masquer(texte: string): string {
  let t = texte;
  t = t.replace(SECRETS[0], (_m, g1: string) => `${g1}: ***`);
  t = t.replace(SECRETS[1], (_m, g1: string, g2: string) => `${g1}${g2}***`);
  t = t.replace(SECRETS[2], "***");
  t = t.replace(SECRETS[3], (_m, g1: string) => `${g1}***@`);
  t = t.replace(SECRETS[4], "-----PRIVATE KEY (masquée)-----");
  return t;
}

function masquerObjet(v: unknown): unknown {
  if (typeof v === "string") return masquer(v);
  if (Array.isArray(v)) return v.map(masquerObjet);
  if (estDict(v)) {
    const out: Dict = {};
    for (const [k, x] of Object.entries(v)) out[k] = masquerObjet(x);
    return out;
  }
  return v;
}

/** `export` : chronologie complète (filles comprises), secrets masqués. */
export async function exporter(x: Executeur, run: Dict): Promise<Dict> {
  const t = await timeline(x, run);
  const filles = t["children"] as Dict[];
  const enfantsChronologies: Dict[] = [];
  for (const e of filles) enfantsChronologies.push(await timeline(x, e));
  return masquerObjet({ format: "elpis-run/1", ...t, children_timelines: enfantsChronologies }) as Dict;
}
