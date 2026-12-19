// SPDX-License-Identifier: MIT
/** apps/core/src/images/job.ts — a checked request of the Studio (a creation, an edit or a video) run to its end: text rewritten by the main model when asked, then the shared generation service (queue, slots, cancellation), its events handed on, as NDJSON lines for a creation or an edit, which the client leaving cancels. */
import { bestEffortDetached, HttpError } from "@elpis/common";
import type { Dict } from "@elpis/common";
import type { imageEditBodySchema, ImageJobEvent } from "@elpis/contracts";
import type { Base } from "@elpis/db";
import { ouvrirFlux } from "@elpis/http";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { z } from "zod";

import { journal } from "../journal";
import { useLlmTarget } from "../llm/cible";
import type { LlmTarget } from "../llm/cible";
import { usageScope } from "../observability/usage-contexte";
import { watchSession } from "../relay/session-watch";
import type { SessionWatch } from "../relay/session-watch";
import { ENTETES_NDJSON } from "../turn/ndjson";
import { userAllowed } from "./acces";
import { httpErrorOf, ImageError } from "./base";
import type { ImageRequest, InfoProgres } from "./base";
import { getImageConfig, imageReady } from "./config";
import type { ConfigImage } from "./config";
import { enhancePrompt } from "./enhance";
import { resolveEnhanceTarget } from "./enhance-target";
import { itemsByIds } from "./magasin";
import type { ImageLineage } from "./magasin";
import { generateAndStore, ProgressTracker } from "./service";

const log = journal("image");

/** Silence after which the last event is sent again, so that no proxy closes a long wait. */
const HEARTBEAT_MS = 15_000;

/** The main model that rewrites a text, and the model id picked for it. */
interface Enhancer {
  readonly target: LlmTarget;
  readonly model: string | null;
}

/** A job ready to run: the engine, its capabilities, the request, and where its images go. */
export interface ImageJob {
  readonly base: Base;
  readonly uid: number;
  readonly cfg: ConfigImage;
  readonly caps: Dict;
  readonly req: ImageRequest;
  /** The text as typed. */
  readonly prompt: string;
  /** `null`: sent as typed. */
  readonly enhancer: Enhancer | null;
  /** Requests of the image edited or animated, oldest first; `null` for a new image. */
  readonly earlier: readonly string[] | null;
  readonly chatId: string | null;
  readonly lineage: ImageLineage;
  /** Kept with the parameters of the result. */
  readonly extra?: Dict;
}

/** The engine's configuration, once it is ready and open to the account. */
export async function openEngine(base: Base, uid: number): Promise<ConfigImage> {
  const cfg = getImageConfig();
  if (!imageReady(cfg))
    throw new HttpError(503, { code: "unavailable", message: "No image engine is configured." });
  if (!(await userAllowed(base, uid, cfg)))
    throw new HttpError(403, { code: "forbidden", message: "Image generation is not open to your account." });
  return cfg;
}

/** The main model asked to rewrite the text, once the account is known to have access to it. */
export async function enhancerOf(
  base: Base,
  uid: number,
  cfg: ConfigImage,
  picked: z.output<typeof imageEditBodySchema>["enhance"],
): Promise<Enhancer | null> {
  if (picked === undefined || !cfg.enhance_enabled) return null;
  const model = picked.model || null;
  const connectorId = Number(picked.connector_id) || null;
  return { target: await resolveEnhanceTarget(base, uid, { model, connector_id: connectorId }), model };
}

/** Runs the checks of a job: an image error becomes its HTTP refusal, its detail logged. */
export async function checked(what: string, checks: () => Promise<ImageJob>): Promise<ImageJob> {
  try {
    return await checks();
  } catch (e) {
    if (!(e instanceof ImageError)) throw e;
    if (e.detail) log.info(`[images] ${what} refused: ${e.message} (${e.detail})`);
    throw httpErrorOf(e);
  }
}

