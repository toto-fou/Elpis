// SPDX-License-Identifier: MIT
/** apps/core/src/images/sdcpp.ts — native `/sdcpp/v1` API of sd-server, images and videos: submission, polling of the job (queue, real progress), cancellation. */
import { randomInt } from "node:crypto";

import { trimEndChars, fixedText } from "@elpis/common";

import { t } from "../language";
import { journal } from "../journal";
import { CancelledError } from "../llm/client-http";
import {
  dataUrl,
  decodeB64,
  HINT_ADMIN,
  HORLOGES_SYSTEME,
  ImageError,
  QUEUE_MAX_S,
  toResult,
  unreadableImage,
} from "./base";
import type {
  Horloges,
  ImageCapabilities,
  ImageProvider,
  ImageRequest,
  ImageResult,
  ModeleImage,
  SuiviProgres,
} from "./base";
import {
  parseJobId,
  parseJobState,
  parseResultImages,
  parseResultVideo,
  parseSdcppCapabilities,
} from "./engine-reply-schema";
import { avecClient, fetch, jsonBody, LARGE_BYTES, raiseForStatus } from "./http";
import type { ClientImages } from "./http";

const log = journal("image");
/** Quick polling at first (a Turbo image is out in a few seconds), slower afterwards. */
const POLL_FIRST = 0.5;
const POLL_MAX = 2.0;
/** The only video format asked for: every browser plays it. */
const VIDEO_MIME = "video/webm";
/** Quality of the video file, out of 100. */
const VIDEO_QUALITY = 80;
/** Signature of a WebM file. */
const WEBM = Buffer.from([0x1a, 0x45, 0xdf, 0xa3]);
const TERMINAL = new Set(["completed", "failed", "cancelled"]);

/** Consecutive polls whose reply names no state: the job is then given up (about 40 s at the slowest polling pace). */
const UNREADABLE_POLLS_MAX = 20;

type SdcppOptions = {
  timeoutSec?: number;
  verify?: boolean;
  caPem?: string;
  apiKey?: string;
  horloges?: Horloges;
  /** Polling pace (seconds): first wait and cap. */
  sondage?: { premier: number; max: number };
  /** Read timeouts (seconds): capabilities 10, submission and polling 30, cancellation 5. */
  delais?: Partial<SdcppTimeouts>;
  /** Seed drawn when the request gives none (1 to 2³¹ − 1). */
  tirerGraine?: () => number;
};

type SdcppTimeouts = { capacites: number; sondage: number; annulation: number };
const TIMEOUTS: SdcppTimeouts = { capacites: 10.0, sondage: 30.0, annulation: 5.0 };

const cancelled = (): ImageError => new ImageError("Generation canceled.", { code: "cancelled" });

/** Wait that a Stop interrupts. */
function pause(s: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((ok, ko) => {
    if (signal?.aborted) {
      ko(cancelled());
      return;
    }
    const onStop = (): void => {
      clearTimeout(timer);
      ko(cancelled());
    };
    const timer = setTimeout(
      () => {
        signal?.removeEventListener("abort", onStop);
        ok();
      },
      Math.max(0, s * 1000),
    );
    signal?.addEventListener("abort", onStop, { once: true });
  });
}

export class SdcppProvider implements ImageProvider {
  readonly url: string;
  readonly timeoutSec: number;
  readonly verify: boolean;
  readonly caPem: string;
  private readonly headers: Record<string, string>;
  private readonly clocks: Horloges;
  private readonly polling: { premier: number; max: number };
  private readonly timeouts: SdcppTimeouts;
  private readonly drawSeed: () => number;

  constructor(url: string, options: SdcppOptions = {}) {
    this.url = trimEndChars(url || "", "/");
    this.timeoutSec = Math.trunc(options.timeoutSec ?? 180);
    this.verify = options.verify ?? true;
    this.caPem = options.caPem ?? "";
    this.headers = options.apiKey ? { Authorization: `Bearer ${options.apiKey}` } : {};
    this.clocks = options.horloges ?? HORLOGES_SYSTEME;
    this.polling = options.sondage ?? { premier: POLL_FIRST, max: POLL_MAX };
    this.timeouts = { ...TIMEOUTS, ...options.delais };
    this.drawSeed = options.tirerGraine ?? (() => randomInt(1, 2 ** 31));
  }

