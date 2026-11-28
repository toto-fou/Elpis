// SPDX-License-Identifier: MIT
/** apps/core/test/tools/tool-arguments-characterization.test.ts — how the core reads the arguments a model gives to a tool: decoding of the argument text (native and text channels), the refusal the model sees for a tool-host tool, and the families served in process (memory, skill, chart, todo) over their streamable HTTP transport. */
import "../moteur-environnement";

import type { AddressInfo } from "node:net";
import { isDeepStrictEqual } from "node:util";

import type { Dict } from "@elpis/common";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import { ResultatBrut, ServeurOutils, ServiceMcpHttp } from "@elpis/mcp-tools";
import type { ContexteAppel, ToolDefinition } from "@elpis/mcp-tools";
import Fastify from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { openNativeRound, openTextRound } from "../../src/loop/dispatch-outils";
import { RunContext, RunRecord } from "../../src/loop/run";
import { LiveText } from "../../src/loop/texte-direct";
import { outilsMemoire } from "../../src/memory/mcp";
import { outilsChart } from "../../src/tools/mcp/famille-chart";
import { outilsSkill } from "../../src/tools/mcp/famille-skill";
import { pickToolPayload } from "../../src/tools/mcp/clients";
import { outilsTodo } from "../../src/tools/todo/mcp";

/** JSON text of a value as the next hop would receive it: a float written with a point keeps it (`5.0`), a long integer is shown as the text `<digits>n`, a non-finite number as its name. */
function jsonText(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) =>
    typeof x === "bigint" ? `${x}n` : typeof x === "number" && !Number.isFinite(x) ? String(x) : x,
  );
}

/** Copy with ordinary prototypes (the server builds its validated objects without one). */
function plain(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(plain);
  if (v !== null && typeof v === "object")
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  return v;
}

