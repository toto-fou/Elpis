// SPDX-License-Identifier: MIT
/** apps/core/src/llm/providers/llama-control-schema.ts — llama-server control replies: the live streams of a lookup, row by row, and the acknowledgement of a control call. */
import { warnThrottled } from "@elpis/common";
import { z } from "zod";

import { journal } from "../../journal";
import { ProviderEventError } from "../reprises";
import { isJsonObject } from "./openai-chunk-schema";

const log = journal("llama_stream");

type Row = Readonly<Record<string, unknown>>;

const liveStreamRowSchema = z.object({ conversation_id: z.string().min(1) });

/** Live streams of a lookup reply by conversation id, each row as the engine sent it; a row without a usable id is skipped with a warning. */
export function readLiveStreams(body: unknown): Map<string, Row> {
  const live = new Map<string, Row>();
  if (!Array.isArray(body)) {
    warnThrottled(
      "[llm] stream lookup reply ignored",
      new ProviderEventError("the reply is not a list"),
      log,
    );
    return live;
  }
  const rows: readonly unknown[] = body;
  rows.forEach((row, i) => {
    const parsed = liveStreamRowSchema.safeParse(row);
    if (parsed.success && isJsonObject(row)) live.set(parsed.data.conversation_id, row);
    else
      warnThrottled(
        "[llm] stream lookup row skipped",
        new ProviderEventError(`row ${i} has no conversation id`),
        log,
      );
  });
  return live;
}

const acknowledgementSchema = z.object({ success: z.boolean() });

/** A control call is acknowledged by `success: true` only. */
export function isAcknowledged(body: unknown): boolean {
  const parsed = acknowledgementSchema.safeParse(body);
  return parsed.success && parsed.data.success;
}
