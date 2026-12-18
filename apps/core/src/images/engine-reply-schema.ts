// SPDX-License-Identifier: MIT
/** apps/core/src/images/engine-reply-schema.ts — what the image services answer (MESSAGE readers): the job id, the images and the error text decide what happens and are read strictly; the progress, the position in the queue, the model names and the limits only feed a display or a bound the engine enforces too, so an unreadable one is read as absent with one throttled warning that never holds a value. */
import { z } from "zod";

import { readEach, readOne, warnThrottled } from "@elpis/common";

import { lenient } from "../llm/providers/schema-parts";
import type { InfoProgres } from "./base";

const record = z.record(z.string(), z.unknown());
type Rec = z.infer<typeof record>;

const finiteNumber = z.number().refine(Number.isFinite);
const wholeLimit = finiteNumber.transform(Math.trunc);

export const VIDEO_MODE = "vid_gen";

/** What a sd-server says of its model: the first non-empty name, the mode it runs in, its limits, the defaults and the features of that mode (`limits`, `defaults` and `features` are handed on as the service sent them; `features` only when it announces them). */
type SdcppCapabilities = { model: string; mode: string; limits: Rec; defaults: Rec; features?: Rec };

const capabilitiesSchema = z.object({
  model: lenient(
    z.object({
      stem: lenient(z.string(), "[images] capabilities model stem"),
      name: lenient(z.string(), "[images] capabilities model name"),
    }),
    "[images] capabilities model",
  ),
  model_name: lenient(z.string(), "[images] capabilities model_name"),
  current_mode: lenient(z.string(), "[images] capabilities current_mode"),
  limits: lenient(record, "[images] capabilities limits"),
  defaults_by_mode: lenient(
    z.object({
      img_gen: lenient(record, "[images] capabilities img_gen defaults"),
      vid_gen: lenient(record, "[images] capabilities vid_gen defaults"),
    }),
    "[images] capabilities defaults_by_mode",
  ),
  features_by_mode: lenient(
    z.object({
      img_gen: lenient(record, "[images] capabilities img_gen features"),
      vid_gen: lenient(record, "[images] capabilities vid_gen features"),
    }),
    "[images] capabilities features_by_mode",
  ),
});

/** `null` when the reply is not an object: the service is not a sd-server. */
export function parseSdcppCapabilities(decoded: unknown): SdcppCapabilities | null {
  const parsed = capabilitiesSchema.safeParse(decoded);
  if (!parsed.success) return null;
  const c = parsed.data;
  const names = [c.model?.stem, c.model?.name, c.model_name];
  const mode = c.current_mode === VIDEO_MODE ? VIDEO_MODE : "img_gen";
  const features = c.features_by_mode?.[mode];
  return {
    model: names.find((name) => name !== undefined && name !== "") ?? "",
    mode: c.current_mode ?? "",
    limits: c.limits ?? {},
    defaults: c.defaults_by_mode?.[mode] ?? {},
    ...(features === undefined ? {} : { features }),
  };
}

/** The features a sd-server announces for its mode; false when absent or not a boolean. */
type EngineFeatures = { ref_images: boolean; mask_image: boolean; init_image: boolean };

const featuresSchema = z.object({
  ref_images: lenient(z.boolean(), "[images] features ref_images"),
  mask_image: lenient(z.boolean(), "[images] features mask_image"),
  init_image: lenient(z.boolean(), "[images] features init_image"),
});

/** The features of the capabilities a call carries (`caps.features`). */
export function readEngineFeatures(caps: Readonly<Rec> | null): EngineFeatures {
  const f = readOne(featuresSchema, caps?.["features"] ?? {}, "[images] capabilities features");
  return {
    ref_images: f?.ref_images === true,
    mask_image: f?.mask_image === true,
    init_image: f?.init_image === true,
  };
}

const videoDefaultsSchema = z.object({
  fps: lenient(
    finiteNumber.refine((v) => v >= 1 && v <= 120),
    "[images] defaults fps",
  ),
});

/** Images per second of the capabilities a call carries (`caps.defaults`); `null` when unknown. */
export function readEngineFps(caps: Readonly<Rec> | null): number | null {
  return (
    readOne(videoDefaultsSchema, caps?.["defaults"] ?? {}, "[images] capabilities defaults")?.fps ?? null
  );
}

/** The bounds a sd-server announces; 0 is no bound (absent or unreadable). */
type EngineLimits = {
  min_width: number;
  max_width: number;
  min_height: number;
  max_height: number;
  max_batch_count: number;
};

