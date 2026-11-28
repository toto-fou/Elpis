// SPDX-License-Identifier: MIT
/** apps/core/src/chat/routes-compression.ts — compression manuelle d'une conversation hors flux : état pour le bouton, compaction `/compact` persistée en tête du chat (chatbot_app/routes/chat_compression.py). */
import { getUsernameById, readUserSettings } from "@elpis/auth";
import { estDict, HttpError, intPy, texteOu, versFlottantPy, safeSlice } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { config, reloadCompressionConfigFromDisk } from "@elpis/config";
import type { Base } from "@elpis/db";
import type { FastifyReply, FastifyRequest } from "fastify";

import { horsTour, llamaChatCompaction } from "../loop/appels-uniques";
import { avecPartDuCompte } from "../llm/part-compte";
import { clearChatCtxUsage, getChat, upsertChat } from "./stockage";
import type { StoredChat } from "./stockage";
import type { LlamaChatFn } from "../context/compresseur";
import { maybeCompressConversation } from "../context/compresseur";
import {
  applyPersistedState,
  buildStateSystemMessage,
  countTurns,
  extractCompressionState,
  stripSummaryMessages,
} from "../context/etat-compression";
import { resolveMaxRounds } from "../context/porte-compaction";
import { measuredPromptTokens } from "../context/tokens";
import { runScope } from "../executions/registre";
import { journal } from "../journal";
import { exigerMoteurOuvert } from "../llm/acces-moteurs";
import { EngineUnavailable, resolveLlmTarget, useLlmTarget } from "../llm/cible";
import type { LlmTarget } from "../llm/cible";
import { resolveContextWindow } from "../llm/fenetre-contexte";
import { BUILTIN_KEY, connectorKey, engineForTarget } from "../llm/moteurs";
import { getCurrentlyLoadedModel } from "../llm/sante";
import { usageScope } from "../observability/usage-contexte";
import type { DefinitionRoute, Famille, Traitement } from "../routes";
import { manualCompressionActive, manualCompressionBegin, manualCompressionEnd } from "../turn/admission";
import { isGenerationActive } from "../turn/etat";
import { expandHistoryForLlm } from "../turn/historique";
import { utilisateur } from "../accounts/routes";
import { corpsJson, entrees, py, reponseJsonPy } from "@elpis/http";
import type { CoreModule } from "../core-module";

const log = journal("uvicorn.error");

export interface DependancesChatCompression {
  readonly base: Base;
}

let resumeurDeTest: LlamaChatFn | null = null;

/** Résumeur des tests à la place de l'appel au modèle ; `null` rétablit l'appel réel. */
export function reglerCompressionPourTests(f: LlamaChatFn | null): void {
  resumeurDeTest = f;
}

function route(methode: "GET" | "POST", chemin: string, traiter: Traitement): DefinitionRoute {
  return { methode, chemin, processus: ["main"], acces: "session", traiter };
}

function rechargerConfig(): void {
  try {
    reloadCompressionConfigFromDisk();
  } catch (e) {
    log.debug(`[chat.api_chat_compression] ${String(e)}`);
  }
}

/** Bulles persistées (sans les system) développées pour le modèle, état de compression ré-appliqué. */
function vueModele(chat: StoredChat): { vue: Dict[]; etat: Dict | null; persistes: unknown[] } {
  const persistes: unknown[] = Array.isArray(chat.messages) ? chat.messages : [];
  const bulles = persistes.filter((m): m is Dict => estDict(m) && m["role"] !== "system");
  return {
    vue: expandHistoryForLlm(bulles, { prunedKeys: chat.ctx_pruned_keys }),
    etat: extractCompressionState(persistes) as Dict | null,
    persistes,
  };
}

const maxParChat = (userMax: number | null): number => userMax ?? config.COMPRESSION_MAX_PER_CHAT;

/** A count a compression event or its stats carry: a finite number, cut to its integer part; anything else is `fallback`. */
function countOr(v: unknown, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) && v !== 0 ? Math.trunc(v) : fallback;
}

/** Round of the compression state read with the chat: 0 without one. */
const roundOf = (etat: Dict | null | undefined): number => countOr((etat ?? {})["round"], 0);

