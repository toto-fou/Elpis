// SPDX-License-Identifier: MIT
/** apps/core/test/turn/turn-history-characterization.test.ts — how the turn reads the messages a client posts, the stored history it expands for the model and what it persists, field by field and form by form. */
import { FlottantPy, pyJsonDumps } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { describe, expect, it } from "vitest";

import { userSuffixSig } from "../../src/context/elagage";
import {
  expandHistoryForLlm,
  graftStoppedTurnState,
  greffeSourcesRag,
  lastUserText,
  mergeContinueToolHistory,
  mergePrevSegmentLists,
  msgText,
  normalizeClientMessages,
  resumeInstruction,
} from "../../src/turn/historique";
import {
  mergeContinueMetrics,
  messageAssistant,
  messagePartiel,
  persistTurn,
  planModeShouldEnd,
  suffixeQuestion,
} from "../../src/turn/persistance";
import type { Persister } from "../../src/turn/persistance";
import type { StoredChat } from "../../src/chat/stockage";

const dump = (v: unknown): string => pyJsonDumps(v ?? null, { ensureAscii: false });

/** Forms a field takes: what writers produce first, then odd ones. */
const FORMS: Record<string, unknown[]> = {
  list: [["e"], [], "x", { a: 1 }, 1, null],
  flag: [true, false, 1, 0, "oui", "", null],
  text: ["t", "", 5, { a: 1 }, null],
};

describe("normalizeClientMessages", () => {
  it("roles and contents a client message may carry", () => {
    const messages: unknown[] = [
      { role: "user", content: "q" },
      {
        role: "assistant",
        content: [
          { type: "text", text: "a" },
          { type: "image_url", image_url: { url: "u" } },
        ],
      },
      { role: "assistant" },
      { role: "assistant", content: null },
      { role: "user", content: 5 },
      { role: "system", content: "s" },
      { role: "tool", content: "r", tool_call_id: "c" },
      {
        role: "notice",
        content: "",
        kind: "compaction",
        ts: 1.5,
        round: null,
        tokens_after: 3,
        summary: "s",
        extra: 1,
      },
      { role: "bot", content: "x" },
      { content: "x" },
      "not a dict",
      { role: "user", content: "w", origin: "job_wake", wake: { job: 1 } },
      { role: "user", content: "w", origin: "job_wake", wake: "x" },
      { role: "assistant", content: "w", origin: "job_wake" },
    ];
    const [filtered, persisted] = normalizeClientMessages(messages);
    expect([filtered.length, ...persisted.map(dump)]).toMatchInlineSnapshot(`
      [
        9,
        "{"role": "user", "content": "q"}",
        "{"role": "assistant", "content": [{"type": "text", "text": "a"}, {"type": "image_url", "image_url": {"url": "u"}}]}",
        "{"role": "assistant", "content": ""}",
        "{"role": "system", "content": "s"}",
        "{"role": "tool", "content": "r"}",
        "{"role": "notice", "content": "", "kind": "compaction", "ts": 1.5, "tokens_after": 3, "summary": "s"}",
        "{"role": "user", "content": "w", "origin": "job_wake", "wake": {"job": 1}}",
        "{"role": "user", "content": "w", "origin": "job_wake"}",
        "{"role": "assistant", "content": "w"}",
      ]
    `);
  });

  it("each copied field of an assistant message, form by form", () => {
    const fields: [string, unknown[]][] = [
      ["tool_history", [[{ role: "tool", content: "r" }], ...FORMS["list"]!]],
      ["thinking", FORMS["text"]!],
      ["resume_thinking", FORMS["text"]!],
      ["thinkingTruncated", FORMS["flag"]!],
      ["images", FORMS["list"]!],
      ["task_runs", [[{ id: "a", tools: [1], transcript: "t" }, 3], ...FORMS["list"]!]],
      ["run_ids", [["chat-1", "", 7, "x".repeat(65)], ...FORMS["list"]!]],
      ["pruned", [3, 0, 1.5, new FlottantPy(2), "3", true, 100_000]],
      [
        "metrics",
        [
          {
            a: 1,
            f: 1.5,
            w: new FlottantPy(2),
            b: true,
            s: "x",
            n: null,
            thinking: "t",
            tool_history: [],
            kv_cache: { used: 1, total: new FlottantPy(2), pct: "x", other: 1 },
            long: "x".repeat(201),
            list: [1],
          },
          "x",
          null,
        ],
      ],
      ["rag_sources", [[], "x"]],
      [
        "tool_meta",
        [
          {
            steps: { c1: { ms: 3, think: "t", state: "stopped", shot: "/api/playwright/screenshot/a" } },
            tail: { think: "z", think_ms: 1 },
          },
          "x",
          null,
        ],
      ],
      ["error", [{ text: "t", detail: 5, kind: null }, { text: "" }, "x"]],
      [
        "files_changed",
        [[{ path: "a", change: "created", after: "f".repeat(64), added: 3 }, { path: "" }, "x"], "x", []],
      ],
      [
        "compactions",
        [[{ round: 2.7, tokens_before: 5, reason: "r", had_previous_summary: false }, "x"], "x"],
      ],
    ];
    const out: string[] = [];
    for (const [field, forms] of fields)
      for (const form of forms) {
        const [, [persisted]] = normalizeClientMessages([{ role: "assistant", content: "r", [field]: form }]);
        out.push(`${field}=${dump(form)} -> ${dump(persisted)}`);
      }
    for (const form of FORMS["flag"]!) {
      const [, [persisted]] = normalizeClientMessages([
        {
          role: "assistant",
          content: "r",
          tool_history: [{ role: "tool", content: "r" }],
          tool_history_delta: form,
        },
      ]);
      out.push(`tool_history_delta=${dump(form)} -> ${dump(persisted)}`);
    }
    expect(out).toMatchInlineSnapshot(`
      [
        "tool_history=[{"role": "tool", "content": "r"}] -> {"role": "assistant", "content": "r", "tool_history": [{"role": "tool", "content": "r"}]}",
        "tool_history=["e"] -> {"role": "assistant", "content": "r", "tool_history": ["e"]}",
        "tool_history=[] -> {"role": "assistant", "content": "r"}",
        "tool_history="x" -> {"role": "assistant", "content": "r", "tool_history": "x"}",
        "tool_history={"a": 1} -> {"role": "assistant", "content": "r", "tool_history": {"a": 1}}",
        "tool_history=1 -> {"role": "assistant", "content": "r", "tool_history": 1}",
        "tool_history=null -> {"role": "assistant", "content": "r"}",
        "thinking="t" -> {"role": "assistant", "content": "r", "thinking": "t"}",
        "thinking="" -> {"role": "assistant", "content": "r"}",
        "thinking=5 -> {"role": "assistant", "content": "r", "thinking": 5}",
        "thinking={"a": 1} -> {"role": "assistant", "content": "r", "thinking": {"a": 1}}",
        "thinking=null -> {"role": "assistant", "content": "r"}",
        "resume_thinking="t" -> {"role": "assistant", "content": "r", "resume_thinking": "t"}",
        "resume_thinking="" -> {"role": "assistant", "content": "r"}",
        "resume_thinking=5 -> {"role": "assistant", "content": "r"}",
        "resume_thinking={"a": 1} -> {"role": "assistant", "content": "r"}",
        "resume_thinking=null -> {"role": "assistant", "content": "r"}",
        "thinkingTruncated=true -> {"role": "assistant", "content": "r", "thinkingTruncated": true}",
        "thinkingTruncated=false -> {"role": "assistant", "content": "r"}",
        "thinkingTruncated=1 -> {"role": "assistant", "content": "r", "thinkingTruncated": true}",
        "thinkingTruncated=0 -> {"role": "assistant", "content": "r"}",
        "thinkingTruncated="oui" -> {"role": "assistant", "content": "r", "thinkingTruncated": true}",
        "thinkingTruncated="" -> {"role": "assistant", "content": "r"}",
        "thinkingTruncated=null -> {"role": "assistant", "content": "r"}",
        "images=["e"] -> {"role": "assistant", "content": "r", "images": ["e"]}",
        "images=[] -> {"role": "assistant", "content": "r"}",
        "images="x" -> {"role": "assistant", "content": "r", "images": "x"}",
        "images={"a": 1} -> {"role": "assistant", "content": "r", "images": {"a": 1}}",
        "images=1 -> {"role": "assistant", "content": "r", "images": 1}",
        "images=null -> {"role": "assistant", "content": "r"}",
        "task_runs=[{"id": "a", "tools": [1], "transcript": "t"}, 3] -> {"role": "assistant", "content": "r", "task_runs": [{"id": "a", "transcript": "t"}]}",
        "task_runs=["e"] -> {"role": "assistant", "content": "r"}",
        "task_runs=[] -> {"role": "assistant", "content": "r"}",
        "task_runs="x" -> {"role": "assistant", "content": "r"}",
        "task_runs={"a": 1} -> {"role": "assistant", "content": "r"}",
        "task_runs=1 -> {"role": "assistant", "content": "r"}",
        "task_runs=null -> {"role": "assistant", "content": "r"}",
        "run_ids=["chat-1", "", 7, "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"] -> {"role": "assistant", "content": "r", "run_ids": ["chat-1"]}",
        "run_ids=["e"] -> {"role": "assistant", "content": "r", "run_ids": ["e"]}",
        "run_ids=[] -> {"role": "assistant", "content": "r"}",
        "run_ids="x" -> {"role": "assistant", "content": "r"}",
        "run_ids={"a": 1} -> {"role": "assistant", "content": "r"}",
        "run_ids=1 -> {"role": "assistant", "content": "r"}",
        "run_ids=null -> {"role": "assistant", "content": "r"}",
        "pruned=3 -> {"role": "assistant", "content": "r", "pruned": 3}",
        "pruned=0 -> {"role": "assistant", "content": "r"}",
        "pruned=1.5 -> {"role": "assistant", "content": "r"}",
        "pruned=2.0 -> {"role": "assistant", "content": "r"}",
        "pruned="3" -> {"role": "assistant", "content": "r"}",
        "pruned=true -> {"role": "assistant", "content": "r"}",
        "pruned=100000 -> {"role": "assistant", "content": "r"}",
        "metrics={"a": 1, "f": 1.5, "w": 2.0, "b": true, "s": "x", "n": null, "thinking": "t", "tool_history": [], "kv_cache": {"used": 1, "total": 2.0, "pct": "x", "other": 1}, "long": "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx", "list": [1]} -> {"role": "assistant", "content": "r", "metrics": {"a": 1, "f": 1.5, "w": 2.0, "b": true, "s": "x", "n": null, "kv_cache": {"used": 1, "total": 2.0}}}",
        "metrics="x" -> {"role": "assistant", "content": "r"}",
        "metrics=null -> {"role": "assistant", "content": "r"}",
        "rag_sources=[] -> {"role": "assistant", "content": "r"}",
        "rag_sources="x" -> {"role": "assistant", "content": "r"}",
        "tool_meta={"steps": {"c1": {"ms": 3, "think": "t", "state": "stopped", "shot": "/api/playwright/screenshot/a"}}, "tail": {"think": "z", "think_ms": 1}} -> {"role": "assistant", "content": "r", "tool_meta": {"steps": {"c1": {"ms": 3, "think": "t", "state": "stopped", "shot": "/api/playwright/screenshot/a"}}, "tail": {"think": "z", "think_ms": 1}}}",
        "tool_meta="x" -> {"role": "assistant", "content": "r"}",
        "tool_meta=null -> {"role": "assistant", "content": "r"}",
        "error={"text": "t", "detail": 5, "kind": null} -> {"role": "assistant", "content": "r", "error": {"text": "t", "detail": "5", "kind": ""}}",
        "error={"text": ""} -> {"role": "assistant", "content": "r"}",
        "error="x" -> {"role": "assistant", "content": "r"}",
        "files_changed=[{"path": "a", "change": "created", "after": "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff", "added": 3}, {"path": ""}, "x"] -> {"role": "assistant", "content": "r", "files_changed": [{"path": "a", "change": "created", "before": null, "after": "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff", "added": 3}]}",
        "files_changed="x" -> {"role": "assistant", "content": "r"}",
        "files_changed=[] -> {"role": "assistant", "content": "r"}",
        "compactions=[{"round": 2.7, "tokens_before": 5, "reason": "r", "had_previous_summary": false}, "x"] -> {"role": "assistant", "content": "r", "compactions": [{"round": 2, "tokens_before": 5, "reason": "r", "had_previous_summary": false}]}",
        "compactions="x" -> {"role": "assistant", "content": "r"}",
        "tool_history_delta=true -> {"role": "assistant", "content": "r", "tool_history": [{"role": "tool", "content": "r"}], "tool_history_delta": true}",
        "tool_history_delta=false -> {"role": "assistant", "content": "r", "tool_history": [{"role": "tool", "content": "r"}]}",
        "tool_history_delta=1 -> {"role": "assistant", "content": "r", "tool_history": [{"role": "tool", "content": "r"}], "tool_history_delta": true}",
        "tool_history_delta=0 -> {"role": "assistant", "content": "r", "tool_history": [{"role": "tool", "content": "r"}]}",
        "tool_history_delta="oui" -> {"role": "assistant", "content": "r", "tool_history": [{"role": "tool", "content": "r"}], "tool_history_delta": true}",
        "tool_history_delta="" -> {"role": "assistant", "content": "r", "tool_history": [{"role": "tool", "content": "r"}]}",
        "tool_history_delta=null -> {"role": "assistant", "content": "r", "tool_history": [{"role": "tool", "content": "r"}]}",
      ]
    `);
  });
});

