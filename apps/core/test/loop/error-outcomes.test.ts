// SPDX-License-Identifier: MIT
/** apps/core/test/loop/error-outcomes.test.ts — what the loop shows and stores for errors that are not an LLM failure, and what its JSON-read predicates accept. */
import "../moteur-environnement";

import { JSONDecodeError, jsonLoads } from "@elpis/common";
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

  it("isJsonReadError accepts the JSON error and the digit-limit error, and nothing else", () => {
    expect(isJsonReadError(new JSONDecodeError("Extra data"))).toBe(true);
    expect(isJsonReadError(thrownBy(() => jsonLoads(digits)))).toBe(true);
    expect(isJsonReadError(new Error("x"))).toBe(false);
    expect(isJsonReadError(new TypeError("x"))).toBe(false);
  });

  it("an integer of more than 4300 digits is the one JSON read that raises the digit-limit error", () => {
    expect(thrownBy(() => jsonLoads(digits))).toMatchObject({
      message: "Exceeds the limit (4300 digits) for integer string conversion",
    });
    expect(jsonLoads("9".repeat(4300))).toBe(BigInt("9".repeat(4300)));
  });

  it("a GLM argument value that is such an integer stays the text it was written as", () => {
    const bloc = `lire <arg_key>n</arg_key><arg_value>${digits}</arg_value>`;
    expect(parseGlmToolBlock(bloc)).toEqual(["lire", { n: digits }]);
  });
});
