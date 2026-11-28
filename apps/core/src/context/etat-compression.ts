// SPDX-License-Identifier: MIT
/** apps/core/src/context/etat-compression.ts — état persisté de la compression (porteur du résumé, ligne META, tours couverts). */
import { bestEffort, estDict } from "@elpis/common";
import { config } from "@elpis/config";
import { neutraliserMarqueursTour } from "@elpis/security";
import type { Dict } from "@elpis/common";

import { journal } from "../journal";
import { parseLedgerLines, renderArtifactLedger } from "./compression/serialiseur";
import { CTX } from "./config-contexte";
import { isEphemeral } from "./elagage";
import { roleOf, textContent, toolCallsOf } from "./history-message";

const log = journal("elpis.compressor");

export const SUMMARY_MARKER_START = "[COMPRESSED_SUMMARY_V1]";
export const SUMMARY_MARKER_END = "[/COMPRESSED_SUMMARY_V1]";
export const FOLD_SEP = "\n\n---\n\n";
const META = "\\[COMPRESSION_META v=1 round=(\\p{Nd}+) covered_turns=(\\p{Nd}+)\\]";
const COMPRESSION_META_RE = new RegExp(META, "u");

export interface CompressionState {
  round: number;
  covered_turns: number;
  summary_xml: string;
  ledger_block: string;
}

/** A count of the compression state its callers hand over, an integer ≥ 0 as the state is built; null for anything else. */
export function stateCount(
  state: Dict | null | undefined,
  key: "round" | "covered_turns" | "applied_drop_turns",
): number | null {
  const v = state?.[key];
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null;
}

/** A count of the META line: ASCII digits of a safe integer, as `buildStateSystemMessage` writes it; null otherwise. */
function metaCount(digits: string): number | null {
  const n = Number(digits);
  return /^[0-9]+$/.test(digits) && Number.isSafeInteger(n) ? n : null;
}

/** A count written into the META line: the integer part of the number, refused beyond the safe integers `metaCount` reads back. */
function writtenCount(n: number): number {
  const v = Math.trunc(n);
  if (!Number.isSafeInteger(v)) throw new RangeError("compression state count out of range");
  return v;
}

/** Résumé brut (entre les marqueurs) du premier message system qui en porte un ; `null` sinon. */
export function extractPreviousSummary(messages: readonly unknown[]): string | null {
  for (const m of messages) {
    if (roleOf(m) !== "system") continue;
    const content = textContent(m);
    if (content === null || !content.includes(SUMMARY_MARKER_START)) continue;
    const start = content.indexOf(SUMMARY_MARKER_START) + SUMMARY_MARKER_START.length;
    const end = content.indexOf(SUMMARY_MARKER_END, start);
    if (end < 0) continue;
    return content.slice(start, end).trim();
  }
  return null;
}

function noteSurchargee(): string {
  return (
    bestEffort("[context] reinjection note override", () =>
      CTX.override("compression.reinjection_note", ""),
    ) ?? ""
  );
}

/** Message system porteur : marqueurs, note de ré-injection (`compression.reinjection_note`, `{n}`), registre hors marqueurs ; résumé et registre aux marqueurs de tour inertes. */
export function formatSummaryAsSystemMessage(
  summaryXml: string,
  turnsCompressed: number,
  ledgerBlock = "",
): Dict {
  let note =
    `(Compressed memory of ${String(turnsCompressed)} earlier turns. The facts above are the source of truth for that ` +
    "period. The messages that follow are the most recent, up-to-date ones.)";
  const ov = noteSurchargee();
  if (ov) note = ov.includes("{n}") ? ov.replaceAll("{n}", String(turnsCompressed)) : ov;
  let body = `${SUMMARY_MARKER_START}\n${neutraliserMarqueursTour(summaryXml.trim())}\n${SUMMARY_MARKER_END}\n\n${note}`;
  if ((ledgerBlock || "").trim()) body += `\n\n${neutraliserMarqueursTour(ledgerBlock.trim())}`;
  return { role: "system", content: body };
}