describe("graftStoppedTurnState and greffeSourcesRag", () => {
  const stored = (extra: Dict): Dict[] => [
    { role: "user", content: "q0" },
    { role: "user", content: "q" },
    {
      role: "assistant",
      content: "partial",
      isTruncated: true,
      tool_history: [{ role: "tool", content: "r" }],
      ...extra,
    },
  ];
  it("which stored fields a truncated turn gets back, form by form", () => {
    const out: string[] = [];
    const storedForms: [string, unknown[]][] = [
      ["isTruncated", FORMS["flag"]!],
      ["tool_history", FORMS["list"]!],
      ["task_runs", [[{ id: "t" }], ...FORMS["list"]!]],
      ["run_ids", FORMS["list"]!],
      ["tool_history_delta", FORMS["flag"]!],
      ["resume_thinking", FORMS["text"]!],
      ["thinkingTruncated", FORMS["flag"]!],
      ["tool_meta", [{ steps: { a: {} } }, {}, "x"]],
      ["error", [{ text: "e" }, {}, "x"]],
    ];
    for (const [field, forms] of storedForms)
      for (const form of forms) {
        const [f, p] = normalizeClientMessages([
          { role: "user", content: "q0" },
          { role: "user", content: "q" },
          { role: "assistant", content: "partial" },
        ]);
        const n = graftStoppedTurnState(f, p, stored({ [field]: form }));
        out.push(`stored ${field}=${dump(form)} -> ${n} ${dump(p[2])}`);
      }
    for (const [field, form] of [
      ["tool_history", "x"],
      ["tool_history", []],
      ["content", ""],
      ["content", "_(génération interrompue)_"],
      ["content", "other"],
      ["run_ids", ["mine"]],
      ["tool_meta", "x"],
    ] as const) {
      const [f, p] = normalizeClientMessages([
        { role: "user", content: "q0" },
        { role: "user", content: "q" },
        { role: "assistant", content: "partial", [field]: form },
      ]);
      const n = graftStoppedTurnState(f, p, stored({ run_ids: ["r1"] }));
      out.push(`client ${field}=${dump(form)} -> ${n} ${dump(p[2])}`);
    }
    const sources = [{ n: 1, collection_id: "c", document_id: "d", title: "t", passage: "p", score: 0.5 }];
    for (const form of [sources, [], "x"]) {
      const p: Dict[] = [{ role: "assistant", content: "a", rag_sources: form }];
      out.push(
        `rag client=${dump(form)} -> ${greffeSourcesRag(p, [{ role: "assistant", content: "a", rag_sources: sources }])}`,
      );
    }
    expect(out).toMatchInlineSnapshot(`
      [
        "stored isTruncated=true -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "isTruncated": true}",
        "stored isTruncated=false -> 0 {"role": "assistant", "content": "partial"}",
        "stored isTruncated=1 -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "isTruncated": true}",
        "stored isTruncated=0 -> 0 {"role": "assistant", "content": "partial"}",
        "stored isTruncated="oui" -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "isTruncated": true}",
        "stored isTruncated="" -> 0 {"role": "assistant", "content": "partial"}",
        "stored isTruncated=null -> 0 {"role": "assistant", "content": "partial"}",
        "stored tool_history=["e"] -> 1 {"role": "assistant", "content": "partial", "tool_history": ["e"], "isTruncated": true}",
        "stored tool_history=[] -> 0 {"role": "assistant", "content": "partial"}",
        "stored tool_history="x" -> 1 {"role": "assistant", "content": "partial", "tool_history": "x", "isTruncated": true}",
        "stored tool_history={"a": 1} -> 1 {"role": "assistant", "content": "partial", "tool_history": {"a": 1}, "isTruncated": true}",
        "stored tool_history=1 -> 1 {"role": "assistant", "content": "partial", "tool_history": 1, "isTruncated": true}",
        "stored tool_history=null -> 0 {"role": "assistant", "content": "partial"}",
        "stored task_runs=[{"id": "t"}] -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "task_runs": [{"id": "t"}], "isTruncated": true}",
        "stored task_runs=["e"] -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "task_runs": ["e"], "isTruncated": true}",
        "stored task_runs=[] -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "isTruncated": true}",
        "stored task_runs="x" -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "task_runs": "x", "isTruncated": true}",
        "stored task_runs={"a": 1} -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "task_runs": {"a": 1}, "isTruncated": true}",
        "stored task_runs=1 -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "task_runs": 1, "isTruncated": true}",
        "stored task_runs=null -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "isTruncated": true}",
        "stored run_ids=["e"] -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "run_ids": ["e"], "isTruncated": true}",
        "stored run_ids=[] -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "isTruncated": true}",
        "stored run_ids="x" -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "run_ids": "x", "isTruncated": true}",
        "stored run_ids={"a": 1} -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "run_ids": {"a": 1}, "isTruncated": true}",
        "stored run_ids=1 -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "run_ids": 1, "isTruncated": true}",
        "stored run_ids=null -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "isTruncated": true}",
        "stored tool_history_delta=true -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "tool_history_delta": true, "isTruncated": true}",
        "stored tool_history_delta=false -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "isTruncated": true}",
        "stored tool_history_delta=1 -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "tool_history_delta": 1, "isTruncated": true}",
        "stored tool_history_delta=0 -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "isTruncated": true}",
        "stored tool_history_delta="oui" -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "tool_history_delta": "oui", "isTruncated": true}",
        "stored tool_history_delta="" -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "isTruncated": true}",
        "stored tool_history_delta=null -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "isTruncated": true}",
        "stored resume_thinking="t" -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "resume_thinking": "t", "isTruncated": true}",
        "stored resume_thinking="" -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "isTruncated": true}",
        "stored resume_thinking=5 -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "resume_thinking": 5, "isTruncated": true}",
        "stored resume_thinking={"a": 1} -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "resume_thinking": {"a": 1}, "isTruncated": true}",
        "stored resume_thinking=null -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "isTruncated": true}",
        "stored thinkingTruncated=true -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "thinkingTruncated": true, "isTruncated": true}",
        "stored thinkingTruncated=false -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "isTruncated": true}",
        "stored thinkingTruncated=1 -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "thinkingTruncated": 1, "isTruncated": true}",
        "stored thinkingTruncated=0 -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "isTruncated": true}",
        "stored thinkingTruncated="oui" -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "thinkingTruncated": "oui", "isTruncated": true}",
        "stored thinkingTruncated="" -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "isTruncated": true}",
        "stored thinkingTruncated=null -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "isTruncated": true}",
        "stored tool_meta={"steps": {"a": {}}} -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "tool_meta": {"steps": {"a": {}}}, "isTruncated": true}",
        "stored tool_meta={} -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "isTruncated": true}",
        "stored tool_meta="x" -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "tool_meta": "x", "isTruncated": true}",
        "stored error={"text": "e"} -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "error": {"text": "e"}, "isTruncated": true}",
        "stored error={} -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "isTruncated": true}",
        "stored error="x" -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "error": "x", "isTruncated": true}",
        "client tool_history="x" -> 0 {"role": "assistant", "content": "partial", "tool_history": "x"}",
        "client tool_history=[] -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "run_ids": ["r1"], "isTruncated": true}",
        "client content="" -> 1 {"role": "assistant", "content": "", "tool_history": [{"role": "tool", "content": "r"}], "run_ids": ["r1"], "isTruncated": true}",
        "client content="_(génération interrompue)_" -> 1 {"role": "assistant", "content": "_(génération interrompue)_", "tool_history": [{"role": "tool", "content": "r"}], "run_ids": ["r1"], "isTruncated": true}",
        "client content="other" -> 0 {"role": "assistant", "content": "other"}",
        "client run_ids=["mine"] -> 1 {"role": "assistant", "content": "partial", "run_ids": ["mine"], "tool_history": [{"role": "tool", "content": "r"}], "isTruncated": true}",
        "client tool_meta="x" -> 1 {"role": "assistant", "content": "partial", "tool_history": [{"role": "tool", "content": "r"}], "run_ids": ["r1"], "isTruncated": true}",
        "rag client=[{"n": 1, "collection_id": "c", "document_id": "d", "title": "t", "passage": "p", "score": 0.5}] -> 0",
        "rag client=[] -> 0",
        "rag client="x" -> 0",
      ]
    `);
  });
});

