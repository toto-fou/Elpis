// SPDX-License-Identifier: MIT
/** apps/core/test/loop/long-integers-characterization.test.ts — an integer beyond 2^53, or arguments nested deeper than the loop runs, in a tool call of the core loop: what the tool, the events, the metrics, the history and the engine request get. */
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
import type { AppelTexte } from "../../src/loop/analyse-appels";
import { RunContext, RunRecord } from "../../src/loop/run";
import type { ChampsRun, LoopDeps } from "../../src/loop/run";
import { LiveText } from "../../src/loop/texte-direct";
import { sanitizeMessageHistory } from "../../src/context/elagage";
import { argumentPrincipal } from "../../src/executions/chronologie";
import { corpsJsonSortant } from "../../src/llm/client-http";
import { toAnthropicMessages } from "../../src/llm/providers/anthropic";
import { preview } from "../../src/tools/builtin/task/evenements";
import { ligneNdjson } from "../../src/turn/ndjson";

const LONG = "12345678901234567890";
/** The refusal of arguments holding an integer of more than 4,300 digits, when the argument is not known. */
const TOO_LONG =
  "the arguments of 'echo' hold an integer of more than 4,300 digits, which cannot be read exactly — " +
  "tool NOT executed; resend them with shorter numbers";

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

/** The arguments text of the call the round keeps in the history. */
const keptArguments = (r: Awaited<ReturnType<typeof batch>>): unknown =>
  ((r.history[0]?.["tool_calls"] as Dict[])[0]?.["function"] as Dict)["arguments"];
/** The stream line of a call that keeps no arguments. */
const emptyCallEvent = (id: string): string =>
  `{"type":"tool_call","name":"echo","args":{},"call_id":"${id}"}\n`;
