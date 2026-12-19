// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/studio/video.ts — the account's video job, made by the server without the page: started, followed by polling, found again when the page opens, stopped. */
import { ref, shallowRef } from "vue";
import { videoJobResponseSchema } from "@elpis/contracts";
import type { StoredImage, VideoJobResponse, videoGenerateBodySchema } from "@elpis/contracts";
import type { z } from "zod";

import type { HttpClient } from "../../platform/http/client";
import { t } from "../../platform/i18n";
import { JOB_SENT, phaseOf, refusalMessage } from "./job";
import type { JobPhase } from "./job";

type VideoBody = z.input<typeof videoGenerateBodySchema>;

interface VideoDeps {
  readonly http: HttpClient;
  onDone(images: readonly StoredImage[]): void;
  /** `prompt`: the description of the job that failed; no message when there is nothing to say (session ended). */
  onFailed(message: string | null, prompt: string): void;
}

const POLL_MS = 2000;

export const isVideo = (item: Pick<StoredImage, "mime">): boolean => item.mime.startsWith("video/");

/** A duration as m:ss. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function createVideoJob(deps: VideoDeps) {
  const phase = shallowRef<JobPhase | null>(null);
  /** Seconds since the job was sent. */
  const elapsed = ref(0);
  const prompt = ref("");
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Changes when the job followed is no longer the one of an answer on its way. */
  let turn = 0;

  const call = (method: "GET" | "POST" | "DELETE", body?: VideoBody) =>
    deps.http.request(
      "/api/images/video",
      { method },
      { schema: videoJobResponseSchema, ...(body === undefined ? {} : { json: body }) },
    );

  let last: Promise<unknown> = Promise.resolve();
  /** A start and a stop reach the server in the order they were asked: a stop never comes before the job it stops. */
  function inOrder(method: "POST" | "DELETE", body?: VideoBody): ReturnType<typeof call> {
    const answer = last.then(() => call(method, body));
    last = answer;
    return answer;
  }

  function end(): void {
    clearTimeout(timer);
    turn += 1;
    phase.value = null;
  }

  function follow(job: VideoJobResponse["job"]): void {
    if (job === null) {
      end();
      deps.onFailed(t("studio:video.lost"), prompt.value);
      return;
    }
    const { state } = job;
    prompt.value = job.prompt;
    if (state.event === "queued" || state.event === "progress") {
      phase.value = phaseOf(state);
      elapsed.value = job.elapsed_s;
      timer = setTimeout(() => void poll(), POLL_MS);
      return;
    }
    end();
    if (state.event === "done") deps.onDone(state.images);
    else deps.onFailed(state.message, prompt.value);
  }

  /** A failed poll is tried again: the job goes on without the page; an ended session stops the polling. */
  async function poll(): Promise<void> {
    const mine = turn;
    const r = await call("GET");
    if (mine !== turn) return;
    if (r.type === "ok") follow(r.value.job);
    else if (r.type === "expired" || r.type === "stale") end();
    else timer = setTimeout(() => void poll(), POLL_MS);
  }

  async function start(body: VideoBody): Promise<void> {
    if (phase.value !== null) return;
    const mine = ++turn;
    elapsed.value = 0;
    prompt.value = body.prompt;
    phase.value = JOB_SENT;
    const r = await inOrder("POST", body);
    if (mine !== turn) return;
    if (r.type === "ok") {
      follow(r.value.job);
      return;
    }
    end();
    deps.onFailed(refusalMessage(r, t("studio:job.failed")), body.prompt);
  }

  /** Finds again a job started before the page was opened. */
  async function resume(): Promise<void> {
    if (phase.value !== null) return;
    const mine = turn;
    const r = await call("GET");
    // Another opening of the page may have found it first.
    if (mine !== turn || phase.value !== null || r.type !== "ok" || r.value.job === null) return;
    const { event } = r.value.job.state;
    if (event === "queued" || event === "progress") follow(r.value.job);
  }

  async function stop(): Promise<void> {
    const stopped = prompt.value;
    end();
    const r = await inOrder("DELETE");
    const message = refusalMessage(r, t("studio:video.not_stopped"));
    if (message !== null) deps.onFailed(message, stopped);
  }

  /** The account signs out: the job goes on without being followed. */
  function forget(): void {
    end();
    prompt.value = "";
  }

  return { phase, elapsed, prompt, start, resume, stop, forget };
}
