// SPDX-License-Identifier: MIT
/** apps/core/src/images/edit.ts — AI edit of an image of the account (an instruction, alone or on a painted zone): checks first, then the instruction rewritten by the main model when asked, then the shared generation service (queue, slots, cancellation), the variants stored as pending versions of the original, the progress as NDJSON lines; the client leaving cancels the job. */
import { readFileSync } from "node:fs";

import { bestEffortDetached, HttpError } from "@elpis/common";
import type { Dict } from "@elpis/common";
import type { ImageEditEvent, imageEditBodySchema } from "@elpis/contracts";
import type { Base } from "@elpis/db";
import { ouvrirFlux } from "@elpis/http";
import { prepareMask, prepareSource, SOURCE_MAX_BYTES, UPLOAD_MAX_BYTES } from "@elpis/images";
import type { FastifyReply } from "fastify";
import type { z } from "zod";

import { journal } from "../journal";
import { useLlmTarget } from "../llm/cible";
import type { LlmTarget } from "../llm/cible";
import { usageScope } from "../observability/usage-contexte";
import { ENTETES_NDJSON } from "../turn/ndjson";
import { userAllowed } from "./acces";
import { dataUrlBytes, httpErrorOf, ImageError } from "./base";
import type { ImageRequest, InfoProgres } from "./base";
import { effectiveMaxN, features, getImageConfig, imageReady, sizeForSource } from "./config";
import type { ConfigImage } from "./config";
import { readEngineLimits } from "./engine-reply-schema";
import { enhancePrompt } from "./enhance";
import { resolveEnhanceTarget } from "./enhance-target";
import { getImage, itemsByIds, purgePending, requestsOf, rootOf } from "./magasin";
import type { StoredImage } from "./rows-schema";
import { buildRequest, capabilities, generateAndStore, ProgressTracker } from "./service";

const log = journal("image");

/** Strength of a zone edit: the zone is redrawn, the reference image keeps the rest. */
const MASK_STRENGTH = 0.95;
/** Silence after which the last event is sent again, so that no proxy closes a long wait. */
const HEARTBEAT_MS = 15_000;

type EditBody = z.output<typeof imageEditBodySchema>;

/** An edit ready to run: the engine, its capabilities, the request and the original its variants belong to. */
type EditJob = {
  readonly base: Base;
  readonly uid: number;
  readonly cfg: ConfigImage;
  readonly caps: Dict;
  readonly req: ImageRequest;
  readonly root: StoredImage;
  readonly prompt: string;
  /** Requests of the edited image, oldest first. */
  readonly earlier: readonly string[];
  /** The main model that rewrites the instruction; `null`: sent as typed. */
  readonly enhancer: { readonly target: LlmTarget; readonly model: string | null } | null;
};

/** The main model asked to rewrite the instruction, once the account is known to have access to it. */
async function enhancerOf(
  base: Base,
  uid: number,
  cfg: ConfigImage,
  body: EditBody,
): Promise<EditJob["enhancer"]> {
  if (body.enhance === undefined || !cfg.enhance_enabled) return null;
  const picked = {
    model: body.enhance.model || null,
    connector_id: Number(body.enhance.connector_id) || null,
  };
  return { target: await resolveEnhanceTarget(base, uid, picked), model: picked.model };
}

/** The checks of an edit (engine ready, account allowed, image of the account, feature announced, mask readable) and its request; `null` when the account has no such image; an `HttpError` otherwise. */
export async function prepareEdit(
  base: Base,
  uid: number,
  imageId: string,
  body: EditBody,
): Promise<EditJob | null> {
  const cfg = getImageConfig();
  if (!imageReady(cfg))
    throw new HttpError(503, { code: "unavailable", message: "No image engine is configured." });
  if (!(await userAllowed(base, uid, cfg)))
    throw new HttpError(403, { code: "forbidden", message: "Image generation is not open to your account." });
  const image = await getImage(base, uid, imageId);
  const root = image === null ? null : await rootOf(base, uid, image.id);
  if (image === null || root === null) return null;
  await purgePending(base, uid);
  try {
    const caps = await capabilities(cfg);
    const can = features(cfg, caps);
    if (body.mask === undefined ? !can.edit : !can.mask)
      throw new HttpError(409, {
        code: "unsupported",
        message:
          body.mask === undefined
            ? "This image engine cannot edit an image from an instruction."
            : "This image engine cannot repaint a zone.",
      });
    const limits = readEngineLimits(caps);
    const [width, height] = sizeForSource(cfg, limits, image.width, image.height);
    const n = Math.min(body.n, effectiveMaxN(cfg), limits.max_batch_count || body.n);
    const req = await buildRequest(cfg, body.prompt, { size: `${width}x${height}`, n }, caps);
    req.initImage = await prepareSource(readFileSync(image.path), width, height, UPLOAD_MAX_BYTES);
    req.editMode = "ref";
    if (body.mask !== undefined) {
      const form = cfg.provider === "openai" ? "alpha" : "gray";
      req.maskImage = await prepareMask(
        dataUrlBytes(body.mask, SOURCE_MAX_BYTES, "Mask"),
        width,
        height,
        form,
      );
      req.strength = MASK_STRENGTH;
    }
    const enhancer = await enhancerOf(base, uid, cfg, body);
    return { base, uid, cfg, caps, req, root, prompt: body.prompt, earlier: requestsOf(image), enhancer };
  } catch (e) {
    if (!(e instanceof ImageError)) throw e;
    if (e.detail) log.info(`[images] edit refused: ${e.message} (${e.detail})`);
    throw httpErrorOf(e);
  }
}