/** The bodies of the next request built from a round's history: the messages an OpenAI-compatible engine gets, those an Anthropic engine gets. */
const nextRequests = (history: Dict[]): string[] => {
  const messages = [{ role: "user", content: "x" }, ...history];
  return [
    corpsJsonSortant(sanitizeMessageHistory(messages)).toString("utf8"),
    corpsJsonSortant(toAnthropicMessages(messages, { withTools: true })[1]).toString("utf8"),
  ];
};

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

  // Changed (F4.2b): refused with a correction (it ran with Infinity); F4-C1: the correction in correct English, naming what holds the integer; F4-C1b: kept without its arguments like a call nested too deep, so no later request carries the number (the history kept the engine's text).
  it("native call: an integer of 4,301 digits cannot be read exactly, the tool does not run, no request carries it", async () => {
    const huge = "9".repeat(4301);
    const recovered = recoverToolCallsFromReasoning(
      `<tool_call>{"name": "echo", "arguments": {"n": ${huge}}}</tool_call>`,
    );
    for (const toolCalls of [
      [{ id: "c1", function: { name: "echo", arguments: `{"n": ${huge}}` } }],
      recovered,
    ]) {
      const r = await batch((ctx, rec, wm) =>
        openNativeRound(ctx, rec, wm, {
          live: new LiveText(null),
          msg: {},
          toolCalls,
          iterClean: "",
          iteration: 0,
        }),
      );
      const id = (toolCalls[0] as Dict)["id"] as string;
      expect([r.received, r.refusals, keptArguments(r), r.lines[0]], id).toEqual([
        [],
        [TOO_LONG],
        "{}",
        emptyCallEvent(id),
      ]);
      expect(
        nextRequests(r.history).filter((body) => body.includes("9".repeat(50))),
        id,
      ).toEqual([]);
    }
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

  // Changed (F4.2b): refused with the same correction as the native channel (the tool got a raw JSON value); F4-C1: its new wording.
  it("call written as text: an integer of 4,301 digits cannot be read exactly, the tool does not run, no request carries it", async () => {
    const huge = "9".repeat(4301);
    const markup = `<tool_call>{"name": "echo", "arguments": {"n": ${huge}}}</tool_call>`;
    const rounds: [string, AppelTexte[]][] = [
      ["", [["echo", `{"n": ${huge}}`]]],
      [markup, extractToolCalls(markup) ?? []],
    ];
    for (const [rawText, calls] of rounds) {
      const r = await batch((ctx, rec, wm) =>
        openTextRound(ctx, rec, wm, { rawText, calls, finish: "stop", iteration: 0 }),
      );
      expect([r.received, r.refusals, keptArguments(r), r.lines[0]], rawText.slice(0, 20)).toEqual([
        [],
        [TOO_LONG],
        "{}",
        emptyCallEvent("legacy_0_0"),
      ]);
      expect(nextRequests(r.history).filter((body) => body.includes("9".repeat(50)))).toEqual([]);
    }
  });

  // Changed (F4.2c): refused with the native channel's correction, no warning (it was read plainly with a warning, and recovering it from the reasoning threw a RangeError); F4-C1: the correction says the nesting is too deep (it named a long integer or the nesting); F4-D: it names the argument a plain reading finds, and the call made native carries the arguments as read plainly (it named none, and carried the JSON they were in).
  it("call written as text, nested too deeply for an exact reading: refused like on the native channel, naming the argument", async () => {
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
      "argument 'n' of 'echo' is nested more than 1,000 levels deep — tool NOT executed; resend it with less nesting";
    expect(warnings.filter((w) => w.includes("nested"))).toEqual([]);
    expect([r.received, r.refusals]).toEqual([[], [refusal]]);
    expect((r.history[0]?.["tool_calls"] as Dict[])[0]).toMatchObject({ function: { arguments: "{}" } });
    const made = recovered.map((c) => (c["function"] as Dict)["arguments"]);
    expect(made.map((a) => estDict(a) && Object.keys(a))).toEqual([["n"]]);
    expect([native.received, native.refusals]).toEqual([[], [refusal]]);
  });

  // Changed (F4.2c): the parser marks such arguments itself; refused as before, and a call made native (recovered from the reasoning, or read without tools) carries the JSON the integer was in; F4-C1: the correction of a GLM value names its argument.
  it("call written as text in each form, holding an integer of 4,301 digits: refused, made native with the JSON it was in", async () => {
    const huge = "9".repeat(4301);
    const forms: [string, string, string][] = [
      [
        `<tool_call>{"name": "echo", "arguments": {"n": ${huge}}}</tool_call>`,
        `{"name": "echo", "arguments": {"n": ${huge}}}`,
        TOO_LONG,
      ],
      [
        `<tool_call>{"name": "echo", "arguments": "{\\"n\\": ${huge}}"}</tool_call>`,
        `{"n": ${huge}}`,
        TOO_LONG,
      ],
      [
        `<tool_call>echo <arg_key>n</arg_key><arg_value>${huge}</arg_value></tool_call>`,
        huge,
        "argument 'n' of 'echo' holds an integer of more than 4,300 digits, which cannot be read exactly — " +
          "tool NOT executed; resend it with shorter numbers",
      ],
      [
        `{"name": "echo", "arguments": {"n": ${huge}}}`,
        `{"name": "echo", "arguments": {"n": ${huge}}}`,
        TOO_LONG,
      ],
      [`{"name": "echo", "parameters": "{\\"n\\": ${huge}}"}`, `{"n": ${huge}}`, TOO_LONG],
      [
        `{"tool_call": {"name": "echo", "arguments": {"n": ${huge}}}}`,
        `{"tool_call": {"name": "echo", "arguments": {"n": ${huge}}}}`,
        TOO_LONG,
      ],
      [
        `[{"name": "echo", "arguments": {"n": ${huge}}}]`,
        `[{"name": "echo", "arguments": {"n": ${huge}}}]`,
        TOO_LONG,
      ],
    ];
    for (const [text, json, refusal] of forms) {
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

describe("arguments nested deeper than the loop runs (1,000 levels, the arguments object included)", () => {
  /** Arguments whose `n` holds `levels` nested arrays around `leaf`: `levels + 1` levels in all. */
  const nestedArgs = (levels: number, leaf = "1"): string =>
    `{"n": ${"[".repeat(levels)}${leaf}${"]".repeat(levels)}, "m": 2}`;
  const refusal =
    "argument 'n' of 'echo' is nested more than 1,000 levels deep — tool NOT executed; resend it with less nesting";
  /** The refusal when no single argument nests more than 1,000 levels: the arguments object makes the level too many. */
  const wholeRefusal =
    "the arguments of 'echo' are nested more than 1,000 levels deep — tool NOT executed; resend them with less nesting";
  const native = (args: unknown): ReturnType<typeof batch> =>
    batch((ctx, rec, wm) =>
      openNativeRound(ctx, rec, wm, {
        live: new LiveText(null),
        msg: {},
        toolCalls: [{ id: "c1", function: { name: "echo", arguments: args } }],
        iterClean: "",
        iteration: 0,
      }),
    );
  const text = (args: unknown): ReturnType<typeof batch> =>
    batch((ctx, rec, wm) =>
      openTextRound(ctx, rec, wm, { rawText: "", calls: [["echo", args]], finish: "stop", iteration: 0 }),
    );

  // Changed (F4-D): an argument nested exactly 1,000 levels is not named, as the refusal says "more than 1,000" (it was named).
  it("native call: 1,000 levels run, 1,001 are refused; an argument nested more than 1,000 is named; the history and the events keep no arguments", async () => {
    const ok = await native(nestedArgs(999));
    expect([ok.received.length, ok.refusals, keptArguments(ok)]).toEqual([1, [null], nestedArgs(999)]);
    const rows: [unknown, string][] = [
      [nestedArgs(1000), wholeRefusal],
      [nestedArgs(1000, LONG), wholeRefusal],
      [nestedArgs(1001), refusal],
      [nestedArgs(1001, LONG), refusal],
      [JSON.parse(nestedArgs(5000)) as unknown, refusal],
    ];
    for (const [args, expected] of rows) {
      const r = await native(args);
      const label = typeof args === "string" ? args.slice(-30) : "object";
      expect([r.received, r.refusals, keptArguments(r), r.lines[0]], label).toEqual([
        [],
        [expected],
        "{}",
        emptyCallEvent("c1"),
      ]);
    }
  });

  // Changed (F4-D): the argument a plain reading finds is named (no argument was named).
  it("native call nested deeper than the exact reader can go: refused naming the argument a plain reading finds", async () => {
    const r = await native(nestedArgs(10_000, LONG));
    expect([r.received, r.refusals, keptArguments(r)]).toEqual([[], [refusal], "{}"]);
  });

  // Changed (F4-D): an argument nested exactly 1,000 levels is not named (it was); beyond the exact reader, the argument a plain reading finds is named (none was).
  it("call written as text, in each form: the same bound and refusal, the history keeps no arguments", async () => {
    const argsOf = (calls: ReturnType<typeof extractToolCalls>): unknown => calls?.[0]?.[1];
    const glm = (levels: number): string =>
      `<tool_call>echo <arg_key>n</arg_key><arg_value>${"[".repeat(levels)}1${"]".repeat(levels)}</arg_value></tool_call>`;
    const forms = (levels: number): unknown[] => [
      nestedArgs(levels),
      argsOf(extractToolCalls(`<tool_call>{"name": "echo", "arguments": ${nestedArgs(levels)}}</tool_call>`)),
      argsOf(extractToolCalls(`{"name": "echo", "arguments": ${nestedArgs(levels, LONG)}}`)),
      argsOf(extractToolCalls(glm(levels))),
    ];
    for (const [i, args] of forms(999).entries()) {
      const r = await text(args);
      expect([r.received.length, r.refusals], String(i)).toEqual([1, [null]]);
    }
    for (const [levels, expected] of [
      [1000, wholeRefusal],
      [1001, refusal],
      [10_000, refusal],
    ] as const) {
      for (const [i, args] of forms(levels).entries()) {
        const r = await text(args);
        expect([r.received, r.refusals, keptArguments(r), r.lines[0]], `${levels} ${i}`).toEqual([
          [],
          [expected],
          "{}",
          emptyCallEvent("legacy_0_0"),
        ]);
      }
    }
  });

  // Changed (F4-D): arguments too deep to write stay as read plainly (writing them threw a RangeError from about 4,450 levels).
  it("a call made native from the reasoning carries its own arguments and is refused the same way, however deep", async () => {
    for (const [levels, expected] of [
      [1000, wholeRefusal],
      [1001, refusal],
      [6000, refusal],
    ] as const) {
      const toolCalls = recoverToolCallsFromReasoning(
        `<tool_call>{"name": "echo", "arguments": ${nestedArgs(levels)}}</tool_call>`,
      );
      const r = await batch((ctx, rec, wm) =>
        openNativeRound(ctx, rec, wm, {
          live: new LiveText(null),
          msg: {},
          toolCalls,
          iterClean: "",
          iteration: 0,
        }),
      );
      expect([r.received, r.refusals, keptArguments(r)], String(levels)).toEqual([[], [expected], "{}"]);
    }
  });

  // Changed (F4-C1): written as JSON.stringify writes it (the replacer of the exact writer overflowed from about 2,300 levels; a long integer made the input `{"_raw": …}`); F4-D: a call with a long integer beside it no longer makes the exact writer write the request (it overflowed on the deep call).
  it("a stored call nested 3,000 levels beside one with a long integer: the request for an Anthropic engine is built with the deep call as JSON.parse reads it, the other with its digits", () => {
    for (const leaf of ["1", LONG]) {
      const args = nestedArgs(3000, leaf);
      const history: Dict[] = [
        { role: "user", content: "x" },
        {
          role: "assistant",
          content: null,
          tool_calls: [
            { id: "t1", type: "function", function: { name: "echo", arguments: args } },
            { id: "t2", type: "function", function: { name: "echo", arguments: `{"n": ${LONG}}` } },
          ],
        },
        { role: "tool", tool_call_id: "t1", content: "{}" },
        { role: "tool", tool_call_id: "t2", content: "{}" },
      ];
      const plain: unknown = JSON.parse(args);
      const body = corpsJsonSortant(toAnthropicMessages(history, { withTools: true })[1]).toString("utf8");
      expect(body.includes(`"input":${JSON.stringify(plain)}`), leaf).toBe(true);
      expect(body.includes(`"input":{"n":${LONG}}`), leaf).toBe(true);
      expect(ligneNdjson({ type: "history", args: plain }), leaf).toBe(
        `${JSON.stringify({ type: "history", args: plain })}\n`,
      );
    }
  });
});