  private withClient<T>(timeout: number, fn: (c: ClientImages) => Promise<T>): Promise<T> {
    return avecClient(timeout, { verify: this.verify, caPem: this.caPem }, fn);
  }

  private address(path: string): string {
    if (!this.url) throw new ImageError(`No address configured. ${HINT_ADMIN}`, { code: "unavailable" });
    return this.url + path;
  }

  async capabilities(signal?: AbortSignal): Promise<ImageCapabilities> {
    const r = await this.withClient(this.timeouts.capacites, (c) =>
      fetch(c, "GET", this.address("/sdcpp/v1/capabilities"), { headers: this.headers, signal }),
    );
    raiseForStatus(r, "capabilities");
    const caps = parseSdcppCapabilities(jsonBody(r, "capabilities"));
    if (caps === null)
      throw new ImageError("Unreadable reply: is this really an sd-server?", { code: "engine" });
    return caps;
  }

  async listModels(signal?: AbortSignal): Promise<ModeleImage[]> {
    const name = (await this.capabilities(signal)).model;
    return [{ id: name, label: name || t("server:engine_test.loaded_model") }];
  }

  /** Job payload: steps and cfg stay the model's defaults unless the user changes them; a zone edit sends the source as init and reference image with its mask; a video starts from the init image. */
  buildPayload(req: ImageRequest): Record<string, unknown> {
    const p: Record<string, unknown> = {
      prompt: req.prompt,
      width: req.width,
      height: req.height,
      seed: req.seed,
      ...(req.video === null
        ? { batch_count: Math.max(1, req.n), output_format: "png" }
        : {
            video_frames: req.video.frames,
            fps: req.video.fps,
            output_format: "webm",
            output_compression: VIDEO_QUALITY,
          }),
    };
    if (req.negativePrompt) p["negative_prompt"] = req.negativePrompt;
    if (req.steps > 0) p["sample_params"] = { sample_steps: Math.min(req.steps, 200) };
    if (req.initImage && req.initImage.length > 0) {
      const source = dataUrl(req.initImage);
      if (req.video !== null) p["init_image"] = source;
      else if (req.maskImage !== null) {
        p["init_image"] = source;
        p["ref_images"] = [source];
        p["mask_image"] = dataUrl(req.maskImage);
        p["strength"] = req.strength;
      } else if (req.editMode === "ref") p["ref_images"] = [source];
      else {
        p["init_image"] = source;
        p["strength"] = Number(
          fixedText(Math.min(Math.max(req.strength !== 0 ? req.strength : 0.75, 0.05), 1.0), 2),
        );
      }
    }
    return p;
  }

