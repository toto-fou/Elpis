// SPDX-License-Identifier: MIT
/** apps/core/src/context/history-message.ts — readers of the model-facing history over the original objects, which stay what is serialised, pruned, signed and stored; none of them copies. */
import { estDict } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { nestedDeeperThan } from "@elpis/contracts";

/** A history message: the original decoded object, keys the context code never reads included (provider fields, harness `_` keys). */
export type HistoryMessage = Readonly<Dict>;

type HistoryRole = "system" | "user" | "assistant" | "tool";

/** A flag the harness sets on its own messages, always to `true`. */
type HarnessFlag = "_ephemeral" | "_task_anchor";

/** Role of a plain-object message when it is one the context code acts on; null for anything else, passed through unread. */
export function roleOf(m: unknown): HistoryRole | null {
  if (!estDict(m)) return null;
  const role = m["role"];
  return role === "system" || role === "user" || role === "assistant" || role === "tool" ? role : null;
}

/** `content` of a message when it is text. */
export function textContent(m: unknown): string | null {
  const c = estDict(m) ? m["content"] : undefined;
  return typeof c === "string" ? c : null;
}

/** `content` of a message when it is a list of parts. */
export function contentParts(m: unknown): readonly unknown[] | null {
  const c = estDict(m) ? m["content"] : undefined;
  return Array.isArray(c) ? c : null;
}

/** A `content` value as text: the text itself, or the text of each part of a multimodal list (a bare string is a part); anything else is no text. */
export function contentText(content: unknown): string {
  if (Array.isArray(content))
    return content
      .map((part: unknown) => (typeof part === "string" ? part : (partText(part) ?? "")))
      .join("");
  return typeof content === "string" ? content : "";
}

/** Text of a message: its text content, or the text parts of a multimodal list joined by `separator`; no text otherwise. */
export function messageText(m: unknown, separator: string): string {
  const text = textContent(m);
  if (text !== null) return text;
  const texts: string[] = [];
  for (const part of contentParts(m) ?? []) {
    const t = partText(part);
    if (t !== null) texts.push(t);
  }
  return texts.join(separator);
}

/** A content that holds nothing: absent, `null`, `""` or an empty list of parts. */
export function isEmptyContent(c: unknown): boolean {
  return c === undefined || c === null || c === "" || (Array.isArray(c) && c.length === 0);
}

/** `text` of a part that carries text, with or without `type: "text"`. */
export function partText(p: unknown): string | null {
  const t = estDict(p) ? p["text"] : undefined;
  return typeof t === "string" ? t : null;
}

/** A part of type `text`. */
export function isTextPart(p: unknown): boolean {
  return estDict(p) && p["type"] === "text";
}

/** A part holding an image as the vision frames send it. */
export function isImageUrlPart(p: unknown): boolean {
  return estDict(p) && p["type"] === "image_url";
}

/** A part holding an image, in either spelling: `image_url`, or `image`. */
export function isImagePart(p: unknown): boolean {
  return estDict(p) && (p["type"] === "image_url" || p["type"] === "image");
}

/** `tool_calls` of a message: the list when it holds calls, null when absent, `null` or empty, `"malformed"` for any other value (a round whose calls cannot be read). */
export function toolCallsOf(m: unknown): readonly unknown[] | "malformed" | null {
  const v = estDict(m) ? m["tool_calls"] : undefined;
  if (v === undefined || v === null) return null;
  if (Array.isArray(v)) return v.length > 0 ? v : null;
  return "malformed";
}

/** Calls of a message to read one by one: its list of calls, none when `tool_calls` is absent, empty or malformed. */
export function callsOf(m: unknown): readonly unknown[] {
  const calls = toolCallsOf(m);
  return Array.isArray(calls) ? calls : [];
}

/** Text a call id or a result's `tool_call_id` is matched and keyed by: non-empty text, or a non-zero integer (an engine's id kept as sent) written as its digits; any other value is no id. */
export function idText(v: unknown): string | null {
  if (typeof v === "string") return v === "" ? null : v;
  if (typeof v === "number") return Number.isSafeInteger(v) && v !== 0 ? String(v) : null;
  return typeof v === "bigint" && v !== 0n ? String(v) : null;
}

/** Id of a call, as the text it is matched by. */
export function callId(tc: unknown): string | null {
  return estDict(tc) ? idText(tc["id"]) : null;
}

/** `tool_call_id` of a tool result, as the text it is matched by. */
export function resultId(m: unknown): string | null {
  return estDict(m) ? idText(m["tool_call_id"]) : null;
}

/** `function` of a call when it is a plain object. */
export function callFunction(tc: unknown): HistoryMessage | null {
  const fn = estDict(tc) ? tc["function"] : undefined;
  return estDict(fn) ? fn : null;
}

/** Name of a call when it is non-empty text. */
export function callName(tc: unknown): string | null {
  const name = callFunction(tc)?.["name"];
  return typeof name === "string" && name !== "" ? name : null;
}

/** `type` of a call when it is non-empty text. */
export function callType(tc: unknown): string | null {
  const type = estDict(tc) ? tc["type"] : undefined;
  return typeof type === "string" && type !== "" ? type : null;
}

/** Arguments of a call as written: JSON text, or an object (older histories); null for anything else. */
export function callArguments(tc: unknown): string | HistoryMessage | null {
  const args = callFunction(tc)?.["arguments"];
  return typeof args === "string" || estDict(args) ? args : null;
}

/** Deepest nesting of a call's decoded arguments the loop runs, the arguments object counted: the recursive walkers of the write path (marker restoring, the exact reader and writer) overflow from about 1,700 levels. */
export const CALL_ARGUMENTS_MAX_DEPTH = 1_000;

/** Whether decoded arguments nest deeper than `CALL_ARGUMENTS_MAX_DEPTH`. */
export function argumentsTooDeep(args: unknown): boolean {
  return nestedDeeperThan(args, CALL_ARGUMENTS_MAX_DEPTH);
}

/** The first top-level key whose value nests more than `CALL_ARGUMENTS_MAX_DEPTH` levels, as a refusal names it; `null` when no value does or the arguments are no object. */
export function tooDeepArgument(args: unknown): string | null {
  if (!estDict(args)) return null;
  return Object.keys(args).find((k) => nestedDeeperThan(args[k], CALL_ARGUMENTS_MAX_DEPTH)) ?? null;
}

/** Reasoning an assistant message gives back to the engine, when it is non-empty text. */
export function reasoningContent(m: unknown): string | null {
  const r = estDict(m) ? m["reasoning_content"] : undefined;
  return typeof r === "string" && r !== "" ? r : null;
}

/** `name` of a tool result, which older histories carry, when it is non-empty text. */
export function resultName(m: unknown): string | null {
  const name = estDict(m) ? m["name"] : undefined;
  return typeof name === "string" && name !== "" ? name : null;
}

/** A harness flag set on a message. */
export function hasFlag(m: unknown, flag: HarnessFlag): boolean {
  return estDict(m) && m[flag] === true;
}
