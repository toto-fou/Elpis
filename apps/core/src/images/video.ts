// SPDX-License-Identifier: MIT
/** apps/core/src/images/video.ts — videos of the Studio: the checks of a request (a description, or the movement to give an image of the account), and the account's job, which goes on without the page, one at a time. */
import { bestEffortDetached, HttpError } from "@elpis/common";
import type { ImageJobEvent, VideoJobResponse, videoGenerateBodySchema } from "@elpis/contracts";
import type { Base } from "@elpis/db";
import type { z } from "zod";

import { ImageError } from "./base";
import { getVideoConfig, imageReady, videoFps } from "./config";
import { readEngineFeatures } from "./engine-reply-schema";
import { checked, enhancerOf, openEngine, runJob } from "./job";
import type { ImageJob } from "./job";
import { readSource } from "./magasin";
import { buildRequest, capabilities } from "./service";

const refusal = (message: string): ImageError => new ImageError(message, { code: "invalid", status: 400 });

/** The checks of a video and its request; `null` when the account has no such start image; an `HttpError` when one fails. */
export async function prepareVideo(
  base: Base,
  uid: number,
  body: z.output<typeof videoGenerateBodySchema>,
): Promise<ImageJob | null> {
  const images = await openEngine(base, uid);
  const { engine: cfg, max_seconds } = getVideoConfig();
  if (!imageReady(cfg))
    throw new HttpError(503, { code: "unavailable", message: "No video engine is configured." });
  const { prompt, enhance, seconds, start_image, ...options } = body;
  const start = start_image === undefined ? null : await readSource(base, uid, start_image);
  if (start_image !== undefined && start === null) return null;
  return checked("video", async () => {
    if (seconds > max_seconds) throw refusal(`A video lasts ${max_seconds} s at most.`);
    const caps = await capabilities(cfg);
    if (start !== null && !readEngineFeatures(caps).init_image)
      throw refusal("The loaded video model does not start from an image.");
    const fps = videoFps(caps);
    return {
      base,
      uid,
      cfg,
      caps,
      req: {
        ...(await buildRequest(cfg, prompt, options, caps, start?.bytes ?? null)),
        video: { frames: Math.round(seconds * fps) + 1, fps },
      },
      prompt,
      enhancer: await enhancerOf(base, uid, images, enhance),
      earlier: start?.requests ?? null,
      chatId: null,
      lineage: { parentId: null, source: "generated", pending: false },
      ...(start_image === undefined ? {} : { extra: { start_image } }),
    };
  });
}

interface VideoRun {
  readonly prompt: string;
  readonly startedAt: number;
  readonly cancel: AbortController;
  state: ImageJobEvent;
}

/** The last job of each account: running, or ended until the next one starts. */
const runs = new Map<number, VideoRun>();

const isRunning = (run: VideoRun | undefined): boolean =>
  run?.state.event === "queued" || run?.state.event === "progress";

/** Starts the account's video; 409 while another one runs. The end of the process stops it. */
export function startVideo(job: ImageJob, stop?: AbortSignal): void {
  if (isRunning(runs.get(job.uid)))
    throw new HttpError(409, { code: "busy", message: "A video is already being created for your account." });
  const run: VideoRun = {
    prompt: job.prompt,
    startedAt: performance.now(),
    cancel: new AbortController(),
    state: { event: "queued", position: null },
  };
  runs.set(job.uid, run);
  const signal = stop === undefined ? run.cancel.signal : AbortSignal.any([run.cancel.signal, stop]);
  bestEffortDetached("[images] video job", () =>
    runJob(
      job,
      (event) => {
        run.state = event;
      },
      signal,
    ),
  );
}

/** Where the account's video stands. */
export function videoOf(uid: number): VideoJobResponse {
  const run = runs.get(uid);
  if (run === undefined) return { job: null };
  const elapsed_s = Math.trunc((performance.now() - run.startedAt) / 1000);
  return { job: { prompt: run.prompt, elapsed_s, state: run.state } };
}

/** Stops and forgets the account's video; `false` when none was running. */
export function stopVideo(uid: number): boolean {
  const run = runs.get(uid);
  run?.cancel.abort();
  runs.delete(uid);
  return isRunning(run);
}
