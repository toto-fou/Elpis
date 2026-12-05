// SPDX-License-Identifier: MIT
/** apps/core/test/loop/long-integers-characterization.test.ts — an integer beyond 2^53 in a tool call of the core loop: what the tool, the events, the metrics, the history and the engine request get. */
import "../moteur-environnement";

import { describe, expect, it } from "vitest";

import { estDict } from "@elpis/common";
import type { Dict } from "@elpis/common";

import {
  CycleGuard,
  NATIF,
  openNativeRound,
  openTextRound,
  runToolBatch,
  textOrJson,
} from "../../src/loop/dispatch-outils";
import type { PreparedCall } from "../../src/loop/prepared-call";
import { installerCrochetJournal } from "../../src/journal";
import {
  callArgumentsText,
  extractToolCalls,
  recoverToolCallsFromReasoning,
} from "../../src/loop/analyse-appels";
import { RunContext, RunRecord } from "../../src/loop/run";
import type { ChampsRun, LoopDeps } from "../../src/loop/run";
import { LiveText } from "../../src/loop/texte-direct";
import { argumentPrincipal } from "../../src/executions/chronologie";
import { corpsJsonSortant } from "../../src/llm/client-http";
import { toAnthropicMessages } from "../../src/llm/providers/anthropic";
import { preview } from "../../src/tools/builtin/task/evenements";
import { ligneNdjson } from "../../src/turn/ndjson";

const LONG = "12345678901234567890";

function contexte(champs: Partial<ChampsRun> = {}): RunContext {
  return new RunContext({
    onEvent: null,
    username: "alice",
    model: "m",
    chatId: "c1",
    userId: 7,
    samplingOverride: null,
    thinkingMode: false,
    isCancelled: null,
    signal: undefined,
    slot: null,
    compressionEnabled: false,
    compactionMaxRounds: null,
    priority: "high",
    liveShell: true,
    startTime: 0,
    modelHasVision: false,
    chatKeySuffix: "c1",
    runLogTok: "tok",
    toolsPayload: [],
    toolCfgMap: new Map(),
    builtinHandlers: new Map(),
    toolsPayloadChars: 0,
    maxIter: 10,
    effectiveIterBudget: 10,
    hardIterCap: 20,
    ...champs,
  });
}

/** What each step of one batch saw: the tool's arguments, the events as the chat stream writes them, the metric's argument bytes; the tool returns `result`. */
async function batch(
  open: (ctx: RunContext, rec: RunRecord, wm: Dict[]) => Promise<PreparedCall[]> | PreparedCall[],
  result: unknown = "{}",
): Promise<{
  received: unknown[];
  lines: string[];
  argsBytes: unknown[];
  history: Dict[];
  refusals: unknown[];
}> {
  const received: unknown[] = [];
  const lines: string[] = [];
  const argsBytes: unknown[] = [];
  const ctx = contexte({
    onEvent: (e) => void lines.push(ligneNdjson(e)),
    builtinHandlers: new Map<string, (a: Dict) => unknown>([
      ["echo", (a) => (received.push(a["n"]), result)],
    ]),
  });
  const rec = new RunRecord();
  const wm: Dict[] = [];
  const prepared = await open(ctx, rec, wm);
  const refusals = prepared.map((p) => p.args_error ?? null);
  const deps: LoopDeps = {
    stream: async () => ({}),
    recordMetric: (...a: unknown[]) => void argsBytes.push(estDict(a[5]) ? a[5]["argsBytes"] : undefined),
    llamaChat: async () => ["", {}],
  };
  await runToolBatch(NATIF, ctx, rec, deps, wm, prepared, { iteration: 0, cycle: new CycleGuard() });
  return { received, lines, argsBytes, history: wm, refusals };
}

