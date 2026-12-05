// SPDX-License-Identifier: MIT
/** apps/core/test/loop/native-forms-characterization.test.ts — how the loop reads tool calls an engine writes as text (tag case, numbers of the arguments, line breaks, the arguments text kept), the think tags, a value written as text and the rounding of metrics, form by form. */
import "../moteur-environnement";

import { describe, expect, it } from "vitest";

import {
  extractToolCalls,
  LAST_PARSE_DIAGNOSTIC,
  looksLikePureToolCallText,
  openCallAtEnd,
  parseGlmToolBlock,
  recoverToolCallsFromReasoning,
  stripToolCallMarkup,
  TOOL_MARKUP_TRACE_RE,
} from "../../src/loop/analyse-appels";
import { extractThinking, splitOrphanThinkClose } from "../../src/loop/chat-commun";
import { textOrJson } from "../../src/loop/dispatch-outils";
import { calculateMetrics } from "../../src/loop/metriques";
import { LIVE_MARKUP_SUSPECT_RE } from "../../src/loop/texte-direct";

const isRawJson = Reflect.get(JSON, "isRawJSON") as (value: unknown) => boolean;

/** A value as JSON-like text; -0, NaN and Infinity as written, a number kept as raw JSON text as its digits. */
const dump = (v: unknown): string => {
  if (typeof v === "number") return Object.is(v, -0) ? "-0" : String(v);
  if (isRawJson(v)) return JSON.stringify(v);
  if (v === undefined) return "undefined";
  if (Array.isArray(v)) return `[${v.map(dump).join(",")}]`;
  if (typeof v === "object" && v !== null)
    return `{${Object.entries(v)
      .map(([k, x]) => `${JSON.stringify(k)}:${dump(x)}`)
      .join(",")}}`;
  return JSON.stringify(v);
};
const outcome = (f: () => unknown): string => {
  try {
    return dump(f());
  } catch (e) {
    return e instanceof Error ? `${e.name}: ${e.message}` : `throws ${String(e)}`;
  }
};
const calls = (text: string): string => outcome(() => [extractToolCalls(text), LAST_PARSE_DIAGNOSTIC !== ""]);

