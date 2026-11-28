// SPDX-License-Identifier: MIT
/** apps/core/src/context/compression/serialiseur.ts — entrée du résumeur (budget dérivé du n_ctx) et registre déterministe des fichiers touchés. */
import { strPy, veritePy, BLANC_PY, estDict, lire, splitlinesPy, safeSlice } from "@elpis/common";
import type { Dict } from "@elpis/common";

import { resultIsError } from "../../loop/contrat-resultat";
import { toolTraits } from "../../tools/traits";
import { chargerJson, sansJalonHarnais, truncateHeadTail } from "../elagage";
import {
  callArguments,
  callFunction,
  callId,
  callName,
  callsOf,
  contentParts,
  isImagePart,
  isTextPart,
  partText,
  resultId,
  resultName,
  roleOf,
  textContent,
} from "../history-message";
import { tokensToChars } from "../tokens";

export const LEDGER_START = "[ARTIFACTS v=1]";
export const LEDGER_END = "[/ARTIFACTS]";
export const LEDGER_MAX_ENTRIES = 40;

const INPUT_CTX_SHARE = 0.5;
const SER_BUDGET_FLOOR_TOKENS = 600;
const SER_BUDGET_CEIL_TOKENS = 6_000;
export const SER_BUDGET_FLOOR = tokensToChars(SER_BUDGET_FLOOR_TOKENS);
const SER_TOTAL_DEFAULT_TOKENS = 4_096;
const SER_MIN_CHARS_PER_MSG = 160;
export const ARGS_MAX_CHARS = 500;

/** Chemin cible d'un appel mutant (`path`, `filename`, `target`, `paths`, `name`, préfixé du `repo`) ; `""` sinon. */
export function extractTargetPath(args: unknown): string {
  let a = args;
  if (typeof a === "string") {
    const lu = chargerJson(a);
    if (!lu.ok) return "";
    a = lu.valeur;
  }
  if (!estDict(a)) return "";
  let path: unknown = [lire(a, "path"), lire(a, "filename"), lire(a, "target")].find(veritePy) ?? "";
  if (!veritePy(path)) {
    const paths = lire(a, "paths");
    if (Array.isArray(paths) && paths.length) {
      const first = strPy(veritePy(paths[0]) ? paths[0] : "");
      path = paths.length > 1 ? `${first} (+${paths.length - 1})` : first;
    }
  }
  if (!veritePy(path)) {
    const nom = lire(a, "name");
    path = strPy(veritePy(nom) ? nom : "");
  }
  const repo = lire(a, "repo");
  if (veritePy(repo) && veritePy(path)) return `${strPy(repo)}:${strPy(path)}`;
  if (veritePy(repo)) return strPy(repo);
  return strPy(veritePy(path) ? path : "");
}

/** Budget en tokens par message : la moitié du n_ctx du résumeur répartie, bornée [600, 6000] ; plancher si inconnu. */
export function computeSerializerBudgetTokens(nMessages: number, compressorCtxTokens: number | null): number {
  if (!compressorCtxTokens || compressorCtxTokens <= 0) return SER_BUDGET_FLOOR_TOKENS;
  const perMsg = Math.trunc(
    (compressorCtxTokens * INPUT_CTX_SHARE) / Math.max(1, Math.trunc(nMessages || 1)),
  );
  return Math.max(SER_BUDGET_FLOOR_TOKENS, Math.min(SER_BUDGET_CEIL_TOKENS, perMsg));
}

/** Plafond total de l'entrée : moitié de la fenêtre du résumeur, 4096 tokens si elle est inconnue. */
export function computeSerializerTotalBudgetTokens(compressorCtxTokens: number | null): number {
  if (!compressorCtxTokens || compressorCtxTokens <= 0) return SER_TOTAL_DEFAULT_TOKENS;
  return Math.max(1, Math.trunc(compressorCtxTokens * INPUT_CTX_SHARE));
}

/** Plus grand plafond c tel que Σ min(Lᵢ, c) ≤ available, ou `null` si tout tient. */
export function waterFillCap(lengths: readonly number[], available: number): number | null {
  if (lengths.reduce((a, b) => a + b, 0) <= available) return null;
  let remaining = Math.max(0, available);
  const ordered = [...lengths].sort((a, b) => a - b);
  const k = ordered.length;
  for (let i = 0; i < k; i++) {
    const share = remaining / (k - i);
    if (ordered[i]! <= share) remaining -= ordered[i]!;
    else return Math.trunc(share);
  }
  return null;
}

