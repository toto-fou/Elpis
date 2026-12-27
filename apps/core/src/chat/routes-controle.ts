// SPDX-License-Identifier: MIT
/** apps/core/src/chat/routes-controle.ts — control of a running turn: "Answer now", Stop, stop of a sub-agent, state and NDJSON follow-up of the run. */
import { getUsernameById, metaSession, revaliderFlux } from "@elpis/auth";
import type { DependancesAuth } from "@elpis/auth";
import { CancelledError, HttpError } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { config } from "@elpis/config";
import {
  schemaCorpsAnnulation,
  schemaCorpsAnnulationTache,
  schemaCorpsCompressionObsolete,
  schemaCorpsFinRaisonnement,
} from "@elpis/contracts";
import type { Base } from "@elpis/db";
import { ouvrirFlux, parseBody, parseParams, textParam } from "@elpis/http";
import type { FastifyReply, FastifyRequest } from "fastify";

import { getChat } from "./stockage";
import { guardRevalidation } from "../events/revalidation-guard";
import { journal } from "../journal";
import { getLlmClient } from "../llm/client-http";
import { engineCaps } from "../llm/providers/llama-capacites";
import { endReasoning } from "../llm/providers/llama-flux";
import { BUILTIN_KEY, resolveEngineForUser } from "../llm/moteurs";
import { cancelChild } from "../tools/builtin/task/registre";
import { getRun } from "../routines/store";
import { processScheduler } from "../routines/scheduler";
import type { DefinitionRoute, Famille, Traitement } from "../routes";
import {
  controleRaisonnementDuProcess,
  getActiveChatTask,
  isGenerationActive,
  markChatCancelled,
  tachesSansChat,
} from "../turn/etat";
import { cancelEngineStream } from "../turn/evenements";
import { currentRun, heureJournal, listActiveChatIds } from "../turn/journal-run";
import { ENTETES_NDJSON, ligneNdjson } from "../turn/ndjson";
import { jobsTour } from "../turn/ports-jobs";
import { evenementsDuRun, preparerSuivi } from "../turn/suivi-run";
import { requestAccountId } from "../accounts/routes";
import type { CoreModule } from "../core-module";

const log = journal("uvicorn.error");
/** Key of a routine run (`runChatKey`): its stop goes through the scheduler, which holds its own flags. */
const RUN_DE_ROUTINE = /^routine:(-?\d+):run:(-?\d+)$/u;

interface DependancesChatControle {
  readonly base: Base;
  readonly auth: DependancesAuth;
  readonly arret?: AbortSignal | undefined;
}

function route(methode: "GET" | "POST", chemin: string, traiter: Traitement): DefinitionRoute {
  return { methode, chemin, processus: ["main"], acces: "session", traiter };
}

function chatDuChemin(req: FastifyRequest): string {
  return parseParams(req, { path: { chat_id: textParam() } }).path.chat_id;
}

/** Closes the reasoning of the running completion on the server that carries it (resolved again for the caller); `ok: false` and a reason otherwise. */
async function reasoningEnd(dep: DependancesChatControle, req: FastifyRequest): Promise<Dict> {
  const uid = requestAccountId(req);
  const chatId = parseBody(req, schemaCorpsFinRaisonnement.optional())?.chat_id ?? "";
  if (!chatId) return { ok: false, reason: "no_chat" };
  if (!(await getChat(dep.base, uid, chatId))) throw new HttpError(404, "chat_not_found");
  if (!config.LLAMA_REASONING_CONTROL) return { ok: false, reason: "disabled" };
  const entree = controleRaisonnementDuProcess.getCompletion(chatId);
  if (entree === null) return { ok: false, reason: "no_active_completion" };
  const engine = await resolveEngineForUser(uid, entree.engine_key || BUILTIN_KEY);
  if (engine === null || !engine.profil.capacites.fluxReprenable) return { ok: false, reason: "unsupported" };
  if (!(await engineCaps("", { engine })).reasoningControl) return { ok: false, reason: "unsupported" };
  const base = engine.baseRoot;
  const client = engine.isBuiltin ? getLlmClient() : getLlmClient(base);
  const auth = engine.headerDict();
  const ok = await endReasoning(client, base, entree.completion_id || "", entree.model || "", {
    headers: Object.keys(auth).length ? auth : null,
  });
  log.info(
    `[reasoning_end] user=${uid} chat=${Array.from(chatId).slice(0, 12).join("")} → ${ok ? "ok" : "refused"}`,
  );
  return { ok, reason: ok ? "" : "engine_refused" };
}

/** Stop: cancellation flag, controller of the turn aborted, engine session stopped; without `chat_id`, only the turns without a chat. */
/** Stop of a routine run: only if it belongs to the account and to this routine. */
async function arreterRoutine(base: Base, uid: number, chatId: string): Promise<void> {
  const m = RUN_DE_ROUTINE.exec(chatId);
  const planificateur = processScheduler();
  if (!m || planificateur === null) return;
  const [routineId, runId] = [Number(m[1]), Number(m[2])];
  try {
    const run = await getRun(base, runId, uid);
    if (run && run.routine_id === routineId) planificateur.requestStop(uid, routineId, runId);
  } catch (e) {
    log.debug(`[chat_cancel.routine] ${String(e)}`);
  }
}