/** `{round, covered_turns, summary_xml, ledger_block}` of the first stored carrier; without a META line (older carriers): round 1, no turn covered; a META line whose counts cannot be read: no state, traced. */
export function extractCompressionState(
  messages: readonly unknown[] | null | undefined,
): CompressionState | null {
  for (const m of messages ?? []) {
    if (roleOf(m) !== "system") continue;
    const content = textContent(m);
    if (content === null || !content.includes(SUMMARY_MARKER_START)) continue;
    const start = content.indexOf(SUMMARY_MARKER_START) + SUMMARY_MARKER_START.length;
    const end = content.indexOf(SUMMARY_MARKER_END, start);
    if (end < 0) continue;
    const summary = content.slice(start, end).trim();
    const lignes = parseLedgerLines(content);
    const ledger = lignes.length ? renderArtifactLedger(lignes) : "";
    const mt = COMPRESSION_META_RE.exec(content);
    if (!mt) return { round: 1, covered_turns: 0, summary_xml: summary, ledger_block: ledger };
    const round = metaCount(mt[1]!);
    const covered = metaCount(mt[2]!);
    if (round === null || covered === null) {
      log.warn("[compression-state] stored summary carrier with unreadable META counts: read as no state");
      return null;
    }
    return { round, covered_turns: covered, summary_xml: summary, ledger_block: ledger };
  }
  return null;
}

/** Message d'état : ligne META puis porteur du résumé. */
export function buildStateSystemMessage(
  summaryXml: string,
  roundNo: number,
  coveredTurns: number,
  turnsCompressed: number | null = null,
  ledgerBlock = "",
): Dict {
  const base = formatSummaryAsSystemMessage(summaryXml, turnsCompressed ?? coveredTurns, ledgerBlock);
  const meta = `[COMPRESSION_META v=1 round=${writtenCount(roundNo)} covered_turns=${writtenCount(coveredTurns)}]`;
  base["content"] = `${meta}\n${base["content"] as string}`;
  return base;
}

/** Message system dont le contenu texte porte un bloc `[COMPRESSED_SUMMARY_V1]`. */
export function isSummaryCarrier(msg: unknown): boolean {
  if (roleOf(msg) !== "system") return false;
  const c = textContent(msg);
  return c !== null && c.includes(SUMMARY_MARKER_START);
}

function derniereMeta(texte: string): RegExpExecArray | null {
  let dernier: RegExpExecArray | null = null;
  for (const m of texte.matchAll(new RegExp(META, "gu"))) dernier = m as RegExpExecArray;
  return dernier;
}

/** Retire les blocs résumé (META, marqueurs, note jusqu'au séparateur de fold suivant) en gardant le reste. */
export function stripSummarySpan(content: string): string {
  let out = content;
  while (out.includes(SUMMARY_MARKER_START)) {
    const s = out.indexOf(SUMMARY_MARKER_START);
    let blockStart = s;
    const meta = derniereMeta(out.slice(0, s));
    if (meta !== null && !out.slice(meta.index + meta[0].length, s).trim()) blockStart = meta.index;
    const sepPrev =
      blockStart >= FOLD_SEP.length ? out.lastIndexOf(FOLD_SEP, blockStart - FOLD_SEP.length) : -1;
    if (sepPrev !== -1 && !out.slice(sepPrev + FOLD_SEP.length, blockStart).trim()) blockStart = sepPrev;
    const e = out.indexOf(SUMMARY_MARKER_END, s);
    let blockEnd: number;
    if (e === -1) blockEnd = out.length;
    else {
      const sepNext = out.indexOf(FOLD_SEP, e + SUMMARY_MARKER_END.length);
      blockEnd = sepNext === -1 ? out.length : sepNext;
    }
    if (blockStart === 0 && blockEnd < out.length) blockEnd += FOLD_SEP.length;
    out = out.slice(0, blockStart) + out.slice(blockEnd);
  }
  return out.trim();
}

