// SPDX-License-Identifier: MIT
/** apps/core/src/voice/service-reply-schema.ts — what the speech services answer (MESSAGE readers): the transcribed text decides what the user dictates and is read strictly; confidence scores, model and voice lists, error details and health only feed a filter, a menu or a log, so an unreadable one is read as absent with one throttled warning that never holds a value (nothing of the audio or of the text goes to a trace). */
import { z } from "zod";

import { warnThrottled } from "@elpis/common";

import { issuePath } from "../llm/providers/schema-parts";

const record = z.record(z.string(), z.unknown());
type Rec = z.infer<typeof record>;

function trace(label: string, error?: z.ZodError): void {
  const at = error === undefined ? "" : issuePath(error.issues);
  warnThrottled(`[voice] ${label} is unreadable${at ? ` at ${at}` : ""}`, new Error("schema"));
}

/** Absent or `null` is absent; a value `schema` reads is its result; any other value is read as absent (traced). */
function lenient<S extends z.ZodType>(schema: S, label: string) {
  return z
    .unknown()
    .transform((value): z.output<S> | undefined => {
      if (value === undefined || value === null) return undefined;
      const parsed = schema.safeParse(value);
      if (parsed.success) return parsed.data;
      trace(label, parsed.error);
      return undefined;
    })
    .optional();
}

const finiteNumber = z.number().refine(Number.isFinite);
const nonEmptyText = z.string().min(1);

const segmentSchema = z.object({
  avg_logprob: lenient(finiteNumber, "segment avg_logprob"),
  no_speech_prob: lenient(finiteNumber, "segment no_speech_prob"),
});
const scoredSchema = z.object({ segments: lenient(z.array(z.unknown()), "transcription segments") });

/** Mean of the `avg_logprob` and maximum of the `no_speech_prob` of the segments of a transcription, `null` without a score; a segment that is not an object, a score that is not a finite number and a `segments` that is not a list are read as absent. */
export function readScores(payload: Rec): [number | null, number | null] {
  const parsed = scoredSchema.safeParse(payload);
  const logprobs: number[] = [];
  const silences: number[] = [];
  for (const raw of (parsed.success ? parsed.data.segments : undefined) ?? []) {
    const segment = segmentSchema.safeParse(raw);
    if (!segment.success) continue;
    if (segment.data.avg_logprob !== undefined) logprobs.push(segment.data.avg_logprob);
    if (segment.data.no_speech_prob !== undefined) silences.push(segment.data.no_speech_prob);
  }
  return [
    logprobs.length ? logprobs.reduce((a, b) => a + b, 0) / logprobs.length : null,
    silences.length ? Math.max(...silences) : null,
  ];
}

/** The decoded body of a transcription: an object (its `text` and its segments), a bare text, or nothing. */
const transcriptionSchema = z.union([z.object({ text: z.string().nullish() }), z.string(), z.null()]);

/** The text of a transcription, trimmed: the `text` of an object, or a bare JSON text; `null` when the reply is of another shape (a number, a boolean, a list, a `text` that is not text). */
export function parseTranscriptionText(decoded: unknown): string | null {
  const parsed = transcriptionSchema.safeParse(decoded);
  if (!parsed.success) return null;
  const d = parsed.data;
  if (d === null) return "";
  return (typeof d === "string" ? d : (d.text ?? "")).trim();
}

const chatReplySchema = z.object({
  choices: z.array(
    z.object({
      message: z.object({
        content: z.union([z.string(), z.array(z.unknown())]),
      }),
    }),
  ),
});
const partSchema = z.object({ text: z.string().optional() });

/** The text of the first choice of a chat completion: its `content` as text, or the `text` of its parts joined by a space (an object part without a text counts as an empty one; any other part is left out); `null` when the reply holds no first choice with a message and a content. */
export function parseChatText(decoded: unknown): string | null {
  const parsed = chatReplySchema.safeParse(decoded);
  const content = parsed.success ? parsed.data.choices[0]?.message.content : undefined;
  if (content === undefined) return null;
  if (typeof content === "string") return content;
  return content
    .flatMap((part) => {
      const one = partSchema.safeParse(part);
      return one.success ? [one.data.text ?? ""] : [];
    })
    .join(" ");
}

