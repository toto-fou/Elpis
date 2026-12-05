// SPDX-License-Identifier: MIT
/** apps/core/test/characterization/key-order-number-text.test.ts — keys an untrusted text names (`__proto__`, integer-like) in the objects the core builds and writes, the bytes of a shared log line, and the order of sorted lists. */
import "../moteur-environnement";
import { createUser } from "@elpis/auth";
import { stringifyExactInts } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { embedChartConfigs } from "../../src/charts/incrustation";
import { finalizeTurnMeta } from "../../src/chat/stockage";
import { ligneJournal } from "../../src/events/journal-commun";
import { restartPaths } from "../../src/events/redemarrage";
import { callArgumentsText, extractToolCalls, parseGlmToolBlock } from "../../src/loop/analyse-appels";
import { openTextRound } from "../../src/loop/dispatch-outils";
import { RunContext, RunRecord } from "../../src/loop/run";
import { buildAuthHeaders } from "../../src/tools/mcp/clients";

/** An object whose own keys are `entries`, `__proto__` included, in JavaScript's order. */
const own = (entries: [string, unknown][]): Dict => Object.fromEntries(entries);

function context(): RunContext {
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
  });
}

/** Own keys, prototype and JSON text of an object built by the code under test. */
function shape(v: unknown): { keys: string[]; plainPrototype: boolean; json: string } {
  if (typeof v !== "object" || v === null) throw new TypeError("not an object");
  return {
    keys: Object.keys(v),
    plainPrototype: Object.getPrototypeOf(v) === Object.prototype,
    json: stringifyExactInts(v),
  };
}

describe("arguments of a call written as text", () => {
  it("GLM markup: a key named `__proto__` stays an own key, an integer-like key comes first", () => {
    const call = parseGlmToolBlock(
      "f <arg_key>b</arg_key><arg_value>1</arg_value><arg_key>2</arg_key><arg_value>x</arg_value>" +
        '<arg_key>__proto__</arg_key><arg_value>{"a": 1}</arg_value><arg_key>b</arg_key><arg_value>3</arg_value>',
    );
    expect(call?.[0]).toBe("f");
    expect(shape(call?.[1])).toEqual({
      keys: ["2", "b", "__proto__"],
      plainPrototype: true,
      json: '{"2":"x","b":3,"__proto__":{"a":1}}',
    });
  });

  it("`<function=…>` markup: parameters named `__proto__` and `3` are kept, a lone `__proto__` is not read as no parameter", () => {
    const calls = extractToolCalls(
      "<function=f><parameter=__proto__>v</parameter><parameter=3>w</parameter></function>" +
        "<function=g><parameter=__proto__>only</parameter></function>",
    );
    expect(calls?.map(([name, args]) => [name, callArgumentsText(args)])).toEqual([
      ["f", '{"3":"w","__proto__":"v"}'],
      ["g", '{"__proto__":"only"}'],
    ]);
    expect(shape(calls?.[0]?.[1]).plainPrototype).toBe(true);
  });

  it("the prepared call drops the identity keys and keeps `__proto__` and the integer-like keys", () => {
    const prepared = openTextRound(context(), new RunRecord(), [], {
      rawText: "",
      calls: [
        [
          "f",
          own([
            ["b", 1],
            ["_username", "x"],
            ["2", 2],
            ["__proto__", { a: 1 }],
            ["_chat_id", "c"],
          ]),
        ],
      ],
      finish: "stop",
      iteration: 0,
    });
    expect(shape(prepared[0]?.final_args)).toEqual({
      keys: ["2", "b", "__proto__"],
      plainPrototype: true,
      json: '{"2":2,"b":1,"__proto__":{"a":1}}',
    });
  });
});

describe("transport headers of an MCP server", () => {
  it("header names `__proto__` and `2` are sent, blank values left out, Authorization last", () => {
    const headers = Object.fromEntries([
      ["b", " 1 "],
      ["2", "x"],
      ["__proto__", "p"],
      ["e", "  "],
    ]);
    expect(shape(buildAuthHeaders({ headers, authorization: " t " }))).toEqual({
      keys: ["2", "b", "__proto__", "Authorization"],
      plainPrototype: true,
      json: '{"2":"x","b":"1","__proto__":"p","Authorization":"t"}',
    });
  });
});