  /** Computing time counted from its start; the wait in the queue is bounded apart; Stop cancels the job (queued) or gives it up (running). */
  async generate(req: ImageRequest, onProgress: SuiviProgres, signal?: AbortSignal): Promise<ImageResult[]> {
    if (req.seed < 0) req.seed = this.drawSeed();
    const h = this.clocks;
    const kind = req.video === null ? "img_gen" : "vid_gen";
    const submittedAt = h.monotone();
    return this.withClient(this.timeouts.sondage, async (c) => {
      if (signal?.aborted) throw cancelled();
      // Never cut by a Stop: only the answer names the job to cancel.
      const r = await fetch(c, "POST", this.address(`/sdcpp/v1/${kind}`), {
        json: this.buildPayload(req),
        headers: this.headers,
      });
      raiseForStatus(r, kind);
      const jobId = parseJobId(jsonBody(r, kind));
      if (jobId === null) throw new ImageError("Unreadable submission reply.", { code: "engine" });
      let terminal = false;
      let startedAt: number | null = null;
      let last = "";
      let wait = this.polling.premier;
      let pollsWithoutState = 0;
      try {
        for (;;) {
          if (signal?.aborted) throw cancelled();
          const now = h.monotone();
          if (startedAt !== null && now - startedAt > this.timeoutSec)
            throw new ImageError(`Generation too long (over ${this.timeoutSec} s).`, {
              code: "timeout",
            });
          if (startedAt === null && now - submittedAt > QUEUE_MAX_S + this.timeoutSec)
            throw new ImageError("Engine queue too long.", { code: "busy" });
          const rj = await this.request(
            c,
            "GET",
            `/sdcpp/v1/jobs/${encodeURIComponent(jobId)}`,
            { limit: LARGE_BYTES },
            signal,
          );
          if (rj.statusCode === 404 || rj.statusCode === 410) {
            terminal = true;
            throw new ImageError("The engine lost the generation (restarted?).", {
              code: "engine",
              status: rj.statusCode,
            });
          }
          raiseForStatus(rj, "jobs");
          const st = parseJobState(jsonBody(rj, "jobs"));
          if (st === null) throw new ImageError("Unreadable generation state.", { code: "engine" });
          pollsWithoutState = st.status === null ? pollsWithoutState + 1 : 0;
          if (pollsWithoutState >= UNREADABLE_POLLS_MAX)
            throw new ImageError("Unreadable generation state.", { code: "engine" });
          const status = st.status ?? "";
          if (TERMINAL.has(status)) terminal = true;
          if (status === "completed")
            return req.video === null ? this.images(st.result, req) : [this.video(st.result, req)];
          if (status === "failed")
            throw new ImageError(
              req.video === null
                ? "The engine could not generate the image."
                : "The engine could not generate the video.",
              { code: "refused", detail: [...st.error].slice(0, 300).join("") },
            );
          if (status === "cancelled")
            throw new ImageError("Generation canceled by the engine.", { code: "cancelled" });
          const info = st.info;
          if (status === "generating" && startedAt === null) {
            const started = info.started_at;
            let lag = started ? Math.max(0.0, h.murale() - started) : 0.0;
            lag = Math.min(lag, h.monotone() - submittedAt);
            startedAt = h.monotone() - lag;
          }
          const position = st.position;
          const key = JSON.stringify([status, position, info.pct ?? null, info.preview_key ?? null]);
          if (key !== last) {
            last = key;
            delete info.preview_key;
            await onProgress(status || "queued", position, info);
          }
          await pause(wait, signal);
          wait = Math.min(this.polling.max, wait * 1.5);
        }
      } catch (e) {
        if (!terminal) await this.cancel(jobId);
        throw e;
      }
    });
  }

  /** Request of a job: Stop becomes an `ImageError` "cancelled". */
  private async request(
    c: ClientImages,
    method: string,
    path: string,
    options: { json?: unknown; limit?: number },
    signal: AbortSignal | undefined,
  ) {
    try {
      return await fetch(c, method, this.address(path), { ...options, headers: this.headers, signal });
    } catch (e) {
      if (e instanceof CancelledError) throw cancelled();
      throw e;
    }
  }

  /** Frees the server after a Stop, a timeout or the client leaving; never interrupted by a second Stop. */
  private async cancel(jobId: string): Promise<void> {
    let r;
    try {
      r = await this.withClient(this.timeouts.annulation, (c) =>
        fetch(c, "POST", this.address(`/sdcpp/v1/jobs/${encodeURIComponent(jobId)}/cancel`), {
          headers: this.headers,
        }),
      );
    } catch (e) {
      const detail = e instanceof ImageError ? e.detail || e.message : String(e);
      log.info(`job ${jobId} not canceled: ${detail}`);
      return;
    }
    if (r.statusCode === 409) log.info(`job ${jobId} already running: given up, its result ignored`);
  }

  private images(result: unknown, req: ImageRequest): ImageResult[] {
    const images = parseResultImages(result);
    if (images === null || images.length === 0)
      throw new ImageError("The engine returned no image.", { code: "engine" });
    return images.map((raw, i) => {
      if (raw === null) throw unreadableImage("an image is not text");
      return toResult(raw, [req.width, req.height], { seed: req.seed >= 0 ? req.seed + i : null });
    });
  }

  private video(result: unknown, req: ImageRequest): ImageResult {
    const video = parseResultVideo(result);
    const data = video === null ? null : decodeB64(video.b64);
    if (video?.mime !== VIDEO_MIME || data === null || !WEBM.equals(data.subarray(0, WEBM.length)))
      throw new ImageError("The engine returned no WebM video.", {
        code: "engine",
        detail: video?.mime ?? "no video in the result",
      });
    return {
      data,
      mime: VIDEO_MIME,
      width: req.width,
      height: req.height,
      seed: req.seed,
      revisedPrompt: "",
      extra: { seconds: Number(fixedText(video.seconds, 2)) },
    };
  }
}