const limitsSchema = z.object({
  min_width: lenient(wholeLimit, "[images] limits min_width"),
  max_width: lenient(wholeLimit, "[images] limits max_width"),
  min_height: lenient(wholeLimit, "[images] limits min_height"),
  max_height: lenient(wholeLimit, "[images] limits max_height"),
  max_batch_count: lenient(wholeLimit, "[images] limits max_batch_count"),
});

/** The limits of the capabilities a call carries (`caps.limits`); anything but an object of numbers is no limit. */
export function readEngineLimits(caps: Readonly<Rec> | null): EngineLimits {
  const l = readOne(limitsSchema, caps?.["limits"] ?? {}, "[images] capabilities limits");
  return {
    min_width: l?.min_width ?? 0,
    max_width: l?.max_width ?? 0,
    min_height: l?.min_height ?? 0,
    max_height: l?.max_height ?? 0,
    max_batch_count: l?.max_batch_count ?? 0,
  };
}

const jobSubmissionSchema = z.object({ id: z.string().min(1) });

/** The id of the job a sd-server accepted; `null` when the reply holds none (it is then not polled). */
export function parseJobId(decoded: unknown): string | null {
  const parsed = jobSubmissionSchema.safeParse(decoded);
  return parsed.success ? parsed.data.id : null;
}

/** What a job poll says: the state text (`null` when the reply holds none), the position in the queue, the error text of a failure, the result of a finished job and the progress the job really reports. */
type JobState = {
  status: string | null;
  position: number | null;
  error: string;
  result: unknown;
  info: JobProgress;
};

const jobStateSchema = z.object({
  status: lenient(z.string(), "[images] job status"),
  queue_position: lenient(z.int(), "[images] job queue_position"),
  error: lenient(
    z.union([z.string(), z.object({ message: lenient(z.string(), "[images] job error message") })]),
    "[images] job error",
  ),
  result: z.unknown().optional(),
});

/** `null` when the reply is not an object. */
export function parseJobState(decoded: unknown): JobState | null {
  const parsed = jobStateSchema.safeParse(decoded);
  if (!parsed.success) return null;
  const s = parsed.data;
  return {
    status: s.status ?? null,
    position: s.queue_position ?? null,
    error: typeof s.error === "string" ? s.error : (s.error?.message ?? ""),
    result: s.result,
    info: parseJobProgress(z.record(z.string(), z.unknown()).parse(decoded)),
  };
}

const resultSchema = z.object({ images: z.array(z.unknown()) });
const resultItemSchema = z.object({ b64_json: z.string() });

/** The base64 of each image of a finished job (a text, or an object whose `b64_json` is a text), `null` for an item that is neither; `null` as a whole when the result holds no list of images. */
export function parseResultImages(result: unknown): (string | null)[] | null {
  const parsed = resultSchema.safeParse(result);
  if (!parsed.success) return null;
  return parsed.data.images.map((item) => {
    if (typeof item === "string") return item;
    const inner = resultItemSchema.safeParse(item);
    return inner.success ? inner.data.b64_json : null;
  });
}

const videoResultSchema = z.object({
  b64_json: z.string().min(1),
  mime_type: z.string(),
  fps: finiteNumber.refine((v) => v > 0),
  frame_count: finiteNumber.refine((v) => v > 0),
});

/** The file of a finished video job and how long it plays (seconds); `null` when the result holds no video. */
export function parseResultVideo(result: unknown): { b64: string; mime: string; seconds: number } | null {
  const parsed = videoResultSchema.safeParse(result);
  if (!parsed.success) return null;
  const v = parsed.data;
  return { b64: v.b64_json, mime: v.mime_type, seconds: v.frame_count / v.fps };
}

const PAIRS = /[\ud800-\udbff][\udc00-\udfff]/g;
const PREVIEW_MIN = 32;
const PREVIEW_MAX = 2_000_000;
const PREVIEW_KEY_TAIL = 48;

/** Last `n` code points of `s`, without splitting a long preview into an array. */
function tail(s: string, n: number): string {
  let i = s.length;
  for (let k = 0; k < n && i > 0; k++) {
    const [low, high] = [s.charCodeAt(i - 1), i >= 2 ? s.charCodeAt(i - 2) : 0];
    i -= low >= 0xdc00 && low <= 0xdfff && high >= 0xd800 && high <= 0xdbff ? 2 : 1;
  }
  return s.slice(i);
}

type JobProgress = InfoProgres & { preview_key?: string };

