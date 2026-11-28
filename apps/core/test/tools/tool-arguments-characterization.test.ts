// SPDX-License-Identifier: MIT
/** apps/core/test/tools/tool-arguments-characterization.test.ts — how the core reads the arguments a model gives to a tool: decoding of the argument text (native and text channels), the refusal the model sees for a tool-host tool, and the families served in process (memory, skill, chart, todo) over their streamable HTTP transport. */
import "../moteur-environnement";

import type { AddressInfo } from "node:net";

import type { Dict } from "@elpis/common";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import { ResultatBrut, ServeurOutils, ServiceMcpHttp } from "@elpis/mcp-tools";
import type { ContexteAppel, DefinitionOutil } from "@elpis/mcp-tools";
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
  return { args: jsonText(prepared[0]?.["final_args"]), error: prepared[0]?.["args_error"] };
}

const invalidJson = (cause: string): { args: string; error: string } => ({
  args: "{}",
  error:
    `invalid JSON arguments for 't' (${cause}) — tool NOT executed; resend a valid JSON object ` +
    "(double quotes, no trailing comma)",
});
const decoded = (args: string): { args: string; error: null } => ({ args, error: null });
/** The correction for argument text that decodes to JSON that is no object (the tool does not run). */
const notObject = (got: string): { args: string; error: string } => ({
  args: "{}",
  error: `t: arguments: expected an object, got ${got}`,
});

