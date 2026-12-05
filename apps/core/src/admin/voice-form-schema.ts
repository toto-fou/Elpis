// SPDX-License-Identifier: MIT
/** apps/core/src/admin/voice-form-schema.ts — one section (`stt` or `tts`) of the voice form the console posts to test the engine or list its models: a field that is `null` or absent is not sent, a field of another form is a 400 that names it. */
import { HttpError, integerFromText } from "@elpis/common";
import { z } from "zod";

/** A text field of the form, trimmed. */
const text = z.string({ error: "doit être du texte" }).nullish();

/** The verification switch: a boolean, 0/1, or text (`false` and `0` in any case turn it off). */
const verify = z
  .union([z.boolean(), z.number(), z.string()], { error: "doit être un booléen" })
  .nullish()
  .transform((v) => {
    if (v === null || v === undefined) return undefined;
    if (typeof v === "boolean") return v;
    return !["false", "0"].includes(String(v).trim().toLowerCase());
  });

/** The timeout of a test in seconds, clamped to 2..60; a value that is not a whole number is not sent (the saved delay stays). */
const timeout = z
  .unknown()
  .optional()
  .transform((v) => {
    const whole =
      typeof v === "string"
        ? integerFromText(v)
        : typeof v === "number" && Number.isSafeInteger(v)
          ? v
          : undefined;
    return whole === undefined ? undefined : Math.max(2, Math.min(60, whole));
  });

export interface VoiceFormInput {
  endpoint_url?: string;
  format?: string;
  model?: string;
  language?: string;
  prompt?: string;
  token?: string;
  voice?: string;
  verify?: boolean;
  timeout_sec?: number;
}

const sectionSchema = z
  .object({
    endpoint_url: text,
    format: text,
    model: text,
    language: text,
    prompt: text,
    token: text,
    voice: text,
    verify,
    timeout_sec: timeout,
  })
  .transform((f): VoiceFormInput => {
    const input: VoiceFormInput = {};
    if (f.endpoint_url != null) input.endpoint_url = f.endpoint_url.trim();
    if (f.format != null) input.format = f.format.trim();
    if (f.model != null) input.model = f.model.trim();
    if (f.language != null) input.language = f.language.trim();
    if (f.prompt != null) input.prompt = f.prompt.trim();
    if (f.token != null) input.token = f.token.trim();
    if (f.voice != null) input.voice = f.voice.trim();
    if (f.verify !== undefined) input.verify = f.verify;
    if (f.timeout_sec !== undefined) input.timeout_sec = f.timeout_sec;
    return input;
  });

/** What the form sends for one section: trimmed texts, `verify` and `timeout_sec`; fields that are not sent are absent. */
export function readVoiceSection(section: string, raw: Record<string, unknown>): VoiceFormInput {
  const parsed = sectionSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new HttpError(400, `${section}.${String(issue?.path[0] ?? "")} ${issue?.message ?? "invalide"}`);
  }
  return parsed.data;
}