describe("tags of a call written as text, in any case", () => {
  it("tool_call, function, parameter and arg_key spelled with case variants", () => {
    // F3.3: a tag spelled with İ or ı is no tag (JavaScript's case-insensitive matching does not fold them to i); ſ and K still fold to s and k.
    const texts: [string, string][] = [
      ["tool_call", '<tool_call>{"name": "a", "arguments": {"x": 1}}</tool_call>'],
      ["TOOL_CALL", '<TOOL_CALL>{"name": "a", "arguments": {"x": 1}}</TOOL_CALL>'],
      ["function", "<function=a><parameter=x>1</parameter></function>"],
      ["FUNCTION", "<FUNCTION=a><PARAMETER=x>1</PARAMETER></FUNCTION>"],
      ["dotless i", "<functıon=a><parameter=x>1</parameter></functıon>"],
      ["dotted I", "<FUNCTİON=a><parameter=x>1</parameter></FUNCTİON>"],
      ["glm", "<tool_call>a <arg_key>k</arg_key><arg_value>1</arg_value></tool_call>"],
      ["glm Kelvin", "<tool_call>a <arg_Key>k</arg_Key><arg_value>1</arg_value></tool_call>"],
      ["glm upper", "<tool_call>a <ARG_KEY>k</ARG_KEY><ARG_VALUE>1</ARG_VALUE></tool_call>"],
      ["fence JSON", '```JSON\n{"name": "a", "arguments": {}}\n```'],
      ["fence long s", '```ſon\n{"name": "a", "arguments": {}}\n```'],
    ];
    const rows = texts.map(
      ([l, t]) =>
        `${l} -> calls=${calls(t)} stripped=${dump(stripToolCallMarkup(t))} trace=${String(TOOL_MARKUP_TRACE_RE.test(t))} open=${dump(openCallAtEnd(t.slice(0, -3)))} pure=${String(looksLikePureToolCallText(t))}`,
    );
    expect(rows).toStrictEqual([
      'tool_call -> calls=[[["a",{"x":1}]],false] stripped="" trace=true open="a" pure=true',
      'TOOL_CALL -> calls=[null,false] stripped="" trace=true open="a" pure=true',
      'function -> calls=[[["a",{"x":"1"}]],false] stripped="" trace=true open="a" pure=true',
      'FUNCTION -> calls=[null,false] stripped="" trace=true open="a" pure=true',
      'dotless i -> calls=[null,false] stripped="<functıon=a>1</functıon>" trace=true open=null pure=false',
      'dotted I -> calls=[null,false] stripped="<FUNCTİON=a>1</FUNCTİON>" trace=true open=null pure=false',
      'glm -> calls=[[["a",{"k":1}]],false] stripped="" trace=true open="a" pure=true',
      'glm Kelvin -> calls=[[["a",{"k":1}]],false] stripped="" trace=true open="a" pure=true',
      'glm upper -> calls=[[["a",{"k":1}]],false] stripped="" trace=true open="a" pure=true',
      'fence JSON -> calls=[null,false] stripped="```JSON\\n{\\"name\\": \\"a\\", \\"arguments\\": {}}\\n```" trace=false open=null pure=true',
      'fence long s -> calls=[null,false] stripped="```ſon\\n{\\"name\\": \\"a\\", \\"arguments\\": {}}\\n```" trace=false open=null pure=false',
    ]);
  });

  it("the live text gate suspects markup in any case", () => {
    // F3.3: a tag spelled with İ or ı is no tag for the gate either.
    const texts = [
      "<tool_call",
      "<TOOL_CALL",
      "<functıon",
      "<FUNCTİON",
      "<TOOLS",
      "<toolſ",
      "<tools",
      "<toolset",
      "< / parameter",
      "<arg_Key",
      '{"name":',
      '{"NAME":',
      '{"namİ":',
      "<|",
      "<b>",
    ];
    expect(texts.map((t) => `${dump(t)} -> ${String(LIVE_MARKUP_SUSPECT_RE.test(t))}`)).toStrictEqual([
      '"<tool_call" -> true',
      '"<TOOL_CALL" -> true',
      '"<functıon" -> false',
      '"<FUNCTİON" -> false',
      '"<TOOLS" -> true',
      '"<toolſ" -> true',
      '"<tools" -> true',
      '"<toolset" -> false',
      '"< / parameter" -> true',
      '"<arg_Key" -> true',
      '"{\\"name\\":" -> true',
      '"{\\"NAME\\":" -> true',
      '"{\\"namİ\\":" -> false',
      '"<|" -> true',
      '"<b>" -> false',
    ]);
  });

  it("think tags in any case", () => {
    // F3.3: a think tag spelled with İ or ı is no tag; it stays in the answer.
    const texts = [
      "<think>r</think>answer",
      "<THINK>r</THINK>answer",
      "<thİnk>r</thİnk>answer",
      "<thınk>r</thınk>answer",
      "<|THINKING|>r<|/THINKING|>answer",
      "r</THINK>answer",
      "r</thınk>answer",
    ];
    const rows = texts.map(
      (t) =>
        `${dump(t)} -> ${outcome(() => extractThinking(t))} orphan=${outcome(() => splitOrphanThinkClose(t))}`,
    );
    expect(rows).toStrictEqual([
      '"<think>r</think>answer" -> ["r","answer"] orphan=null',
      '"<THINK>r</THINK>answer" -> ["r","answer"] orphan=null',
      '"<thİnk>r</thİnk>answer" -> ["","<thİnk>r</thİnk>answer"] orphan=null',
      '"<thınk>r</thınk>answer" -> ["","<thınk>r</thınk>answer"] orphan=null',
      '"<|THINKING|>r<|/THINKING|>answer" -> ["r","answer"] orphan=null',
      '"r</THINK>answer" -> ["r","answer"] orphan=["r","answer"]',
      '"r</thınk>answer" -> ["","r</thınk>answer"] orphan=null',
    ]);
  });
});

