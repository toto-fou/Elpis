// SPDX-License-Identifier: MIT
/** apps/core/src/loop/journal-llm.ts — journal des échanges avec le moteur (table `llm_calls`, anneau borné) lu par la console « Trafic LLM » ; capture best-effort, jamais le raisonnement. */
import {
  FlottantPy,
  integerFromText,
  pyJsonDumps,
  estDict,
  safeSlice,
  warnThrottled,
  trimWhiteSpace,
} from "@elpis/common";
import { config } from "@elpis/config";
import type { Valeur } from "@elpis/db";

import { base } from "../base";
import { ErreurPortAbsent } from "../llm/ports";
import { readReportedTimings, readReportedUsage } from "../llm/usage";
import { contexteUsage } from "./ports";

const MAX_UID_EN_CACHE = 512;
const uidParNom = new Map<string, number | null>();

/** Duration of the call according to the server (`prompt_ms + predicted_ms`, truncated to ms); `null` when absent or zero. */
export function durationMsFromTimings(timings: unknown): number | null {
  const t = readReportedTimings(timings);
  const total = (t.promptMs ?? 0) + (t.predictedMs ?? 0);
  return total > 0 ? Math.trunc(total) : null;
}

/** `_uid_for_username` : nom de compte → id, cache borné du process ; une base indisponible n'est pas mise en cache. */
export async function uidPourNom(nom: unknown): Promise<number | null> {
  if (!nom || typeof nom !== "string") return null;
  if (uidParNom.has(nom)) return uidParNom.get(nom) ?? null;
  let uid: number | null;
  try {
    const ligne = await base().get<{ id: number | bigint }>("SELECT id FROM users WHERE username=?", [nom]);
    uid = ligne ? Number(ligne.id) : null;
  } catch (e) {
    warnThrottled("[llm-journal] user lookup", e);
    return null;
  }
  if (uidParNom.size > MAX_UID_EN_CACHE) uidParNom.clear();
  uidParNom.set(nom, uid);
  return uid;
}

/** Tests : oublie les noms déjà résolus (une autre base). */
export function viderCacheUids(): void {
  uidParNom.clear();
}

/** Valeur telle que `pyJsonDumps` l'écrit : `toJSON()` appliqué, sauf à un `FlottantPy`. */
function serialisable(v: unknown): unknown {
  if (v instanceof FlottantPy || v === null || typeof v !== "object") return v;
  const versJson = (v as { toJSON?: unknown }).toJSON;
  return typeof versJson === "function" ? (versJson as () => unknown).call(v) : v;
}

function saute(v: unknown): boolean {
  return v === undefined || typeof v === "function" || typeof v === "symbol";
}

/** Les `limite` premières unités UTF-16 de `pyJsonDumps(valeur, { ensureAscii: false })` sans rien écrire au-delà de la limite (un texte n'est échappé que sur le préfixe utile). */
export function jsonBorne(valeur: unknown, limite: number): string {
  const parties: string[] = [];
  let compte = 0;
  const enCours = new Set<object>();
  const pousser = (morceau: string): boolean => {
    parties.push(morceau);
    compte += morceau.length;
    return compte >= limite;
  };
  const texte = (t: string): boolean => {
    const debut = safeSlice(t, 0, Math.max(0, limite - compte));
    const echappe = pyJsonDumps(debut, { ensureAscii: false });
    return pousser(debut.length === t.length ? echappe : echappe.slice(0, -1));
  };
  const ecrire = (v: unknown): boolean => {
    if (typeof v === "string") return texte(v);
    if (v === null || typeof v !== "object" || v instanceof FlottantPy)
      return pousser(pyJsonDumps(v, { ensureAscii: false }));
    if (enCours.has(v)) throw new TypeError("référence circulaire détectée");
    enCours.add(v);
    try {
      if (Array.isArray(v)) {
        if (pousser("[")) return true;
        for (let i = 0; i < v.length; i++) {
          const w = serialisable(v[i]);
          if ((i > 0 && pousser(", ")) || (saute(w) ? pousser("null") : ecrire(w))) return true;
        }
        return pousser("]");
      }
      if (pousser("{")) return true;
      let premier = true;
      for (const cle of Object.keys(v)) {
        const w = serialisable((v as Record<string, unknown>)[cle]);
        if (saute(w)) continue;
        if ((!premier && pousser(", ")) || texte(cle) || pousser(": ") || ecrire(w)) return true;
        premier = false;
      }
      return pousser("}");
    } finally {
      enCours.delete(v);
    }
  };
  const racine = serialisable(valeur);
  if (saute(racine)) throw new TypeError("valeur racine non sérialisable en JSON");
  ecrire(racine);
  return safeSlice(parties.join(""), 0, limite);
}

/** A text or count bound to a column: an integer count as INTEGER, not REAL. */
function sqlValue(v: string | number | null | undefined): Valeur {
  if (typeof v === "number" && Number.isSafeInteger(v)) return BigInt(v);
  return v ?? null;
}

