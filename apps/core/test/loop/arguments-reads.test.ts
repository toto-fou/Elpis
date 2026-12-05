// SPDX-License-Identifier: MIT
/** apps/core/test/loop/arguments-reads.test.ts — what the loop reads of the decoded arguments of a call to decide something of its own (the write event, loop detection, the task batch bound) and what the model sees for argument text that is no object. */
import "../moteur-environnement";

import { describe, expect, it } from "vitest";

import { boolean, parseToolArguments } from "@elpis/mcp-tools";
import { z } from "zod";
import {
  actionCycleSignature,
  openNativeRound,
  textOrJson,
  writeEventExtra,
} from "../../src/loop/dispatch-outils";
import { executeToolBatch } from "../../src/loop/execution-outils";
import { RunContext, RunRecord } from "../../src/loop/run";
import { LiveText } from "../../src/loop/texte-direct";
import { tachesSimultanees } from "../../src/tools/builtin/task";

/** The arguments of a call as the dispatch decodes them (long integers and float wrappers kept). */
async function decodedArguments(text: string): Promise<Record<string, unknown>> {
  const prepared = await openNativeRound(
    new RunContext({
      onEvent: null,
      username: "u",
      model: "m",
      chatId: "c",
      userId: null,
      samplingOverride: null,
      thinkingMode: false,
      isCancelled: null,
      signal: undefined,
      slot: null,
      compressionEnabled: false,
      compactionMaxRounds: null,
      priority: "high",
      liveShell: false,
      startTime: 0,
      modelHasVision: false,
      chatKeySuffix: "c",
      runLogTok: "t",
      toolsPayload: [],
      toolCfgMap: new Map(),
      builtinHandlers: new Map(),
      toolsPayloadChars: 0,
      maxIter: 10,
      effectiveIterBudget: 10,
      hardIterCap: 20,
    }),
    new RunRecord(),
    [],
    {
      live: new LiveText(null),
      msg: {},
      toolCalls: [{ id: "c1", type: "function", function: { name: "t", arguments: text } }],
      iterClean: "",
      iteration: 1,
    },
  );
  return prepared[0]!.final_args;
}

const SHA = "a".repeat(64);
const OK = JSON.stringify({ ok: true, new_sha256: SHA });

describe("write event extra: path, repo, dry run, final digest", () => {
  const rows: [string, Record<string, unknown>, string][] = [
    ["write_file", { path: "a.txt" }, OK],
    ["edit_file", { filename: "b.txt" }, "{}"],
    ["write_file", { path: "" }, "{}"],
    ["write_file", { path: 5 }, "{}"],
    ["read_file", { path: "a" }, "{}"],
    ["git_write", { repo: "/work/r", path: "x.py" }, "{}"],
    ["git_write", { repo: "work", path: "x.py" }, "{}"],
    ["git_write", { repo: "", path: "/x.py" }, "{}"],
    ["git_write", { repo: "r", path: "../x" }, "{}"],
    ["write_file", { path: "a", dry_run: true }, "{}"],
    ["write_file", { path: "a", dry_run: false }, "{}"],
    ["write_file", { path: "a", dry_run: "true" }, "{}"],
    ["write_file", { path: "a", dry_run: "false" }, "{}"],
    ["write_file", { path: "a", dry_run: "yes" }, "{}"],
    ["write_file", { path: "a", dry_run: "1" }, "{}"],
    ["write_file", { path: "a", dry_run: 1 }, "{}"],
    ["write_file", { path: "a", dry_run: 0 }, "{}"],
    ["write_file", { path: "a", dry_run: null }, "{}"],
  ];
  it.each(rows)("%s %j", (tool, args, result) => {
    expect(writeEventExtra(tool, args, result)).toMatchSnapshot();
  });
});

describe("desktop loop detection signature", () => {
  it.each([
    [{ op: "click", id: 5, x: 10, y: 20.5 }],
    [{ text: "a b", keys: "", label: null }],
    [{ button: "left", query: "ok" }],
    [{}],
  ])("%j", (args) => {
    expect(actionCycleSignature("desktop_act", args, "frame1")).toMatchSnapshot();
  });
});

describe("task batch bound reads the agent type", () => {
  const lot = (type: unknown, n = 5): { tool_name: string; final_args: Record<string, unknown> }[] =>
    Array.from({ length: n }, () => ({ tool_name: "task", final_args: { subagent_type: type } }));
  it.each([["web"], [" web "], ["explore"], [""], [null], [5], ["Web"]])("%j", async (type) => {
    expect(await tachesSimultanees(lot(type), "alice")).toMatchSnapshot();
  });
});