function runContext(): RunContext {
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

/** Arguments of one native tool call as prepared for execution (JSON text), or the error the model gets instead. */
async function nativeArguments(raw: unknown): Promise<{ args: string; error: unknown }> {
  const prepared = await openNativeRound(runContext(), new RunRecord(), [], {
    live: new LiveText(null),
    msg: {},
    toolCalls: [{ id: "c", function: { name: "t", arguments: raw } }],
    iterClean: "",
    iteration: 0,
  });
  return { args: jsonText(prepared[0]?.["final_args"]), error: refusalText(prepared[0]?.["args_error"]) };
}

const invalidJson = (cause: string): { args: string; error: string } => ({
  args: "{}",
  error:
    `invalid JSON arguments for 't' (${cause}) — tool NOT executed; resend a valid JSON object ` +
    "(double quotes, no trailing comma)",
});
/** The text of a refusal: a text as is, the `message` of the tools' correction envelope (the model gets `invalid_argument`, this message and a fix). */
const refusalText = (refusal: unknown): unknown =>
  typeof refusal === "object" && refusal !== null && "message" in refusal ? refusal.message : refusal;
const decoded = (args: string): { args: string; error: null } => ({ args, error: null });
/** The correction for argument text that decodes to JSON that is no object (the tool does not run). */
const notObject = (got: string): { args: string; error: string } => ({
  args: "{}",
  error: `t: arguments: expected an object, got ${got}`,
});

describe("argument text of a native tool call", () => {
  // Changed: arguments are read by JSON.parse: `5.0` is the number 5, a long integer the nearest double, NaN and Infinity no JSON.
  it("decoded by JSON.parse: a float written with a point is a number, a long integer the nearest double", async () => {
    const table: readonly (readonly [string, unknown])[] = [
      ['{"n": 5}', decoded('{"n":5}')],
      ['{"n": 5.0}', decoded('{"n":5}')],
      ['{"n": 5.5}', decoded('{"n":5.5}')],
      ['{"n": -0.0}', decoded('{"n":0}')],
      ['{"n": 12345678901234567890}', decoded('{"n":12345678901234567000}')],
      ['{"n": NaN}', invalidJson('Unexpected token \'N\', "{"n": NaN}" is not valid JSON')],
      ['{"n": Infinity}', invalidJson('Unexpected token \'I\', "{"n": Infinity}" is not valid JSON')],
      ['{"a": "\\ud800"}', decoded('{"a":"\\ud800"}')],
      ['{"__proto__": {"x": 1}, "a": 1}', decoded('{"__proto__":{"x":1},"a":1}')],
      ['{"_username": "eve", "_chat_id": "z", "a": 1}', decoded('{"a":1}')],
    ];
    for (const [raw, expected] of table) expect(await nativeArguments(raw), raw).toStrictEqual(expected);
  });

  // Changed: JSON that is no object (array, number, text, boolean) is refused instead of running the tool with no argument.
  it("text that is no object: empty, none or null runs the tool with no argument; JSON of another type and other text are refused", async () => {
    const table: readonly (readonly [unknown, unknown])[] = [
      ["", decoded("{}")],
      ["{}", decoded("{}")],
      ["null", decoded("{}")],
      ["5", notObject("5")],
      ["5.0", notObject("5")],
      ["true", notObject("true")],
      ["false", notObject("false")],
      ["[1]", notObject("[1]")],
      ["[]", notObject("[]")],
      ['"x"', notObject('"x"')],
      ['""', notObject('""')],
      // Changed: the parse error is JSON.parse's message (it was Python's json.loads one).
      ["  ", invalidJson("Unexpected end of JSON input")],
      ["\n", invalidJson("Unexpected end of JSON input")],
      [null, decoded("{}")],
      [undefined, decoded("{}")],
      [0, notObject("0")],
      [false, notObject("false")],
      [[], notObject("[]")],
      [{ a: 1.5 }, decoded('{"a":1.5}')],
      ["{bad", invalidJson("Expected property name or '}' in JSON at position 1 (line 1 column 2)")],
      ["{'a': 1}", invalidJson("Expected property name or '}' in JSON at position 1 (line 1 column 2)")],
      [
        '{"a": 1,}',
        invalidJson("Expected double-quoted property name in JSON at position 8 (line 1 column 9)"),
      ],
      [
        '{"a": 1} trailing',
        invalidJson("Unexpected non-whitespace character after JSON at position 9 (line 1 column 10)"),
      ],
      ['\uFEFF{"a": 1}', invalidJson('Unexpected token \'\uFEFF\', "\uFEFF{"a": 1}" is not valid JSON')],
      // Changed: arguments that are neither text nor an object (no engine sends them: the readers refuse them) get the correction.
      [5, notObject("5")],
      [true, notObject("true")],
      [[1], notObject("[1]")],
    ];
    for (const [raw, expected] of table)
      expect(await nativeArguments(raw), JSON.stringify(raw)).toStrictEqual(expected);
  });

  // Changed: JSON that is no object (array, number, text, boolean) is refused instead of running the tool with no argument.
  it("text channel: the call's arguments decoded the same way, unreadable text kept under `value`; JSON that is no object refused", () => {
    const refused = (got: string): string => `t: arguments: expected an object, got ${got}`;
    const table: readonly (readonly [unknown, string, string?])[] = [
      ['{"n": 5.0}', '{"n":5.0}'],
      [{ n: 1.5 }, '{"n":1.5}'],
      ["{bad", '{"value":"{bad"}'],
      ["", '{"value":""}'],
      ["  ", '{"value":"  "}'],
      ["null", "{}"],
      ["5", "{}", refused("5")],
      ["true", "{}", refused("true")],
      ["[1]", "{}", refused("[1]")],
      ['"x"', "{}", refused('"x"')],
      [["x"], "{}", refused('["x"]')],
      [null, "{}"],
      [undefined, "{}"],
      [5, "{}", refused("5")],
      [true, "{}", refused("true")],
    ];
    for (const [raw, expected, error] of table) {
      const prepared = openTextRound(runContext(), new RunRecord(), [], {
        rawText: "",
        calls: [["t", raw]],
        finish: "stop",
        iteration: 0,
      });
      expect(
        { args: jsonText(prepared[0]?.["final_args"]), error: refusalText(prepared[0]?.["args_error"]) },
        JSON.stringify(raw),
      ).toStrictEqual({ args: expected, error });
    }
  });

  it("a refusal of the tool host reaches the model as `{ok: false, error: <its text>}`; an envelope keeps its fields", () => {
    const text = "1 validation error for call[read_file]\nmax_chars\n  Input should be a valid integer";
    expect(pickToolPayload({ content: [{ type: "text", text }], isError: true })).toStrictEqual({
      ok: false,
      error: text,
    });
    expect(
      pickToolPayload({
        content: [{ type: "text", text: '{"ok": false, "error": "bad", "message": "m", "fix": "f"}' }],
        isError: true,
      }),
    ).toStrictEqual({ ok: false, error: "bad", message: "m", fix: "f" });
  });
});

const database = ouvrirBaseDeTest("sqlite");
let received: { values: Dict; raw: Dict } | null = null;
const written: unknown[] = [];
const server = new ServeurOutils({ version: "0", limiteDebit: null, limiteConcurrence: null });
const capture = (d: ToolDefinition): ToolDefinition => ({
  ...d,
  traiter: (values: Dict, _ctx: ContexteAppel, raw: Dict) => {
    received = { values, raw };
    return new ResultatBrut([{ type: "text", text: "ok" }]);
  },
});
server.enregistrerFamille(
  "memory",
  outilsMemoire({ base: database.base, comptes: { idUtilisateur: async () => 1 } }).map(capture),
);
server.enregistrerFamille("skill", outilsSkill().map(capture));
server.enregistrerFamille("chart", outilsChart().map(capture));
server.enregistrerFamille(
  "todo",
  outilsTodo({
    idUtilisateur: async () => 1,
    lireTodos: async () => [],
    ecrireTodos: async (_uid, _chat, todos) => {
      written.push(todos);
      return true;
    },
  }),
);

const HEADERS = { "content-type": "application/json", accept: "application/json, text/event-stream" };

/** One session on a local HTTP mount of `server`, as callers reach it (no bearer token: identity from `_meta`); `call` sends `argumentsJson` verbatim and returns the JSON-RPC result. */
async function openSession(server: ServeurOutils): Promise<{
  call(name: string, argumentsJson: string, meta?: Dict): Promise<Dict>;
  close(): Promise<void>;
}> {
  const service = new ServiceMcpHttp({ serveur: server, verificateur: null, http: "/mcp", pingMs: 0 });
  const app = Fastify();
  service.monter(app);
  await app.listen({ port: 0, host: "127.0.0.1" });
  const url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}/mcp`;
  const initialize = {
    jsonrpc: "2.0",
    id: 0,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } },
  };
  const opened = await fetch(url, { method: "POST", headers: HEADERS, body: JSON.stringify(initialize) });
  const session = opened.headers.get("mcp-session-id") ?? "";
  await opened.text();
  let id = 0;
  return {
    async call(name, argumentsJson, meta) {
      id++;
      const extra = meta === undefined ? "" : `, "_meta": ${JSON.stringify(meta)}`;
      const params = `{"name": ${JSON.stringify(name)}, "arguments": ${argumentsJson}${extra}}`;
      const body = `{"jsonrpc": "2.0", "id": ${id}, "method": "tools/call", "params": ${params}}`;
      const r = await fetch(url, {
        method: "POST",
        headers: { ...HEADERS, "mcp-session-id": session },
        body,
      });
      const text = await r.text();
      const reply = text
        .split(/\r?\n/u)
        .filter((line) => line.startsWith("data: "))
        .map((line) => JSON.parse(line.slice("data: ".length)) as Dict)
        .find((m) => m["id"] === id);
      if (reply === undefined) throw new Error(`no reply to call ${id}: ${text.slice(0, 200)}`);
      return (reply["result"] ?? reply["error"]) as Dict;
    },
    async close() {
      await service.fermer();
      app.server.closeAllConnections();
      await app.close();
    },
  };
}

let harness: Awaited<ReturnType<typeof openSession>>;
beforeAll(async () => {
  harness = await openSession(server);
});
afterAll(async () => {
  await harness.close();
  await database.fermer();
});

/** One call with `json` as its argument text: the values handed to the tool and the raw arguments as JSON text, the list todowrite writes, or the correction text. */
async function call(name: string, json: string): Promise<unknown> {
  received = null;
  written.length = 0;
  const r = await harness.call(name, json, { username: "alice", chat_id: "c1" });
  if (r["isError"] === true) return { error: String(((r["content"] as Dict[])[0] as Dict)["text"]) };
  if (name === "todowrite") return { written: plain(written[0]) };
  const got = received as { values: Dict; raw: Dict } | null;
  return got === null ? { notCalled: r } : { values: plain(got.values), raw: jsonText(got.raw) };
}

/** The correction envelope the model gets back for a refused call. */
const refusal = (tool: string, message: string): unknown => ({
  error: `{"ok": false, "error": "invalid_argument", "message": ${JSON.stringify(`${tool}: ${message}`)}, "fix": "Call ${tool} again with these arguments corrected."}`,
});

describe("families served in process: memory, skill, chart", () => {
  it("memory: exact enums, optional text accepts null, unknown arguments refused", async () => {
    const none = { target: null, old_text: null, title: null };
    const table: readonly (readonly [string, unknown])[] = [
      [
        '{"action": "add", "store": "memory", "content": "x"}',
        {
          values: { action: "add", store: "memory", content: "x", ...none },
          raw: '{"action":"add","store":"memory","content":"x"}',
        },
      ],
      [
        '{"action": "add", "store": "memory", "content": null}',
        {
          values: { action: "add", store: "memory", content: null, ...none },
          raw: '{"action":"add","store":"memory","content":null}',
        },
      ],
      [
        '{"action": "ADD", "store": "memory"}',
        refusal("memory", 'action: expected one of "add", "replace", "remove", "rewrite", got "ADD"'),
      ],
      [
        '{"action": "add", "store": "Memory"}',
        refusal("memory", 'store: expected one of "memory", "user", got "Memory"'),
      ],
      [
        '{"action": "add", "store": "memory", "content": 5}',
        refusal("memory", "content: expected text, got 5"),
      ],
      ['{"action": "add"}', refusal("memory", "store: required")],
      [
        '{"action": "add", "store": "memory", "extra": 1}',
        refusal(
          "memory",
          "extra: unknown argument (accepted: action, store, content, target, old_text, title)",
        ),
      ],
    ];
    for (const [json, expected] of table) expect(await call("memory", json), json).toStrictEqual(expected);
  });

  it("session_search: lax integer for `limit`, `null` only where the argument is optional", async () => {
    const table: readonly (readonly [string, unknown])[] = [
      ["{}", { values: { query: "", limit: 5, ref: null }, raw: "{}" }],
      [
        '{"query": "x", "limit": "3"}',
        { values: { query: "x", limit: 3, ref: null }, raw: '{"query":"x","limit":"3"}' },
      ],
      [
        '{"query": "x", "limit": 2.0}',
        { values: { query: "x", limit: 2, ref: null }, raw: '{"query":"x","limit":2.0}' },
      ],
      ['{"query": "x", "limit": 2.7}', refusal("session_search", "limit: expected an integer, got 2.7")],
      ['{"query": "x", "limit": null}', refusal("session_search", "limit: expected an integer, got null")],
      [
        '{"query": "x", "ref": "12"}',
        { values: { query: "x", limit: 5, ref: 12 }, raw: '{"query":"x","ref":"12"}' },
      ],
      [
        '{"query": "x", "ref": null}',
        { values: { query: "x", limit: 5, ref: null }, raw: '{"query":"x","ref":null}' },
      ],
      ['{"query": 5}', refusal("session_search", "query: expected text, got 5")],
    ];
    for (const [json, expected] of table)
      expect(await call("session_search", json), json).toStrictEqual(expected);
  });

  it("skill_save: optional list of text, no list from text or from a single value", async () => {
    const base = '"name": "n", "description": "d", "body": "b"';
    const values = { name: "n", description: "d", body: "b" };
    const raw = '"name":"n","description":"d","body":"b"';
    const table: readonly (readonly [string, unknown])[] = [
      [`{${base}}`, { values: { ...values, tags: null, domain: null }, raw: `{${raw}}` }],
      [
        `{${base}, "tags": ["a", "b"], "domain": "web"}`,
        {
          values: { ...values, tags: ["a", "b"], domain: "web" },
          raw: `{${raw},"tags":["a","b"],"domain":"web"}`,
        },
      ],
      [
        `{${base}, "tags": null}`,
        { values: { ...values, tags: null, domain: null }, raw: `{${raw},"tags":null}` },
      ],
      [`{${base}, "tags": "a"}`, refusal("skill_save", 'tags: expected a list, got "a"')],
      [`{${base}, "tags": "[\\"a\\"]"}`, refusal("skill_save", 'tags: expected a list, got "[\\"a\\"]"')],
      ['{"name": "n", "description": "d", "body": 5}', refusal("skill_save", "body: expected text, got 5")],
      ['{"name": "n", "description": "d"}', refusal("skill_save", "body: required")],
    ];
    for (const [json, expected] of table)
      expect(await call("skill_save", json), json).toStrictEqual(expected);
  });

  it("chart_<type>: `data` and the options are `Any` (raw form forwarded), three lax booleans, keyword-only", async () => {
    const defaults = {
      title: "",
      x: null,
      y: null,
      group: null,
      unit: "",
      stack: "none",
      horizontal: false,
      sort: "none",
      top: null,
      show_values: false,
      highlight: null,
      lines: null,
      trend: false,
    };
    const table: readonly (readonly [string, unknown])[] = [
      [
        '{"data": [{"a": "x", "b": 1.0}]}',
        { values: { data: [{ a: "x", b: 1 }], ...defaults }, raw: '{"data":[{"a":"x","b":1.0}]}' },
      ],
      [
        '{"data": "[{\\"a\\": 1}]", "title": "T", "horizontal": "true", "x": "a", "y": ["b"]}',
        {
          values: { ...defaults, data: '[{"a": 1}]', title: "T", x: "a", y: ["b"], horizontal: true },
          raw: '{"data":"[{\\"a\\": 1}]","title":"T","horizontal":"true","x":"a","y":["b"]}',
        },
      ],
      [
        '{"data": [], "horizontal": "maybe"}',
        refusal("chart_bar", 'horizontal: expected true or false, got "maybe"'),
      ],
      ['{"data": [], "title": 5}', refusal("chart_bar", "title: expected text, got 5")],
      ['{"title": "T"}', refusal("chart_bar", "data: required")],
      [
        '{"data": [], "nope": 1}',
        refusal(
          "chart_bar",
          "nope: unknown argument (accepted: data, title, x, y, group, unit, stack, horizontal, sort, top, show_values, highlight, lines, trend)",
        ),
      ],
    ];
    for (const [json, expected] of table) expect(await call("chart_bar", json), json).toStrictEqual(expected);
  });
});

describe("todowrite: item model, then the status reading of the todo list", () => {
  it("a text item is its content; extra keys (priority included) dropped; status synonyms and case folded", async () => {
    const todo = (content: string, status: string): Dict => ({ content, status, priority: "medium" });
    const table: readonly (readonly [string, unknown])[] = [
      [
        '{"todos": [{"content": "a", "status": "done"}, "b", {"content": "c", "status": "WIP", "priority": "high", "x": 1}]}',
        { written: [todo("a", "completed"), todo("b", "pending"), todo("c", "in_progress")] },
      ],
      [
        '{"todos": [{"content": "a"}, {"content": "b", "status": null}, {"content": "c", "status": "bogus"}]}',
        { written: [todo("a", "pending"), todo("b", "pending"), todo("c", "pending")] },
      ],
      [
        '{"todos": [{"content": "  "}, {"content": "x", "status": "in-progress"}]}',
        { written: [todo("x", "in_progress")] },
      ],
      ['{"todos": "a"}', refusal("todowrite", 'todos: expected a list, got "a"')],
      ['{"todos": "[\\"a\\"]"}', refusal("todowrite", 'todos: expected a list, got "[\\"a\\"]"')],
      ['{"todos": [5]}', refusal("todowrite", "todos.0: expected an object, got 5")],
      ['{"todos": [{"status": "pending"}]}', refusal("todowrite", "todos.0.content: required")],
      ['{"todos": [{"content": 5}]}', refusal("todowrite", "todos.0.content: expected text, got 5")],
      ["{}", refusal("todowrite", "todos: required")],
    ];
    for (const [json, expected] of table) expect(await call("todowrite", json), json).toStrictEqual(expected);
  });
});

const refused = (...types: string[]): { refused: string[] } => ({ refused: types });
type Table = readonly (readonly [string, unknown])[];

const INTEGER: Table = [
  ["5", 5],
  ["-3", -3],
  ["5.0", 5],
  ["5.5", refused("int_from_float")],
  ["1e2", 100],
  ["12345678901234567890", 12345678901234567000],
  ['"5"', 5],
  ['" 5 "', 5],
  ['"+5"', 5],
  ['"05"', 5],
  ['"5.0"', 5],
  ['"5.5"', refused("int_parsing")],
  ['"1_000"', 1000],
  ['"\\u0665"', refused("int_parsing")],
  ['"0x10"', refused("int_parsing")],
  ['"1e3"', refused("int_parsing")],
  ['""', refused("int_parsing")],
  ['"abc"', refused("int_parsing")],
  ["true", 1],
  ["false", 0],
  ["null", refused("int_type")],
  ["[5]", refused("int_type")],
  ['{"v": 5}', refused("int_type")],
  ["NaN", refused("int_type")],
  ["Infinity", refused("int_type")],
];

const OPTIONAL_INTEGER: Table = [
  ["30", 30],
  ["null", null],
  ['"30"', 30],
  ["30.0", 30],
  ["30.5", refused("int_from_float")],
  ['"abc"', refused("int_parsing")],
  ['""', refused("int_parsing")],
  ["true", 1],
];

const BOOLEAN: Table = [
  ["true", true],
  ["false", false],
  ['"true"', true],
  ['"false"', false],
  ['"True"', true],
  ['"FALSE"', false],
  ['"yes"', true],
  ['"no"', false],
  ['"y"', true],
  ['"n"', false],
  ['"t"', true],
  ['"f"', false],
  ['"on"', true],
  ['"off"', false],
  ['"1"', true],
  ['"0"', false],
  ['" true "', refused("bool_parsing")],
  ['"oui"', refused("bool_parsing")],
  ['""', refused("bool_parsing")],
  ["1", true],
  ["0", false],
  ["2", refused("bool_parsing")],
  ["1.0", true],
  ["0.5", refused("bool_type")],
  ["null", refused("bool_type")],
  ["[]", refused("bool_type")],
  ["{}", refused("bool_type")],
];

const TEXT: Table = [
  ['"a.txt"', "a.txt"],
  ['""', ""],
  ['"\\"a.txt\\""', '"a.txt"'],
  ['" a.txt "', " a.txt "],
  ["5", refused("string_type")],
  ["5.0", refused("string_type")],
  ["true", refused("string_type")],
  ["null", refused("string_type")],
  ['["a"]', refused("string_type")],
  ['{"a": 1}', refused("string_type")],
];

const OPTIONAL_TEXT: Table = [
  ['"src"', "src"],
  ["null", null],
  ['""', ""],
  ["5", refused("string_type")],
  ["true", refused("string_type")],
  ['["a"]', refused("string_type")],
];

const OPTIONAL_TEXT_LIST: Table = [
  ['["a", "b"]', ["a", "b"]],
  ["null", null],
  ["[]", []],
  ['"a"', refused("list_type")],
  ['"[\\"a\\"]"', refused("list_type")],
  ["[1]", refused("string_type")],
  ["[null]", refused("string_type")],
  ['{"a": "b"}', refused("list_type")],
];

/** An argument whose declared type is `Any`: every JSON value is handed over as received. */
const ANY: Table = [
  ['"a.txt"', "a.txt"],
  ["5", 5],
  ["5.0", 5],
  ["true", true],
  ["null", null],
  ['["a"]', ["a"]],
  ['{"a": 1}', { a: 1 }],
];

const OWN_TOOLS = [
  ...outilsMemoire({ base: database.base, comptes: { idUtilisateur: async () => 1 } }),
  ...outilsSkill(),
  ...outilsChart(),
].map((d) => d.nom);
const OWN_DEFINITIONS = new Map(
  [
    ...outilsMemoire({ base: database.base, comptes: { idUtilisateur: async () => 1 } }),
    ...outilsSkill(),
    ...outilsChart(),
  ].map((d) => [d.nom, d.definition] as const),
);

/** Table of an argument as the tool read it before the schema: the published type, except the chart options, which are `Any` apart from `title` and the three booleans. */
function kindOf(name: string, param: string): Table | "enum" | "other" {
  const definition = OWN_DEFINITIONS.get(name);
  if (definition === undefined) throw new Error(name);
  if (name.startsWith("chart_")) {
    if (param === "title") return TEXT;
    return ["horizontal", "show_values", "trend"].includes(param) ? BOOLEAN : ANY;
  }
  const p = ((definition["inputSchema"] as Dict)["properties"] as Dict)[param] as Dict;
  if (Array.isArray(p["enum"])) return "enum";
  const any = JSON.stringify(p["anyOf"] ?? null);
  if (any === '[{"type":"integer"},{"type":"null"}]') return OPTIONAL_INTEGER;
  if (any === '[{"type":"string"},{"type":"null"}]') return OPTIONAL_TEXT;
  if (any === '[{"items":{"type":"string"},"type":"array"},{"type":"null"}]') return OPTIONAL_TEXT_LIST;
  if (p["type"] === "integer") return INTEGER;
  if (p["type"] === "string") return TEXT;
  return "other";
}

/** Only the required arguments, with a valid value each (the first choice of an enum). */
function requiredBase(name: string): string {
  const s = OWN_DEFINITIONS.get(name)?.["inputSchema"] as Dict;
  const props = s["properties"] as Dict;
  const required = (s["required"] as string[] | undefined) ?? [];
  const value = (k: string): unknown => {
    const p = props[k] as Dict;
    if (Array.isArray(p["enum"])) return p["enum"][0];
    return p["type"] === "array" ? [{ a: 1 }] : "x";
  };
  return JSON.stringify(Object.fromEntries(required.map((k) => [k, value(k)])));
}

const withParam = (base: string, param: string, form: string): string =>
  base === "{}" ? `{"${param}": ${form}}` : `${base.slice(0, -1)}, "${param}": ${form}}`;

const REFUSAL = { refused: ["invalid_argument"] };

const isRefusal = (v: unknown): boolean =>
  v !== null && typeof v === "object" && Object.keys(v).join() === "refused";

/** The value handed to the handler, or the one refusal every tool gives (the correction envelope). */
async function outcomeNow(name: string, base: string, param: string, form: string): Promise<unknown> {
  const r = (await call(name, withParam(base, param, form))) as { values?: Dict; error?: string };
  if (r.error !== undefined) {
    expect(JSON.parse(r.error), `${name}.${param} = ${form}`).toMatchObject({ error: "invalid_argument" });
    return REFUSAL;
  }
  return (r.values as Dict)[param];
}

const TABLE_LABELS = new Map<Table, string>([
  [INTEGER, "integer"],
  [OPTIONAL_INTEGER, "optional integer"],
  [BOOLEAN, "boolean"],
  [TEXT, "text"],
  [OPTIONAL_TEXT, "optional text"],
  [OPTIONAL_TEXT_LIST, "optional text list"],
  [ANY, "forwarded"],
]);

/** Rows of the tables that the Python signature accepted and the schema refuses (side effects of Python's coercion), by kind and form, with how many tool arguments each row touched. */
const RETIRED_ROWS: Record<string, number> = {
  'integer: "1_000"': 1,
  "integer: 12345678901234567890": 1,
  "integer: false": 1,
  "integer: true": 1,
  "optional integer: true": 1,
};

describe("every tool of memory, skill and chart", () => {
  it("has 36 tools", () => {
    expect(OWN_TOOLS).toHaveLength(36);
  });

  it("every argument follows the table of its kind, except the retired rows", async () => {
    let checked = 0;
    const changed: Record<string, number> = {};
    for (const name of OWN_TOOLS) {
      const base = requiredBase(name);
      const props = Object.keys((OWN_DEFINITIONS.get(name)?.["inputSchema"] as Dict)["properties"] as Dict);
      for (const param of props) {
        const kind = kindOf(name, param);
        if (typeof kind === "string") continue;
        for (const [form, expected] of kind) {
          const now = await outcomeNow(name, base, param, form);
          const before = isRefusal(expected) ? REFUSAL : expected;
          if (!isDeepStrictEqual(now, before)) {
            expect(now, `${name}.${param} = ${form}`).toStrictEqual(REFUSAL);
            const label = `${TABLE_LABELS.get(kind) ?? "?"}: ${form}`;
            changed[label] = (changed[label] ?? 0) + 1;
          }
          checked++;
        }
      }
    }
    expect(changed).toStrictEqual(RETIRED_ROWS);
    expect(checked).toBe(CHECKED_OWN);
  });

  it("an enum takes its exact values only (memory, session and chart options)", async () => {
    let checked = 0;
    for (const name of OWN_TOOLS) {
      const base = requiredBase(name);
      const props = (OWN_DEFINITIONS.get(name)?.["inputSchema"] as Dict)["properties"] as Dict;
      for (const [param, p] of Object.entries(props)) {
        if (kindOf(name, param) !== "enum") continue;
        const values = (p as Dict)["enum"] as string[];
        for (const v of values) expect(await outcomeNow(name, base, param, JSON.stringify(v))).toBe(v);
        const first = values[0] ?? "";
        for (const form of [first.toUpperCase(), ` ${first}`, null, 1, true])
          expect(
            await outcomeNow(name, base, param, JSON.stringify(form)),
            `${name}.${param} = ${form}`,
          ).toStrictEqual(REFUSAL);
        checked++;
      }
    }
    expect(checked).toBe(2);
  });

  it("unknown arguments are refused by every tool, and a missing required argument too", async () => {
    for (const name of OWN_TOOLS) {
      const base = requiredBase(name);
      const unknown = (await call(name, withParam(base, "zz_unknown", "1"))) as { error?: string };
      expect(unknown.error, name).toContain("zz_unknown: unknown argument");
      const required = ((OWN_DEFINITIONS.get(name)?.["inputSchema"] as Dict)["required"] ?? []) as string[];
      for (const k of required) {
        const rest = JSON.stringify(
          Object.fromEntries(Object.entries(JSON.parse(base) as Dict).filter(([key]) => key !== k)),
        );
        const r = (await call(name, rest)) as { error?: string };
        expect(r.error, `${name} without ${k}`).toContain(`${k}: required`);
      }
    }
  });

  it("the raw form of the arguments reaches the handler next to the values", async () => {
    const forms: readonly (readonly [string, string, string])[] = [
      ["session_search", '{"limit": 5.0, "ref": "7"}', '{"limit":5.0,"ref":"7"}'],
      [
        "chart_bar",
        '{"data": [{"a": 1.0}], "top": 3.0, "y": ["b"]}',
        '{"data":[{"a":1.0}],"top":3.0,"y":["b"]}',
      ],
      [
        "skill_save",
        '{"name": "n", "description": "d", "body": "b", "tags": ["t"]}',
        '{"name":"n","description":"d","body":"b","tags":["t"]}',
      ],
    ];
    for (const [name, json, expected] of forms)
      expect(((await call(name, json)) as { raw: string }).raw, name).toBe(expected);
  });

  it("tool by tool, an absent argument takes the published default (defaults handed to the handler)", async () => {
    const out: Record<string, unknown> = {};
    for (const name of OWN_TOOLS)
      out[name] = ((await call(name, requiredBase(name))) as { values: Dict }).values;
    expect(out).toStrictEqual(OWN_DEFAULTS);
  });
});

const CHECKED_OWN = 1542;
const OWN_DEFAULTS: Record<string, unknown> = {
  memory: { action: "add", store: "memory", content: null, target: null, old_text: null, title: null },
  session_search: { query: "", limit: 5, ref: null },
  skill_save: { name: "x", description: "x", body: "x", tags: null, domain: null },
  skill_add_file: { name: "x", path: "x", content: "x" },
  skill_get: { name: "x" },
  skill_read_file: { name: "x", path: "x" },
  chart_bar: {
    data: [{ a: 1 }],
    title: "",
    x: null,
    y: null,
    group: null,
    unit: "",
    stack: "none",
    horizontal: false,
    sort: "none",
    top: null,
    show_values: false,
    highlight: null,
    lines: null,
    trend: false,
  },
  chart_line: {
    data: [{ a: 1 }],
    title: "",
    x: null,
    y: null,
    group: null,
    unit: "",
    lines: null,
    trend: false,
    show_values: false,
  },
  chart_area: {
    data: [{ a: 1 }],
    title: "",
    x: null,
    y: null,
    group: null,
    unit: "",
    stack: "none",
    lines: null,
  },
  chart_stream: { data: [{ a: 1 }], title: "", x: null, y: null, group: null, unit: "" },
  chart_radar: { data: [{ a: 1 }], title: "", x: null, y: null, group: null },
  chart_polar_bar: { data: [{ a: 1 }], title: "", x: null, y: null, group: null, unit: "", stack: "none" },
  chart_waterfall: { data: [{ a: 1 }], title: "", x: null, y: null, unit: "" },
  chart_pie: { data: [{ a: 1 }], title: "", x: null, y: null, unit: "", top: null, highlight: null },
  chart_donut: { data: [{ a: 1 }], title: "", x: null, y: null, unit: "", top: null, highlight: null },
  chart_rose: { data: [{ a: 1 }], title: "", x: null, y: null, unit: "", top: null },
  chart_treemap: { data: [{ a: 1 }], title: "", x: null, y: null, unit: "" },
  chart_sunburst: { data: [{ a: 1 }], title: "", x: null, y: null, unit: "" },
  chart_funnel: { data: [{ a: 1 }], title: "", x: null, y: null, unit: "" },
  chart_histogram: { data: [{ a: 1 }], title: "", y: null, group: null, unit: "" },
  chart_boxplot: { data: [{ a: 1 }], title: "", x: null, y: null, group: null, unit: "", lines: null },
  chart_scatter: {
    data: [{ a: 1 }],
    title: "",
    x: null,
    y: null,
    group: null,
    unit: "",
    trend: false,
    lines: null,
  },
  chart_bubble: { data: [{ a: 1 }], title: "", x: null, y: null, group: null, size: null, unit: "" },
  chart_heatmap: { data: [{ a: 1 }], title: "", x: null, y: null, unit: "" },
  chart_calendar: { data: [{ a: 1 }], title: "", x: null, y: null, unit: "" },
  chart_parallel: { data: [{ a: 1 }], title: "", y: null, group: null },
  chart_sankey: { data: [{ a: 1 }], title: "", unit: "" },
  chart_chord: { data: [{ a: 1 }], title: "", unit: "" },
  chart_graph: { data: [{ a: 1 }], title: "", group: null },
  chart_tree: { data: [{ a: 1 }], title: "", x: null },
  chart_gantt: { data: [{ a: 1 }], title: "", x: null, group: null },
  chart_candlestick: { data: [{ a: 1 }], title: "", x: null, trend: false },
  chart_gauge: { data: [{ a: 1 }], title: "", unit: "" },
  chart_progress: { data: [{ a: 1 }], title: "", x: null, y: null, unit: "" },
  chart_kpi: { data: [{ a: 1 }], title: "", unit: "" },
  chart_table: { data: [{ a: 1 }], title: "" },
};

describe("todowrite: every form of the list, of an item, of its content and of its status", () => {
  const item = (content: string, status: string): Dict => ({ content, status, priority: "medium" });
  /** Types of the refusal, or the list written. */
  async function todos(json: string): Promise<unknown> {
    const r = (await call("todowrite", json)) as { error?: string; written?: unknown };
    if (r.error === undefined) return r.written;
    expect(JSON.parse(r.error)).toMatchObject({ error: "invalid_argument" });
    return REFUSAL;
  }

  it("the list: a list of items, nothing else", async () => {
    const table: Table = [
      ['{"todos": []}', []],
      ['{"todos": null}', refused("list_type")],
      ['{"todos": {}}', refused("list_type")],
      ['{"todos": {"content": "a"}}', refused("list_type")],
      ['{"todos": 5}', refused("list_type")],
      ['{"todos": [], "x": 1}', refused("unexpected_keyword_argument")],
      ['{"todos": [], "priority": "high"}', refused("unexpected_keyword_argument")],
    ];
    for (const [json, expected] of table)
      expect(await todos(json), json).toStrictEqual(isRefusal(expected) ? REFUSAL : expected);
  });

  it("an item: a text is its content, an object needs a text content, other keys are ignored", async () => {
    const table: Table = [
      ['{"todos": ["a"]}', [item("a", "pending")]],
      ['{"todos": [""]}', []],
      ['{"todos": [{"content": "a"}]}', [item("a", "pending")]],
      ['{"todos": [{"content": "a", "x": 1, "priority": "high", "id": 3}]}', [item("a", "pending")]],
      ['{"todos": [null]}', refused("model_type")],
      ['{"todos": [5]}', refused("model_type")],
      ['{"todos": [true]}', refused("model_type")],
      ['{"todos": [["a"]]}', refused("model_type")],
      ['{"todos": [{}]}', refused("missing")],
      ['{"todos": [{"status": "done"}]}', refused("missing")],
      ['{"todos": [{"content": null}]}', refused("string_type")],
      ['{"todos": [{"content": 5}]}', refused("string_type")],
      ['{"todos": [{"content": true}]}', refused("string_type")],
      ['{"todos": [{"content": ["a"]}]}', refused("string_type")],
      ['{"todos": ["a", 5]}', refused("model_type")],
    ];
    for (const [json, expected] of table)
      expect(await todos(json), json).toStrictEqual(isRefusal(expected) ? REFUSAL : expected);
  });

  it("a status: any text or null is read by the todo list (synonyms, case, separators); another type is refused", async () => {
    const forms: Table = [
      ['"pending"', "pending"],
      ['"in_progress"', "in_progress"],
      ['"completed"', "completed"],
      ['"cancelled"', "cancelled"],
      ['"done"', "completed"],
      ['"DONE"', "completed"],
      ['" done "', "completed"],
      ['"in-progress"', "in_progress"],
      ['"in progress"', "in_progress"],
      ['"WIP"', "in_progress"],
      ['"todo"', "pending"],
      ['"canceled"', "cancelled"],
      ['"bogus"', "pending"],
      ['""', "pending"],
      ["null", "pending"],
      ["5", refused("string_type")],
      ["true", refused("string_type")],
      ['["done"]', refused("string_type")],
      ['{"a": 1}', refused("string_type")],
    ];
    for (const [form, expected] of forms) {
      const json = `{"todos": [{"content": "a", "status": ${form}}]}`;
      expect(await todos(json), json).toStrictEqual(
        typeof expected === "string" ? [item("a", expected)] : REFUSAL,
      );
    }
  });
});
