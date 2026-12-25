// SPDX-License-Identifier: MIT
/** apps/core/test/loop/travail.test.ts — canonical work messages: a result is paired with its call by id, an id-less call never pairs with an id-less result. */
import "../moteur-environnement";

import { describe, expect, it } from "vitest";

import type { Dict } from "@elpis/common";

import { RunContext, RunRecord, SENTINELLE } from "../../src/loop/run";
import { travailCanonique } from "../../src/loop/travail";

function contexte(): RunContext {
  return new RunContext({
    onEvent: null,
    username: "u",
    model: "m",
    chatId: "c",
    userId: null,
    samplingOverride: null,
    thinkingMode: false,
    isCancelled: null,
    signal: undefined,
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
}

const call = (id?: string): Dict => ({
  ...(id === undefined ? {} : { id }),
  type: "function",
  function: { name: "read_file", arguments: "{}" },
});
const entree = [{ role: "user", content: "m" }];

describe("travailCanonique pairing", () => {
  it("every result pairs with its call by id; an interrupted batch is completed", () => {
    const rec = new RunRecord();
    rec.travail = [
      { role: "user", content: "m" },
      { role: "assistant", content: null, tool_calls: [call("c1"), call("c2"), call("c3")] },
      { role: "tool", tool_call_id: "c1", content: "r1" },
    ];
    rec
      .ouvrirLot(
        ["c1", "c2", "c3"].map((id) => ({ call_id: id, tool_name: "read_file", final_args: {}, meta: null })),
      )
      .set(1, "r2");
    const canon = travailCanonique(contexte(), rec, entree);
    expect(canon.map((m) => [m["role"], m["tool_call_id"], m["content"]])).toEqual([
      ["user", undefined, "m"],
      ["assistant", undefined, null],
      ["tool", "c1", "r1"],
      ["tool", "c2", "r2"],
      ["tool", "c3", SENTINELLE],
    ]);
  });

  it("a resumed run sends the signed thinking back, no other internal key", () => {
    const rec = new RunRecord();
    const signed = [{ type: "thinking", thinking: "p", signature: "S" }];
    rec.travail = [
      { role: "user", content: "m", _task_anchor: true },
      { role: "assistant", content: null, tool_calls: [call("c1")], _anthropic_thinking: signed },
      { role: "tool", tool_call_id: "c1", content: "r1" },
    ];
    expect(travailCanonique(contexte(), rec, entree)).toEqual([
      { role: "user", content: "m" },
      { role: "assistant", content: null, tool_calls: [call("c1")], _anthropic_thinking: signed },
      { role: "tool", tool_call_id: "c1", content: "r1" },
    ]);
  });

  it("a call without an id is not answered by a result without one: both are left out", () => {
    const rec = new RunRecord();
    rec.travail = [
      { role: "user", content: "m" },
      { role: "assistant", content: null, tool_calls: [call(undefined)] },
      { role: "tool", content: "orphan" },
    ];
    const canon = travailCanonique(contexte(), rec, entree);
    expect(canon.map((m) => m["role"])).toEqual(["user"]);
  });

  it("a result answers only its own call: the other call of the round is dropped with its place, a result of no call is dropped", () => {
    const rec = new RunRecord();
    rec.travail = [
      { role: "user", content: "m" },
      { role: "assistant", content: "texte", tool_calls: [call("c1"), call("c2")] },
      { role: "tool", tool_call_id: "c1", content: "r1" },
      { role: "tool", tool_call_id: "zz", content: "stray" },
    ];
    const canon = travailCanonique(contexte(), rec, entree);
    expect(
      canon.map((m) => [
        m["role"],
        m["tool_call_id"],
        (m["tool_calls"] as Dict[] | undefined)?.map((c) => c["id"]),
      ]),
    ).toEqual([
      ["user", undefined, undefined],
      ["assistant", undefined, ["c1"]],
      ["tool", "c1", undefined],
    ]);
  });

  it("an interrupted batch takes the stored result of its own id only: another id's result gives the sentinel", () => {
    const rec = new RunRecord();
    rec.runToolHistory = [{ role: "tool", tool_call_id: "other", content: "r-other" }];
    rec.ouvrirLot([{ call_id: "c1", tool_name: "read_file", final_args: {}, meta: null }]);
    rec.materializeInterruptedBatch();
    expect(rec.runToolHistory).toEqual([
      { role: "tool", tool_call_id: "other", content: "r-other" },
      { role: "tool", tool_call_id: "c1", content: SENTINELLE },
    ]);
  });
});