describe("argument text of a native tool call", () => {
  it('decoded in "valeurs" mode: floats written with a point stay floats, long integers become bigint', async () => {
    const table: readonly (readonly [string, unknown])[] = [
      ['{"n": 5}', decoded('{"n":5}')],
      ['{"n": 5.0}', decoded('{"n":5.0}')],
      ['{"n": 5.5}', decoded('{"n":5.5}')],
      ['{"n": -0.0}', decoded('{"n":-0.0}')],
      ['{"n": 12345678901234567890}', decoded('{"n":"12345678901234567890n"}')],
      ['{"n": NaN}', decoded('{"n":"NaN"}')],
      ['{"n": Infinity}', decoded('{"n":"Infinity"}')],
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
      ["  ", invalidJson("Expecting value: line 1 column 3 (char 2)")],
      ["\n", invalidJson("Expecting value: line 2 column 1 (char 1)")],
      [null, decoded("{}")],
      [undefined, decoded("{}")],
      [0, decoded("{}")],
      [false, decoded("{}")],
      [[], decoded("{}")],
      [{ a: 1.5 }, decoded('{"a":1.5}')],
      ["{bad", invalidJson("Expecting property name enclosed in double quotes: line 1 column 2 (char 1)")],
      [
        "{'a': 1}",
        invalidJson("Expecting property name enclosed in double quotes: line 1 column 2 (char 1)"),
      ],
      ['{"a": 1,}', invalidJson("Illegal trailing comma before end of object: line 1 column 8 (char 7)")],
      ['{"a": 1} trailing', invalidJson("Extra data: line 1 column 10 (char 9)")],
      [
        '\uFEFF{"a": 1}',
        invalidJson("Unexpected UTF-8 BOM (decode using utf-8-sig): line 1 column 1 (char 0)"),
      ],
      [5, invalidJson("the JSON object must be str, bytes or bytearray, not int")],
      [true, invalidJson("the JSON object must be str, bytes or bytearray, not bool")],
      [[1], invalidJson("the JSON object must be str, bytes or bytearray, not list")],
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
        { args: jsonText(prepared[0]?.["final_args"]), error: prepared[0]?.["args_error"] },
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
const capture = (d: DefinitionOutil): DefinitionOutil => ({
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

const block = (
  fn: string,
  loc: string,
  msg: string,
  type: string,
  input: string,
  inputType: string,
): unknown => ({
  error:
    `1 validation error for call[${fn}]\n${loc}\n  ${msg} [type=${type}, input_value=${input}, input_type=${inputType}]\n` +
    `    For further information visit https://errors.pydantic.dev/2.13/v/${type}`,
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
        block(
          "memory",
          "action",
          "Input should be 'add', 'replace', 'remove' or 'rewrite'",
          "literal_error",
          "'ADD'",
          "str",
        ),
      ],
      [
        '{"action": "add", "store": "Memory"}',
        block("memory", "store", "Input should be 'memory' or 'user'", "literal_error", "'Memory'", "str"),
      ],
      [
        '{"action": "add", "store": "memory", "content": 5}',
        block("memory", "content", "Input should be a valid string", "string_type", "5", "int"),
      ],
      [
        '{"action": "add"}',
        block(
          "memory",
          "store",
          "Missing required argument",
          "missing_argument",
          "{'action': 'add'}",
          "dict",
        ),
      ],
      [
        '{"action": "add", "store": "memory", "extra": 1}',
        block("memory", "extra", "Unexpected keyword argument", "unexpected_keyword_argument", "1", "int"),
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
      [
        '{"query": "x", "limit": 2.7}',
        block(
          "session_search",
          "limit",
          "Input should be a valid integer, got a number with a fractional part",
          "int_from_float",
          "2.7",
          "float",
        ),
      ],
      [
        '{"query": "x", "limit": null}',
        block("session_search", "limit", "Input should be a valid integer", "int_type", "None", "NoneType"),
      ],
      [
        '{"query": "x", "ref": "12"}',
        { values: { query: "x", limit: 5, ref: 12 }, raw: '{"query":"x","ref":"12"}' },
      ],
      [
        '{"query": "x", "ref": null}',
        { values: { query: "x", limit: 5, ref: null }, raw: '{"query":"x","ref":null}' },
      ],
      [
        '{"query": 5}',
        block("session_search", "query", "Input should be a valid string", "string_type", "5", "int"),
      ],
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
      [
        `{${base}, "tags": "a"}`,
        block("skill_save", "tags", "Input should be a valid list", "list_type", "'a'", "str"),
      ],
      [
        `{${base}, "tags": "[\\"a\\"]"}`,
        block("skill_save", "tags", "Input should be a valid list", "list_type", `'["a"]'`, "str"),
      ],
      [
        '{"name": "n", "description": "d", "body": 5}',
        block("skill_save", "body", "Input should be a valid string", "string_type", "5", "int"),
      ],
      [
        '{"name": "n", "description": "d"}',
        block(
          "skill_save",
          "body",
          "Missing required argument",
          "missing_argument",
          "{'name': 'n', 'description': 'd'}",
          "dict",
        ),
      ],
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
        block(
          "chart_bar",
          "horizontal",
          "Input should be a valid boolean, unable to interpret input",
          "bool_parsing",
          "'maybe'",
          "str",
        ),
      ],
      [
        '{"data": [], "title": 5}',
        block("chart_bar", "title", "Input should be a valid string", "string_type", "5", "int"),
      ],
      [
        '{"title": "T"}',
        block(
          "chart_bar",
          "data",
          "Missing required keyword only argument",
          "missing_keyword_only_argument",
          "{'title': 'T'}",
          "dict",
        ),
      ],
      [
        '{"data": [], "nope": 1}',
        block("chart_bar", "nope", "Unexpected keyword argument", "unexpected_keyword_argument", "1", "int"),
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
      [
        '{"todos": "a"}',
        block("todowrite", "todos", "Input should be a valid list", "list_type", "'a'", "str"),
      ],
      [
        '{"todos": "[\\"a\\"]"}',
        block("todowrite", "todos", "Input should be a valid list", "list_type", `'["a"]'`, "str"),
      ],
      [
        '{"todos": [5]}',
        block(
          "todowrite",
          "todos.0",
          "Input should be a valid dictionary or instance of TodoItem",
          "model_type",
          "5",
          "int",
        ),
      ],
      [
        '{"todos": [{"status": "pending"}]}',
        block("todowrite", "todos.0.content", "Field required", "missing", "{'status': 'pending'}", "dict"),
      ],
      [
        '{"todos": [{"content": 5}]}',
        block("todowrite", "todos.0.content", "Input should be a valid string", "string_type", "5", "int"),
      ],
      ["{}", block("todowrite", "todos", "Missing required argument", "missing_argument", "{}", "dict")],
    ];
    for (const [json, expected] of table) expect(await call("todowrite", json), json).toStrictEqual(expected);
  });
});
