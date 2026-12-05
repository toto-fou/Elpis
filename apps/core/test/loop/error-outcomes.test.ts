// SPDX-License-Identifier: MIT
/** apps/core/test/loop/error-outcomes.test.ts — what the loop shows and stores for errors that are not an LLM failure, and what its JSON-read predicates accept. */
import "../moteur-environnement";

import { describe, expect, it } from "vitest";

import { isJsonReadError } from "../../src/loop/json-errors";
import { parseGlmToolBlock, recoverToolCallsFromReasoning } from "../../src/loop/analyse-appels";

describe("a tool call written in the reasoning with an object as name", () => {
  const BLOCK = (name: string): string => `<tool_call>{"name": ${name}, "arguments": {}}</tool_call>`;
  const known = new Set(["zeta_echo"]);

  it("a list or an object as name is dropped like an unknown name", () => {
    for (const name of ['["zeta_echo"]', '{"a": 1}'])
      expect(recoverToolCallsFromReasoning(BLOCK(name), known), name).toEqual([]);
  });

  it("without known names the same text is recovered as a call", () => {
    expect(recoverToolCallsFromReasoning(BLOCK('["zeta_echo"]'))).toHaveLength(1);
  });

  it("a text name that is not known is dropped, a known one is kept", () => {
    expect(recoverToolCallsFromReasoning(BLOCK('"autre"'), known)).toEqual([]);
    expect(recoverToolCallsFromReasoning(BLOCK('"zeta_echo"'), known)).toHaveLength(1);
  });
});

/** What `f` raises, `undefined` when it returns. */
function thrownBy(f: () => unknown): unknown {
  try {
    f();
  } catch (e) {
    return e;
  }
  return undefined;
}

describe("the JSON read errors the loop treats as expected", () => {
  const digits = "9".repeat(4301);

  it("isJsonReadError accepts the JSON.parse error and nothing else", () => {
    expect(isJsonReadError(thrownBy(() => JSON.parse("{")))).toBe(true);
    expect(isJsonReadError(new Error("x"))).toBe(false);
    expect(isJsonReadError(new TypeError("x"))).toBe(false);
  });

  // Changed: an integer of more than 4300 digits is a number that keeps its digits (Python's integer limit kept the text).
  it("a GLM argument value that is such an integer reads as a number written with its digits", () => {
    const bloc = `lire <arg_key>n</arg_key><arg_value>${digits}</arg_value>`;
    expect(JSON.stringify(parseGlmToolBlock(bloc))).toBe(`["lire",{"n":${digits}}]`);
  });
});