const errorBodySchema = z.object({
  error: z.unknown().optional(),
  detail: z.unknown().optional(),
});
const errorMessageSchema = z.object({ message: z.string() });

/** The readable detail of an error reply (`error.message`, `error`, `detail`), `null` when the body holds none. */
export function parseErrorDetail(decoded: unknown): string | null {
  const parsed = errorBodySchema.safeParse(decoded);
  if (!parsed.success) return null;
  const { error, detail } = parsed.data;
  if (typeof error === "string" && error !== "") return error;
  const inner = errorMessageSchema.safeParse(error);
  if (inner.success) return inner.data.message;
  return typeof detail === "string" && detail !== "" ? detail : null;
}

const modelsPayloadSchema = z.union([
  z.array(z.unknown()),
  z.object({ data: z.unknown().optional(), models: z.unknown().optional() }),
]);
const modelEntrySchema = z.union([
  nonEmptyText,
  z.object({
    id: lenient(z.string(), "model id"),
    model: lenient(z.string(), "model model"),
    name: lenient(z.string(), "model name"),
  }),
]);

/** The ids of an OpenAI-style models list (`data` or `models` of an object, or a bare list): each entry is a text, or an object whose `id`, `model` or `name` is the first non-empty text; an entry of another shape is left out (traced); `null` when the reply is neither a list nor an object. */
export function parseModelIds(decoded: unknown): string[] | null {
  const payload = modelsPayloadSchema.safeParse(decoded);
  if (!payload.success) return null;
  const p = payload.data;
  const list = Array.isArray(p) ? p : [p.data, p.models].find((x) => Array.isArray(x) && x.length > 0);
  if (!Array.isArray(list)) return [];
  const ids: string[] = [];
  for (const entry of list) {
    const parsed = modelEntrySchema.safeParse(entry);
    if (!parsed.success) {
      trace("models entry", parsed.error);
      continue;
    }
    const e = parsed.data;
    const id =
      (typeof e === "string" ? e : [e.id, e.model, e.name].find((x) => x !== undefined && x !== "")) ?? "";
    if (id.trim() !== "") ids.push(id.trim());
  }
  return ids;
}

const elpisVoicesSchema = z.object({
  installed: lenient(z.array(z.unknown()), "voices installed"),
  default: lenient(z.string(), "voices default"),
});
const elpisVoiceSchema = z.object({
  name: nonEmptyText,
  quality: lenient(z.string(), "voice quality"),
});

/** The voices of `GET /voices` of `elpis-tts` (`installed`: name and quality) and the one it announces as default; an entry without a name is left out; a body that is not an object holds none. */
export function parseElpisVoices(decoded: unknown): {
  voices: { id: string; quality: string }[];
  announced: string;
} {
  const parsed = elpisVoicesSchema.safeParse(decoded);
  const voices: { id: string; quality: string }[] = [];
  for (const raw of (parsed.success ? parsed.data.installed : undefined) ?? []) {
    const one = elpisVoiceSchema.safeParse(raw);
    if (one.success) voices.push({ id: one.data.name, quality: (one.data.quality ?? "").trim() });
  }
  return { voices, announced: parsed.success ? (parsed.data.default ?? "") : "" };
}

const piperVoiceSchema = z.object({
  audio: lenient(z.object({ quality: lenient(z.string(), "voice quality") }), "voice audio"),
});

/** The voices of `GET /voices` of a Piper server (an object by voice name, each with an `audio.quality`); a body that is not an object holds none. */
export function parsePiperVoices(decoded: unknown): { id: string; quality: string }[] {
  const parsed = record.safeParse(decoded);
  if (!parsed.success) return [];
  return Object.entries(parsed.data).map(([id, conf]) => {
    const one = piperVoiceSchema.safeParse(conf);
    return { id, quality: (one.success ? one.data.audio?.quality : undefined) ?? "" };
  });
}

const piperInfoSchema = z.object({
  voice: lenient(z.object({ name: lenient(z.string(), "info voice name") }), "info voice"),
});

/** The voice a Piper server says it runs (`GET /info`), `""` when it says none. */
export function parsePiperAnnounced(decoded: unknown): string {
  const parsed = piperInfoSchema.safeParse(decoded);
  return (parsed.success ? parsed.data.voice?.name : undefined) ?? "";
}