describe("expandHistoryForLlm", () => {
  const call = (id: unknown, args: unknown = '{"p":1}'): Dict => ({
    role: "assistant",
    content: "",
    tool_calls: [{ id, type: "function", function: { name: "read", arguments: args } }],
  });
  const result = (id: unknown, content: unknown = "result one"): Dict => ({
    role: "tool",
    tool_call_id: id,
    content,
  });
  it("tool history replay, numeric ids, pruned results, suffixes and the Continue resume", () => {
    const histories: [string, Dict[], Parameters<typeof expandHistoryForLlm>[1]][] = [
      [
        "cumulative",
        [
          { role: "user", content: "q1" },
          { role: "assistant", content: "a1", tool_history: [call("c1"), result("c1")] },
          { role: "user", content: "q2" },
          {
            role: "assistant",
            content: "a2",
            tool_history: [
              call("c1"),
              result("c1"),
              { role: "user", content: "nudge" },
              call("c2"),
              result("c2"),
            ],
          },
        ],
        {},
      ],
      [
        "delta true",
        [
          { role: "user", content: "q" },
          {
            role: "assistant",
            content: "a",
            tool_history: [call("c1"), result("c1")],
            tool_history_delta: true,
          },
        ],
        {},
      ],
      [
        "delta 1",
        [
          { role: "user", content: "q" },
          { role: "assistant", content: "", tool_history: [call("c1"), result("c1")], tool_history_delta: 1 },
        ],
        {},
      ],
      [
        "numeric ids, pruned",
        [
          { role: "user", content: "q" },
          {
            role: "assistant",
            content: "a",
            tool_history: [call(7), result(7, "a long tool output that was pruned")],
          },
        ],
        { prunedKeys: ["7|33|a long tool output that was pruned|a long tool output that was pruned"] },
      ],
      [
        "odd call fields",
        [
          { role: "user", content: "q" },
          {
            role: "assistant",
            content: "a",
            tool_history: [
              { role: "assistant", content: null, tool_calls: "x" },
              { role: "assistant", tool_calls: {} },
              result(1.5),
              result(new FlottantPy(3)),
              result(""),
              result(null),
              { role: "user", content: "u" },
              { role: "system", content: "s" },
              "x",
            ],
          },
        ],
        {},
      ],
      [
        "list contents",
        [
          { role: "user", content: [{ type: "text", text: "q" }] },
          {
            role: "assistant",
            content: [{ type: "text", text: "a" }],
            tool_history: [call("c", { p: 1 }), result("c", [{ type: "text", text: "r" }])],
          },
        ],
        {},
      ],
      [
        "continue prose",
        [
          { role: "user", content: "q" },
          { role: "assistant", content: "half an answer" },
          { role: "notice", content: "" },
        ],
        { isContinue: true },
      ],
      [
        "continue thinking only",
        [
          { role: "user", content: "q" },
          { role: "assistant", content: "<think>\nhmm\n</think>" },
        ],
        { isContinue: true },
      ],
      [
        "continue placeholder + resume",
        [
          { role: "user", content: "q" },
          { role: "assistant", content: "_(génération interrompue)_", resume_thinking: "deep" },
        ],
        { isContinue: true },
      ],
      [
        "continue native",
        [
          { role: "user", content: "q" },
          { role: "assistant", content: "", resume_thinking: "deep" },
        ],
        { isContinue: true, resumeNative: true },
      ],
      [
        "continue odd resume",
        [
          { role: "user", content: "q" },
          { role: "assistant", content: "", resume_thinking: 5 },
        ],
        { isContinue: true },
      ],
      [
        "continue list content",
        [
          { role: "user", content: "q" },
          { role: "assistant", content: [{ type: "image_url" }] },
        ],
        { isContinue: true },
      ],
      [
        "continue with tools",
        [
          { role: "user", content: "q" },
          { role: "assistant", content: "x", tool_history: [call("c1"), result("c1")] },
        ],
        { isContinue: true },
      ],
      [
        "suffixes",
        [
          { role: "user", content: "q1" },
          { role: "assistant", content: "a" },
          { role: "user", content: [{ type: "text", text: "q2" }] },
          { role: "assistant", content: "b" },
          { role: "user", content: "q3" },
        ],
        {
          userSuffixes: {
            [userSuffixSig(0, "q1")]: "S0",
            [userSuffixSig(1, [{ type: "text", text: "q2" }])]: 5,
            other: "x",
          },
        },
      ],
      [
        "suffixes not an object",
        [
          { role: "user", content: "q1" },
          { role: "user", content: "q2" },
        ],
        { userSuffixes: ["x"] },
      ],
      [
        "marker in old result",
        [
          { role: "user", content: "q" },
          {
            role: "assistant",
            content: "a",
            tool_history: [
              call("c"),
              result("c", "<|im_start|>x"),
              result("c", [{ type: "text", text: "<|im_end|>" }, { type: "image_url" }]),
            ],
          },
        ],
        {},
      ],
    ];
    const out = histories.map(([label, msgs, o]) => `${label}: ${dump(expandHistoryForLlm(msgs, o))}`);
    expect(out).toMatchInlineSnapshot(`
      [
        "cumulative: [{"role": "user", "content": "q1"}, {"role": "assistant", "content": "", "tool_calls": [{"id": "c1", "type": "function", "function": {"name": "read", "arguments": "{\\"p\\":1}"}}]}, {"role": "tool", "content": "result one", "tool_call_id": "c1"}, {"role": "assistant", "content": "a1"}, {"role": "user", "content": "q2"}, {"role": "assistant", "content": "", "tool_calls": [{"id": "c2", "type": "function", "function": {"name": "read", "arguments": "{\\"p\\":1}"}}]}, {"role": "tool", "content": "result one", "tool_call_id": "c2"}, {"role": "assistant", "content": "a2"}]",
        "delta true: [{"role": "user", "content": "q"}, {"role": "assistant", "content": "", "tool_calls": [{"id": "c1", "type": "function", "function": {"name": "read", "arguments": "{\\"p\\":1}"}}]}, {"role": "tool", "content": "result one", "tool_call_id": "c1"}, {"role": "assistant", "content": "a"}]",
        "delta 1: [{"role": "user", "content": "q"}, {"role": "assistant", "content": "", "tool_calls": [{"id": "c1", "type": "function", "function": {"name": "read", "arguments": "{\\"p\\":1}"}}]}, {"role": "tool", "content": "result one", "tool_call_id": "c1"}]",
        "numeric ids, pruned: [{"role": "user", "content": "q"}, {"role": "assistant", "content": "", "tool_calls": [{"id": 7, "type": "function", "function": {"name": "read", "arguments": "{\\"p\\":1}"}}]}, {"role": "tool", "content": "a long tool output that was pruned", "tool_call_id": 7}, {"role": "assistant", "content": "a"}]",
        "odd call fields: [{"role": "user", "content": "q"}, {"role": "assistant", "content": null, "tool_calls": "x"}, {"role": "assistant"}, {"role": "tool", "content": "result one", "tool_call_id": 1.5}, {"role": "tool", "content": "result one", "tool_call_id": 3.0}, {"role": "tool", "content": "result one"}, {"role": "tool", "content": "result one"}, {"role": "user", "content": "u"}, {"role": "assistant", "content": "a"}]",
        "list contents: [{"role": "user", "content": [{"type": "text", "text": "q"}]}, {"role": "assistant", "content": "", "tool_calls": [{"id": "c", "type": "function", "function": {"name": "read", "arguments": {"p": 1}}}]}, {"role": "tool", "content": [{"type": "text", "text": "r"}], "tool_call_id": "c"}, {"role": "assistant", "content": [{"type": "text", "text": "a"}]}]",
        "continue prose: [{"role": "user", "content": "q"}, {"role": "assistant", "content": "half an answer"}, {"role": "user", "content": "Resume your previous answer exactly where it stopped. Do not repeat it and do not restart it from the beginning — simply continue."}]",
        "continue thinking only: [{"role": "user", "content": "q"}, {"role": "assistant", "content": "<think>\\nhmm\\n</think>"}, {"role": "user", "content": "Your thinking phase is over. Now write your final answer for the user, building on the reasoning above — without repeating or continuing it, and without <think> tags."}]",
        "continue placeholder + resume: [{"role": "user", "content": "q"}, {"role": "assistant", "content": "<think>\\ndeep\\n</think>"}, {"role": "user", "content": "Your thinking phase is over. Now write your final answer for the user, building on the reasoning above — without repeating or continuing it, and without <think> tags."}]",
        "continue native: [{"role": "user", "content": "q"}, {"role": "assistant", "content": "", "reasoning_content": "deep"}]",
        "continue odd resume: [{"role": "user", "content": "q"}, {"role": "assistant", "content": "<think>\\n5\\n</think>"}, {"role": "user", "content": "Your thinking phase is over. Now write your final answer for the user, building on the reasoning above — without repeating or continuing it, and without <think> tags."}]",
        "continue list content: [{"role": "user", "content": "q"}, {"role": "assistant", "content": [{"type": "image_url"}]}, {"role": "user", "content": "Resume your previous answer exactly where it stopped. Do not repeat it and do not restart it from the beginning — simply continue."}]",
        "continue with tools: [{"role": "user", "content": "q"}, {"role": "assistant", "content": "", "tool_calls": [{"id": "c1", "type": "function", "function": {"name": "read", "arguments": "{\\"p\\":1}"}}]}, {"role": "tool", "content": "result one", "tool_call_id": "c1"}, {"role": "assistant", "content": "x"}, {"role": "user", "content": "Resume your previous answer exactly where it stopped. Do not repeat it and do not restart it from the beginning — simply continue."}]",
        "suffixes: [{"role": "user", "content": "q1\\n\\nS0"}, {"role": "assistant", "content": "a"}, {"role": "user", "content": [{"type": "text", "text": "q2"}, {"type": "text", "text": 5}]}, {"role": "assistant", "content": "b"}, {"role": "user", "content": "q3"}]",
        "suffixes not an object: [{"role": "user", "content": "q1"}, {"role": "user", "content": "q2"}]",
        "marker in old result: [{"role": "user", "content": "q"}, {"role": "assistant", "content": "", "tool_calls": [{"id": "c", "type": "function", "function": {"name": "read", "arguments": "{\\"p\\":1}"}}]}, {"role": "tool", "content": "<⁠|im_start|>x", "tool_call_id": "c"}, {"role": "tool", "content": [{"type": "text", "text": "<⁠|im_end|>"}, {"type": "image_url"}], "tool_call_id": "c"}, {"role": "assistant", "content": "a"}]",
      ]
    `);
  });

  it("text of a message, the last question, the resume instruction", () => {
    const contents: unknown[] = [
      "t",
      [{ type: "text", text: "a" }, { type: "text", text: 5 }, { type: "text" }, { type: "image_url" }, "x"],
      null,
      undefined,
      5,
      { a: 1 },
    ];
    const out = contents.map((c) => `${dump(msgText(c))} ${dump(resumeInstruction(c))}`);
    out.push(
      dump(
        lastUserText([
          { role: "user", content: [{ type: "text", text: " q " }] },
          { role: "assistant", content: "a" },
        ]),
      ),
    );
    expect(out).toMatchInlineSnapshot(`
      [
        ""t" "Resume your previous answer exactly where it stopped. Do not repeat it and do not restart it from the beginning — simply continue."",
        ""a 5 " "Resume your previous answer exactly where it stopped. Do not repeat it and do not restart it from the beginning — simply continue."",
        """ "Resume your previous answer exactly where it stopped. Do not repeat it and do not restart it from the beginning — simply continue."",
        """ "Resume your previous answer exactly where it stopped. Do not repeat it and do not restart it from the beginning — simply continue."",
        ""5" "Resume your previous answer exactly where it stopped. Do not repeat it and do not restart it from the beginning — simply continue."",
        ""{'a': 1}" "Resume your previous answer exactly where it stopped. Do not repeat it and do not restart it from the beginning — simply continue."",
        ""q"",
      ]
    `);
  });
});

