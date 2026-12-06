// SPDX-License-Identifier: MIT
/** apps/core/src/context/tool-result-view.ts — the view of a tool result the model is shown at emission: desktop perception reduced, diff removed, changed files on one line each, harness tags made inert, a cap derived from the context size. */
import { estDict, safeSlice, stringifyExactInts } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { config } from "@elpis/config";
import { neutraliserMarqueursTour } from "@elpis/security";

import { BUDGET } from "./budget";
import { chargerJson, neutraliserResultat, politiqueElagage, truncateHeadTail } from "./elagage";
import { tokensToChars, tokensToCharsStable } from "./tokens";

const DESKTOP_EL_KEEP = ["id", "label", "role", "center", "auto_id", "value", "do"];
/** A key of a desktop element worth keeping: anything but null, empty text, an empty list or an empty object. */
function holdsValue(v: unknown): boolean {
  if (v === null || v === undefined || v === "") return false;
  if (Array.isArray(v)) return v.length > 0;
  return !estDict(v) || Object.keys(v).length > 0;
}
const DESKTOP_FRAME_DROP = new Set(["frame_token", "img_w", "img_h", "sig", "vision_used", "tree_used"]);

/** Perception desktop réduite à l'essentiel par élément ; original si non parsable ou sans `elements`. */
export function compactDesktopElements(contentStr: unknown): unknown {
  if (typeof contentStr !== "string" || !contentStr.includes('"elements"')) return contentStr;
  const lu = chargerJson(contentStr);
  if (!lu.ok || !estDict(lu.valeur) || !Array.isArray(lu.valeur["elements"])) return contentStr;
  const data = lu.valeur;
  const slim: Dict[] = [];
  for (const e of data["elements"] as unknown[]) {
    if (!estDict(e)) continue;
    const se: Dict = {};
    for (const k of DESKTOP_EL_KEEP) if (Object.hasOwn(e, k) && holdsValue(e[k])) se[k] = e[k];
    const v = se["value"];
    if (typeof v === "string" && v.length > 300) se["value"] = safeSlice(v, 0, 300) + "…";
    const st = Object.hasOwn(e, "states") ? e["states"] : undefined;
    if (Array.isArray(st) && st.length)
      se["states"] = st.slice(0, 6).map((s: unknown) => (typeof s === "string" ? s : stringifyExactInts(s)));
    slim.push(se);
  }
  const out: Dict = Object.fromEntries(Object.entries(data).filter(([k]) => !DESKTOP_FRAME_DROP.has(k)));
  out["elements"] = slim;
  return stringifyExactInts(out);
}

/** Cap d'émission d'un résultat d'outil en tokens : clamp(plancher, ratio × n_ctx, plafond). */
export function emitCapTokens(ctxTokens: number | null | undefined): number {
  if (ctxTokens && ctxTokens > 0) {
    return Math.min(
      BUDGET.emitCapMaxTokens,
      Math.max(BUDGET.emitCapMinTokens, Math.trunc(ctxTokens * BUDGET.emitCapRatio)),
    );
  }
  return BUDGET.emitCapMinTokens;
}

/** Cap d'émission en chars (ratio mesuré), borné sous le filet de l'hygiène. */
export function emitCapChars(ctxTokens: number | null | undefined, modelId: string | null = null): number {
  const cap = tokensToChars(emitCapTokens(ctxTokens), modelId);
  const filet = tokensToCharsStable(BUDGET.sanitizeToolMaxTokens);
  return Math.max(200, Math.min(cap, filet - 5_000));
}

/** A figure or a name of a tool result as shown: text as written, a finite number other than 0 or a `bigint` as its digits; `null` for anything else. */
export function figureText(v: unknown): string | null {
  if (typeof v === "string") return v === "" ? null : v;
  if (typeof v === "bigint") return String(v);
  return typeof v === "number" && Number.isFinite(v) && v !== 0 ? String(v) : null;
}

/** Lines of a text: a final line break ends the last line, it does not open a new one. */
function lineCount(text: string): number {
  if (text === "") return 0;
  return text.split(/\r\n|\n|\r/u).length - (/(?:\r\n|\n|\r)$/u.test(text) ? 1 : 0);
}

