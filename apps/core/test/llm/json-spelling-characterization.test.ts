// SPDX-License-Identifier: MIT
/** apps/core/test/llm/json-spelling-characterization.test.ts — JSON the engine path writes (request body, stream error body, Anthropic tool text) and reads (engine replies, stream lines): spelling, floats, non-finite numbers, long integers. */
import "./environnement-fournisseurs";

import { describe, expect, it } from "vitest";

import { corpsJsonSortant, ReponseHttp } from "../../src/llm/client-http";
import { iterSse, toAnthropicMessages } from "../../src/llm/providers/anthropic";
import { sseError } from "../../src/llm/providers/llamacpp";

const requete = { method: "GET", url: "http://moteur.test/x" };
const reponse = (text: string): ReponseHttp => new ReponseHttp({ statusCode: 200, request: requete, text });
const thrown = (f: () => unknown): string => {
  try {
    f();
    return "no error";
  } catch (e) {
    return e instanceof Error ? e.name : typeof e;
  }
};

describe("engine request body", () => {
  it("compact UTF-8: non-ASCII as is, long and small numbers", () => {
    const body = { s: "é ✓ 😀", i: 1, n: 1.5, big: 1e21, small: 1e-7, safe: 2 ** 53 + 2 };
    expect(corpsJsonSortant(body).toString("utf8")).toBe(
      '{"s":"é ✓ 😀","i":1,"n":1.5,"big":1e+21,"small":1e-7,"safe":9007199254740994}',
    );
  });

  it("a non-finite number and a lone surrogate", () => {
    expect(corpsJsonSortant({ t: Number.NaN }).toString("utf8")).toBe('{"t":null}');
    expect(corpsJsonSortant({ t: Infinity }).toString("utf8")).toBe('{"t":null}');
    expect(thrown(() => corpsJsonSortant({ s: "a\ud800b" }))).toBe("UnicodeEncodeError");
    expect(thrown(() => corpsJsonSortant({ "k\udc00": 1 }))).toBe("UnicodeEncodeError");
    expect(corpsJsonSortant({ s: "a\\ud800b 😀" }).toString("utf8")).toBe('{"s":"a\\\\ud800b 😀"}');
  });
});

describe("engine reply read as JSON", () => {
  it("a float written 1.0, a long integer, a bare NaN or Infinity read as null, text that is not JSON", () => {
    expect(reponse('{"a": 1.0, "s": "é"}').json()).toStrictEqual({ a: 1, s: "é" });
    expect(reponse('{"n": 12345678901234567890}').json()).toStrictEqual({ n: 12345678901234567000 });
    expect(reponse('{"a": NaN, "b": -Infinity}').json()).toStrictEqual({ a: null, b: null });
    expect(thrown(() => reponse("{").json())).toBe("SyntaxError");
  });
});

describe("stream error body (what the failure taxonomy reads)", () => {
  it("non-ASCII message and a numeric code", () => {
    const e = sseError({ message: "modèle absent", code: 404, type: "not_found" });
    expect(e.response?.text).toBe('{"error":{"message":"modèle absent","code":404,"type":"not_found"}}');
  });
});

describe("Anthropic stream lines", () => {
  it("a line with a bare NaN is read with null there, a line that is not JSON is skipped", async () => {
    const lines = ['data: {"a": NaN}', "data: {", 'data: {"n": 1.0}'];
    const resp = {
      aiterLines: async function* () {
        yield* lines;
      },
    };
    const out: unknown[] = [];
    for await (const v of iterSse(resp)) out.push(v);
    expect(out).toStrictEqual([{ a: null }, { n: 1 }]);
  });
});

describe("Anthropic messages without tools: tool results that are no text", () => {
  it("a structured result is written as JSON text the model reads", () => {
    const [, msgs] = toAnthropicMessages(
      [
        { role: "user", content: "q" },
        { role: "tool", name: "t", content: { ok: true, v: "é", f: 2.5 } },
      ],
      { withTools: false },
    );
    expect(msgs).toStrictEqual([
      {
        role: "user",
        content: [
          { type: "text", text: "q" },
          { type: "text", text: '[résultat d\'outil t]\n{"ok":true,"v":"é","f":2.5}' },
        ],
      },
    ]);
  });

  it("tool call arguments text with a bare NaN is kept raw in the tool input", () => {
    const [, msgs] = toAnthropicMessages([
      { role: "user", content: "q" },
      {
        role: "assistant",
        content: "",
        tool_calls: [{ id: "c1", function: { name: "t", arguments: '{"x": NaN, "y": 1.0}' } }],
      },
    ]);
    expect(msgs[1]).toStrictEqual({
      role: "assistant",
      content: [{ type: "tool_use", id: "c1", name: "t", input: { _raw: '{"x": NaN, "y": 1.0}' } }],
    });
  });
});