describe("Continue merges", () => {
  it("lists, tool history, compactions and files of the truncated segment, form by form", () => {
    const prevForms: Dict[] = [
      {
        tool_history_delta: true,
        tool_history: [
          { role: "assistant", tool_calls: [{ id: "a" }] },
          { role: "assistant", tool_calls: "x" },
          { role: "assistant", tool_calls: [] },
        ],
      },
      { tool_history_delta: 1, tool_history: [{ role: "assistant", tool_calls: [{ id: "a" }] }] },
      { tool_history: [{ role: "assistant", tool_calls: [{ id: "a" }] }] },
      {
        pruned: 2,
        task_runs: [{ id: "r1" }],
        run_ids: ["x1"],
        tool_images: [{ id: "i" }],
        compactions: [{ round: 1 }],
      },
      { pruned: 1.5, run_ids: "x" },
      {
        tool_meta: { steps: { s1: { ms: 1 } } },
        files_changed: [{ path: "p", change: "created", after: null }],
      },
    ];
    const out: string[] = [];
    for (const prev of prevForms) {
      const msg: Dict = {
        role: "assistant",
        compactions: [{ round: 2 }, { round: 0 }, { other: 1 }, "x"],
        pruned: 3,
        run_ids: ["x1", "x2"],
        tool_meta: { steps: { s2: { ms: 2 } } },
        files_changed: [{ path: "p", change: "deleted", after: null }],
      };
      mergePrevSegmentLists(prev, msg);
      out.push(`${dump(prev)} -> ${dump(msg)}`);
      for (const [cont, delta] of [
        [[{ role: "tool" }], true],
        [[{ role: "tool" }], false],
        [null, true],
        ["x", true],
      ] as const)
        out.push(
          `  tool history ${dump(cont)} ${String(delta)} -> ${dump(mergeContinueToolHistory(prev, cont, delta))}`,
        );
    }
    expect(out).toMatchInlineSnapshot(`
      [
        "{"tool_history_delta": true, "tool_history": [{"role": "assistant", "tool_calls": [{"id": "a"}]}, {"role": "assistant", "tool_calls": "x"}, {"role": "assistant", "tool_calls": []}]} -> {"role": "assistant", "compactions": [{"round": 4}, {"round": 2}, {"other": 1, "round": 2}, "x"], "pruned": 3, "run_ids": ["x1", "x2"], "tool_meta": {"steps": {"s2": {"ms": 2}}}, "files_changed": [{"path": "p", "change": "deleted", "after": null}]}",
        "  tool history [{"role": "tool"}] true -> {"tool_history": [{"role": "assistant", "tool_calls": [{"id": "a"}]}, {"role": "assistant", "tool_calls": "x"}, {"role": "assistant", "tool_calls": []}, {"role": "tool"}], "tool_history_delta": true}",
        "  tool history [{"role": "tool"}] false -> {"tool_history": [{"role": "assistant", "tool_calls": [{"id": "a"}]}, {"role": "assistant", "tool_calls": "x"}, {"role": "assistant", "tool_calls": []}, {"role": "tool"}], "tool_history_delta": false}",
        "  tool history null true -> {"tool_history": [{"role": "assistant", "tool_calls": [{"id": "a"}]}, {"role": "assistant", "tool_calls": "x"}, {"role": "assistant", "tool_calls": []}], "tool_history_delta": true}",
        "  tool history "x" true -> {"tool_history": [{"role": "assistant", "tool_calls": [{"id": "a"}]}, {"role": "assistant", "tool_calls": "x"}, {"role": "assistant", "tool_calls": []}], "tool_history_delta": true}",
        "{"tool_history_delta": 1, "tool_history": [{"role": "assistant", "tool_calls": [{"id": "a"}]}]} -> {"role": "assistant", "compactions": [{"round": 3}, {"round": 1}, {"other": 1, "round": 1}, "x"], "pruned": 3, "run_ids": ["x1", "x2"], "tool_meta": {"steps": {"s2": {"ms": 2}}}, "files_changed": [{"path": "p", "change": "deleted", "after": null}]}",
        "  tool history [{"role": "tool"}] true -> {"tool_history": [{"role": "assistant", "tool_calls": [{"id": "a"}]}, {"role": "tool"}], "tool_history_delta": true}",
        "  tool history [{"role": "tool"}] false -> {"tool_history": [{"role": "assistant", "tool_calls": [{"id": "a"}]}, {"role": "tool"}], "tool_history_delta": false}",
        "  tool history null true -> {"tool_history": [{"role": "assistant", "tool_calls": [{"id": "a"}]}], "tool_history_delta": true}",
        "  tool history "x" true -> {"tool_history": [{"role": "assistant", "tool_calls": [{"id": "a"}]}], "tool_history_delta": true}",
        "{"tool_history": [{"role": "assistant", "tool_calls": [{"id": "a"}]}]} -> {"role": "assistant", "compactions": [{"round": 2}, {"round": 0}, {"other": 1}, "x"], "pruned": 3, "run_ids": ["x1", "x2"], "tool_meta": {"steps": {"s2": {"ms": 2}}}, "files_changed": [{"path": "p", "change": "deleted", "after": null}]}",
        "  tool history [{"role": "tool"}] true -> {"tool_history": [{"role": "assistant", "tool_calls": [{"id": "a"}]}, {"role": "tool"}], "tool_history_delta": false}",
        "  tool history [{"role": "tool"}] false -> {"tool_history": [{"role": "assistant", "tool_calls": [{"id": "a"}]}, {"role": "tool"}], "tool_history_delta": false}",
        "  tool history null true -> {"tool_history": [{"role": "assistant", "tool_calls": [{"id": "a"}]}], "tool_history_delta": false}",
        "  tool history "x" true -> {"tool_history": [{"role": "assistant", "tool_calls": [{"id": "a"}]}], "tool_history_delta": false}",
        "{"pruned": 2, "task_runs": [{"id": "r1"}], "run_ids": ["x1"], "tool_images": [{"id": "i"}], "compactions": [{"round": 1}]} -> {"role": "assistant", "compactions": [{"round": 1}, {"round": 2}, {"round": 0}, {"other": 1}, "x"], "pruned": 5, "run_ids": ["x1", "x2"], "tool_meta": {"steps": {"s2": {"ms": 2}}}, "files_changed": [{"path": "p", "change": "deleted", "after": null}], "task_runs": [{"id": "r1"}], "tool_images": [{"id": "i"}]}",
        "  tool history [{"role": "tool"}] true -> {"tool_history": [{"role": "tool"}], "tool_history_delta": true}",
        "  tool history [{"role": "tool"}] false -> {"tool_history": [{"role": "tool"}], "tool_history_delta": false}",
        "  tool history null true -> {}",
        "  tool history "x" true -> {}",
        "{"pruned": 1.5, "run_ids": "x"} -> {"role": "assistant", "compactions": [{"round": 2}, {"round": 0}, {"other": 1}, "x"], "pruned": 3, "run_ids": ["x1", "x2"], "tool_meta": {"steps": {"s2": {"ms": 2}}}, "files_changed": [{"path": "p", "change": "deleted", "after": null}]}",
        "  tool history [{"role": "tool"}] true -> {"tool_history": [{"role": "tool"}], "tool_history_delta": true}",
        "  tool history [{"role": "tool"}] false -> {"tool_history": [{"role": "tool"}], "tool_history_delta": false}",
        "  tool history null true -> {}",
        "  tool history "x" true -> {}",
        "{"tool_meta": {"steps": {"s1": {"ms": 1}}}, "files_changed": [{"path": "p", "change": "created", "after": null}]} -> {"role": "assistant", "compactions": [{"round": 2}, {"round": 0}, {"other": 1}, "x"], "pruned": 3, "run_ids": ["x1", "x2"], "tool_meta": {"steps": {"s1": {"ms": 1}, "s2": {"ms": 2}}}, "files_changed": []}",
        "  tool history [{"role": "tool"}] true -> {"tool_history": [{"role": "tool"}], "tool_history_delta": true}",
        "  tool history [{"role": "tool"}] false -> {"tool_history": [{"role": "tool"}], "tool_history_delta": false}",
        "  tool history null true -> {}",
        "  tool history "x" true -> {}",
      ]
    `);
  });

  it("additive metrics of a continued message", () => {
    const prevs: unknown[] = [
      { input_tokens: 10, output_tokens: 2.7, duration: 1.25, segments: 2, thinking_tokens_estimated: true },
      { input_tokens: true, duration: new FlottantPy(2), segments: "3", thinking_tokens_estimated: 1 },
      { input_tokens: "10", duration: 1, segments: 0 },
      {},
      "x",
    ];
    const cur: Dict = { input_tokens: 5, output_tokens: 1, duration: 2, model: "m" };
    expect(prevs.map((p) => dump(mergeContinueMetrics(p, cur)))).toMatchInlineSnapshot(`
      [
        "{"input_tokens": 15, "output_tokens": 3, "duration": 3.25, "model": "m", "thinking_tokens_estimated": true, "segments": 3}",
        "{"input_tokens": 6, "output_tokens": 1, "duration": 4.0, "model": "m", "thinking_tokens_estimated": true, "segments": 4}",
        "{"input_tokens": 5, "output_tokens": 1, "duration": 3, "model": "m", "segments": 2}",
        "{"input_tokens": 5, "output_tokens": 1, "duration": 2, "model": "m"}",
        "{"input_tokens": 5, "output_tokens": 1, "duration": 2, "model": "m"}",
      ]
    `);
  });
});

