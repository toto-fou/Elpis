// SPDX-License-Identifier: MIT
/** apps/frontend/test/i18n/chat-thread.ts — a conversation that holds every kind of block of a turn, for the pseudo-language tests. */
import { DATA } from "./fake-server";

const step = (name: string, extra: Record<string, unknown> = {}) => ({
  name,
  callId: `${DATA}-${name}`,
  status: "done",
  result: DATA,
  seg: 0,
  durationMs: 1200,
  ...extra,
});

const steps = (status: string) => [
  step("read", { args: { path: DATA }, thinking: DATA, thinkingMs: 900, status }),
  step("shell", { args: { command: DATA }, shellOut: DATA, shellDone: true, shellRc: 1, status }),
  step("todowrite", {
    args: {
      todos: [
        { content: DATA, status: "completed" },
        { content: `${DATA}2`, status: "pending" },
      ],
    },
  }),
  step("task", { args: { description: DATA, subagent_type: DATA }, status }),
  step("shell_job", { args: { action: "start", command: DATA }, result: "j-1234abcd", status }),
  step("memory", { args: { action: "add", store: "user", content: DATA }, status }),
  step("context_compression", { _kind: "compression", stats: { tokens_before: 2, tokens_after: 1 }, status }),
];

export function thread(streaming: boolean, extra: Record<string, unknown> = {}): Record<string, unknown>[] {
  const status = streaming ? "running" : "done";
  return [
    { role: "user", content: DATA, ts: 1 },
    { role: "notice", kind: "compaction", round: 1, tokens_after: 10, summary: DATA, ts: 1 },
    { role: "notice", kind: "rag_search", content: DATA },
    { role: "notice", content: DATA },
    { role: "user", origin: "job_wake", content: DATA, wake: { events: [{ job_id: "j-1234abcd" }] } },
    {
      role: "assistant",
      content: streaming ? "" : DATA,
      thinking: DATA,
      segTexts: [DATA],
      toolSteps: steps(status),
      taskRuns: [{ callId: `${DATA}-task`, status, steps: steps(status).slice(0, 2), result: DATA }],
      compactions: [{ round: 1, tokens_after: 10, summary: DATA }],
      metrics: { prompt_tokens: 10, completion_tokens: 5, total_ms: 1000 },
      pruned: 2,
      isStreaming: streaming,
      iterBudget: { n: 2, max: 9 },
      ...extra,
    },
  ];
}

export const variants: Record<string, unknown>[][] = [
  thread(false),
  thread(true),
  thread(true, { _pendingPreContent: DATA, _pendingToolThinking: DATA, _statusLine: DATA }),
  thread(false, { isError: true, errorMessage: DATA, errorDetail: DATA }),
  thread(false, { isTruncated: true, toolLoopTruncated: true, toolLoopStats: { rounds: 3 } }),
];
