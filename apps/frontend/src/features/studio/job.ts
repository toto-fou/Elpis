// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/studio/job.ts — a creation or an AI edit followed line by line (NDJSON): its phase, its label and how it ended. */
import { imageJobEventSchema, schemaErreurApi } from "@elpis/contracts";
import type { ImageJobEvent, StoredImage } from "@elpis/contracts";

import type { HttpClient } from "../../platform/http/client";
import { failureMessage } from "../../platform/http/result";
import type { ApiResult } from "../../platform/http/result";
import { t } from "../../platform/i18n";
import { log } from "../../platform/log";
import { readNdjson } from "../../platform/streams/ndjson";
import { isObject } from "../../utils/json-read";

type JobProgress = Extract<ImageJobEvent, { event: "queued" | "progress" }>;

/** Where a running job stands; `enhancing`: the main model rewrites the text. */
export type JobPhase =
  | { readonly phase: "queued"; readonly position: number | null }
  | { readonly phase: "enhancing" }
  | { readonly phase: "running"; readonly percent: number | null };

/** How a job ended: images, a message to show, a stop asked by the user, or nothing to say (session ended). */
export type JobOutcome =
  | { readonly type: "done"; readonly images: readonly StoredImage[] }
  | { readonly type: "failed"; readonly message: string }
  | { readonly type: "stopped" }
  | { readonly type: "silent" };

export const JOB_SENT: JobPhase = { phase: "queued", position: null };

class UnreadableLineError extends Error {}

const failed = (message: string): JobOutcome => ({ type: "failed", message });

export function phaseOf(e: JobProgress): JobPhase {
  if (e.event === "queued") return { phase: "queued", position: e.position };
  return e.status === "enhancing" ? { phase: "enhancing" } : { phase: "running", percent: e.pct };
}

export function jobLabel(p: JobPhase): string {
  if (p.phase === "enhancing") return t("studio:job.enhancing");
  if (p.phase === "running") return t("studio:job.running");
  return p.position === null
    ? t("studio:job.queued")
    : t("studio:job.queued_position", { position: p.position });
}

/** Why a request of the Studio failed, in the server's words when it gives a reason; `null` when there is nothing to say (session ended, request dropped). */
export function refusalMessage(r: ApiResult<unknown>, fallback: string): string | null {
  const error = r.type === "forbidden" || r.type === "conflict" || r.type === "rejected" ? r.error.raw : null;
  const detail = schemaErreurApi.safeParse(error).data?.detail;
  const reason = isObject(detail) ? detail["message"] : null;
  return failureMessage(r, typeof reason === "string" && reason ? reason : fallback, { detail: true });
}

/** Posts a job and follows it; every line is checked against the contract, and an unreadable one ends it as an error. */
export async function runImageJob(
  http: HttpClient,
  url: string,
  body: object,
  signal: AbortSignal,
  onPhase: (phase: JobPhase) => void,
): Promise<JobOutcome> {
  const r = await http.response(url, { method: "POST", signal }, { json: body });
  if (r.type === "aborted") return { type: "stopped" };
  if (r.type !== "ok") {
    const message = refusalMessage(r, t("studio:job.failed"));
    return message === null ? { type: "silent" } : failed(message);
  }
  const stream = r.value.body;
  if (!stream) return failed(t("studio:job.incomplete_reply"));
  try {
    const lines = readNdjson(stream, {
      onInvalidLine: (line) => {
        throw new UnreadableLineError(line.slice(0, 200));
      },
    });
    for await (const raw of lines) {
      const parsed = imageJobEventSchema.safeParse(raw);
      if (!parsed.success) {
        log.warn("[studio] image job event off contract:", parsed.error.message);
        return failed(t("studio:job.unreadable_reply"));
      }
      const event = parsed.data;
      if (event.event === "done")
        return event.images.length
          ? { type: "done", images: event.images }
          : failed(t("studio:job.no_image"));
      if (event.event === "error") return failed(event.message);
      if (!signal.aborted) onPhase(phaseOf(event));
    }
  } catch (e) {
    if (signal.aborted) return { type: "stopped" };
    if (e instanceof UnreadableLineError) {
      log.warn("[studio] unreadable image job line:", e.message);
      return failed(t("studio:job.unreadable_reply"));
    }
    log.warn("[studio] image job stream interrupted:", e);
    return failed(t("common:errors.network"));
  }
  return failed(t("studio:job.incomplete_reply"));
}