describe("persisted messages", () => {
  const acc = (msgs: Dict[], isContinue: boolean) => ({
    execId: "chat-1",
    taskUsage: {},
    filesChanged: new Map<string, Dict>(),
    compactions: [],
    msgs,
    isContinue,
  });
  it("complete turn: each metrics flag, form by form, and the Continue merge", () => {
    const out: string[] = [];
    for (const k of ["truncated_in_think", "tool_limit_reached", "truncated"])
      for (const form of FORMS["flag"]!) {
        const [msg] = messageAssistant(
          "answer",
          "thought",
          { [k]: form, input_tokens: 3, tool_limit_iters: 4 },
          {
            ...acc([{ role: "user", content: "q" }], false),
            ctxSnap: null,
            pruneKeys: [],
          },
        );
        out.push(`${k}=${dump(form)} -> ${dump(msg)}`);
      }
    for (const form of [[{ role: "tool" }], [], "x"])
      for (const delta of [true, 1, false]) {
        const [msg] = messageAssistant(
          "a",
          "",
          { tool_history: form, tool_history_delta: delta },
          {
            ...acc([{ role: "user", content: "q" }], false),
            ctxSnap: { used: 1, total: 2, pct: 50, model: "m", ts: 5 },
            pruneKeys: ["k", "args:x"],
          },
        );
        out.push(`tool_history=${dump(form)} delta=${dump(delta)} -> ${dump(msg)}`);
      }
    for (const prev of [
      {
        role: "assistant",
        content: "half ",
        thinking: "t1",
        resume_thinking: "rt",
        metrics: { input_tokens: 1 },
        tool_history: [{ role: "tool" }],
        tool_history_delta: true,
      },
      { role: "assistant", content: "_(génération interrompue)_", thinking: 5, metrics: "x" },
      { role: "assistant", content: [{ type: "text", text: "p" }] },
    ]) {
      const [msg, before, after, text] = messageAssistant(
        "rest",
        "t2",
        { truncated_in_think: true, input_tokens: 2 },
        {
          ...acc([{ role: "user", content: "q" }, prev, { role: "notice", content: "" }], true),
          ctxSnap: null,
          pruneKeys: [],
        },
      );
      out.push(`continue ${dump(prev)} -> ${dump([msg, before.length, after.length, text])}`);
    }
    expect(out).toMatchInlineSnapshot(`
      [
        "truncated_in_think=true -> {"role": "assistant", "content": "answer", "run_ids": ["chat-1"], "metrics": {"truncated_in_think": true, "input_tokens": 3, "tool_limit_iters": 4}, "thinking": "thought", "resume_thinking": "thought", "thinkingTruncated": true}",
        "truncated_in_think=false -> {"role": "assistant", "content": "answer", "run_ids": ["chat-1"], "metrics": {"truncated_in_think": false, "input_tokens": 3, "tool_limit_iters": 4}, "thinking": "thought"}",
        "truncated_in_think=1 -> {"role": "assistant", "content": "answer", "run_ids": ["chat-1"], "metrics": {"truncated_in_think": 1, "input_tokens": 3, "tool_limit_iters": 4}, "thinking": "thought", "resume_thinking": "thought", "thinkingTruncated": true}",
        "truncated_in_think=0 -> {"role": "assistant", "content": "answer", "run_ids": ["chat-1"], "metrics": {"truncated_in_think": 0, "input_tokens": 3, "tool_limit_iters": 4}, "thinking": "thought"}",
        "truncated_in_think="oui" -> {"role": "assistant", "content": "answer", "run_ids": ["chat-1"], "metrics": {"truncated_in_think": "oui", "input_tokens": 3, "tool_limit_iters": 4}, "thinking": "thought", "resume_thinking": "thought", "thinkingTruncated": true}",
        "truncated_in_think="" -> {"role": "assistant", "content": "answer", "run_ids": ["chat-1"], "metrics": {"truncated_in_think": "", "input_tokens": 3, "tool_limit_iters": 4}, "thinking": "thought"}",
        "truncated_in_think=null -> {"role": "assistant", "content": "answer", "run_ids": ["chat-1"], "metrics": {"truncated_in_think": null, "input_tokens": 3, "tool_limit_iters": 4}, "thinking": "thought"}",
        "tool_limit_reached=true -> {"role": "assistant", "content": "answer", "run_ids": ["chat-1"], "metrics": {"tool_limit_reached": true, "input_tokens": 3, "tool_limit_iters": 4}, "thinking": "thought", "isTruncated": true, "toolLoopTruncated": true, "toolLoopStats": {"iterations": 4, "hard_iterations": 4, "max_iterations": 0, "tool_calls_done": 0, "stop_reason": ""}}",
        "tool_limit_reached=false -> {"role": "assistant", "content": "answer", "run_ids": ["chat-1"], "metrics": {"tool_limit_reached": false, "input_tokens": 3, "tool_limit_iters": 4}, "thinking": "thought"}",
        "tool_limit_reached=1 -> {"role": "assistant", "content": "answer", "run_ids": ["chat-1"], "metrics": {"tool_limit_reached": 1, "input_tokens": 3, "tool_limit_iters": 4}, "thinking": "thought", "isTruncated": true, "toolLoopTruncated": true, "toolLoopStats": {"iterations": 4, "hard_iterations": 4, "max_iterations": 0, "tool_calls_done": 0, "stop_reason": ""}}",
        "tool_limit_reached=0 -> {"role": "assistant", "content": "answer", "run_ids": ["chat-1"], "metrics": {"tool_limit_reached": 0, "input_tokens": 3, "tool_limit_iters": 4}, "thinking": "thought"}",
        "tool_limit_reached="oui" -> {"role": "assistant", "content": "answer", "run_ids": ["chat-1"], "metrics": {"tool_limit_reached": "oui", "input_tokens": 3, "tool_limit_iters": 4}, "thinking": "thought", "isTruncated": true, "toolLoopTruncated": true, "toolLoopStats": {"iterations": 4, "hard_iterations": 4, "max_iterations": 0, "tool_calls_done": 0, "stop_reason": ""}}",
        "tool_limit_reached="" -> {"role": "assistant", "content": "answer", "run_ids": ["chat-1"], "metrics": {"tool_limit_reached": "", "input_tokens": 3, "tool_limit_iters": 4}, "thinking": "thought"}",
        "tool_limit_reached=null -> {"role": "assistant", "content": "answer", "run_ids": ["chat-1"], "metrics": {"tool_limit_reached": null, "input_tokens": 3, "tool_limit_iters": 4}, "thinking": "thought"}",
        "truncated=true -> {"role": "assistant", "content": "answer", "run_ids": ["chat-1"], "metrics": {"truncated": true, "input_tokens": 3, "tool_limit_iters": 4}, "thinking": "thought", "isTruncated": true}",
        "truncated=false -> {"role": "assistant", "content": "answer", "run_ids": ["chat-1"], "metrics": {"truncated": false, "input_tokens": 3, "tool_limit_iters": 4}, "thinking": "thought"}",
        "truncated=1 -> {"role": "assistant", "content": "answer", "run_ids": ["chat-1"], "metrics": {"truncated": 1, "input_tokens": 3, "tool_limit_iters": 4}, "thinking": "thought", "isTruncated": true}",
        "truncated=0 -> {"role": "assistant", "content": "answer", "run_ids": ["chat-1"], "metrics": {"truncated": 0, "input_tokens": 3, "tool_limit_iters": 4}, "thinking": "thought"}",
        "truncated="oui" -> {"role": "assistant", "content": "answer", "run_ids": ["chat-1"], "metrics": {"truncated": "oui", "input_tokens": 3, "tool_limit_iters": 4}, "thinking": "thought", "isTruncated": true}",
        "truncated="" -> {"role": "assistant", "content": "answer", "run_ids": ["chat-1"], "metrics": {"truncated": "", "input_tokens": 3, "tool_limit_iters": 4}, "thinking": "thought"}",
        "truncated=null -> {"role": "assistant", "content": "answer", "run_ids": ["chat-1"], "metrics": {"truncated": null, "input_tokens": 3, "tool_limit_iters": 4}, "thinking": "thought"}",
        "tool_history=[{"role": "tool"}] delta=true -> {"role": "assistant", "content": "a", "run_ids": ["chat-1"], "metrics": {"tool_history_delta": true, "kv_cache": {"used": 1, "total": 2, "pct": 50}}, "tool_history": [{"role": "tool"}], "tool_history_delta": true, "pruned": 2}",
        "tool_history=[{"role": "tool"}] delta=1 -> {"role": "assistant", "content": "a", "run_ids": ["chat-1"], "metrics": {"tool_history_delta": 1, "kv_cache": {"used": 1, "total": 2, "pct": 50}}, "tool_history": [{"role": "tool"}], "tool_history_delta": true, "pruned": 2}",
        "tool_history=[{"role": "tool"}] delta=false -> {"role": "assistant", "content": "a", "run_ids": ["chat-1"], "metrics": {"tool_history_delta": false, "kv_cache": {"used": 1, "total": 2, "pct": 50}}, "tool_history": [{"role": "tool"}], "pruned": 2}",
        "tool_history=[] delta=true -> {"role": "assistant", "content": "a", "run_ids": ["chat-1"], "metrics": {"tool_history_delta": true, "kv_cache": {"used": 1, "total": 2, "pct": 50}}, "pruned": 2}",
        "tool_history=[] delta=1 -> {"role": "assistant", "content": "a", "run_ids": ["chat-1"], "metrics": {"tool_history_delta": 1, "kv_cache": {"used": 1, "total": 2, "pct": 50}}, "pruned": 2}",
        "tool_history=[] delta=false -> {"role": "assistant", "content": "a", "run_ids": ["chat-1"], "metrics": {"tool_history_delta": false, "kv_cache": {"used": 1, "total": 2, "pct": 50}}, "pruned": 2}",
        "tool_history="x" delta=true -> {"role": "assistant", "content": "a", "run_ids": ["chat-1"], "metrics": {"tool_history_delta": true, "kv_cache": {"used": 1, "total": 2, "pct": 50}}, "tool_history": "x", "tool_history_delta": true, "pruned": 2}",
        "tool_history="x" delta=1 -> {"role": "assistant", "content": "a", "run_ids": ["chat-1"], "metrics": {"tool_history_delta": 1, "kv_cache": {"used": 1, "total": 2, "pct": 50}}, "tool_history": "x", "tool_history_delta": true, "pruned": 2}",
        "tool_history="x" delta=false -> {"role": "assistant", "content": "a", "run_ids": ["chat-1"], "metrics": {"tool_history_delta": false, "kv_cache": {"used": 1, "total": 2, "pct": 50}}, "tool_history": "x", "pruned": 2}",
        "continue {"role": "assistant", "content": "half ", "thinking": "t1", "resume_thinking": "rt", "metrics": {"input_tokens": 1}, "tool_history": [{"role": "tool"}], "tool_history_delta": true} -> [{"role": "assistant", "content": "half rest", "run_ids": ["chat-1"], "metrics": {"truncated_in_think": true, "input_tokens": 3, "segments": 2}, "thinking": "t1t2", "resume_thinking": "rtt2", "thinkingTruncated": true, "tool_history": [{"role": "tool"}], "tool_history_delta": true}, 1, 1, "half rest"]",
        "continue {"role": "assistant", "content": "_(génération interrompue)_", "thinking": 5, "metrics": "x"} -> [{"role": "assistant", "content": "rest", "run_ids": ["chat-1"], "metrics": {"truncated_in_think": true, "input_tokens": 2}, "thinking": "5t2", "resume_thinking": "5t2", "thinkingTruncated": true}, 1, 1, "rest"]",
        "continue {"role": "assistant", "content": [{"type": "text", "text": "p"}]} -> [{"role": "assistant", "content": "prest", "run_ids": ["chat-1"], "metrics": {"truncated_in_think": true, "input_tokens": 2}, "thinking": "t2", "resume_thinking": "t2", "thinkingTruncated": true}, 1, 1, "prest"]",
      ]
    `);
  });

  it("partial turn and Continue partial", () => {
    const out: string[] = [];
    for (const [msgs, isContinue] of [
      [[{ role: "user", content: "q" }], false],
      [
        [
          { role: "user", content: "q" },
          { role: "assistant", content: "half", thinking: "t0", tool_history: [{ role: "tool" }] },
        ],
        true,
      ],
      [
        [
          { role: "user", content: "q" },
          { role: "assistant", content: "half", thinking: 5 },
        ],
        true,
      ],
    ] as const) {
      for (const [content, thinking] of [
        [["p", "q"], ["t"]],
        [[], ["t"]],
        [[], []],
      ] as const) {
        const p = messagePartiel(content, thinking, [{ role: "tool", content: "r" }], {
          ...acc([...msgs], isContinue),
          erreur: { text: "e" },
        });
        out.push(
          dump({ ...p, avant: p.avant.length, apres: p.apres.length, conversation: p.conversation.length }),
        );
      }
    }
    expect(out).toMatchInlineSnapshot(`
      [
        "{"message": {"role": "assistant", "content": "pq", "isTruncated": true, "run_ids": ["chat-1"], "thinking": "t", "tool_history": [{"role": "tool", "content": "r"}], "tool_history_delta": true, "error": {"text": "e"}}, "avant": 1, "apres": 0, "texte": "pq", "raisonnement": "t", "raisonnementFusionne": "t", "conversation": 2}",
        "{"message": {"role": "assistant", "content": "_(génération interrompue)_", "isTruncated": true, "run_ids": ["chat-1"], "thinking": "t", "resume_thinking": "t", "thinkingTruncated": true, "tool_history": [{"role": "tool", "content": "r"}], "tool_history_delta": true, "error": {"text": "e"}}, "avant": 1, "apres": 0, "texte": "", "raisonnement": "t", "raisonnementFusionne": "t", "conversation": 2}",
        "{"message": {"role": "assistant", "content": "_(génération interrompue)_", "isTruncated": true, "run_ids": ["chat-1"], "tool_history": [{"role": "tool", "content": "r"}], "tool_history_delta": true, "error": {"text": "e"}}, "avant": 1, "apres": 0, "texte": "", "raisonnement": "", "raisonnementFusionne": "", "conversation": 2}",
        "{"message": {"role": "assistant", "content": "halfpq", "isTruncated": true, "run_ids": ["chat-1"], "thinking": "t0t", "tool_history": [{"role": "tool"}, {"role": "tool", "content": "r"}], "tool_history_delta": false, "error": {"text": "e"}}, "avant": 1, "apres": 0, "texte": "halfpq", "raisonnement": "t", "raisonnementFusionne": "t0t", "conversation": 2}",
        "{"message": {"role": "assistant", "content": "half", "isTruncated": true, "run_ids": ["chat-1"], "thinking": "t0t", "tool_history": [{"role": "tool"}, {"role": "tool", "content": "r"}], "tool_history_delta": false, "error": {"text": "e"}}, "avant": 1, "apres": 0, "texte": "half", "raisonnement": "t", "raisonnementFusionne": "t0t", "conversation": 2}",
        "{"message": {"role": "assistant", "content": "half", "isTruncated": true, "run_ids": ["chat-1"], "thinking": "t0", "tool_history": [{"role": "tool"}, {"role": "tool", "content": "r"}], "tool_history_delta": false, "error": {"text": "e"}}, "avant": 1, "apres": 0, "texte": "half", "raisonnement": "", "raisonnementFusionne": "t0", "conversation": 2}",
        "{"message": {"role": "assistant", "content": "halfpq", "isTruncated": true, "run_ids": ["chat-1"], "thinking": "5t", "tool_history": [{"role": "tool", "content": "r"}], "tool_history_delta": true, "error": {"text": "e"}}, "avant": 1, "apres": 0, "texte": "halfpq", "raisonnement": "t", "raisonnementFusionne": "5t", "conversation": 2}",
        "{"message": {"role": "assistant", "content": "half", "isTruncated": true, "run_ids": ["chat-1"], "thinking": "5t", "tool_history": [{"role": "tool", "content": "r"}], "tool_history_delta": true, "error": {"text": "e"}}, "avant": 1, "apres": 0, "texte": "half", "raisonnement": "t", "raisonnementFusionne": "5t", "conversation": 2}",
        "{"message": {"role": "assistant", "content": "half", "isTruncated": true, "run_ids": ["chat-1"], "thinking": "5", "tool_history": [{"role": "tool", "content": "r"}], "tool_history_delta": true, "error": {"text": "e"}}, "avant": 1, "apres": 0, "texte": "half", "raisonnement": "", "raisonnementFusionne": "5", "conversation": 2}",
      ]
    `);
  });

  it("user suffix of the last question and the plan mode end", () => {
    const msgs: Dict[] = [
      { role: "user", content: "q1" },
      { role: "assistant", content: "a" },
      { role: "user", content: "q2" },
    ];
    const out: string[] = [];
    for (const existing of [
      null,
      { llm_user_suffixes: { "1:aa": "s" } },
      { llm_user_suffixes: { "0:aa": "s", "x:bb": "s", " 2:cc": "s" } },
      { llm_user_suffixes: {} },
    ])
      for (const suffix of [{ text: "S" }, { text: "" }, {}])
        out.push(`${dump(existing)} ${dump(suffix)} -> ${dump(suffixeQuestion(msgs, existing, suffix))}`);
    for (const metrics of [
      null,
      {},
      { truncated: true },
      { truncated: 1 },
      { truncated: "" },
      { tool_limit_reached: "x" },
    ])
      out.push(`plan ${dump(metrics)} -> ${String(planModeShouldEnd(true, true, false, metrics))}`);
    expect(out).toMatchInlineSnapshot(`
      [
        "null {"text": "S"} -> [{"1:f237cb031ca6df0f": "S"}, 1]",
        "null {"text": ""} -> [null, null]",
        "null {} -> [null, null]",
        "{"llm_user_suffixes": {"1:aa": "s"}} {"text": "S"} -> [{"1:f237cb031ca6df0f": "S"}, 1]",
        "{"llm_user_suffixes": {"1:aa": "s"}} {"text": ""} -> [{"1:f237cb031ca6df0f": null}, 1]",
        "{"llm_user_suffixes": {"1:aa": "s"}} {} -> [{"1:f237cb031ca6df0f": null}, 1]",
        "{"llm_user_suffixes": {"0:aa": "s", "x:bb": "s", " 2:cc": "s"}} {"text": "S"} -> [{"1:f237cb031ca6df0f": "S"}, 1]",
        "{"llm_user_suffixes": {"0:aa": "s", "x:bb": "s", " 2:cc": "s"}} {"text": ""} -> [null, null]",
        "{"llm_user_suffixes": {"0:aa": "s", "x:bb": "s", " 2:cc": "s"}} {} -> [null, null]",
        "{"llm_user_suffixes": {}} {"text": "S"} -> [{"1:f237cb031ca6df0f": "S"}, 1]",
        "{"llm_user_suffixes": {}} {"text": ""} -> [null, null]",
        "{"llm_user_suffixes": {}} {} -> [null, null]",
        "plan null -> true",
        "plan {} -> true",
        "plan {"truncated": true} -> false",
        "plan {"truncated": 1} -> false",
        "plan {"truncated": ""} -> true",
        "plan {"tool_limit_reached": "x"} -> false",
      ]
    `);
  });
});