/** The text rewritten by the main model, which knows what the image edited or animated was made from; `""` when it stays as typed. */
async function rewrite(job: ImageJob, enhancer: Enhancer, signal: AbortSignal): Promise<string> {
  const chatId = job.chatId ?? "";
  const { prompt } = await usageScope("chat", { userId: job.uid, originId: chatId }, () =>
    useLlmTarget(enhancer.target, () =>
      enhancePrompt(job.prompt, {
        model: enhancer.model,
        chatId,
        ...(job.req.video === null
          ? { edited: job.earlier && { requests: job.earlier, zone: job.req.maskImage !== null } }
          : { video: { start: job.earlier } }),
        signal,
      }),
    ),
  );
  return prompt ?? "";
}

/** `queued` while the engine or a slot makes the job wait, `progress` otherwise. */
function progressEvent(
  state: string,
  position: unknown,
  info: InfoProgres | null | undefined,
): ImageJobEvent {
  if (state === "queued" || state === "waiting")
    return { event: "queued", position: Number.isSafeInteger(position) ? Number(position) : null };
  return { event: "progress", status: state, pct: info?.pct ?? null };
}

/** What the client reads of a failed job: the image error's message, a generic one for anything else (logged). */
function errorMessage(e: unknown): string {
  if (e instanceof ImageError) {
    if (e.detail) log.warn(`[images] job failed: ${e.message} (${e.detail})`);
    return e.message;
  }
  log.error({ err: e }, "[images] job failed: unexpected error");
  return "Generation failed.";
}

/** Runs the job and hands its events on: `queued`, `progress`, then `done` with the images or `error`; nothing more once `signal` has stopped it. */
export async function runJob(
  job: ImageJob,
  send: (event: ImageJobEvent) => Promise<void> | void,
  signal: AbortSignal,
): Promise<void> {
  try {
    await send({ event: "queued", position: null });
    let revised = "";
    if (job.enhancer !== null) {
      await send({ event: "progress", status: "enhancing", pct: null });
      revised = await rewrite(job, job.enhancer, signal);
      if (revised) job.req.prompt = revised;
    }
    const { refs } = await generateAndStore(job.cfg, job.req, {
      userId: job.uid,
      chatId: job.chatId,
      prompt: job.prompt,
      caps: job.caps,
      onProgress: (state, position, info) => send(progressEvent(state, position, info)),
      signal,
      tracker: new ProgressTracker(job.req),
      base: job.base,
      extra: { ...job.extra, ...(revised ? { revised_prompt: revised } : {}) },
      earlier: job.req.video === null ? job.earlier : null,
      lineage: job.lineage,
    });
    const images = await itemsByIds(
      job.base,
      job.uid,
      refs.map((r) => r.id),
    );
    await send({ event: "done", images });
  } catch (e) {
    if (!signal.aborted) await send({ event: "error", message: errorMessage(e) });
  }
}

/** Runs the job and streams its events; the client leaving, the end of its session or `stop` cancels it. */
export async function streamJob(
  job: ImageJob,
  req: FastifyRequest,
  rep: FastifyReply,
  dep: SessionWatch & { readonly stop?: AbortSignal },
): Promise<void> {
  const out = ouvrirFlux(rep, ENTETES_NDJSON, dep.stop);
  const ended = new AbortController();
  const stopWatching = watchSession(dep, job.uid, req, () => ended.abort(), "[images]");
  let last: ImageJobEvent = { event: "queued", position: null };
  const send = (ev: ImageJobEvent): Promise<void> => {
    last = ev;
    return out.ecrire(JSON.stringify(ev) + "\n");
  };
  const heartbeat = setInterval(
    () => bestEffortDetached("[images] job heartbeat", () => out.ecrire(JSON.stringify(last) + "\n")),
    HEARTBEAT_MS,
  );
  try {
    await runJob(job, send, AbortSignal.any([out.signal, ended.signal]));
  } finally {
    clearInterval(heartbeat);
    stopWatching();
    out.fermer();
  }
}
