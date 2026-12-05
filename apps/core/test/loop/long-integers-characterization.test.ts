// SPDX-License-Identifier: MIT
/** apps/core/test/loop/long-integers-characterization.test.ts — an integer beyond 2^53 in a tool call of the core loop: what the tool, the events, the metrics, the history and the engine request get. */
import "../moteur-environnement";

import { describe, expect, it } from "vitest";

import { estDict } from "@elpis/common";
import type { Dict } from "@elpis/common";

import * as D from "../../src/loop/dispatch-outils";
import type { PreparedCall } from "../../src/loop/prepared-call";
import { RunContext, RunRecord } from "../../src/loop/run";
import type { ChampsRun, LoopDeps } from "../../src/loop/run";
import { LiveText } from "../../src/loop/texte-direct";
import { corpsJsonSortant } from "../../src/llm/client-http";
import { toAnthropicMessages } from "../../src/llm/providers/anthropic";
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

/** What each step of one batch saw: the tool's arguments, the events as the chat stream writes them, the metric's argument bytes. */
async function batch(
  open: (ctx: RunContext, rec: RunRecord, wm: Dict[]) => Promise<PreparedCall[]> | PreparedCall[],
): Promise<{ received: unknown[]; lines: string[]; argsBytes: unknown[]; history: Dict[] }> {
  const received: unknown[] = [];
  const lines: string[] = [];
  const argsBytes: unknown[] = [];
  const ctx = contexte({
    onEvent: (e) => void lines.push(ligneNdjson(e)),
    builtinHandlers: new Map<string, (a: Dict) => unknown>([["echo", (a) => (received.push(a["n"]), "{}")]]),
  });
  const rec = new RunRecord();
  const wm: Dict[] = [];
  const prepared = await open(ctx, rec, wm);
  const deps: LoopDeps = {
    stream: async () => ({}),
    recordMetric: (...a: unknown[]) => void argsBytes.push(estDict(a[5]) ? a[5]["argsBytes"] : undefined),
    llamaChat: async () => ["", {}],
  };
  await D.runToolBatch(D.NATIF, ctx, rec, deps, wm, prepared, { iteration: 0, cycle: new D.CycleGuard() });
  return { received, lines, argsBytes, history: wm };
}

describe("an integer beyond 2^53 in a call of the core loop", () => {
  it("native call: the tool gets the nearest double, events and metrics write it, the history keeps the engine's text", async () => {
    const text = `{"n": ${LONG}}`;
    const r = await batch((ctx, rec, wm) =>
      D.openNativeRound(ctx, rec, wm, {
        live: new LiveText(null),
        msg: {},
        toolCalls: [{ id: "c1", function: { name: "echo", arguments: text } }],
        iterClean: "",
        iteration: 0,
      }),
    );
    expect(r.received).toEqual([12345678901234567000]);
    expect(r.lines[0]).toContain('"args":{"n":12345678901234567000}');
    expect(r.argsBytes).toEqual([26]);
    expect((r.history[0]?.["tool_calls"] as Dict[])[0]).toMatchObject({ function: { arguments: text } });
  });

  it("native call: an integer of 4,301 digits reads as Infinity, the call runs", async () => {
    const r = await batch((ctx, rec, wm) =>
      D.openNativeRound(ctx, rec, wm, {
        live: new LiveText(null),
        msg: {},
        toolCalls: [{ id: "c1", function: { name: "echo", arguments: `{"n": ${"9".repeat(4301)}}` } }],
        iterClean: "",
        iteration: 0,
      }),
    );
    expect(r.received).toEqual([Infinity]);
  });

  it("call written as text: the tool gets a raw JSON value, events and the history write its digits", async () => {
    const r = await batch((ctx, rec, wm) =>
      D.openTextRound(ctx, rec, wm, {
        rawText: "",
        calls: [["echo", `{"n": ${LONG}}`]],
        finish: "stop",
        iteration: 0,
      }),
    );
    expect(r.received).toHaveLength(1);
    expect([typeof r.received[0], JSON.stringify(r.received[0])]).toEqual(["object", LONG]);
    expect(r.lines[0]).toContain(`"args":{"n":${LONG}}`);
    expect(r.argsBytes).toEqual([26]);
    expect((r.history[0]?.["tool_calls"] as Dict[])[0]).toMatchObject({
      function: { arguments: `{"n":${LONG}}` },
    });
  });

  it("history for an Anthropic engine: the call's input written with the nearest double; a bigint cannot be written", () => {
    const [, messages] = toAnthropicMessages(
      [
        { role: "user", content: "x" },
        {
          role: "assistant",
          content: null,
          tool_calls: [
            { id: "t1", type: "function", function: { name: "echo", arguments: `{"n": ${LONG}}` } },
          ],
        },
        { role: "tool", tool_call_id: "t1", content: "{}" },
      ],
      { withTools: true },
    );
    expect(corpsJsonSortant(messages).toString("utf8")).toContain('"input":{"n":12345678901234567000}');
    expect(() => corpsJsonSortant({ n: 1n })).toThrow(TypeError);
  });
});