async function cancel(dep: DependancesChatControle, req: FastifyRequest): Promise<Dict> {
  const uid = requestAccountId(req);
  const chatId = parseBody(req, schemaCorpsAnnulation.optional())?.chat_id;
  if (chatId) {
    markChatCancelled(uid, chatId);
    jobsTour()?.arretUtilisateur(uid, chatId);
    const tache = getActiveChatTask(uid, chatId);
    const court = Array.from(chatId).slice(0, 12).join("");
    if (tache !== null && !tache.signal.aborted) {
      tache.abort(new CancelledError("chat canceled"));
      log.info(`[chat_cancel] User ${uid} chat=${court}: turn aborted`);
    } else log.info(`[chat_cancel] User ${uid} chat=${court}: no running turn`);
    await arreterRoutine(dep.base, uid, chatId);
    await cancelEngineStream(uid, chatId);
  } else {
    markChatCancelled(uid, "__none__");
    let annules = 0;
    for (const t of tachesSansChat(uid)) {
      if (t.signal.aborted) continue;
      t.abort(new CancelledError("chat canceled"));
      annules += 1;
    }
    log.warn(
      `[chat_cancel] User ${uid}: call WITHOUT chat_id (legacy), ${annules} legacy task(s) canceled. ` +
        "The client should pass chat_id.",
    );
  }
  return { status: "cancelled" };
}

async function taskCancel(dep: DependancesChatControle, req: FastifyRequest): Promise<Dict> {
  const uid = requestAccountId(req);
  const childId = parseBody(req, schemaCorpsAnnulationTache).child_id;
  if (!childId) throw new HttpError(400, "child_id required");
  const username = (await getUsernameById(dep.base, uid)) || `user_${uid}`;
  const active = cancelChild(username, childId);
  log.info(`[task_cancel] user=${username} child=${childId} active=${active}`);
  return { status: "cancelled", active };
}

/** Obsolete: the server compresses during the stream; gives the messages back as they are. */
function compress(req: FastifyRequest): Dict {
  const uid = requestAccountId(req);
  const body = parseBody(req, schemaCorpsCompressionObsolete.optional());
  const messages = body !== undefined && Object.hasOwn(body, "messages") ? body.messages : [];
  log.info(
    `[/api/chat/compress DEPRECATED] call ignored — user=${uid}, ${Array.isArray(messages) ? messages.length : 0} msgs — compression is now backend-only and automatic.`,
  );
  return {
    ok: true,
    compressed: false,
    messages,
    deprecated: true,
    reason: "Server-side compression now runs automatically during chat streaming.",
  };
}

/** Whether a generation runs, and what it takes to reattach to the run (journal not finished), with the server's clock to read its timestamps. */
function generationStatus(req: FastifyRequest): Dict {
  const uid = requestAccountId(req);
  const chatId = chatDuChemin(req);
  let running = isGenerationActive(uid, chatId);
  const out: Dict = { generation_running: running, run_id: null, resumable: false };
  try {
    const cur = currentRun(uid, chatId);
    if (cur !== null && cur.ended) out["generation_running"] = running = false;
    if (cur !== null && running) {
      Object.assign(out, {
        run_id: cur.run_id,
        resumable: true,
        started_at: cur.started_at ?? null,
        server_now: heureJournal(),
        base_count: cur.base_count ?? null,
        is_continue: cur.is_continue,
        user_message: cur.user_message,
        engine_key: cur.engine_key,
      });
    }
  } catch (e) {
    log.debug(`[chat.generation_status.journal] ${String(e).slice(0, 120)}`);
  }
  return out;
}

/** Replays then follows the run as NDJSON; the folder is indexed by the account of the SESSION (never another account's run). */
async function runEvents(
  dep: DependancesChatControle,
  req: FastifyRequest,
  rep: FastifyReply,
): Promise<void> {
  const uid = requestAccountId(req);
  const { path, query } = parseParams(req, {
    path: { chat_id: textParam() },
    query: { run_id: textParam().optional(), from: textParam().optional() },
  });
  const suivi = preparerSuivi(uid, path.chat_id, query.run_id ?? null, query.from ?? null);
  const loginTs = req.session.get("_login_ts");
  const sid = req.session.get("_sid");
  const meta = metaSession(req.session);
  const sortie = ouvrirFlux(rep, ENTETES_NDJSON, dep.arret);
  try {
    const flux = evenementsDuRun(suivi, {
      signal: sortie.signal,
      revalider: guardRevalidation(() => revaliderFlux(dep.auth, uid, loginTs, sid, meta), "[run/events]"),
    });
    for await (const ev of flux) {
      if (sortie.signal.aborted) break;
      await sortie.ecrire(ligneNdjson(ev));
    }
  } catch (e) {
    log.warn(`[run/events] follow-up interrupted: ${String(e).slice(0, 160)}`);
  } finally {
    sortie.fermer();
  }
}

export function creerFamilleChatControle(dep: DependancesChatControle): Famille {
  return {
    nom: "chat-controle",
    routes: [
      route("POST", "/api/chat/reasoning-end", (req) => reasoningEnd(dep, req)),
      route("POST", "/api/chat/cancel", (req) => cancel(dep, req)),
      route("POST", "/api/chat/task-cancel", (req) => taskCancel(dep, req)),
      route("POST", "/api/chat/compress", (req) => compress(req)),
      route("GET", "/api/chat/:chat_id/generation-status", (req) => generationStatus(req)),
      route("GET", "/api/chats/active-runs", (req) => ({
        chat_ids: listActiveChatIds(requestAccountId(req)),
      })),
      route("GET", "/api/chat/:chat_id/run/events", (req, rep) => runEvents(dep, req, rep)),
    ],
  };
}

export const module: CoreModule = {
  name: "chat-control",
  routes: (ctx) => creerFamilleChatControle({ base: ctx.base, auth: ctx.auth, arret: ctx.cycle.signalArret }),
};