export function computeSerializerBudget(
  nMessages: number,
  compressorCtxTokens: number | null,
  modelId: string | null = null,
): number {
  return tokensToChars(computeSerializerBudgetTokens(nMessages, compressorCtxTokens), modelId);
}

export interface ArtifactEntry {
  readonly op: string;
  readonly path: string;
  readonly sizeChars: number;
  readonly ok: boolean | null;
}

export function renderEntry(e: ArtifactEntry): string {
  const status = e.ok === true ? "ok" : e.ok === false ? "ÉCHEC" : "statut inconnu";
  return `- ${e.op} ${e.path} (${e.sizeChars} chars, ${status})`;
}

const rawJson = Reflect.get(JSON, "rawJSON") as (text: string) => unknown;

/** Arguments of a call as the summariser reads them: the JSON text, or an object (older histories) written as JSON (integers beyond 2^53 and floats as stored); `""` without arguments. */
function argumentsText(args: string | Dict | null): string {
  if (args === null) return "";
  if (typeof args === "string") return args;
  return JSON.stringify(args, (_key, v: unknown) => (typeof v === "bigint" ? rawJson(v.toString()) : v));
}

/** Appels mutants à chemin extractible des tours à résumer, statut tiré du résultat apparié (inconnu si illisible). */
export function extractArtifactLedger(messages: readonly unknown[]): ArtifactEntry[] {
  const resultById = new Map<string, string>();
  for (const m of messages) {
    if (roleOf(m) !== "tool") continue;
    const id = resultId(m);
    const c = textContent(m);
    if (id !== null && c !== null) resultById.set(id, c);
  }
  const status = (id: string | null): boolean | null => {
    const text = id === null ? undefined : resultById.get(id);
    const raw = text === undefined ? text : sansJalonHarnais(text);
    if (!raw || !chargerJson(raw).ok) return null;
    return !resultIsError(raw);
  };
  const entries: ArtifactEntry[] = [];
  for (const m of messages) {
    if (roleOf(m) !== "assistant") continue;
    for (const tc of callsOf(m)) {
      const name = callName(tc);
      if (name === null || !toolTraits(name).mutates) continue;
      const args = callArguments(tc);
      const path = extractTargetPath(args);
      if (!path) continue;
      entries.push({ op: name, path, sizeChars: argumentsText(args).length, ok: status(callId(tc)) });
    }
  }
  return entries;
}

/** Bloc déterministe `[ARTIFACTS v=1]` : les `cap` lignes les plus récentes (cap 0 = toutes, comme `lines[-0:]`). */
export function renderArtifactLedger(lines: readonly string[], cap = LEDGER_MAX_ENTRIES): string {
  const pleines = lines.filter((l) => l.trim());
  if (!pleines.length) return "";
  const kept = cap === 0 ? pleines : pleines.slice(-cap);
  const dropped = pleines.length - kept.length;
  let head = LEDGER_START;
  if (dropped > 0) head += `\n(… ${dropped} older entries omitted)`;
  return `${head}\n${kept.join("\n")}\n${LEDGER_END}`;
}

/** Lignes d'entrées du bloc présent dans `text` (porteur précédent) ; `[]` sans bloc. */
export function parseLedgerLines(text: string | null | undefined): string[] {
  if (!text) return [];
  const debut = text.indexOf(LEDGER_START);
  const fin = debut < 0 ? -1 : text.indexOf(LEDGER_END, debut + LEDGER_START.length);
  if (fin < 0) return [];
  return splitlinesPy(text.slice(debut + LEDGER_START.length, fin)).filter((l) => l.trim().startsWith("- "));
}

