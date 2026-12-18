// SPDX-License-Identifier: MIT
/** apps/core/src/images/enhance.ts — the main model rewrites an image request before the engine gets it: a new image, a change to an existing one, or a video; strictly best effort: a failure, a timeout or a doubtful answer leaves the request as typed. */
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { isErrno, safeSlice, trimChars, warnThrottled } from "@elpis/common";
import { promptFolders, promptSource, racineDepot } from "@elpis/config";

import { journal } from "../journal";
import { appelEnrichissement } from "./ports";
import type { AppelLlmEnrichissement, MessageLlm } from "./ports";

const log = journal("image");

export const PROMPT_NAME = "IMAGE_PROMPT_ENHANCE";
export const EDIT_PROMPT_NAME = "IMAGE_EDIT_ENHANCE";
const VIDEO_PROMPT_NAME = "VIDEO_PROMPT_ENHANCE";
export const FALLBACK =
  "You rewrite a user's image request into one prompt for a text-to-image diffusion " +
  "model. Output ONLY the prompt, in English, one paragraph, at most 120 words. Keep " +
  "every element the user asked for; add concrete visual detail (setting, lighting, " +
  "composition, medium, mood). Text to render stays verbatim inside double quotes.";
const EDIT_FALLBACK =
  "You rewrite a user's request to change an existing image into one instruction for an image " +
  "editing model, which receives the image itself. Output ONLY the instruction, in English, one " +
  "paragraph, at most 80 words. Start with the change, name the subject of the image, never " +
  "replace it, and end with what must stay as it is. Text to render stays verbatim inside double quotes.";
const VIDEO_FALLBACK =
  "You rewrite a user's request into one prompt for a video diffusion model, which makes a single " +
  "shot of a few seconds, possibly from an image it receives. Output ONLY the prompt, in English, " +
  "one paragraph, at most 100 words. Keep every element the user asked for; say what moves and how, " +
  "what the camera does, the light. Never change the subject or the style of the first image.";
const TIMEOUT_SEC = 60.0;
const MAX_CHARS = 1500;
/** Case-insensitive `<think>…</think>`: the `i` flag also matches "ı" and "İ". */
const THINK = /<th[iıİ]nk>[\s\S]*?<\/th[iıİ]nk>/giu;
const PREAMBLE = /^(prompt|here [iıİ]s[^:]*|vo[iıİ]c[iıİ][^:]*)\p{White_Space}*:\p{White_Space}*/iu;
const QUOTES = new Set(['"', "'", "«"]);

const fragments = new Map<string, [number, string]>();

/** `apps/core/systems/<name>.md` (or its console version) read again when its date changes; `""` when missing or unreadable. */
function fragment(name: string): string {
  const folders = promptFolders(racineDepot());
  const file = promptSource(join(folders.shipped, `${name}.md`), folders);
  let mtime: number;
  try {
    mtime = statSync(file).mtimeMs;
  } catch (e) {
    if (!isErrno(e, "ENOENT") && !isErrno(e, "ENOTDIR")) warnThrottled("[images] prompt fragment stat", e);
    return "";
  }
  const known = fragments.get(file);
  if (known !== undefined && known[0] === mtime) return known[1];
  let text: string;
  try {
    text = readFileSync(file, "utf-8").replace(/\r\n?/g, "\n").trim();
  } catch (e) {
    warnThrottled("[images] prompt fragment read", e);
    text = "";
  }
  fragments.set(file, [mtime, text]);
  return text;
}

/** System prompt of a new image, editable in the console; built-in text when the file is missing. */
export function systemPrompt(): string {
  return fragment(PROMPT_NAME) || FALLBACK;
}

/** System prompt of a change to an existing image, editable in the console; built-in text when the file is missing. */
export function editSystemPrompt(): string {
  return fragment(EDIT_PROMPT_NAME) || EDIT_FALLBACK;
}

/** System prompt of a video, editable in the console; built-in text when the file is missing. */
export function videoSystemPrompt(): string {
  return fragment(VIDEO_PROMPT_NAME) || VIDEO_FALLBACK;
}

