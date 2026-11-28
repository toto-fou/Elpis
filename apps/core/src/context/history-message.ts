// SPDX-License-Identifier: MIT
/** apps/core/src/context/history-message.ts — readers of the model-facing history over the original objects, which stay what is serialised, pruned, signed and stored; none of them copies. */
import { estDict } from "@elpis/common";
import type { Dict } from "@elpis/common";

/** A history message: the original decoded object, keys the context code never reads included (provider fields, harness `_` keys). */
export type HistoryMessage = Readonly<Dict>;

export type HistoryRole = "system" | "user" | "assistant" | "tool";

/** A flag the harness sets on its own messages, always to `true`. */
export type HarnessFlag = "_ephemeral" | "_task_anchor" | "_pinned";

/** An empty value (absent, `null`, `""`, `0`, `0.0` as the stored-row reader gives it, `false`, `[]`, `{}`): a history field holding one reads as unset, as stored histories have always been read. */
export function isUnset(v: unknown): boolean {
  if (v === undefined || v === null || v === false || v === "" || v === 0 || v === 0n) return true;
  if (Array.isArray(v)) return v.length === 0;
  if (estDict(v)) return Object.keys(v).length === 0;
  return typeof v === "object" && Number(v) === 0;
}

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

/** `text` of a part that carries text, with or without `type: "text"`. */
export function partText(p: unknown): string | null {
  const t = estDict(p) ? p["text"] : undefined;
  return typeof t === "string" ? t : null;
}

/** A part holding an image as the vision frames send it. */
export function isImageUrlPart(p: unknown): boolean {
  return estDict(p) && p["type"] === "image_url";
}

/** `tool_calls` of a message: the list when it holds calls, null when unset, `"malformed"` for any other value (a round whose calls cannot be read). */
export function toolCallsOf(m: unknown): readonly unknown[] | "malformed" | null {
  const v = estDict(m) ? m["tool_calls"] : undefined;
  if (Array.isArray(v)) return v.length > 0 ? v : null;
  return isUnset(v) ? null : "malformed";
}

/** A call id or a result's `tool_call_id`: the non-empty text every writer produces; any other value reads as no id. */
function idText(v: unknown): string | null {
  return typeof v === "string" && v !== "" ? v : null;
}

/** Id of a call. */
export function callId(tc: unknown): string | null {
  return estDict(tc) ? idText(tc["id"]) : null;
}

/** `tool_call_id` of a tool result. */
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

/** Arguments of a call as written: JSON text, or an object (older histories); null for anything else. */
export function callArguments(tc: unknown): string | HistoryMessage | null {
  const args = callFunction(tc)?.["arguments"];
  return typeof args === "string" || estDict(args) ? args : null;
}

/** A harness flag set on a message. */
export function hasFlag(m: unknown, flag: HarnessFlag): boolean {
  return estDict(m) && m[flag] === true;
}