describe("numbers and text of the arguments of a call written as text", () => {
  it("JSON numbers of each form, in a block, bare, and as GLM values", () => {
    // F3.3: the arguments are read by JSON.parse like an engine reply: 1.0 is 1, 1e400 is Infinity, a bare NaN or Infinity is null; an integer above 2^53 keeps its digits.
    const numbers = [
      "1",
      "1.0",
      "-0.0",
      "1e3",
      "1.5",
      "12345678901234567890",
      "1e400",
      "NaN",
      "Infinity",
      "-Infinity",
      '"t"',
      "true",
      "null",
    ];
    const rows = numbers.map(
      (n) =>
        `${n} -> block=${calls(`<tool_call>{"name": "a", "arguments": {"v": ${n}}}</tool_call>`)} bare=${calls(`{"name": "a", "arguments": {"v": ${n}}}`)} glm=${calls(`<tool_call>a <arg_key>v</arg_key><arg_value>${n}</arg_value></tool_call>`)}`,
    );
    expect(rows).toStrictEqual([
      '1 -> block=[[["a",{"v":1}]],false] bare=[[["a",{"v":1}]],false] glm=[[["a",{"v":1}]],false]',
      '1.0 -> block=[[["a",{"v":1}]],false] bare=[[["a",{"v":1}]],false] glm=[[["a",{"v":1}]],false]',
      '-0.0 -> block=[[["a",{"v":-0}]],false] bare=[[["a",{"v":-0}]],false] glm=[[["a",{"v":-0}]],false]',
      '1e3 -> block=[[["a",{"v":1000}]],false] bare=[[["a",{"v":1000}]],false] glm=[[["a",{"v":1000}]],false]',
      '1.5 -> block=[[["a",{"v":1.5}]],false] bare=[[["a",{"v":1.5}]],false] glm=[[["a",{"v":1.5}]],false]',
      '12345678901234567890 -> block=[[["a",{"v":12345678901234567890}]],false] bare=[[["a",{"v":12345678901234567890}]],false] glm=[[["a",{"v":12345678901234567890}]],false]',
      '1e400 -> block=[[["a",{"v":Infinity}]],false] bare=[[["a",{"v":Infinity}]],false] glm=[[["a",{"v":Infinity}]],false]',
      'NaN -> block=[[["a",{"v":null}]],false] bare=[[["a",{"v":null}]],false] glm=[[["a",{"v":null}]],false]',
      'Infinity -> block=[[["a",{"v":null}]],false] bare=[[["a",{"v":null}]],false] glm=[[["a",{"v":null}]],false]',
      '-Infinity -> block=[[["a",{"v":null}]],false] bare=[[["a",{"v":null}]],false] glm=[[["a",{"v":null}]],false]',
      '"t" -> block=[[["a",{"v":"t"}]],false] bare=[[["a",{"v":"t"}]],false] glm=[[["a",{"v":"t"}]],false]',
      'true -> block=[[["a",{"v":true}]],false] bare=[[["a",{"v":true}]],false] glm=[[["a",{"v":true}]],false]',
      'null -> block=[[["a",{"v":null}]],false] bare=[[["a",{"v":null}]],false] glm=[[["a",{"v":null}]],false]',
    ]);
  });

  it("bare JSON calls: separators, braces in strings, trailing text, nesting", () => {
    const texts = [
      '{"name": "a", "arguments": {}} ; {"name": "b", "arguments": {}}',
      '{"name": "a", "arguments": {"s": "}{\\"x"}}\n\n{"name": "b", "parameters": "{\\"y\\": 2}"}',
      '{"name": "a", "arguments": {}} trailing',
      '[{"name": "a", "arguments": {}}, {"tool_call": {"name": "b"}}]',
      '{"name": "a", "arguments": "not json"}',
      '{"name": "a", "arguments": {}',
      '{"tool_call": "x"}',
      '  {"name":"a","arguments":{"d":{"e":[1,{"f":null}]}}}  ',
    ];
    expect(texts.map((t) => `${dump(t)} -> ${calls(t)}`)).toStrictEqual([
      '"{\\"name\\": \\"a\\", \\"arguments\\": {}} ; {\\"name\\": \\"b\\", \\"arguments\\": {}}" -> [[["a",{}],["b",{}]],false]',
      '"{\\"name\\": \\"a\\", \\"arguments\\": {\\"s\\": \\"}{\\\\\\"x\\"}}\\n\\n{\\"name\\": \\"b\\", \\"parameters\\": \\"{\\\\\\"y\\\\\\": 2}\\"}" -> [[["a",{"s":"}{\\"x"}],["b",{"y":2}]],false]',
      '"{\\"name\\": \\"a\\", \\"arguments\\": {}} trailing" -> [null,false]',
      '"[{\\"name\\": \\"a\\", \\"arguments\\": {}}, {\\"tool_call\\": {\\"name\\": \\"b\\"}}]" -> [[["a",{}],["b",{}]],false]',
      '"{\\"name\\": \\"a\\", \\"arguments\\": \\"not json\\"}" -> [[["a",{"value":"not json"}]],false]',
      '"{\\"name\\": \\"a\\", \\"arguments\\": {}" -> [null,true]',
      '"{\\"tool_call\\": \\"x\\"}" -> [null,false]',
      '"  {\\"name\\":\\"a\\",\\"arguments\\":{\\"d\\":{\\"e\\":[1,{\\"f\\":null}]}}}  " -> [[["a",{"d":{"e":[1,{"f":null}]}}]],false]',
    ]);
  });

  it("the arguments text of calls recovered from reasoning", () => {
    // F3.3: the arguments text is written by JSON.stringify (compact, 1.0 as 1); an integer above 2^53 keeps its digits.
    const reasoning = [
      '<tool_call>{"name": "a", "arguments": {"x": 1, "y": [1, 2], "s": "é", "o": {"k": null}}}</tool_call>',
      '<tool_call>{"name": "a", "arguments": {"f": 1.0, "g": 2.5, "n": 12345678901234567890}}</tool_call>',
      "<tool_call>a <arg_key>k</arg_key><arg_value>[1, 2]</arg_value></tool_call>",
      "<function=a><parameter=p>v</parameter></function>",
    ];
    expect(
      reasoning.map((t) => `${dump(t)} -> ${outcome(() => recoverToolCallsFromReasoning(t))}`),
    ).toStrictEqual([
      '"<tool_call>{\\"name\\": \\"a\\", \\"arguments\\": {\\"x\\": 1, \\"y\\": [1, 2], \\"s\\": \\"é\\", \\"o\\": {\\"k\\": null}}}</tool_call>" -> [{"id":"call_0","type":"function","function":{"name":"a","arguments":"{\\"x\\":1,\\"y\\":[1,2],\\"s\\":\\"é\\",\\"o\\":{\\"k\\":null}}"}}]',
      '"<tool_call>{\\"name\\": \\"a\\", \\"arguments\\": {\\"f\\": 1.0, \\"g\\": 2.5, \\"n\\": 12345678901234567890}}</tool_call>" -> [{"id":"call_0","type":"function","function":{"name":"a","arguments":"{\\"f\\":1,\\"g\\":2.5,\\"n\\":12345678901234567890}"}}]',
      '"<tool_call>a <arg_key>k</arg_key><arg_value>[1, 2]</arg_value></tool_call>" -> [{"id":"call_0","type":"function","function":{"name":"a","arguments":"{\\"k\\":[1,2]}"}}]',
      '"<function=a><parameter=p>v</parameter></function>" -> [{"id":"call_0","type":"function","function":{"name":"a","arguments":"{\\"p\\":\\"v\\"}"}}]',
    ]);
  });

  it("the name of a GLM block ends at the first line break", () => {
    // F3.3: only CR, LF and CRLF end the name line.
    const breaks = ["\n", "\r\n", "\r", "\u000b", "\u000c", "\u001c", "\u0085", "\u2028", "\u2029"];
    const rows = breaks.map(
      (b) =>
        `${dump(b)} -> ${outcome(() => parseGlmToolBlock(`a${b}x <arg_key>k</arg_key><arg_value>1</arg_value>`))}`,
    );
    expect(rows).toStrictEqual([
      '"\\n" -> ["a",{"k":1}]',
      '"\\r\\n" -> ["a",{"k":1}]',
      '"\\r" -> ["a",{"k":1}]',
      '"\\u000b" -> null',
      '"\\f" -> null',
      '"\\u001c" -> null',
      '"\u0085" -> null',
      '"\u2028" -> null',
      '"\u2029" -> null',
    ]);
  });
});