/** Retire tout bloc résumé : porteur autonome retiré entier, contenu fusionné réduit à son socle (copie). */
export function stripSummaryMessages(messages: readonly unknown[]): unknown[] {
  const out: unknown[] = [];
  for (const m of messages) {
    if (!isSummaryCarrier(m)) {
      out.push(m);
      continue;
    }
    const stripped = stripSummarySpan(textContent(m) ?? "");
    if (stripped && estDict(m)) out.push({ ...m, content: stripped });
  }
  return out;
}

/** Tours : user (non éphémère), assistant à tool_calls, assistant pur sauf réponse finale après outils. */
export function countTurns(messages: readonly unknown[]): number {
  let turns = 0;
  let prevWasTool = false;
  for (const m of messages) {
    const role = roleOf(m);
    if (role === "user") {
      if (!isEphemeral(m)) turns++;
      prevWasTool = false;
    } else if (role === "assistant") {
      if (toolCallsOf(m) !== null) turns++;
      else if (!prevWasTool) turns++;
      prevWasTool = false;
    } else if (role === "tool") prevWasTool = true;
  }
  return turns;
}

/** Groupes de messages par tour (même découpage que `countTurns`), messages non-dict rattachés au tour courant. */
export function leadingTurnGroups(messages: readonly unknown[]): unknown[][] {
  const groups: unknown[][] = [];
  let cur: unknown[] = [];
  let prevWasTool = false;
  for (const m of messages) {
    const role = roleOf(m);
    let isNew = false;
    if (role === "user") {
      isNew = !isEphemeral(m);
      prevWasTool = false;
    } else if (role === "assistant") {
      isNew = toolCallsOf(m) !== null || !prevWasTool;
      prevWasTool = false;
    } else if (role === "tool") prevWasTool = true;
    if (isNew && cur.length) {
      groups.push(cur);
      cur = [];
    }
    cur.push(m);
  }
  if (cur.length) groups.push(cur);
  return groups;
}

/** Retire les `nTurns` premiers tours non-system. */
export function dropLeadingTurns(messages: readonly unknown[], nTurns: number): unknown[] {
  const out: unknown[] = [];
  let turns = 0;
  let prevWasTool = false;
  for (const m of messages) {
    const role = roleOf(m);
    if (role === "system") {
      out.push(m);
      continue;
    }
    if (role === "user") {
      if (!isEphemeral(m)) turns++;
      prevWasTool = false;
    } else if (role === "assistant") {
      if (toolCallsOf(m) !== null) turns++;
      else if (!prevWasTool) turns++;
      prevWasTool = false;
    } else if (role === "tool") prevWasTool = true;
    if (turns > nTurns) out.push(m);
  }
  return out;
}

/** Ré-applique l'état : résumé dédoublonné, tours couverts retirés (drop partiel si l'historique a bougé), porteur inséré après les system de tête. */
export function applyPersistedState(
  messages: readonly unknown[] | null | undefined,
  state: Dict | null | undefined,
): [unknown[], Dict | null | undefined] {
  const summary = state?.["summary_xml"];
  if (!state || typeof summary !== "string" || !summary.trim()) return [messages as unknown[], state];
  let msgs = stripSummaryMessages([...(messages ?? [])]);
  const covered = stateCount(state, "covered_turns") ?? 0;
  let appliedDrop = false;
  let droppedTurns = 0;
  if (covered > 0) {
    const kept = config.COMPRESSION_KEEP_RECENT + config.COMPRESSION_KEEP_BRIDGE;
    droppedTurns = Math.min(covered, Math.max(0, countTurns(msgs) - kept));
    if (droppedTurns > 0) {
      msgs = dropLeadingTurns(msgs, droppedTurns);
      appliedDrop = true;
    }
  }
  const ledger = state["ledger_block"];
  const stateMsg = buildStateSystemMessage(
    summary,
    stateCount(state, "round") ?? 1,
    covered,
    null,
    typeof ledger === "string" ? ledger : "",
  );
  let insertAt = 0;
  for (let i = 0; i < msgs.length; i++) {
    if (roleOf(msgs[i]) === "system") insertAt = i + 1;
    else break;
  }
  msgs.splice(insertAt, 0, stateMsg);
  return [msgs, { ...state, applied_drop: appliedDrop, applied_drop_turns: droppedTurns }];
}