const NON_BLANC = BLANC_PY.replace(/^\[/, "[^");
const LEDGER_KEY_RE = new RegExp(`^- (${NON_BLANC}+) ([^\\n]+?) \\(\\p{Nd}+ chars`, "u");

/** `s.split(sep, n)` de Python : au plus n coupes, le reste en dernier morceau. */
function splitN(s: string, sep: string, n: number): string[] {
  const out: string[] = [];
  let reste = s;
  while (out.length < n) {
    const i = reste.indexOf(sep);
    if (i < 0) break;
    out.push(reste.slice(0, i));
    reste = reste.slice(i + sep.length);
  }
  out.push(reste);
  return out;
}

function cleLedger(line: string): string {
  const l = line.trim();
  const m = LEDGER_KEY_RE.exec(l);
  if (m) return `${m[1]} ${m[2]}`;
  const parts = splitN(l, " ", 3);
  return parts.length >= 3 ? parts.slice(1, 3).join(" ") : l;
}

/** Cumul dédupliqué par (op, chemin complet) : la plus récente remplace à la même position ; cap sur les plus récentes. */
export function mergeLedgerLines(
  prevLines: readonly string[],
  newLines: readonly string[],
  cap = LEDGER_MAX_ENTRIES,
): string[] {
  const merged: string[] = [];
  const seen = new Map<string, number>();
  for (const line of [...prevLines, ...newLines]) {
    const k = cleLedger(line);
    const pos = seen.get(k);
    if (pos !== undefined) merged[pos] = line;
    else {
      seen.set(k, merged.length);
      merged.push(line);
    }
  }
  return cap === 0 ? merged : merged.slice(-cap);
}

/** Texte d'un message tel que sérialisé : parts texte jointes, images comptées. */
export function contentText(m: unknown): string {
  const text = textContent(m);
  if (text !== null) return text;
  const parts = contentParts(m);
  if (parts === null) return "";
  const joined = parts
    .filter(isTextPart)
    .map((p) => partText(p) ?? "")
    .join(" ");
  const images = parts.filter(isImagePart).length;
  return (joined + (images ? ` [${images} image(s) omitted]` : "")).trim();
}

/** Name a call line shows: its name, the empty name an engine's nameless call keeps, `?` without one. */
function shownName(tc: unknown): string {
  return callName(tc) ?? (callFunction(tc)?.["name"] === "" ? "" : "?");
}

function serializeCapped(messages: readonly Dict[], maxCharsPerMsg: number, argsMaxChars: number): string {
  const nameById = new Map<string, string>();
  for (const m of messages) {
    if (roleOf(m) !== "assistant") continue;
    for (const tc of callsOf(m)) {
      const id = callId(tc);
      const name = callName(tc);
      if (id !== null && name !== null) nameById.set(id, name);
    }
  }
  const lines: string[] = [];
  for (const m of messages) {
    const role = roleOf(m);
    if (role === null || role === "system") continue;
    let content = contentText(m);
    if (content.length > maxCharsPerMsg) {
      const k = safeSlice(content, 0, maxCharsPerMsg);
      content = k + ` …[truncated ${content.length - k.length} chars]`;
    }
    if (role === "user") lines.push(`[USER] ${content}`);
    else if (role === "assistant") {
      const calls = callsOf(m);
      if (calls.length) {
        for (const tc of calls) {
          const name = shownName(tc);
          const raw = callArguments(tc);
          const path = toolTraits(callName(tc)).mutates ? extractTargetPath(raw) : "";
          if (path) {
            const sz = typeof raw === "string" ? raw.length : 0;
            lines.push(
              `[ASSISTANT→TOOL] ${name}(path=${path} — arguments ${sz} chars omitted, see ARTIFACTS v=1)`,
            );
            continue;
          }
          let args = argumentsText(raw);
          if (typeof raw === "string" && args.length > argsMaxChars)
            args = safeSlice(args, 0, argsMaxChars) + "…";
          lines.push(`[ASSISTANT→TOOL] ${name}(${args})`);
        }
        if (content) lines.push(`[ASSISTANT] ${content}`);
      } else lines.push(`[ASSISTANT] ${content}`);
    } else {
      const id = resultId(m);
      const toolName = resultName(m) ?? (id === null ? undefined : nameById.get(id)) ?? "tool";
      lines.push(`[TOOL:${toolName}] ${content}`);
    }
  }
  return lines.join("\n");
}

/** Historique en texte dense pour le résumeur : plafond par message, contenu des appels mutants remplacé par une référence au registre. */
export function serializeForCompression(
  messages: readonly Dict[],
  options: { maxCharsPerMsg?: number; argsMaxChars?: number; maxTotalChars?: number | null } = {},
): string {
  const maxPerMsg = options.maxCharsPerMsg ?? SER_BUDGET_FLOOR;
  const argsMax = options.argsMaxChars ?? ARGS_MAX_CHARS;
  const maxTotal = options.maxTotalChars ?? null;
  let text = serializeCapped(messages, maxPerMsg, argsMax);
  if (!maxTotal || maxTotal <= 0 || text.length <= maxTotal) return text;
  const overhead = serializeCapped(messages, 0, argsMax).length;
  let cap = waterFillCap(
    messages.filter(estDict).map((m) => contentText(m).length),
    maxTotal - overhead,
  );
  if (cap !== null) {
    cap = Math.max(SER_MIN_CHARS_PER_MSG, Math.min(maxPerMsg, cap));
    text = serializeCapped(messages, cap, argsMax);
  }
  if (text.length > maxTotal) text = truncateHeadTail(text, maxTotal, "compression input over budget");
  return text;
}
