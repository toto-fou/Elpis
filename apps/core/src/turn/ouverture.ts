// SPDX-License-Identifier: MIT
/** apps/core/src/turn/ouverture.ts — ouverture d'un tour, par la route de chat ou par le réveilleur des jobs : admission (409 compression ou génération en cours), préparation, verrou de présence et passation (chatbot_app/routes/chats.py). */
import { accesPerimeDe, compteSuspendu, ligneAcces, ligneUtilisateur } from "@elpis/auth";
import type { PorteFraicheur } from "@elpis/auth";
import { HttpError } from "@elpis/common";
import type { Dict } from "@elpis/common";
import type { Base } from "@elpis/db";

import { getChat } from "../chat/stockage";
import { journal } from "../journal";
import {
  acquireGenPresence,
  handoverRebaselineOk,
  manualCompressionActive,
  reserverVerrou,
  sweepPendingGenLocks,
} from "./admission";
import { isChatCancelled, isGenerationActive } from "./etat";
import { jobsTour } from "./ports-jobs";
import type { OrigineReveil } from "./ports-jobs";
import { prepareTurn } from "./preparation";
import type { PersistBaseline, TurnPlan, TurnResources } from "./preparation";
import { parseTurnBody } from "./turn-body-schema";
import type { TurnBody } from "./turn-body-schema";

const log = journal("uvicorn.error");

export interface DependancesOuverture {
  readonly base: Base;
  /** Attente entre deux sondes d'une génération en cours (tests). */
  readonly dormir?: (s: number) => Promise<void>;
  /** Fraîcheurs et mode local : un réveil d'un compte à l'accès périmé est refusé. */
  readonly acces?: PorteFraicheur;
}

/** Tour ouvert : préparé, verrou de présence pris et réservé jusqu'à sa réclamation par le tour. */
export interface TourOuvert {
  readonly plan: TurnPlan;
  readonly res: TurnResources;
  readonly base: PersistBaseline;
}

/** Gardes communes aux tours (texte, « Images » et réveils) : compte suspendu (403), compression ou génération en cours (409) ; rend le chat demandé. */
export async function admettreTour(dep: DependancesOuverture, uid: number, data: TurnBody): Promise<string> {
  if (compteSuspendu(await ligneUtilisateur(dep.base, uid))) throw new HttpError(403, "account_suspended");
  const dormir = dep.dormir ?? ((s: number) => new Promise<void>((ok) => setTimeout(ok, s * 1000)));
  const chatId = data.chat_id;
  if (chatId && manualCompressionActive(uid, chatId)) throw new HttpError(409, "compression_running");
  sweepPendingGenLocks();
  if (chatId && !isChatCancelled(uid, chatId) && isGenerationActive(uid, chatId)) {
    let libre = false;
    for (let i = 0; i < 6 && !libre; i++) {
      await dormir(0.1);
      libre = isChatCancelled(uid, chatId) || !isGenerationActive(uid, chatId);
    }
    if (!libre) throw new HttpError(409, "generation_running");
  }
  return chatId;
}

/** Gardes et préparation avant le flux ; lève HttpError tant que rien n'est rendu au client (événements de jobs pris alors rendus). */
export async function ouvrirTour(
  dep: DependancesOuverture,
  uid: number,
  data: Dict,
  reveil: OrigineReveil | null = null,
): Promise<TourOuvert> {
  if (
    reveil !== null &&
    (await accesPerimeDe(dep.acces ?? {}, await ligneAcces(dep.base, uid), Date.now() / 1000))
  )
    throw new HttpError(403, "account_recheck");
  const turnBody = parseTurnBody(data);
  const chatId = await admettreTour(dep, uid, turnBody);
  const [plan, res, base] = await prepareTurn({ base: dep.base }, turnBody, uid, chatId, reveil);
  try {
    const passation: boolean[] = [];
    const jeton = await acquireGenPresence(uid, plan.chatId, passation);
    if (passation.length && !plan.chatReadFailed) {
      try {
        const frais = await getChat(dep.base, uid, plan.chatId);
        if (frais && handoverRebaselineOk(base.messages, frais.messages)) {
          base.updatedAt = frais.updated_at;
          base.messages = frais.messages;
          base.title = frais.title;
        }
      } catch (e) {
        log.debug(`[chat.handover_rebaseline] ${String(e)}`);
      }
    }
    reserverVerrou(uid, plan.chatId, jeton);
  } catch (e) {
    // Only what this attempt took: another one of the same turn may hold the rest.
    if (plan.jobSuffix)
      jobsTour()?.finTour(uid, plan.chatId, plan.runId, { message: false, reponse: false, suffixe: false });
    throw e;
  }
  return { plan, res, base };
}