/** État pour le bouton manuel : tour, plafond, possibilité et raison, tours et estimation de l'historique seul. */
async function etatCompression(dep: DependancesChatCompression, req: FastifyRequest, rep: FastifyReply) {
  const uid = utilisateur(req);
  const chatId = entrees(req, { path: { chat_id: py.str() } }).path.chat_id;
  const chat = await getChat(dep.base, uid, chatId);
  if (!chat) throw new HttpError(404, "chat not found");
  rechargerConfig();
  const lue = vueModele(chat);
  const etat = lue.etat;
  let vue = lue.vue;
  if (etat) {
    try {
      vue = applyPersistedState(vue, etat)[0] as Dict[];
    } catch (e) {
      log.warn(`[compression-state] apply état échoué (vue brute) : ${String(e)}`);
    }
  }
  const tour = roundOf(etat);
  const max = maxParChat(resolveMaxRounds(await readUserSettings(dep.base, uid)));
  const tours = countTurns(vue);
  const minimum = config.COMPRESSION_KEEP_RECENT + config.COMPRESSION_KEEP_BRIDGE;
  let reason: string;
  if (max > 0 && tour >= max) reason = "max_reached";
  else if (isGenerationActive(uid, chatId)) reason = "generation_running";
  else if (manualCompressionActive(uid, chatId)) reason = "compression_running";
  else if (tours <= minimum) reason = "too_short";
  else reason = "ok";
  rep.header("cache-control", "no-cache");
  return reponseJsonPy(rep, {
    round: tour,
    max,
    can_compress: reason === "ok",
    reason,
    turns: tours,
    tokens_estimate: measuredPromptTokens(vue),
    estimated: true,
    scope: "history_only",
  });
}

const milliers = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/gu, " ");