describe("what the model sees for argument text that is no object", () => {
  const contexte = (): RunContext =>
    new RunContext({
      onEvent: null,
      username: "u",
      model: "m",
      chatId: "c",
      userId: null,
      samplingOverride: null,
      thinkingMode: false,
      isCancelled: null,
      signal: undefined,
      slot: null,
      compressionEnabled: false,
      compactionMaxRounds: null,
      priority: "high",
      liveShell: false,
      startTime: 0,
      modelHasVision: false,
      chatKeySuffix: "c",
      runLogTok: "t",
      toolsPayload: [],
      toolCfgMap: new Map(),
      builtinHandlers: new Map(),
      toolsPayloadChars: 0,
      maxIter: 10,
      effectiveIterBudget: 10,
      hardIterCap: 20,
    });
  it.each([["[1,2]"], ["5"], ['"text"'], ["true"], ["{bad"], ["null"]])("%s", async (text) => {
    const prepared = await openNativeRound(contexte(), new RunRecord(), [], {
      live: new LiveText(null),
      msg: {},
      toolCalls: [{ id: "c1", type: "function", function: { name: "read_file", arguments: text } }],
      iterClean: "",
      iteration: 1,
    });
    const results = await executeToolBatch(prepared, {
      executeSingle: async () => '{"ok": true, "ran": true}',
      recordMetric: () => undefined,
      isToolFailure: () => false,
      onEvent: null,
      username: "u",
      chatId: null,
      onCancelSnapshot: async () => undefined,
      iteration: 0,
    });
    expect([...results.values()]).toMatchSnapshot();
  });
});

describe("a value read as text keeps its information", () => {
  it.each([
    ["text", "text"],
    [5, "5"],
    [true, "true"],
    [null, "null"],
    [[{ type: "text", text: "a" }], '[{"type":"text","text":"a"}]'],
    [{ ok: true }, '{"ok":true}'],
    [undefined, ""],
  ])("%j", (value, expected) => {
    expect(textOrJson(value)).toBe(expected);
  });
});

describe("the dry run of the write event is the tool's own reading", () => {
  const rows: [string, boolean][] = [
    ["true", true],
    ['"true"', true],
    ['"yes"', true],
    ['"t"', true],
    ["1", true],
    ["1.0", true],
    ["0.0", false],
    ['" Yes "', false],
    ['"no"', false],
    ["2", false],
    ["null", false],
  ];
  const tool = z.object({ dry_run: boolean().default(false) });
  it.each(rows)("dry_run %s", async (written, expected) => {
    const decoded = await decodedArguments(`{"path": "f.txt", "dry_run": ${written}}`);
    const event = "dry_run" in writeEventExtra("write_file", decoded, "{}");
    const read = parseToolArguments("write_file", tool, decoded);
    expect(event).toBe(expected);
    expect(event).toBe(read.ok && read.value.dry_run);
  });
  it("an absent flag is no dry run", () => {
    expect("dry_run" in writeEventExtra("write_file", { path: "f.txt" }, "{}")).toBe(false);
  });
});

describe("text of decoded values", () => {
  // Changed: native arguments are read by JSON.parse: `1.0` is the number 1; (F4.2b) a long integer is a bigint written with its digits (it was the nearest double).
  it("long integers and floats nested in a list or an object: no throw, stable text", async () => {
    const decoded = await decodedArguments(
      '{"keys": ["a", 9007199254740993, 1.0], "o": {"n": 1.0, "big": 9007199254740993}}',
    );
    expect(textOrJson(decoded["keys"])).toBe('["a",9007199254740993,1]');
    expect(textOrJson(decoded["o"])).toBe('{"n":1,"big":9007199254740993}');
    expect(actionCycleSignature("desktop_act", decoded, "f")).toContain("keys=");
  });
});

describe("arguments that are neither text nor an object", () => {
  it.each([[5], [true], [[1]]])("%j gets the correction, the tool does not run", async (value) => {
    const prepared = await openNativeRound(
      new RunContext({
        onEvent: null,
        username: "u",
        model: "m",
        chatId: "c",
        userId: null,
        samplingOverride: null,
        thinkingMode: false,
        isCancelled: null,
        signal: undefined,
        slot: null,
        compressionEnabled: false,
        compactionMaxRounds: null,
        priority: "high",
        liveShell: false,
        startTime: 0,
        modelHasVision: false,
        chatKeySuffix: "c",
        runLogTok: "t",
        toolsPayload: [],
        toolCfgMap: new Map(),
        builtinHandlers: new Map(),
        toolsPayloadChars: 0,
        maxIter: 10,
        effectiveIterBudget: 10,
        hardIterCap: 20,
      }),
      new RunRecord(),
      [],
      {
        live: new LiveText(null),
        msg: {},
        toolCalls: [{ id: "c1", type: "function", function: { name: "read_file", arguments: value } }],
        iterClean: "",
        iteration: 1,
      },
    );
    expect(prepared[0]?.args_error).toMatchObject({ ok: false, error: "invalid_argument" });
  });
});