describe("stores the core writes", () => {
  let t: BaseDeTest;

  beforeAll(async () => {
    t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    await createUser(t.base, "alice", "pw-alice");
  });

  afterAll(async () => {
    await t.fermer();
  });

  it("the question suffixes of a chat keep a stored `__proto__` entry and their order", async () => {
    await t.base.run(
      "INSERT INTO chats(id, user_id, title, messages_json, updated_at, archived, meta_json) VALUES (?,?,?,?,?,?,?)",
      [
        "s",
        1,
        "T",
        "[]",
        1_700_000_000,
        0,
        '{"llm_user_suffixes": {"__proto__": "p", "7": "s7", "0:aa": "s0"}}',
      ],
    );
    expect(await finalizeTurnMeta(t.base, 1, "s", { userSuffixes: { "3:dd": "new", "0:aa": "again" } })).toBe(
      true,
    );
    const row = await t.base.get<{ meta_json: string }>("SELECT meta_json FROM chats WHERE id='s'");
    expect(row?.meta_json).toBe(
      '{"llm_user_suffixes":{"7":"s7","__proto__":"p","3:dd":"new","0:aa":"again"}}',
    );
  });

  it("chart configs embedded in a message: one map per message, an all-digit id first", async () => {
    const messages: Dict[] = [
      {
        role: "assistant",
        content: "```chart-ref\nabcdef\n```\n```chart-ref\n123456\n```",
        charts: { fedcba: { k: 1 } },
      },
      { role: "assistant", content: "```chart-ref\n654321\n```" },
    ];
    const previous = { messages: [{ charts: { abcdef: { a: 1 }, "123456": { b: 2 }, "654321": { c: 3 } } }] };
    await embedChartConfigs(t.base, 1, "c", messages, previous);
    expect(messages.map((m) => shape(m["charts"]))).toEqual([
      {
        keys: ["123456", "fedcba", "abcdef"],
        plainPrototype: true,
        json: '{"123456":{"b":2},"fedcba":{"k":1},"abcdef":{"a":1}}',
      },
      { keys: ["654321"], plainPrototype: true, json: '{"654321":{"c":3}}' },
    ]);
  });
});

describe("shared log line", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const line = (extras: Record<string, unknown> | null, message = "GET /x — été"): string => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_700_000_000_250);
    return ligneJournal({ level: "INFO", category: "http", message, logger: "http", extras }, "main");
  };

  it("fields in a fixed order, `, ` and `: ` at every level, non-ASCII as written, a long integer as its digits", () => {
    const extras = {
      status: 200,
      ms: 1.5,
      path: "/api/é",
      nested: { a: [1, { b: null }], e: {}, l: [] },
      big: 12345678901234567890n,
      cut: "a\nb\u0001\u2028",
    };
    expect(line(extras)).toBe(
      `{"ts": 1700000000.25, "service": "main", "level": "INFO", "category": "http", "message": "GET /x — été", ` +
        `"logger": "http", "pid": ${process.pid}, "extras": {"status": 200, "ms": 1.5, "path": "/api/é", ` +
        `"nested": {"a": [1, {"b": null}], "e": {}, "l": []}, "big": 12345678901234567890, "cut": "a\\nb\\u0001\u2028"}}\n`,
    );
    expect(line(null)).toBe(
      `{"ts": 1700000000.25, "service": "main", "level": "INFO", "category": "http", "message": "GET /x — été", ` +
        `"logger": "http", "pid": ${process.pid}}\n`,
    );
  });

  it("an extra with no JSON form is written as its inspected text", () => {
    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    expect(line({ f: () => 1, u: undefined, c: circular })).toBe(
      `{"ts": 1700000000.25, "service": "main", "level": "INFO", "category": "http", "message": "GET /x — été", ` +
        `"logger": "http", "pid": ${process.pid}, "extras": {"f": "[Function: f]", "u": "undefined", "c": "<ref *1> { self: [Circular *1] }"}}\n`,
    );
  });

  // Changed (F4.3): JSON's own spellings (null for non-finite, JavaScript digits, an escaped lone surrogate).
  it("values the line spells its own way: non-finite, very small and very large numbers, a lone surrogate", () => {
    const head = `{"ts": 1700000000.25, "service": "main", "level": "INFO", "category": "http", "message": "GET /x — été", "logger": "http", "pid": ${process.pid}, "extras": `;
    expect(line({ nan: Number.NaN, inf: -Infinity })).toBe(`${head}{"nan": null, "inf": null}}\n`);
    expect(line({ tiny: 0.00001, tinier: 1.5e-7, huge: 1e21 })).toBe(
      `${head}{"tiny": 0.00001, "tinier": 1.5e-7, "huge": 1e+21}}\n`,
    );
    expect(line(null, "a\ud800b")).toBe(
      `{"ts": 1700000000.25, "service": "main", "level": "INFO", "category": "http", "message": "a\\ud800b", "logger": "http", "pid": ${process.pid}}\n`,
    );
  });
});

describe("sorted lists", () => {
  // Changed (F4.3): UTF-16 order, which puts text above U+FFFF before text in U+E000–U+FFFF.
  it("restart paths: text above U+FFFF and text in U+E000–U+FFFF in UTF-16 order", () => {
    const paths = restartPaths(["llm.\u{1F600}", "llm.ａ", "llm.a"], [], []).filter((p) =>
      p.startsWith("llm."),
    );
    expect(paths).toEqual(["llm.a", "llm.\u{1F600}", "llm.ａ"]);
  });
});