export interface AppelLlm {
  reqId?: string | null;
  userId?: number | null;
  chatId?: string | null;
  model?: string | null;
  path?: string;
  status?: string;
  finishReason?: string | null;
  promptTokens?: number | null;
  completionTokens?: number | null;
  durationMs?: number | null;
  nMessages?: number | null;
  nToolCalls?: number | null;
  requestJson?: string | null;
  responseJson?: string | null;
  error?: string | null;
  maxEntries?: number;
}

/** `record_llm_call` : une ligne, puis l'anneau ne garde que les `maxEntries` plus récentes (borne par clé primaire), dans une transaction ; un échec est avalé. */
export async function recordLlmCall(a: AppelLlm): Promise<void> {
  const maxEntries = a.maxEntries ?? 500;
  try {
    await base().transaction(async (tx) => {
      await tx.run(
        "INSERT INTO llm_calls(" +
          "ts, req_id, user_id, chat_id, model, path, status, finish_reason, " +
          "prompt_tokens, completion_tokens, duration_ms, n_messages, " +
          "n_tool_calls, request_json, response_json, error) " +
          "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        [
          Date.now() / 1000,
          a.reqId ?? null,
          a.userId ?? null,
          sqlValue(a.chatId),
          sqlValue(a.model),
          sqlValue(a.path),
          a.status ?? "ok",
          sqlValue(a.finishReason),
          sqlValue(a.promptTokens),
          sqlValue(a.completionTokens),
          a.durationMs ?? null,
          a.nMessages ?? null,
          a.nToolCalls ?? null,
          a.requestJson ?? null,
          a.responseJson ?? null,
          a.error ? safeSlice(a.error, 0, 1000) : null,
        ],
      );
      if (maxEntries && maxEntries > 0)
        await tx.run(
          "DELETE FROM llm_calls WHERE id < (SELECT id FROM " +
            "(SELECT id FROM llm_calls ORDER BY id DESC LIMIT 1 OFFSET ?) AS seuil)",
          [Math.trunc(maxEntries) - 1],
        );
    });
  } catch (e) {
    warnThrottled("[llm-journal] write", e);
  }
}

export interface EchangeLlm {
  reqId?: string | null;
  userId?: unknown;
  chatId?: string | null;
  model?: string | null;
  path?: string;
  requestPayload?: unknown;
  content?: string | null;
  toolCalls?: readonly unknown[] | null;
  usage?: unknown;
  timings?: unknown;
  finishReason?: string | null;
  status?: string;
  error?: string | null;
}

/** Account of the call: the id given, else the name resolved in the database (a name made of digits is an id), else the account of the usage context. */
async function resoudreUid(userId: unknown): Promise<number | null> {
  const text = typeof userId === "string" ? trimWhiteSpace(userId) : "";
  const written = integerFromText(text, { unbounded: true });
  let uid: number | null = null;
  if (typeof userId === "number") uid = userId;
  else if (written !== undefined) uid = written;
  else if (text !== "" && typeof userId === "string") uid = await uidPourNom(userId);
  if (uid !== null) return uid;
  try {
    return contexteUsage().utilisateurCourant();
  } catch (e) {
    if (!(e instanceof ErreurPortAbsent)) throw e;
    return null;
  }
}

/** `capture_llm_exchange` (et sa variante async, la base n'arrêtant jamais la boucle) : requête et réponse visibles bornées, métriques ; rien si `LLM_DEBUG_ENABLED` est faux, aucune erreur vers l'appelant. */
export async function captureLlmExchange(e: EchangeLlm): Promise<void> {
  try {
    if (!config.LLM_DEBUG_ENABLED) return;
    const maxBody = config.LLM_DEBUG_MAX_BODY_CHARS;
    let requestJson: string | null = null;
    let nMessages: number | null = null;
    if (estDict(e.requestPayload)) {
      const messages = e.requestPayload["messages"];
      if (Array.isArray(messages)) nMessages = messages.length;
      requestJson = jsonBorne(e.requestPayload, maxBody);
    }
    const reponse = {
      content: e.content || "",
      tool_calls: e.toolCalls ?? [],
      usage: e.usage ?? {},
      timings: e.timings ?? {},
      finish_reason: e.finishReason ?? null,
    };
    const responseJson = jsonBorne(reponse, maxBody);
    const usage = readReportedUsage(e.usage);
    const userId = await resoudreUid(e.userId);
    await recordLlmCall({
      reqId: e.reqId ?? null,
      userId,
      chatId: e.chatId ?? null,
      model: e.model ?? null,
      path: e.path ?? "classic",
      status: e.status ?? "ok",
      finishReason: e.finishReason ?? null,
      promptTokens: usage.promptReported ? usage.prompt : null,
      completionTokens: usage.completionReported ? usage.completion : null,
      durationMs: durationMsFromTimings(e.timings),
      nMessages,
      nToolCalls: e.toolCalls?.length ?? 0,
      requestJson,
      responseJson,
      error: e.error ?? null,
      maxEntries: config.LLM_DEBUG_MAX_ENTRIES,
    });
  } catch (err) {
    warnThrottled("[llm-journal] capture", err);
  }
}