/** The value `1.0` as the decoder of calls written as text gives it. */
const decodedOne: unknown = ((): unknown => {
  const args = extractToolCalls('{"name": "a", "arguments": {"v": 1.0}}')?.[0]?.[1];
  return typeof args === "object" && args !== null ? Reflect.get(args, "v") : undefined;
})();

describe("a value written as text", () => {
  it("text as written, anything else as JSON", () => {
    // F3.3: compact JSON by JSON.stringify; the decoder gives plain numbers, so the float wrapper and long integer rows are gone.
    const values: unknown[] = [
      "x",
      "",
      5,
      1.5,
      true,
      null,
      undefined,
      { a: [1, "é"], b: { c: null } },
      decodedOne,
    ];
    expect(values.map((v) => outcome(() => textOrJson(v)))).toStrictEqual([
      '"x"',
      '""',
      '"5"',
      '"1.5"',
      '"true"',
      '"null"',
      '""',
      '"{\\"a\\":[1,\\"é\\"],\\"b\\":{\\"c\\":null}}"',
      '"1"',
    ]);
  });
});

describe("rounding of the metrics of a reply", () => {
  it("duration to 2 decimals, speeds to 1, on exact halves", () => {
    // F3.3: toFixed rounds an exact half up; Python's round() went to even.
    const usage = {
      prompt_tokens: 1,
      completion_tokens: 1,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 0,
      tool_input_tokens: 0,
    };
    const timings = (promptN: number, promptMs: number) => ({
      promptN,
      predictedN: undefined,
      cacheN: undefined,
      cacheNReported: false,
      promptMs,
      predictedMs: undefined,
      promptPerTokenMs: undefined,
      predictedPerTokenMs: undefined,
    });
    const cases: [number, number, number][] = [
      [0.125, 1, 4000],
      [0.375, 3, 4000],
      [0.625, 5, 4000],
      [2.675, 1, 8000],
      [1.005, 3, 8000],
      [0.005, 7, 4000],
      [12.345, 1, 3],
    ];
    const rows = cases.map(([d, n, ms]) => {
      const m = calculateMetrics(
        {
          usage,
          timings: timings(n, ms),
          model: "m",
          thinking: "",
          thinking_tokens: 0,
          thinking_tokens_estimated: false,
        },
        d,
      );
      return `${d} ${n}/${ms}ms -> duration=${dump(m["duration"])} read=${dump(m["read_tps"])} write=${dump(m["write_tps"])}`;
    });
    expect(rows).toStrictEqual([
      "0.125 1/4000ms -> duration=0.13 read=0.3 write=8",
      "0.375 3/4000ms -> duration=0.38 read=0.8 write=2.7",
      "0.625 5/4000ms -> duration=0.63 read=1.3 write=1.6",
      "2.675 1/8000ms -> duration=2.67 read=0.1 write=0.4",
      "1.005 3/8000ms -> duration=1 read=0.4 write=1",
      "0.005 7/4000ms -> duration=0.01 read=1.8 write=200",
      "12.345 1/3ms -> duration=12.35 read=333.3 write=0.1",
    ]);
  });
});