describe("an integer beyond 2^53 in a call of the core loop", () => {
  // Changed (F4.2b): read as a bigint, written with its digits (it was the nearest double).
  it("native call: the tool gets a bigint, events and metrics write its digits, the history keeps the engine's text", async () => {
    const text = `{"n": ${LONG}}`;
    const r = await batch((ctx, rec, wm) =>
      openNativeRound(ctx, rec, wm, {
        live: new LiveText(null),
        msg: {},
        toolCalls: [{ id: "c1", function: { name: "echo", arguments: text } }],
        iterClean: "",
        iteration: 0,
      }),
    );
    expect(r.received).toEqual([BigInt(LONG)]);
    expect(r.lines[0]).toContain(`"args":{"n":${LONG}}`);
    expect(r.argsBytes).toEqual([26]);
    expect((r.history[0]?.["tool_calls"] as Dict[])[0]).toMatchObject({ function: { arguments: text } });
  });

  // Changed (F4.2b): refused with a correction (it ran with Infinity).
  it("native call: an integer of 4,301 digits cannot be read exactly, the tool does not run", async () => {
    const r = await batch((ctx, rec, wm) =>
      openNativeRound(ctx, rec, wm, {
        live: new LiveText(null),
        msg: {},
        toolCalls: [{ id: "c1", function: { name: "echo", arguments: `{"n": ${"9".repeat(4301)}}` } }],
        iterClean: "",
        iteration: 0,
      }),
    );
    expect(r.received).toEqual([]);
    expect(r.refusals).toEqual([
      "the JSON arguments for 'echo' holds an integer of more than 4,300 digits, or nested too deeply to be read " +
        "exactly — tool NOT executed; resend it with shorter numbers or less nesting",
    ]);
  });

  // Changed (F4.2b): the tool gets a bigint (it was a raw JSON value).
  it("call written as text: the tool gets a bigint, events and the history write its digits", async () => {
    const r = await batch((ctx, rec, wm) =>
      openTextRound(ctx, rec, wm, {
        rawText: "",
        calls: [["echo", `{"n": ${LONG}}`]],
        finish: "stop",
        iteration: 0,
      }),
    );
    expect(r.received).toEqual([BigInt(LONG)]);
    expect(r.lines[0]).toContain(`"args":{"n":${LONG}}`);
    expect(r.argsBytes).toEqual([26]);
    expect((r.history[0]?.["tool_calls"] as Dict[])[0]).toMatchObject({
      function: { arguments: `{"n":${LONG}}` },
    });
  });

  // Changed (F4.2b): refused with the same correction as the native channel (the tool got a raw JSON value).
  it("call written as text: an integer of 4,301 digits cannot be read exactly, the tool does not run", async () => {
    const r = await batch((ctx, rec, wm) =>
      openTextRound(ctx, rec, wm, {
        rawText: "",
        calls: [["echo", `{"n": ${"9".repeat(4301)}}`]],
        finish: "stop",
        iteration: 0,
      }),
    );
    expect(r.received).toEqual([]);
    expect(r.refusals).toEqual([
      "the JSON arguments for 'echo' holds an integer of more than 4,300 digits, or nested too deeply to be read " +
        "exactly — tool NOT executed; resend it with shorter numbers or less nesting",
    ]);
  });

  // Changed (F4.2c): refused with the native channel's correction, no warning (it was read plainly with a warning, and recovering it from the reasoning threw a RangeError).
  it("call written as text, nested too deeply for an exact reading: refused like on the native channel", async () => {
    const block = `{"name": "echo", "arguments": {"n": ${"[".repeat(10_000)}${LONG}${"]".repeat(10_000)}}}`;
    const text = `<tool_call>${block}</tool_call>`;
    const warnings: string[] = [];
    installerCrochetJournal((_level, message) => void warnings.push(message));
    let r: Awaited<ReturnType<typeof batch>>;
    let recovered: ReturnType<typeof recoverToolCallsFromReasoning>;
    let native: Awaited<ReturnType<typeof batch>>;
    try {
      r = await batch((ctx, rec, wm) =>
        openTextRound(ctx, rec, wm, {
          rawText: text,
          calls: extractToolCalls(text) ?? [],
          finish: "stop",
          iteration: 0,
        }),
      );
      recovered = recoverToolCallsFromReasoning(text);
      const toolCalls = recovered;
      native = await batch((ctx, rec, wm) =>
        openNativeRound(ctx, rec, wm, {
          live: new LiveText(null),
          msg: {},
          toolCalls,
          iterClean: "",
          iteration: 0,
        }),
      );
    } finally {
      installerCrochetJournal(null);
    }
    const refusal =
      "the JSON arguments for 'echo' holds an integer of more than 4,300 digits, or nested too deeply to be read " +
      "exactly — tool NOT executed; resend it with shorter numbers or less nesting";
    expect(warnings.filter((w) => w.includes("nested"))).toEqual([]);
    expect([r.received, r.refusals]).toEqual([[], [refusal]]);
    expect((r.history[0]?.["tool_calls"] as Dict[])[0]).toMatchObject({ function: { arguments: "{}" } });
    expect(recovered).toEqual([
      { id: "call_0", type: "function", function: { name: "echo", arguments: block } },
    ]);
    expect([native.received, native.refusals]).toEqual([[], [refusal]]);
  });

  // Changed (F4.2c): the parser marks such arguments itself; refused as before, and a call made native (recovered from the reasoning, or read without tools) carries the JSON the integer was in.
  it("call written as text in each form, holding an integer of 4,301 digits: refused, made native with the JSON it was in", async () => {
    const huge = "9".repeat(4301);
    const forms: [string, string][] = [
      [
        `<tool_call>{"name": "echo", "arguments": {"n": ${huge}}}</tool_call>`,
        `{"name": "echo", "arguments": {"n": ${huge}}}`,
      ],
      [`<tool_call>{"name": "echo", "arguments": "{\\"n\\": ${huge}}"}</tool_call>`, `{"n": ${huge}}`],
      [`<tool_call>echo <arg_key>n</arg_key><arg_value>${huge}</arg_value></tool_call>`, huge],
      [`{"name": "echo", "arguments": {"n": ${huge}}}`, `{"name": "echo", "arguments": {"n": ${huge}}}`],
      [`{"name": "echo", "parameters": "{\\"n\\": ${huge}}"}`, `{"n": ${huge}}`],
      [
        `{"tool_call": {"name": "echo", "arguments": {"n": ${huge}}}}`,
        `{"tool_call": {"name": "echo", "arguments": {"n": ${huge}}}}`,
      ],
      [`[{"name": "echo", "arguments": {"n": ${huge}}}]`, `[{"name": "echo", "arguments": {"n": ${huge}}}]`],
    ];
    const refusal =
      "the JSON arguments for 'echo' holds an integer of more than 4,300 digits, or nested too deeply to be read " +
      "exactly — tool NOT executed; resend it with shorter numbers or less nesting";
    for (const [text, json] of forms) {
      const r = await batch((ctx, rec, wm) =>
        openTextRound(ctx, rec, wm, {
          rawText: text,
          calls: extractToolCalls(text) ?? [],
          finish: "stop",
          iteration: 0,
        }),
      );
      expect([r.received, r.refusals], text.slice(0, 40)).toEqual([[], [refusal]]);
      expect(
        (extractToolCalls(text) ?? []).map(([, args]) => callArgumentsText(args)),
        text.slice(0, 40),
      ).toEqual([json]);
    }
  });

  // Changed (F4.2b): each wrote the nearest double, or failed on a bigint (the sub-agent preview fell back to "[object Object]").
  it("the loop's other writers of a call's arguments keep the digits", async () => {
    const echoed = await batch(
      (ctx, rec, wm) =>
        openTextRound(ctx, rec, wm, {
          rawText: "",
          calls: [["echo", `{"n": ${LONG}}`]],
          finish: "stop",
          iteration: 0,
        }),
      { n: BigInt(LONG) },
    );
    expect(echoed.history.find((m) => m["role"] === "tool")?.["content"]).toContain(`{"n":${LONG}}`);
    expect(textOrJson({ n: BigInt(LONG) })).toBe(`{"n":${LONG}}`);
    expect(preview({ n: BigInt(LONG) })).toBe(`{"n":${LONG}}`);
    expect(argumentPrincipal(`{"id": ${LONG}}`)).toBe(`{"id":${LONG}}`);
  });

  // Changed (F4.2b): the input keeps the digits (it was the nearest double); a bigint is written with its digits.
  it("history for an Anthropic engine: the call's input keeps the digits, the same bytes on each request", () => {
    const history = (): Dict[] => [
      { role: "user", content: "x" },
      {
        role: "assistant",
        content: null,
        tool_calls: [{ id: "t1", type: "function", function: { name: "echo", arguments: `{"n": ${LONG}}` } }],
      },
      { role: "tool", tool_call_id: "t1", content: "{}" },
    ];
    const bytes = (): string =>
      corpsJsonSortant(toAnthropicMessages(history(), { withTools: true })[1]).toString("utf8");
    expect(bytes()).toContain(`"input":{"n":${LONG}}`);
    expect(bytes()).toBe(bytes());
    expect(corpsJsonSortant({ n: 1n }).toString("utf8")).toBe('{"n":1}');
  });
});
