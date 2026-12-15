// SPDX-License-Identifier: MIT
/** apps/frontend/src/platform/streams/ndjson.ts — NDJSON reader over a `ReadableStream` (the chat's generation stream, not the system SSE). */
import { log } from "../log";

interface NdjsonOptions {
  /** A line that is not JSON: reported, then skipped, never applied. */
  readonly onInvalidLine?: (line: string, error: unknown) => void;
}

function parseLine(line: string, opts: NdjsonOptions): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(line) as unknown };
  } catch (e) {
    if (opts.onInvalidLine) opts.onInvalidLine(line, e);
    else log.warn("[stream] unreadable NDJSON line, ignored:", line.slice(0, 200));
    return { ok: false };
  }
}

/** The stream's JSON values, one per non-empty line; a last line without a newline is read; leaving the loop cancels the reader. */
export async function* readNdjson(
  stream: ReadableStream<Uint8Array>,
  opts: NdjsonOptions = {},
): AsyncGenerator<unknown, void, undefined> {
  const reader = stream.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let finished = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        finished = true;
        buffer += decoder.decode();
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      let end = buffer.indexOf("\n");
      while (end >= 0) {
        const line = buffer.slice(0, end).trim();
        buffer = buffer.slice(end + 1);
        if (line) {
          const r = parseLine(line, opts);
          if (r.ok) yield r.value;
        }
        end = buffer.indexOf("\n");
      }
    }
    const rest = buffer.trim();
    if (rest) {
      const r = parseLine(rest, opts);
      if (r.ok) yield r.value;
    }
  } finally {
    if (!finished)
      reader.cancel().catch((e: unknown) => {
        // Cancelling an aborted read rejects with AbortError: that is the stop itself, not a failure.
        if (!(typeof e === "object" && e !== null && "name" in e && e.name === "AbortError"))
          log.debug("[stream] reader cancel failed", e);
      });
    reader.releaseLock();
  }
}
