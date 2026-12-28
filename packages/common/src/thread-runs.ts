// SPDX-License-Identifier: MIT
/** packages/common/src/thread-runs.ts — runs a chat thread carries (`run_ids` of its messages), read alike by the server that stores it and by the page that shows it. */
import { estDict } from "./dict";

/** Id of a turn as its question, its answer and its record carry it. */
export const recordedRun = (runId: string): string => `chat-${runId}`;

/** Runs of a thread: `true` once an answer carries them, `false` for a question left without one. */
export function threadRuns(messages: unknown): Map<string, boolean> {
  const runs = new Map<string, boolean>();
  for (const m of Array.isArray(messages) ? (messages as unknown[]) : [])
    if (estDict(m) && Array.isArray(m["run_ids"]))
      for (const id of m["run_ids"] as unknown[]) runs.set(String(id), m["role"] !== "user");
  return runs;
}
