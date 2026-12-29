// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/core/persistence.ts — single projection of messages to their persisted shape (send-stream payload, session snapshot) and `--- FILE: … ---` blocks of a user message (ported from `app-chat.js`). */
import { copyImageFields } from "../../images/formats.ts";
import { readPlace } from "../composer/attached.ts";
import type { AttachedFile } from "../message/types.ts";
import type { ChatMessageData, Dict } from "./types.ts";

const nonEmpty = (v: unknown): boolean => Array.isArray(v) && v.length > 0;

/** True if the message survives a persistence round trip (notice, text, images, tools, cut reasoning, image error). */
export function keepForPersistence(m: ChatMessageData | null | undefined): boolean {
  return !!(
    m &&
    m.role &&
    (m.role === "notice" ||
      m.content ||
      nonEmpty(m.images) ||
      nonEmpty(m.tool_history) ||
      (m.thinking && m.thinkingTruncated) ||
      (m["image_error"] && typeof m["image_error"] === "object"))
  );
}

/** Persisted shape of a message (backend round-trip format: images in `parts`, structured notice, reasoning kept). */
export function projectForPersistence(m: ChatMessageData): Dict {
  if (m.role === "notice")
    return {
      role: "notice",
      kind: m.kind || "compaction",
      ts: m.ts || null,
      round: m.round || null,
      tokens_after: m.tokens_after || null,
      summary: m.summary || null,
      content: m.content || "",
    };
  let o: Dict;
  if (m.images && m.images.length > 0) {
    const parts: Dict[] = m.images.map((img) => ({ type: "image_url", image_url: { url: img.dataUrl } }));
    if (m.content) parts.push({ type: "text", text: m.content });
    o = { role: m.role, content: parts };
  } else o = { role: m.role, content: m.content };
  if (m.tool_history && m.tool_history.length > 0) {
    o["tool_history"] = m.tool_history;
    if (m.tool_history_delta) o["tool_history_delta"] = true;
  }
  if (m.taskRuns && m.taskRuns.length) o["task_runs"] = m.taskRuns;
  copyImageFields(m, o);
  if (m.run_ids && m.run_ids.length) o["run_ids"] = m.run_ids;
  if (m.files_changed && m.files_changed.length) o["files_changed"] = m.files_changed;
  if (m.compactions && m.compactions.length) o["compactions"] = m.compactions;
  if (m.pruned) o["pruned"] = m.pruned;
  if (m.metrics && typeof m.metrics === "object") {
    const { thinking: _t, tool_history: _h, ...footer } = m.metrics;
    o["metrics"] = footer;
  }
  if (m.role === "assistant" && m.thinking) o["thinking"] = m.thinking;
  if (m.role === "assistant" && m.reasoning_content) o["reasoning_content"] = m.reasoning_content;
  if (m.role === "assistant" && m.tool_meta) o["tool_meta"] = m.tool_meta;
  if (m.role === "assistant" && m.isError && m.errorMessage)
    o["error"] = { text: m.errorMessage, detail: m.errorDetail || "", kind: m.errorKind || "" };
  if (m.isTruncated) o["isTruncated"] = true;
  if (m.thinkingTruncated && (m.resume_thinking || m.thinking)) {
    o["resume_thinking"] = m.resume_thinking || m.thinking;
    o["thinkingTruncated"] = true;
  }
  return o;
}

interface FileBlocks {
  files: AttachedFile[] | undefined;
  displayContent: string | undefined;
}

/** Attached files injected into a user message, and the text displayed without them. */
export function parseFileBlocks(content: unknown): FileBlocks {
  if (typeof content !== "string" || !content.includes("FILE:"))
    return { files: undefined, displayContent: undefined };
  const re = /---\s*FILE:\s*(.+?)\s*---\r?\n([\s\S]*?)\r?\n?---\s*END FILE\s*---/g;
  const files: NonNullable<FileBlocks["files"]> = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null) {
    const body = m[2] || "";
    files.push({ name: (m[1] ?? "").trim(), ...(readPlace(body) ?? { lines: body.split("\n").length }) });
  }
  if (files.length === 0) return { files: undefined, displayContent: undefined };
  const displayContent = content
    .replace(/---\s*FILE:\s*.+?\s*---\r?\n[\s\S]*?\r?\n?---\s*END FILE\s*---\s*/g, "")
    .trim();
  return { files, displayContent };
}