/** Diff unifié retiré du résultat vu par le modèle (stats et sha gardés) ; inchangé si non JSON ou sans `diff`. */
function stripModelDiff(content: string): string {
  const lu = chargerJson(content);
  if (!lu.ok || !estDict(lu.valeur) || !Object.hasOwn(lu.valeur, "diff")) return content;
  const d = lu.valeur;
  const diff = d["diff"];
  delete d["diff"];
  const added = d["lines_added"];
  const removed = d["lines_removed"];
  if ((added !== null && added !== undefined) || (removed !== null && removed !== undefined)) {
    d["diff_stat"] = `+${figureText(added) ?? "0"}/-${figureText(removed) ?? "0"} lines`;
  } else {
    d["diff_stat"] = `${typeof diff === "string" ? lineCount(diff) : 0} diff lines`;
  }
  d["diff_note"] = "full diff shown to the user; re-read the file if you need the exact content";
  return stringifyExactInts(d);
}

/** Lien ou fichier spécial relevé (harnais B-10) : `symlink -> cible`, et ce qu'il était (`was …`). */
function bitsAutre(e: Dict): string[] {
  const type = e["type"];
  if (typeof type !== "string" || !type || type === "file" || type === "dir") return [];
  const cible = (t: unknown): string => (typeof t === "string" ? ` -> ${t}` : "");
  const bits = [`${type}${cible(e["target"])}`];
  const avant = e["old_type"];
  if (typeof avant === "string" || typeof e["old_target"] === "string")
    bits.push(`was ${typeof avant === "string" ? avant : type}${cible(e["old_target"])}`);
  return bits;
}

/** `files_changed` vu par le modèle : une ligne courte par fichier. */
function compactFilesChanged(content: string): string {
  if (!content.includes('"files_changed"')) return content;
  const lu = chargerJson(content);
  if (!lu.ok) return content;
  const d = lu.valeur;
  const fc = estDict(d) ? d["files_changed"] : undefined;
  if (!estDict(d) || !Array.isArray(fc)) return content;
  const out: string[] = [];
  for (const e of fc) {
    const path = estDict(e) ? figureText(e["path"]) : null;
    if (!estDict(e) || path === null) continue;
    const bits = [figureText(e["change"]) ?? "modified", ...bitsAutre(e)];
    const from = figureText(e["from"]);
    if (from !== null) bits.push(`from ${from}`);
    const added = e["lines_added"];
    if ((typeof added === "number" && Number.isInteger(added)) || typeof added === "bigint")
      bits.push(`+${String(added)}/-${figureText(e["lines_removed"]) ?? "0"}`);
    out.push(`${path} (${bits.join(", ")})`);
  }
  d["files_changed"] = out;
  return stringifyExactInts(d);
}

/** Note d'un résultat coupé à l'émission : qui coupe, combien, et comment lire le reste (écart voulu au Python, qui ne donnait que le nombre de caractères omis). */
export function noteCoupeEmission(outil: string, omis: number): string {
  const suite =
    outil === "read_file"
      ? "read the rest in smaller parts with start_line/end_line, line_ranges or grep"
      : "ask for a smaller output (a filter, a range or fewer items)";
  return `\n…[result truncated by the harness to fit the model's context: ${omis} chars omitted; ${suite}]`;
}

/** Vue modèle d'un résultat d'outil à l'émission : desktop compacté, diff retiré, marqueurs de tour et balises du harnais rendus inertes (page, fichier, sortie ou rapport tiers), cap dérivé du n_ctx. */
export function prepareToolResultForModel(
  toolName: string,
  content: unknown,
  ctxTokens: number | null = null,
  modelId: string | null = null,
): unknown {
  if (typeof content !== "string") return content;
  let texte = compactFilesChanged(content);
  let cap = emitCapChars(ctxTokens, modelId);
  const prune = politiqueElagage(toolName);
  if (prune === "desktop" || (!prune && (toolName || "").startsWith("desktop_"))) {
    texte = compactDesktopElements(texte) as string;
    const dkTokens = config.DESKTOP_TOOL_RESULT_MAX_TOKENS;
    const dkFloor = dkTokens > 0 ? tokensToCharsStable(dkTokens) : config.DESKTOP_TOOL_RESULT_MAX_CHARS;
    cap = Math.max(cap, dkFloor);
  } else if (prune === "diff" || (!prune && (toolName === "edit_file" || toolName === "write_file"))) {
    texte = stripModelDiff(texte);
  }
  texte = neutraliserResultat(toolName, neutraliserMarqueursTour(texte));
  if (texte.length > cap) {
    if (prune === "head_tail" || toolName === "task" || (!prune && toolName === "execute_shell")) {
      texte = truncateHeadTail(texte, cap, "result truncated at emission, tail preserved");
    } else {
      const gardee = safeSlice(texte, 0, cap);
      texte = gardee + noteCoupeEmission(toolName, texte.length - gardee.length);
    }
  }
  return texte;
}