describe("persistTurn", () => {
  const chat = (messages: unknown, title: string, updatedAt: number): StoredChat => ({
    id: "c",
    title,
    updated_at: updatedAt,
    archived: false,
    messages,
    tools: null,
    plan_mode: false,
    todos: [],
    ctx_pruned_keys: [],
    ctx_usage: null,
    llm_user_suffixes: {},
  });
  it("decisions of the optimistic write and its benign-conflict retry", async () => {
    const stored = [{ role: "user", content: "q", metrics: { d: new FlottantPy(1) } }];
    const cases: [string, (boolean | null)[], number | null, unknown, () => Promise<StoredChat | null>][] = [
      ["written", [true], 100.5, stored, async () => null],
      ["ephemeral", [null], 100.5, stored, async () => null],
      ["conflict, new chat", [false], null, null, async () => null],
      ["conflict, deleted", [false], 100.5, stored, async () => null],
      ["conflict, read fails", [false], 100.5, stored, async () => Promise.reject(new Error("db"))],
      [
        "conflict, new message",
        [false],
        100.5,
        stored,
        async () => chat([...stored, { role: "user", content: "x" }], "T", 101),
      ],
      ["conflict, rename", [false, true], 100.5, stored, async () => chat(stored, " Renamed ", 101.25)],
      ["conflict, rename twice", [false, false], 100.5, stored, async () => chat(stored, "", 101.25)],
      ["conflict, same title", [false, true], 100.5, stored, async () => chat(stored, "Base", 101.25)],
      [
        "conflict, float form",
        [false, true],
        100.5,
        [{ role: "user", content: "q", metrics: { d: 1 } }],
        async () => chat(stored, "T", 101),
      ],
      [
        "conflict, bool form",
        [false, true],
        100.5,
        [{ role: "user", content: "q", metrics: { d: true } }],
        async () => chat(stored, "T", 101),
      ],
      [
        "conflict, NaN",
        [false, true],
        100.5,
        [{ v: new FlottantPy(Number.NaN) }],
        async () => chat([{ v: new FlottantPy(Number.NaN) }], "T", 101),
      ],
      [
        "conflict, key order",
        [false, true],
        100.5,
        [{ a: 1, b: 2 }],
        async () => chat([{ b: 2, a: 1 }], "T", 101),
      ],
      ["conflict, whole instant", [false, true], 100, stored, async () => chat(stored, "T", 101)],
    ];
    const out: string[] = [];
    for (const [label, returns, updatedAt, baseline, readChat] of cases) {
      const calls: unknown[] = [];
      const persist: Persister = async (_u, _c, title, _m, _ts, expected) => {
        calls.push([title, expected]);
        return returns[calls.length - 1] ?? true;
      };
      const r = await persistTurn(persist, 1, "c", "Title", [], {
        baselineUpdatedAt: updatedAt,
        baselineMessages: baseline,
        baselineTitle: "Base",
        readChat,
      });
      out.push(`${label}: ${dump(r)} calls=${dump(calls)}`);
    }
    expect(out).toMatchInlineSnapshot(`
      [
        "written: [true, "Title"] calls=[["Title", 100.5]]",
        "ephemeral: [true, "Title"] calls=[["Title", 100.5]]",
        "conflict, new chat: [false, "Title"] calls=[["Title", null]]",
        "conflict, deleted: [false, "Title"] calls=[["Title", 100.5]]",
        "conflict, read fails: [false, "Title"] calls=[["Title", 100.5]]",
        "conflict, new message: [false, "Title"] calls=[["Title", 100.5]]",
        "conflict, rename: [true, "Renamed"] calls=[["Title", 100.5], ["Renamed", 101.25]]",
        "conflict, rename twice: [false, "Title"] calls=[["Title", 100.5], ["Title", 101.25]]",
        "conflict, same title: [true, "Title"] calls=[["Title", 100.5], ["Title", 101.25]]",
        "conflict, float form: [true, "T"] calls=[["Title", 100.5], ["T", 101]]",
        "conflict, bool form: [true, "T"] calls=[["Title", 100.5], ["T", 101]]",
        "conflict, NaN: [false, "Title"] calls=[["Title", 100.5]]",
        "conflict, key order: [true, "T"] calls=[["Title", 100.5], ["T", 101]]",
        "conflict, whole instant: [true, "T"] calls=[["Title", 100], ["T", 101]]",
      ]
    `);
  });
});