/** The model's answer as a usable prompt, or `null` when doubtful. */
export function clean(output: string, original: string): string | null {
  let t = (output || "").replace(THINK, "").trim();
  if (t.toLowerCase().includes("<think")) return null;
  t = t.replace(PREAMBLE, "").trim();
  t = trimChars(t, "`").trim();
  const first = t[0] ?? "";
  if (t.length >= 2 && first === t[t.length - 1] && QUOTES.has(first)) t = t.slice(1, -1).trim();
  t = t
    .split(/\p{White_Space}+/u)
    .filter((word) => word !== "")
    .join(" ");
  if (t.length < Math.max(8, Math.trunc(Math.min(original.length, 20) / 2))) return null;
  return safeSlice(t, 0, MAX_CHARS);
}

/** The image a request changes: what it was asked to be, oldest first, and whether only a painted zone is redrawn. */
export interface EditedImage {
  readonly requests: readonly string[];
  readonly zone: boolean;
}

/** What the main model reads of a change: the image's requests, then the change. */
export function editMessage(prompt: string, image: EditedImage): string {
  const requests = image.requests.map((r, i) => `${i + 1}. ${r}`);
  return [
    "What the image was made from:",
    ...requests,
    "",
    image.zone ? "Change to make, in the painted zone only:" : "Change to make:",
    prompt,
  ].join("\n");
}

/** What the main model reads of a video: the requests of its first image when it starts from one, then the request. */
export function videoMessage(prompt: string, start: readonly string[] | null): string {
  if (start === null) return prompt;
  const requests = start.map((r, i) => `${i + 1}. ${r}`);
  return ["What the first image was made from:", ...requests, "", "Movement to make from it:", prompt].join(
    "\n",
  );
}

export type EnhanceFailure = "timeout" | "unavailable" | "unusable";
type Enhanced =
  | { readonly prompt: string; readonly failure: null }
  | { readonly prompt: null; readonly failure: EnhanceFailure };

interface EnhanceOptions {
  readonly model: string | null;
  readonly chatId?: string;
  /** Absent for a new image. */
  readonly edited?: EditedImage | null;
  /** A video: the requests of the image it starts from, or `null`; absent for an image. */
  readonly video?: { readonly start: readonly string[] | null };
  /** Replaces the call to the main model (tests). */
  readonly llmCall?: AppelLlmEnrichissement;
  readonly signal?: AbortSignal;
}

function messagesFor(request: string, { edited, video }: EnhanceOptions): MessageLlm[] {
  const [system, content] = video
    ? [videoSystemPrompt(), videoMessage(request, video.start)]
    : edited
      ? [editSystemPrompt(), editMessage(request, edited)]
      : [systemPrompt(), request];
  return [
    { role: "system", content: system },
    { role: "user", content },
  ];
}

/** The request rewritten by the main model, or why it was not; a stop of the caller is thrown. */
export async function enhancePrompt(prompt: string, options: EnhanceOptions): Promise<Enhanced> {
  const messages = messagesFor(safeSlice(prompt, 0, 4000), options);
  const call = options.llmCall ?? appelEnrichissement();
  if (options.signal?.aborted) throw options.signal.reason;
  const controller = new AbortController();
  const relay = (): void => controller.abort(options.signal?.reason);
  options.signal?.addEventListener("abort", relay, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, TIMEOUT_SEC * 1000);
  let output: string;
  try {
    if (call === null) throw new Error("main model call not installed");
    const running = call(messages, {
      model: options.model,
      chatId: options.chatId ?? "",
      signal: controller.signal,
    });
    output = await new Promise<string>((ok, ko) => {
      controller.signal.addEventListener("abort", () => ko(controller.signal.reason), { once: true });
      running.then(ok, ko);
    });
  } catch (e) {
    if (options.signal?.aborted) throw e;
    if (timedOut) return { prompt: null, failure: "timeout" };
    const name = e instanceof Error ? e.name : typeof e;
    log.info(
      `prompt not enhanced: ${name}: ${[...String(e instanceof Error ? e.message : e)].slice(0, 160).join("")}`,
    );
    return { prompt: null, failure: "unavailable" };
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", relay);
  }
  const cleaned = clean(String(output || ""), prompt);
  return cleaned === null ? { prompt: null, failure: "unusable" } : { prompt: cleaned, failure: null };
}