/** Compaction manuelle du chat persisté (seuils ignorés) ; état et jalon persistés sous la garde optimiste ; un échec métier reste un 200. */
async function compresser(dep: DependancesChatCompression, req: FastifyRequest, rep: FastifyReply) {
  const uid = utilisateur(req);
  const chatId = entrees(req, { path: { chat_id: py.str() } }).path.chat_id;
  const chat = await getChat(dep.base, uid, chatId);
  if (!chat) throw new HttpError(404, "chat not found");
  if (isGenerationActive(uid, chatId)) throw new HttpError(409, "generation_running");
  if (manualCompressionActive(uid, chatId)) throw new HttpError(409, "compression_running");
  let model: string | null = null;
  let connecteur: unknown = null;
  try {
    const corps = corpsJson(req);
    if (estDict(corps)) {
      model = texteOu(corps["model"], "").trim() || null;
      connecteur = corps["connector_id"] ?? null;
    }
  } catch {
    model = null;
  }
  let cid: number | null;
  try {
    cid = [null, "", 0, "0", false].includes(connecteur as never) ? null : intPy(connecteur);
  } catch {
    cid = null;
  }
  let cible: LlmTarget;
  try {
    cible = await resolveLlmTarget(uid, cid, model, { strict: true });
  } catch (e) {
    if (e instanceof EngineUnavailable)
      throw new HttpError(409, { code: "engine_unavailable", reason: e.reason, message: e.message });
    throw e;
  }
  if (!(await exigerMoteurOuvert(dep.base, uid, cid ? connectorKey(cid) : BUILTIN_KEY)))
    throw new HttpError(409, {
      code: "engine_unavailable",
      reason: "forbidden",
      message: "Ce serveur ne vous est pas ouvert.",
    });
  if (!model && cible.isDefault) {
    try {
      model = await getCurrentlyLoadedModel();
    } catch {
      model = null;
    }
  }
  manualCompressionBegin(uid, chatId);
  try {
    rechargerConfig();
    const userMax = resolveMaxRounds(await readUserSettings(dep.base, uid));
    const lue = vueModele(chat);
    const persistes = lue.persistes;
    let { vue, etat } = lue;
    if (etat) {
      const [v, e] = applyPersistedState(vue, etat);
      [vue, etat] = [v as Dict[], e ?? null];
    }
    let ctxTok = 0;
    try {
      ctxTok = Math.trunc((await resolveContextWindow(model || "", cible)) || 0);
    } catch {
      ctxTok = 0;
    }
    const recu: Dict = {};
    const surEvenement = (ev: Dict): void => {
      if (estDict(ev) && ev["type"] === "compression_state")
        for (const k of ["round", "covered_turns", "summary_xml", "turns_compressed", "ledger_block"])
          if (k in ev) recu[k] = ev[k];
    };
    const compte = (await getUsernameById(dep.base, uid)) || `user_${uid}`;
    const resume: LlamaChatFn =
      resumeurDeTest ??
      ((messages, o) =>
        avecPartDuCompte(compte, o.signal, () =>
          horsTour(model, "high", o.signal, () => llamaChatCompaction(messages, o)),
        ));
    const t0 = Date.now() / 1000;
    const [, stats] = await useLlmTarget(cible, () =>
      runScope(
        "compaction",
        { userId: uid, chatId, model: model || "", engine: engineForTarget(cible).key },
        () =>
          usageScope("compression", { userId: uid, originId: String(chatId) }, () =>
            maybeCompressConversation(vue, {
              llamaChatFn: resume,
              onEvent: surEvenement,
              model,
              userId: String(uid),
              logPrefix: "chat_manual",
              ctxSizeTokens: ctxTok || null,
              prevState: etat,
              manual: true,
              maxRounds: userMax,
              ftsSessionId: String(chatId),
            }),
          ),
      ),
    );
    const compresse = stats["compressed"] === true;
    const summary = typeof recu["summary_xml"] === "string" ? recu["summary_xml"] : "";
    if (compresse && summary) {
      const apres = countOr(stats["tokens_after"], 0);
      const turns = recu["turns_compressed"];
      const ledger = recu["ledger_block"];
      const etatMsg = buildStateSystemMessage(
        summary,
        countOr(recu["round"], 1),
        countOr(recu["covered_turns"], 0),
        typeof turns === "number" ? turns : null,
        typeof ledger === "string" ? ledger : "",
      );
      const jalon: Dict = {
        role: "notice",
        kind: "compaction",
        ts: versFlottantPy(Date.now() / 1000),
        round: countOr(recu["round"], 1),
        tokens_after: apres,
        content: `Conversation compactée — contexte ≈ ${milliers(apres)} tokens`,
        summary: safeSlice(summary, 0, 12000),
      };
      const nouveaux = [etatMsg, ...stripSummaryMessages(persistes), jalon];
      try {
        const ok = await upsertChat(
          dep.base,
          uid,
          chatId,
          chat.title || "Nouveau chat",
          nouveaux,
          Date.now() / 1000,
          chat.updated_at,
        );
        if (!ok) {
          rep.code(409);
          return reponseJsonPy(rep, { ok: false, compressed: false, reason: "chat_modified" });
        }
        try {
          await clearChatCtxUsage(dep.base, uid, chatId);
        } catch (e) {
          log.debug(`[chat_manual.ctx_usage] ${String(e)}`);
        }
      } catch (e) {
        log.warn(`[chat_manual] persist post-compression échoué : ${String(e)}`);
        rep.code(500);
        return reponseJsonPy(rep, { ok: false, compressed: false, reason: "persist_failed" });
      }
    }
    const get = (k: string): unknown => (k in stats ? stats[k] : null);
    return reponseJsonPy(rep, {
      ok: true,
      compressed: compresse,
      reason: get("reason"),
      stats: {
        tokens_before: get("tokens_before"),
        tokens_after: get("tokens_after"),
        tokens_saved: get("tokens_saved"),
        tokens_estimated: get("tokens_estimated"),
        turns_compressed: get("turns_compressed"),
        round: countOr(stats["round"], 0) || roundOf(etat),
        max: maxParChat(userMax),
        duration_ms: countOr(stats["duration_ms"], 0) || Math.trunc((Date.now() / 1000 - t0) * 1000),
        path: get("path"),
        summary_xml: safeSlice(summary, 0, 12000),
      },
    });
  } finally {
    manualCompressionEnd(uid, chatId);
  }
}

export function creerFamilleChatCompression(dep: DependancesChatCompression): Famille {
  return {
    nom: "chat-compression",
    routes: [
      route("GET", "/api/chat/:chat_id/compression-state", (req, rep) => etatCompression(dep, req, rep)),
      route("POST", "/api/chat/:chat_id/compress", (req, rep) => compresser(dep, req, rep)),
    ],
  };
}

export const module: CoreModule = {
  name: "chat-compression",
  routes: (ctx) => creerFamilleChatCompression({ base: ctx.base }),
};