/** The first of `keys` the object holds, whatever its value. */
function firstKey(o: Rec, ...keys: string[]): unknown {
  for (const key of keys) if (Object.hasOwn(o, key)) return o[key];
  return null;
}

const fraction = (n: number): number => (n <= 1 ? n * 100 : n);

/** What the job really says of its progress: start (epoch seconds), percentage (a fraction 0–1, a percentage or steps over total steps), preview; nothing is invented, and a figure that is not a finite number is unknown (traced). */
export function parseJobProgress(job: Rec): JobProgress {
  const out: JobProgress = {};
  let unreadable = false;
  const num = (v: unknown): number | undefined => {
    if (v === undefined || v === null) return undefined;
    const parsed = finiteNumber.safeParse(v);
    if (parsed.success) return parsed.data;
    unreadable = true;
    return undefined;
  };
  const started = num(job["started"]);
  if (started !== undefined && started > 0) out.started_at = started;
  const prog = job["progress"];
  const progRecord = record.safeParse(prog);
  const dict = progRecord.success ? progRecord.data : undefined;
  let step: unknown = null;
  let steps: unknown = null;
  let pct: number | undefined;
  if (dict !== undefined) {
    step = firstKey(dict, "step", "current_step", "current");
    steps = firstKey(dict, "steps", "total_steps", "total");
    const frac = num(firstKey(dict, "fraction", "percent"));
    if (frac !== undefined) pct = fraction(frac);
  } else {
    const whole = typeof prog === "boolean" ? undefined : num(prog);
    if (whole !== undefined) pct = fraction(whole);
  }
  if (step === null) {
    step = firstKey(job, "step", "current_step");
    steps = firstKey(job, "steps", "total_steps");
  }
  if (pct === undefined) {
    const [done, total] = [num(step), num(steps)];
    if (done !== undefined && total !== undefined && total > 0) pct = (100 * done) / total;
  }
  if (pct !== undefined) out.pct = Math.max(0, Math.min(100, pct));
  if (unreadable) warnThrottled("[images] job progress is unreadable", new Error("schema"));
  let preview: unknown = job["preview"] ?? null;
  if (preview === null && dict !== undefined) preview = dict["preview"] ?? null;
  const previewRecord = record.safeParse(preview);
  if (previewRecord.success) {
    const b64 = previewRecord.data["b64_json"];
    preview = typeof b64 === "string" && b64 !== "" ? b64 : previewRecord.data["data"];
  }
  if (typeof preview === "string") {
    const n = preview.length - (preview.match(PAIRS) ?? []).length;
    if (PREVIEW_MIN < n && n <= PREVIEW_MAX) {
      out.preview = preview.startsWith("data:image/") ? preview : `data:image/png;base64,${preview}`;
      out.preview_key = `${n}:${tail(preview, PREVIEW_KEY_TAIL)}`;
    }
  }
  return out;
}

const imagesReplySchema = z.object({ data: z.array(z.unknown()) });

/** The `data` list of an images reply; `null` when the reply holds none. */
export function parseImagesData(decoded: unknown): unknown[] | null {
  const parsed = imagesReplySchema.safeParse(decoded);
  return parsed.success ? parsed.data.data : null;
}

/** One entry of an images reply: the base64 of the image or its address (either may be empty), and the prompt the service says it used. */
type ImageEntry = { b64: string; url: string; revisedPrompt: string };

const imageEntrySchema = z.object({
  b64_json: z.string().nullish(),
  url: z.string().nullish(),
  revised_prompt: lenient(z.string(), "[images] image revised_prompt"),
});

/** `null` for an entry that is not an object (skipped); `"unreadable"` when its image or its address is not text. */
export function parseImageEntry(item: unknown): ImageEntry | "unreadable" | null {
  if (!record.safeParse(item).success) return null;
  const parsed = imageEntrySchema.safeParse(item);
  if (!parsed.success) return "unreadable";
  const e = parsed.data;
  return { b64: e.b64_json ?? "", url: e.url ?? "", revisedPrompt: e.revised_prompt ?? "" };
}

const modelsReplySchema = z.object({ data: z.array(z.unknown()) });
const modelEntrySchema = z.object({ id: z.string().min(1) });

/** The ids of the models a service lists, each once; an entry without a text id is left out (traced); `null` when the reply holds no list. */
export function parseModelIds(decoded: unknown): string[] | null {
  const parsed = modelsReplySchema.safeParse(decoded);
  if (!parsed.success) return null;
  return [...new Set(readEach(modelEntrySchema, parsed.data.data, "[images] models entry").map((e) => e.id))];
}