/** The instruction rewritten by the main model, which knows what the image was made from; `""` when it stays as typed. */
async function rewrite(
  job: EditJob,
  enhancer: NonNullable<EditJob["enhancer"]>,
  signal: AbortSignal,
): Promise<string> {
  const chatId = job.root.chat_id ?? "";
  const { prompt } = await usageScope("chat", { userId: job.uid, originId: chatId }, () =>
    useLlmTarget(enhancer.target, () =>
      enhancePrompt(job.prompt, {
        model: enhancer.model,
        chatId,
        edited: { requests: job.earlier, zone: job.req.maskImage !== null },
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
): ImageEditEvent {
  if (state === "queued" || state === "waiting")
    return { event: "queued", position: Number.isSafeInteger(position) ? Number(position) : null };
  return { event: "progress", status: state, pct: info?.pct ?? null };
}

/** What the client reads of a failed edit: the image error's message, a generic one for anything else (logged). */
function errorMessage(e: unknown): string {
  if (e instanceof ImageError) {
    if (e.detail) log.warn(`[images] edit failed: ${e.message} (${e.detail})`);
    return e.message;
  }
  log.error({ err: e }, "[images] edit failed: unexpected error");
  return "Image edit failed.";
}

/** Runs the edit and streams its events (`queued`, `progress`, then `done` with the pending variants or `error`); the client leaving or `stop` cancels it. */
export async function streamEdit(job: EditJob, rep: FastifyReply, stop?: AbortSignal): Promise<void> {
  const out = ouvrirFlux(rep, ENTETES_NDJSON, stop);
  const cancel = new AbortController();
  const onClose = (): void => cancel.abort();
  out.signal.addEventListener("abort", onClose, { once: true });
  if (out.signal.aborted) cancel.abort();
  let last: ImageEditEvent = { event: "queued", position: null };
  const send = (ev: ImageEditEvent): Promise<void> => {
    last = ev;
    return out.ecrire(JSON.stringify(ev) + "\n");
  };
  const heartbeat = setInterval(
    () => bestEffortDetached("[images] edit heartbeat", () => out.ecrire(JSON.stringify(last) + "\n")),
    HEARTBEAT_MS,
  );
  try {
    await send(last);
    let revised = "";
    if (job.enhancer !== null) {
      await send({ event: "progress", status: "enhancing", pct: null });
      revised = await rewrite(job, job.enhancer, cancel.signal);
      if (revised) job.req.prompt = revised;
    }
    const { refs } = await generateAndStore(job.cfg, job.req, {
      userId: job.uid,
      chatId: job.root.chat_id,
      prompt: job.prompt,
      caps: job.caps,
      onProgress: (state, position, info) => send(progressEvent(state, position, info)),
      signal: cancel.signal,
      tracker: new ProgressTracker(job.req),
      base: job.base,
      extra: revised ? { revised_prompt: revised } : null,
      earlier: job.earlier,
      lineage: { parentId: job.root.id, source: "edited", pending: true },
    });
    const variants = await itemsByIds(
      job.base,
      job.uid,
      refs.map((r) => r.id),
    );
    await send({ event: "done", variants });
  } catch (e) {
    if (!cancel.signal.aborted) await send({ event: "error", message: errorMessage(e) });
  } finally {
    clearInterval(heartbeat);
    out.signal.removeEventListener("abort", onClose);
    out.fermer();
  }
}
