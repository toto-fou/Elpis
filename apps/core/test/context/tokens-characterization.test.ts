// SPDX-License-Identifier: MIT
/** apps/core/test/context/tokens-characterization.test.ts — how the token counter reads a history: estimates, measured counts, texts sent to the tokenizer and per-message counts, outcome per form. */
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { estDict } from "@elpis/common";
import type { Dict } from "@elpis/common";

import { getChat } from "../../src/chat/stockage";
import * as T from "../../src/context/tokens";
import { corpsJsonSortant } from "../../src/llm/client-http";

vi.mock("../../src/llm/llama-http", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  llamaPost: async (_path: string, body: Dict) => {
    const text = typeof body["content"] === "string" ? body["content"] : "";
    if (text.includes("unavailable")) return { _status: 0, error_type: "ConnectError" };
    return { _status: 200, tokens: Array.from({ length: Array.from(text).length >> 1 }, () => 1) };
  },
}));

let db: BaseDeTest;
let chatNo = 0;

beforeAll(async () => {
  db = ouvrirBaseDeTest("sqlite");
  await initialiserBase(db.base);
  await db.base.run(
    "INSERT INTO users(username, pass_salt, pass_hash, created_at) VALUES ('u', 's', 'h', 0)",
  );
});
afterAll(async () => {
  await db.fermer();
});
beforeEach(() => {
  T.measuredRatio.clear();
  T.tokenizeCache.clear();
  T.tokenizeDownUntil.clear();
  T.shortTokenMemo.clear();
});

/** Each JSON text decoded by the stored-chat reader (`getChat`). */
async function decoded(texts: readonly string[]): Promise<unknown[]> {
  chatNo += 1;
  const id = `c${chatNo}`;
  await db.base.run(
    "INSERT INTO chats(id, user_id, title, messages_json, updated_at, archived) VALUES (?, 1, 't', ?, 0, 0)",
    [id, `[${texts.join(", ")}]`],
  );
  const list = (await getChat(db.base, 1, id))?.["messages"];
  if (!Array.isArray(list)) throw new Error("stored messages are not a list");
  return list;
}

function show(v: unknown): string {
  if (v === undefined) return "-";
  try {
    return corpsJsonSortant(v).toString("utf-8");
  } catch (e) {
    return `<${e instanceof Error ? e.name : "?"}>`;
  }
}

async function attempt(fn: () => unknown): Promise<string> {
  try {
    const v = await fn();
    return typeof v === "string" ? v : show(v);
  } catch (e) {
    return `throw:${e instanceof Error ? e.name : "?"}`;
  }
}

type Groups = [string[], string][];

function grouped(rows: readonly [string, string][]): Groups {
  const out: Groups = [];
  for (const [label, outcome] of rows) {
    const g = out.find(([, o]) => o === outcome);
    if (g) g[0].push(label);
    else out.push([[label], outcome]);
  }
  return out;
}

function pin(name: string, actual: unknown, expected: unknown): void {
  expect(actual, name).toStrictEqual(expected);
}

function dicts(v: unknown): Dict[] {
  if (!Array.isArray(v) || !v.every(estDict)) throw new Error("not a list of objects");
  return v;
}

const FORMS: readonly [string, string][] = [
  ["absent", ""],
  ["null", "null"],
  ['""', '""'],
  ['"c1 é"', '"c1 é"'],
  ["0", "0"],
  ["7", "7"],
  ["1.0", "1.0"],
  ["2^64", "18446744073709551616"],
  ["NaN", "NaN"],
  ["true", "true"],
  ["false", "false"],
  ["[]", "[]"],
  ['["c1"]', '["c1"]'],
  ["{}", "{}"],
  ['{"a": 1}', '{"a": 1}'],
];

function withForm(template: string, form: string): string {
  if (form !== "") return template.replaceAll("$F", form);
  return template
    .replace(/"[^"]*": \$F, /g, "")
    .replace(/, "[^"]*": \$F/g, "")
    .replaceAll("$F, ", "")
    .replaceAll(", $F]", "]")
    .replace(/"[^"]*": \$F/g, "");
}

/** Every reading of the counter for one history, in one line. */
async function counts(h: unknown[]): Promise<string> {
  const objects = h.filter(estDict);
  const out = [
    await attempt(() => T.payloadChars(h)),
    await attempt(() => T.countImageBlocks(h)),
    await attempt(() => objects.map((m) => T.estTokensMessageMeasured(m))),
    await attempt(() => objects.map((m) => T.estTokensMessage(m))),
    await attempt(() => T.measuredPromptTokens(h, { extraFixed: 3 })),
    await attempt(() => T.approxPromptTokens(h)),
    await attempt(() => T.toolPromptTokens(h, null, { defsTokens: 5 })),
    await attempt(() => T.measuredRequestTokens(h, [{ type: "function" }])),
    await attempt(() => T.imageForfaitTokens(h)),
    await attempt(() => objects.map((m) => T.messageTextForTokenize(m))),
    await attempt(() => T.messagesTextOnly(objects)),
    await attempt(() => T.countMessagesTokensPerMsgEx(objects)),
    await attempt(() => T.countMessagesTokensPerMsgEx(objects)),
    await attempt(() => T.countTokensForMessages(h)),
  ];
  return out.join(" ¦ ");
}

async function table(name: string, template: string): Promise<void> {
  const values = await decoded(FORMS.map(([, f]) => withForm(template, f)));
  const rows: [string, string][] = [];
  for (const [i, [label]] of FORMS.entries()) {
    const h = values[i];
    rows.push([label, Array.isArray(h) ? await counts(h) : "not a list"]);
  }
  pin(name, grouped(rows), EXPECTED[name]);
}

const CALL = (field: string): string =>
  `{"role": "assistant", "content": null, "tool_calls": [{"id": "c1", "type": "function", "function": {"name": "read_file", "arguments": "{\\"path\\": \\"a é\\"}", ${field}}}]}`;

describe("forms of each field", () => {
  const tables: Record<string, string> = {
    content: `[{"role": "user", "content": $F}, {"role": "assistant", "content": $F}, {"role": "tool", "tool_call_id": "c1", "content": $F}]`,
    toolCalls: `[{"role": "assistant", "content": "a", "tool_calls": $F}]`,
    call: `[{"role": "assistant", "content": null, "tool_calls": [$F, {"id": "c2", "type": "function", "function": {"name": "grep", "arguments": "{}"}}]}]`,
    function: `[{"role": "assistant", "content": null, "tool_calls": [{"id": "c1", "type": "function", "function": $F}]}]`,
    name: `[{"role": "assistant", "content": null, "tool_calls": [{"id": "c1", "type": "function", "function": {"name": $F, "arguments": "{}"}}]}]`,
    arguments: `[{"role": "assistant", "content": null, "tool_calls": [{"id": "c1", "type": "function", "function": {"name": "read_file", "arguments": $F}}]}]`,
    id: `[{"role": "assistant", "content": null, "tool_calls": [{"id": $F, "type": "function", "function": {"name": "read_file", "arguments": "{}"}}]}]`,
    reasoning: `[{"role": "assistant", "content": "a", "reasoning_content": $F}]`,
    role: `[{"role": $F, "content": "texte é"}]`,
    partText: `[{"role": "user", "content": [{"type": "text", "text": $F}, {"type": "text", "text": "b"}]}]`,
    partType: `[{"role": "user", "content": [{"type": $F, "text": "t", "image_url": {"url": "u"}}]}]`,
    part: `[{"role": "user", "content": [$F, {"type": "image_url", "image_url": {"url": "u"}}]}]`,
    entry: `[{"role": "user", "content": "q"}, $F]`,
  };
  for (const [name, template] of Object.entries(tables)) it(name, async () => table(name, template));
  it("a call field the counter does not read", async () => table("unread", `[${CALL('"x": $F')}]`));
});

describe("a history in the writers' shapes", () => {
  it("numeric engine ids, object arguments, image parts, reasoning, an unavailable tokenizer", async () => {
    const h = await decoded([
      '{"role": "system", "content": "S é 中文"}',
      '{"role": "user", "content": [{"type": "text", "text": "look é"}, {"type": "image_url", "image_url": {"url": "data:image/png;base64,AAAA"}}, {"type": "image", "source": {"data": "BBBB"}}]}',
      '{"role": "assistant", "content": null, "reasoning_content": "think 中", "tool_calls": [{"id": 7, "type": "function", "function": {"name": "read_file", "arguments": {"path": "a.txt", "n": 1.0}}}, {"id": "call_1", "type": "function", "function": {"name": "write_file", "arguments": "{\\"path\\": \\"b.txt\\"}"}}, {"id": "call_2", "type": "function", "function": {"name": "", "arguments": "{}"}}]}',
      '{"role": "tool", "tool_call_id": 7, "content": "r0 😀"}',
      '{"role": "tool", "tool_call_id": "call_1", "content": "{\\"ok\\": true}"}',
      '{"role": "tool", "tool_call_id": "call_2", "content": "unknown tool"}',
      '{"role": "assistant", "content": "seen"}',
      '{"role": "user", "content": "unavailable tokenizer here"}',
    ]);
    pin("writer", await counts(h), EXPECTED["writer"]);
    T.noteRealUsage("m", 600, 150, 0);
    T.noteRealUsage("m", 600, 150, 2);
    pin("measured", [T.measuredCharsPerToken("m"), await counts(h)], EXPECTED["measured"]);
  });
});

const EXPECTED: Record<string, unknown> = {
  content: [
    [
      ["absent"],
      '0 ¦ 0 ¦ [8,8,8] ¦ [8,8,8] ¦ 27 ¦ 24 ¦ 13 ¦ 30 ¦ 0 ¦ ["user","assistant","tool"] ¦ [{"role":"user"},{"role":"assistant"},{"role":"tool","tool_call_id":"c1"}] ¦ [[10,12,10],0] ¦ [[10,12,10],0] ¦ 20',
    ],
    [
      ["null"],
      '0 ¦ 0 ¦ [8,8,8] ¦ [8,8,8] ¦ 27 ¦ 24 ¦ 13 ¦ 30 ¦ 0 ¦ ["user","assistant","tool"] ¦ [{"role":"user","content":null},{"role":"assistant","content":null},{"role":"tool","tool_call_id":"c1","content":null}] ¦ [[10,12,10],0] ¦ [[10,12,10],0] ¦ 20',
    ],
    [
      ['""', "[]", '["c1"]'],
      '0 ¦ 0 ¦ [8,8,8] ¦ [8,8,8] ¦ 27 ¦ 24 ¦ 13 ¦ 30 ¦ 0 ¦ ["user","assistant","tool"] ¦ [{"role":"user","content":""},{"role":"assistant","content":""},{"role":"tool","tool_call_id":"c1","content":""}] ¦ [[10,12,10],0] ¦ [[10,12,10],0] ¦ 20',
    ],
    [
      ['"c1 é"'],
      '12 ¦ 0 ¦ [9,9,9] ¦ [9,9,9] ¦ 30 ¦ 27 ¦ 14 ¦ 33 ¦ 0 ¦ ["user\\nc1 é","assistant\\nc1 é","tool\\nc1 é"] ¦ [{"role":"user","content":"c1 é"},{"role":"assistant","content":"c1 é"},{"role":"tool","tool_call_id":"c1","content":"c1 é"}] ¦ [[12,15,12],0] ¦ [[12,15,12],0] ¦ 27',
    ],
    [
      ["0"],
      '0 ¦ 0 ¦ [8,8,8] ¦ [8,8,8] ¦ 27 ¦ 24 ¦ 13 ¦ 30 ¦ 0 ¦ ["user","assistant","tool"] ¦ [{"role":"user","content":0},{"role":"assistant","content":0},{"role":"tool","tool_call_id":"c1","content":0}] ¦ [[10,12,10],0] ¦ [[10,12,10],0] ¦ 20',
    ],
    [
      ["7"],
      '0 ¦ 0 ¦ [8,8,8] ¦ [8,8,8] ¦ 27 ¦ 24 ¦ 13 ¦ 30 ¦ 0 ¦ ["user","assistant","tool"] ¦ [{"role":"user","content":7},{"role":"assistant","content":7},{"role":"tool","tool_call_id":"c1","content":7}] ¦ [[10,12,10],0] ¦ [[10,12,10],0] ¦ 20',
    ],
    [
      ["1.0"],
      '0 ¦ 0 ¦ [8,8,8] ¦ [8,8,8] ¦ 27 ¦ 24 ¦ 13 ¦ 30 ¦ 0 ¦ ["user","assistant","tool"] ¦ [{"role":"user","content":1.0},{"role":"assistant","content":1.0},{"role":"tool","tool_call_id":"c1","content":1.0}] ¦ [[10,12,10],0] ¦ [[10,12,10],0] ¦ 20',
    ],
    [
      ["2^64"],
      '0 ¦ 0 ¦ [8,8,8] ¦ [8,8,8] ¦ 27 ¦ 24 ¦ 13 ¦ 30 ¦ 0 ¦ ["user","assistant","tool"] ¦ [{"role":"user","content":18446744073709551616},{"role":"assistant","content":18446744073709551616},{"role":"tool","tool_call_id":"c1","content":18446744073709551616}] ¦ [[10,12,10],0] ¦ [[10,12,10],0] ¦ 20',
    ],
    [
      ["NaN"],
      '0 ¦ 0 ¦ [8,8,8] ¦ [8,8,8] ¦ 27 ¦ 24 ¦ 13 ¦ 30 ¦ 0 ¦ ["user","assistant","tool"] ¦ <RangeError> ¦ [[10,12,10],0] ¦ [[10,12,10],0] ¦ 20',
    ],
    [
      ["true"],
      '0 ¦ 0 ¦ [8,8,8] ¦ [8,8,8] ¦ 27 ¦ 24 ¦ 13 ¦ 30 ¦ 0 ¦ ["user","assistant","tool"] ¦ [{"role":"user","content":true},{"role":"assistant","content":true},{"role":"tool","tool_call_id":"c1","content":true}] ¦ [[10,12,10],0] ¦ [[10,12,10],0] ¦ 20',
    ],
    [
      ["false"],
      '0 ¦ 0 ¦ [8,8,8] ¦ [8,8,8] ¦ 27 ¦ 24 ¦ 13 ¦ 30 ¦ 0 ¦ ["user","assistant","tool"] ¦ [{"role":"user","content":false},{"role":"assistant","content":false},{"role":"tool","tool_call_id":"c1","content":false}] ¦ [[10,12,10],0] ¦ [[10,12,10],0] ¦ 20',
    ],
    [
      ["{}"],
      '0 ¦ 0 ¦ [8,8,8] ¦ [8,8,8] ¦ 27 ¦ 24 ¦ 13 ¦ 30 ¦ 0 ¦ ["user","assistant","tool"] ¦ [{"role":"user","content":{}},{"role":"assistant","content":{}},{"role":"tool","tool_call_id":"c1","content":{}}] ¦ [[10,12,10],0] ¦ [[10,12,10],0] ¦ 20',
    ],
    [
      ['{"a": 1}'],
      '0 ¦ 0 ¦ [8,8,8] ¦ [8,8,8] ¦ 27 ¦ 24 ¦ 13 ¦ 30 ¦ 0 ¦ ["user","assistant","tool"] ¦ [{"role":"user","content":{"a":1}},{"role":"assistant","content":{"a":1}},{"role":"tool","tool_call_id":"c1","content":{"a":1}}] ¦ [[10,12,10],0] ¦ [[10,12,10],0] ¦ 20',
    ],
  ],
  toolCalls: [
    [
      ["absent"],
      '1 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\na"] ¦ [{"role":"assistant","content":"a"}] ¦ [[13],0] ¦ [[13],0] ¦ 9',
    ],
    [
      ["null"],
      '1 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\na"] ¦ [{"role":"assistant","content":"a","tool_calls":null}] ¦ [[13],0] ¦ [[13],0] ¦ 9',
    ],
    [
      ['""'],
      '1 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\na"] ¦ [{"role":"assistant","content":"a","tool_calls":""}] ¦ [[13],0] ¦ [[13],0] ¦ 9',
    ],
    [
      ['"c1 é"'],
      '1 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\na"] ¦ [{"role":"assistant","content":"a","tool_calls":"c1 é"}] ¦ [[13],0] ¦ [[13],0] ¦ 9',
    ],
    [
      ["0"],
      '1 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\na"] ¦ [{"role":"assistant","content":"a","tool_calls":0}] ¦ [[13],0] ¦ [[13],0] ¦ 9',
    ],
    [
      ["7"],
      'throw:TypeError ¦ 0 ¦ throw:TypeError ¦ throw:TypeError ¦ throw:TypeError ¦ throw:TypeError ¦ throw:TypeError ¦ throw:TypeError ¦ 0 ¦ throw:TypeError ¦ [{"role":"assistant","content":"a","tool_calls":7}] ¦ throw:TypeError ¦ throw:TypeError ¦ throw:TypeError',
    ],
    [
      ["1.0"],
      'throw:TypeError ¦ 0 ¦ throw:TypeError ¦ throw:TypeError ¦ throw:TypeError ¦ throw:TypeError ¦ throw:TypeError ¦ throw:TypeError ¦ 0 ¦ throw:TypeError ¦ [{"role":"assistant","content":"a","tool_calls":1.0}] ¦ throw:TypeError ¦ throw:TypeError ¦ throw:TypeError',
    ],
    [
      ["2^64"],
      'throw:TypeError ¦ 0 ¦ throw:TypeError ¦ throw:TypeError ¦ throw:TypeError ¦ throw:TypeError ¦ throw:TypeError ¦ throw:TypeError ¦ 0 ¦ throw:TypeError ¦ [{"role":"assistant","content":"a","tool_calls":18446744073709551616}] ¦ throw:TypeError ¦ throw:TypeError ¦ throw:TypeError',
    ],
    [
      ["NaN"],
      "throw:TypeError ¦ 0 ¦ throw:TypeError ¦ throw:TypeError ¦ throw:TypeError ¦ throw:TypeError ¦ throw:TypeError ¦ throw:TypeError ¦ 0 ¦ throw:TypeError ¦ <RangeError> ¦ throw:TypeError ¦ throw:TypeError ¦ throw:TypeError",
    ],
    [
      ["true"],
      'throw:TypeError ¦ 0 ¦ throw:TypeError ¦ throw:TypeError ¦ throw:TypeError ¦ throw:TypeError ¦ throw:TypeError ¦ throw:TypeError ¦ 0 ¦ throw:TypeError ¦ [{"role":"assistant","content":"a","tool_calls":true}] ¦ throw:TypeError ¦ throw:TypeError ¦ throw:TypeError',
    ],
    [
      ["false"],
      '1 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\na"] ¦ [{"role":"assistant","content":"a","tool_calls":false}] ¦ [[13],0] ¦ [[13],0] ¦ 9',
    ],
    [
      ["[]"],
      '1 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\na"] ¦ [{"role":"assistant","content":"a","tool_calls":[]}] ¦ [[13],0] ¦ [[13],0] ¦ 9',
    ],
    [
      ['["c1"]'],
      '1 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\na"] ¦ [{"role":"assistant","content":"a","tool_calls":["c1"]}] ¦ [[13],0] ¦ [[13],0] ¦ 9',
    ],
    [
      ["{}"],
      '1 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\na"] ¦ [{"role":"assistant","content":"a","tool_calls":{}}] ¦ [[13],0] ¦ [[13],0] ¦ 9',
    ],
    [
      ['{"a": 1}'],
      '1 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\na"] ¦ [{"role":"assistant","content":"a","tool_calls":{"a":1}}] ¦ [[13],0] ¦ [[13],0] ¦ 9',
    ],
  ],
  call: [
    [
      ["absent"],
      '6 ¦ 0 ¦ [9] ¦ [9] ¦ 12 ¦ 9 ¦ 6 ¦ 15 ¦ 0 ¦ ["assistant\\ngrep\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c2","type":"function","function":{"name":"grep","arguments":"{}"}}]}] ¦ [[16],0] ¦ [[16],0] ¦ 12',
    ],
    [
      ["null"],
      '6 ¦ 0 ¦ [9] ¦ [9] ¦ 12 ¦ 9 ¦ 6 ¦ 15 ¦ 0 ¦ ["assistant\\ngrep\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[null,{"id":"c2","type":"function","function":{"name":"grep","arguments":"{}"}}]}] ¦ [[16],0] ¦ [[16],0] ¦ 12',
    ],
    [
      ['""'],
      '6 ¦ 0 ¦ [9] ¦ [9] ¦ 12 ¦ 9 ¦ 6 ¦ 15 ¦ 0 ¦ ["assistant\\ngrep\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":["",{"id":"c2","type":"function","function":{"name":"grep","arguments":"{}"}}]}] ¦ [[16],0] ¦ [[16],0] ¦ 12',
    ],
    [
      ['"c1 é"'],
      '6 ¦ 0 ¦ [9] ¦ [9] ¦ 12 ¦ 9 ¦ 6 ¦ 15 ¦ 0 ¦ ["assistant\\ngrep\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":["c1 é",{"id":"c2","type":"function","function":{"name":"grep","arguments":"{}"}}]}] ¦ [[16],0] ¦ [[16],0] ¦ 12',
    ],
    [
      ["0"],
      '6 ¦ 0 ¦ [9] ¦ [9] ¦ 12 ¦ 9 ¦ 6 ¦ 15 ¦ 0 ¦ ["assistant\\ngrep\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[0,{"id":"c2","type":"function","function":{"name":"grep","arguments":"{}"}}]}] ¦ [[16],0] ¦ [[16],0] ¦ 12',
    ],
    [
      ["7"],
      '6 ¦ 0 ¦ [9] ¦ [9] ¦ 12 ¦ 9 ¦ 6 ¦ 15 ¦ 0 ¦ ["assistant\\ngrep\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[7,{"id":"c2","type":"function","function":{"name":"grep","arguments":"{}"}}]}] ¦ [[16],0] ¦ [[16],0] ¦ 12',
    ],
    [
      ["1.0"],
      '6 ¦ 0 ¦ [9] ¦ [9] ¦ 12 ¦ 9 ¦ 6 ¦ 15 ¦ 0 ¦ ["assistant\\ngrep\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[1.0,{"id":"c2","type":"function","function":{"name":"grep","arguments":"{}"}}]}] ¦ [[16],0] ¦ [[16],0] ¦ 12',
    ],
    [
      ["2^64"],
      '6 ¦ 0 ¦ [9] ¦ [9] ¦ 12 ¦ 9 ¦ 6 ¦ 15 ¦ 0 ¦ ["assistant\\ngrep\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[18446744073709551616,{"id":"c2","type":"function","function":{"name":"grep","arguments":"{}"}}]}] ¦ [[16],0] ¦ [[16],0] ¦ 12',
    ],
    [
      ["NaN"],
      '6 ¦ 0 ¦ [9] ¦ [9] ¦ 12 ¦ 9 ¦ 6 ¦ 15 ¦ 0 ¦ ["assistant\\ngrep\\n{}"] ¦ <RangeError> ¦ [[16],0] ¦ [[16],0] ¦ 12',
    ],
    [
      ["true"],
      '6 ¦ 0 ¦ [9] ¦ [9] ¦ 12 ¦ 9 ¦ 6 ¦ 15 ¦ 0 ¦ ["assistant\\ngrep\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[true,{"id":"c2","type":"function","function":{"name":"grep","arguments":"{}"}}]}] ¦ [[16],0] ¦ [[16],0] ¦ 12',
    ],
    [
      ["false"],
      '6 ¦ 0 ¦ [9] ¦ [9] ¦ 12 ¦ 9 ¦ 6 ¦ 15 ¦ 0 ¦ ["assistant\\ngrep\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[false,{"id":"c2","type":"function","function":{"name":"grep","arguments":"{}"}}]}] ¦ [[16],0] ¦ [[16],0] ¦ 12',
    ],
    [
      ["[]"],
      '6 ¦ 0 ¦ [9] ¦ [9] ¦ 12 ¦ 9 ¦ 6 ¦ 15 ¦ 0 ¦ ["assistant\\ngrep\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[[],{"id":"c2","type":"function","function":{"name":"grep","arguments":"{}"}}]}] ¦ [[16],0] ¦ [[16],0] ¦ 12',
    ],
    [
      ['["c1"]'],
      '6 ¦ 0 ¦ [9] ¦ [9] ¦ 12 ¦ 9 ¦ 6 ¦ 15 ¦ 0 ¦ ["assistant\\ngrep\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[["c1"],{"id":"c2","type":"function","function":{"name":"grep","arguments":"{}"}}]}] ¦ [[16],0] ¦ [[16],0] ¦ 12',
    ],
    [
      ["{}"],
      '6 ¦ 0 ¦ [9] ¦ [9] ¦ 12 ¦ 9 ¦ 6 ¦ 15 ¦ 0 ¦ ["assistant\\ngrep\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{},{"id":"c2","type":"function","function":{"name":"grep","arguments":"{}"}}]}] ¦ [[16],0] ¦ [[16],0] ¦ 12',
    ],
    [
      ['{"a": 1}'],
      '6 ¦ 0 ¦ [9] ¦ [9] ¦ 12 ¦ 9 ¦ 6 ¦ 15 ¦ 0 ¦ ["assistant\\ngrep\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"a":1},{"id":"c2","type":"function","function":{"name":"grep","arguments":"{}"}}]}] ¦ [[16],0] ¦ [[16],0] ¦ 12',
    ],
  ],
  function: [
    [
      ["absent"],
      '0 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function"}]}] ¦ [[12],0] ¦ [[12],0] ¦ 8',
    ],
    [
      ["null"],
      '0 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":null}]}] ¦ [[12],0] ¦ [[12],0] ¦ 8',
    ],
    [
      ['""'],
      '0 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":""}]}] ¦ [[12],0] ¦ [[12],0] ¦ 8',
    ],
    [
      ['"c1 é"'],
      'throw:AttributeError ¦ 0 ¦ throw:AttributeError ¦ throw:AttributeError ¦ throw:AttributeError ¦ throw:AttributeError ¦ throw:AttributeError ¦ throw:AttributeError ¦ 0 ¦ throw:AttributeError ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":"c1 é"}]}] ¦ throw:AttributeError ¦ throw:AttributeError ¦ throw:AttributeError',
    ],
    [
      ["0"],
      '0 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":0}]}] ¦ [[12],0] ¦ [[12],0] ¦ 8',
    ],
    [
      ["7"],
      'throw:AttributeError ¦ 0 ¦ throw:AttributeError ¦ throw:AttributeError ¦ throw:AttributeError ¦ throw:AttributeError ¦ throw:AttributeError ¦ throw:AttributeError ¦ 0 ¦ throw:AttributeError ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":7}]}] ¦ throw:AttributeError ¦ throw:AttributeError ¦ throw:AttributeError',
    ],
    [
      ["1.0"],
      'throw:AttributeError ¦ 0 ¦ throw:AttributeError ¦ throw:AttributeError ¦ throw:AttributeError ¦ throw:AttributeError ¦ throw:AttributeError ¦ throw:AttributeError ¦ 0 ¦ throw:AttributeError ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":1.0}]}] ¦ throw:AttributeError ¦ throw:AttributeError ¦ throw:AttributeError',
    ],
    [
      ["2^64"],
      'throw:AttributeError ¦ 0 ¦ throw:AttributeError ¦ throw:AttributeError ¦ throw:AttributeError ¦ throw:AttributeError ¦ throw:AttributeError ¦ throw:AttributeError ¦ 0 ¦ throw:AttributeError ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":18446744073709551616}]}] ¦ throw:AttributeError ¦ throw:AttributeError ¦ throw:AttributeError',
    ],
    [
      ["NaN"],
      "throw:AttributeError ¦ 0 ¦ throw:AttributeError ¦ throw:AttributeError ¦ throw:AttributeError ¦ throw:AttributeError ¦ throw:AttributeError ¦ throw:AttributeError ¦ 0 ¦ throw:AttributeError ¦ <RangeError> ¦ throw:AttributeError ¦ throw:AttributeError ¦ throw:AttributeError",
    ],
    [
      ["true"],
      'throw:AttributeError ¦ 0 ¦ throw:AttributeError ¦ throw:AttributeError ¦ throw:AttributeError ¦ throw:AttributeError ¦ throw:AttributeError ¦ throw:AttributeError ¦ 0 ¦ throw:AttributeError ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":true}]}] ¦ throw:AttributeError ¦ throw:AttributeError ¦ throw:AttributeError',
    ],
    [
      ["false"],
      '0 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":false}]}] ¦ [[12],0] ¦ [[12],0] ¦ 8',
    ],
    [
      ["[]"],
      '0 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":[]}]}] ¦ [[12],0] ¦ [[12],0] ¦ 8',
    ],
    [
      ['["c1"]'],
      'throw:AttributeError ¦ 0 ¦ throw:AttributeError ¦ throw:AttributeError ¦ throw:AttributeError ¦ throw:AttributeError ¦ throw:AttributeError ¦ throw:AttributeError ¦ 0 ¦ throw:AttributeError ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":["c1"]}]}] ¦ throw:AttributeError ¦ throw:AttributeError ¦ throw:AttributeError',
    ],
    [
      ["{}"],
      '0 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{}}]}] ¦ [[12],0] ¦ [[12],0] ¦ 8',
    ],
    [
      ['{"a": 1}'],
      '0 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"a":1}}]}] ¦ [[12],0] ¦ [[12],0] ¦ 8',
    ],
  ],
  name: [
    [
      ["absent"],
      '2 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"arguments":"{}"}}]}] ¦ [[14],0] ¦ [[14],0] ¦ 10',
    ],
    [
      ["null"],
      '2 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":null,"arguments":"{}"}}]}] ¦ [[14],0] ¦ [[14],0] ¦ 10',
    ],
    [
      ['""'],
      '2 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"","arguments":"{}"}}]}] ¦ [[14],0] ¦ [[14],0] ¦ 10',
    ],
    [
      ['"c1 é"'],
      '6 ¦ 0 ¦ [9] ¦ [9] ¦ 12 ¦ 9 ¦ 6 ¦ 15 ¦ 0 ¦ ["assistant\\nc1 é\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"c1 é","arguments":"{}"}}]}] ¦ [[16],0] ¦ [[16],0] ¦ 12',
    ],
    [
      ["0"],
      '2 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":0,"arguments":"{}"}}]}] ¦ [[14],0] ¦ [[14],0] ¦ 10',
    ],
    [
      ["7"],
      '2 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":7,"arguments":"{}"}}]}] ¦ [[14],0] ¦ [[14],0] ¦ 10',
    ],
    [
      ["1.0"],
      '2 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":1.0,"arguments":"{}"}}]}] ¦ [[14],0] ¦ [[14],0] ¦ 10',
    ],
    [
      ["2^64"],
      '2 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":18446744073709551616,"arguments":"{}"}}]}] ¦ [[14],0] ¦ [[14],0] ¦ 10',
    ],
    [
      ["NaN"],
      '2 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\n{}"] ¦ <RangeError> ¦ [[14],0] ¦ [[14],0] ¦ 10',
    ],
    [
      ["true"],
      '2 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":true,"arguments":"{}"}}]}] ¦ [[14],0] ¦ [[14],0] ¦ 10',
    ],
    [
      ["false"],
      '2 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":false,"arguments":"{}"}}]}] ¦ [[14],0] ¦ [[14],0] ¦ 10',
    ],
    [
      ["[]"],
      '2 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":[],"arguments":"{}"}}]}] ¦ [[14],0] ¦ [[14],0] ¦ 10',
    ],
    [
      ['["c1"]'],
      '2 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":["c1"],"arguments":"{}"}}]}] ¦ [[14],0] ¦ [[14],0] ¦ 10',
    ],
    [
      ["{}"],
      '2 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":{},"arguments":"{}"}}]}] ¦ [[14],0] ¦ [[14],0] ¦ 10',
    ],
    [
      ['{"a": 1}'],
      '2 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":{"a":1},"arguments":"{}"}}]}] ¦ [[14],0] ¦ [[14],0] ¦ 10',
    ],
  ],
  arguments: [
    [
      ["absent"],
      '9 ¦ 0 ¦ [10] ¦ [10] ¦ 13 ¦ 10 ¦ 7 ¦ 16 ¦ 0 ¦ ["assistant\\nread_file"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"read_file"}}]}] ¦ [[17],0] ¦ [[17],0] ¦ 13',
    ],
    [
      ["null"],
      '9 ¦ 0 ¦ [10] ¦ [10] ¦ 13 ¦ 10 ¦ 7 ¦ 16 ¦ 0 ¦ ["assistant\\nread_file"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"read_file","arguments":null}}]}] ¦ [[17],0] ¦ [[17],0] ¦ 13',
    ],
    [
      ['""'],
      '9 ¦ 0 ¦ [10] ¦ [10] ¦ 13 ¦ 10 ¦ 7 ¦ 16 ¦ 0 ¦ ["assistant\\nread_file"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"read_file","arguments":""}}]}] ¦ [[17],0] ¦ [[17],0] ¦ 13',
    ],
    [
      ['"c1 é"'],
      '13 ¦ 0 ¦ [11] ¦ [11] ¦ 14 ¦ 11 ¦ 8 ¦ 17 ¦ 0 ¦ ["assistant\\nread_file\\nc1 é"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"read_file","arguments":"c1 é"}}]}] ¦ [[20],0] ¦ [[20],0] ¦ 16',
    ],
    [
      ["0"],
      '9 ¦ 0 ¦ [10] ¦ [10] ¦ 13 ¦ 10 ¦ 7 ¦ 16 ¦ 0 ¦ ["assistant\\nread_file"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"read_file","arguments":0}}]}] ¦ [[17],0] ¦ [[17],0] ¦ 13',
    ],
    [
      ["7"],
      '9 ¦ 0 ¦ [10] ¦ [10] ¦ 13 ¦ 10 ¦ 7 ¦ 16 ¦ 0 ¦ ["assistant\\nread_file"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"read_file","arguments":7}}]}] ¦ [[17],0] ¦ [[17],0] ¦ 13',
    ],
    [
      ["1.0"],
      '9 ¦ 0 ¦ [10] ¦ [10] ¦ 13 ¦ 10 ¦ 7 ¦ 16 ¦ 0 ¦ ["assistant\\nread_file"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"read_file","arguments":1.0}}]}] ¦ [[17],0] ¦ [[17],0] ¦ 13',
    ],
    [
      ["2^64"],
      '9 ¦ 0 ¦ [10] ¦ [10] ¦ 13 ¦ 10 ¦ 7 ¦ 16 ¦ 0 ¦ ["assistant\\nread_file"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"read_file","arguments":18446744073709551616}}]}] ¦ [[17],0] ¦ [[17],0] ¦ 13',
    ],
    [
      ["NaN"],
      '9 ¦ 0 ¦ [10] ¦ [10] ¦ 13 ¦ 10 ¦ 7 ¦ 16 ¦ 0 ¦ ["assistant\\nread_file"] ¦ <RangeError> ¦ [[17],0] ¦ [[17],0] ¦ 13',
    ],
    [
      ["true"],
      '9 ¦ 0 ¦ [10] ¦ [10] ¦ 13 ¦ 10 ¦ 7 ¦ 16 ¦ 0 ¦ ["assistant\\nread_file"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"read_file","arguments":true}}]}] ¦ [[17],0] ¦ [[17],0] ¦ 13',
    ],
    [
      ["false"],
      '9 ¦ 0 ¦ [10] ¦ [10] ¦ 13 ¦ 10 ¦ 7 ¦ 16 ¦ 0 ¦ ["assistant\\nread_file"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"read_file","arguments":false}}]}] ¦ [[17],0] ¦ [[17],0] ¦ 13',
    ],
    [
      ["[]"],
      '9 ¦ 0 ¦ [10] ¦ [10] ¦ 13 ¦ 10 ¦ 7 ¦ 16 ¦ 0 ¦ ["assistant\\nread_file"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"read_file","arguments":[]}}]}] ¦ [[17],0] ¦ [[17],0] ¦ 13',
    ],
    [
      ['["c1"]'],
      '9 ¦ 0 ¦ [10] ¦ [10] ¦ 13 ¦ 10 ¦ 7 ¦ 16 ¦ 0 ¦ ["assistant\\nread_file"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"read_file","arguments":["c1"]}}]}] ¦ [[17],0] ¦ [[17],0] ¦ 13',
    ],
    [
      ["{}"],
      '9 ¦ 0 ¦ [10] ¦ [10] ¦ 13 ¦ 10 ¦ 7 ¦ 16 ¦ 0 ¦ ["assistant\\nread_file"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"read_file","arguments":{}}}]}] ¦ [[17],0] ¦ [[17],0] ¦ 13',
    ],
    [
      ['{"a": 1}'],
      '9 ¦ 0 ¦ [10] ¦ [10] ¦ 13 ¦ 10 ¦ 7 ¦ 16 ¦ 0 ¦ ["assistant\\nread_file"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"read_file","arguments":{"a":1}}}]}] ¦ [[17],0] ¦ [[17],0] ¦ 13',
    ],
  ],
  id: [
    [
      ["absent"],
      '11 ¦ 0 ¦ [11] ¦ [10] ¦ 14 ¦ 10 ¦ 8 ¦ 17 ¦ 0 ¦ ["assistant\\nread_file\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"type":"function","function":{"name":"read_file","arguments":"{}"}}]}] ¦ [[19],0] ¦ [[19],0] ¦ 15',
    ],
    [
      ["null"],
      '11 ¦ 0 ¦ [11] ¦ [10] ¦ 14 ¦ 10 ¦ 8 ¦ 17 ¦ 0 ¦ ["assistant\\nread_file\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":null,"type":"function","function":{"name":"read_file","arguments":"{}"}}]}] ¦ [[19],0] ¦ [[19],0] ¦ 15',
    ],
    [
      ['""'],
      '11 ¦ 0 ¦ [11] ¦ [10] ¦ 14 ¦ 10 ¦ 8 ¦ 17 ¦ 0 ¦ ["assistant\\nread_file\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"","type":"function","function":{"name":"read_file","arguments":"{}"}}]}] ¦ [[19],0] ¦ [[19],0] ¦ 15',
    ],
    [
      ['"c1 é"'],
      '11 ¦ 0 ¦ [11] ¦ [10] ¦ 14 ¦ 10 ¦ 8 ¦ 17 ¦ 0 ¦ ["assistant\\nread_file\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1 é","type":"function","function":{"name":"read_file","arguments":"{}"}}]}] ¦ [[19],0] ¦ [[19],0] ¦ 15',
    ],
    [
      ["0"],
      '11 ¦ 0 ¦ [11] ¦ [10] ¦ 14 ¦ 10 ¦ 8 ¦ 17 ¦ 0 ¦ ["assistant\\nread_file\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":0,"type":"function","function":{"name":"read_file","arguments":"{}"}}]}] ¦ [[19],0] ¦ [[19],0] ¦ 15',
    ],
    [
      ["7"],
      '11 ¦ 0 ¦ [11] ¦ [10] ¦ 14 ¦ 10 ¦ 8 ¦ 17 ¦ 0 ¦ ["assistant\\nread_file\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":7,"type":"function","function":{"name":"read_file","arguments":"{}"}}]}] ¦ [[19],0] ¦ [[19],0] ¦ 15',
    ],
    [
      ["1.0"],
      '11 ¦ 0 ¦ [11] ¦ [10] ¦ 14 ¦ 10 ¦ 8 ¦ 17 ¦ 0 ¦ ["assistant\\nread_file\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":1.0,"type":"function","function":{"name":"read_file","arguments":"{}"}}]}] ¦ [[19],0] ¦ [[19],0] ¦ 15',
    ],
    [
      ["2^64"],
      '11 ¦ 0 ¦ [11] ¦ [10] ¦ 14 ¦ 10 ¦ 8 ¦ 17 ¦ 0 ¦ ["assistant\\nread_file\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":18446744073709551616,"type":"function","function":{"name":"read_file","arguments":"{}"}}]}] ¦ [[19],0] ¦ [[19],0] ¦ 15',
    ],
    [
      ["NaN"],
      '11 ¦ 0 ¦ [11] ¦ [10] ¦ 14 ¦ 10 ¦ 8 ¦ 17 ¦ 0 ¦ ["assistant\\nread_file\\n{}"] ¦ <RangeError> ¦ [[19],0] ¦ [[19],0] ¦ 15',
    ],
    [
      ["true"],
      '11 ¦ 0 ¦ [11] ¦ [10] ¦ 14 ¦ 10 ¦ 8 ¦ 17 ¦ 0 ¦ ["assistant\\nread_file\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":true,"type":"function","function":{"name":"read_file","arguments":"{}"}}]}] ¦ [[19],0] ¦ [[19],0] ¦ 15',
    ],
    [
      ["false"],
      '11 ¦ 0 ¦ [11] ¦ [10] ¦ 14 ¦ 10 ¦ 8 ¦ 17 ¦ 0 ¦ ["assistant\\nread_file\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":false,"type":"function","function":{"name":"read_file","arguments":"{}"}}]}] ¦ [[19],0] ¦ [[19],0] ¦ 15',
    ],
    [
      ["[]"],
      '11 ¦ 0 ¦ [11] ¦ [10] ¦ 14 ¦ 10 ¦ 8 ¦ 17 ¦ 0 ¦ ["assistant\\nread_file\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":[],"type":"function","function":{"name":"read_file","arguments":"{}"}}]}] ¦ [[19],0] ¦ [[19],0] ¦ 15',
    ],
    [
      ['["c1"]'],
      '11 ¦ 0 ¦ [11] ¦ [10] ¦ 14 ¦ 10 ¦ 8 ¦ 17 ¦ 0 ¦ ["assistant\\nread_file\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":["c1"],"type":"function","function":{"name":"read_file","arguments":"{}"}}]}] ¦ [[19],0] ¦ [[19],0] ¦ 15',
    ],
    [
      ["{}"],
      '11 ¦ 0 ¦ [11] ¦ [10] ¦ 14 ¦ 10 ¦ 8 ¦ 17 ¦ 0 ¦ ["assistant\\nread_file\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":{},"type":"function","function":{"name":"read_file","arguments":"{}"}}]}] ¦ [[19],0] ¦ [[19],0] ¦ 15',
    ],
    [
      ['{"a": 1}'],
      '11 ¦ 0 ¦ [11] ¦ [10] ¦ 14 ¦ 10 ¦ 8 ¦ 17 ¦ 0 ¦ ["assistant\\nread_file\\n{}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":{"a":1},"type":"function","function":{"name":"read_file","arguments":"{}"}}]}] ¦ [[19],0] ¦ [[19],0] ¦ 15',
    ],
  ],
  reasoning: [
    [
      ["absent"],
      '1 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\na"] ¦ [{"role":"assistant","content":"a"}] ¦ [[13],0] ¦ [[13],0] ¦ 9',
    ],
    [
      ["null"],
      '1 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\na"] ¦ [{"role":"assistant","content":"a","reasoning_content":null}] ¦ [[13],0] ¦ [[13],0] ¦ 9',
    ],
    [
      ['""'],
      '1 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\na"] ¦ [{"role":"assistant","content":"a","reasoning_content":""}] ¦ [[13],0] ¦ [[13],0] ¦ 9',
    ],
    [
      ['"c1 é"'],
      '5 ¦ 0 ¦ [9] ¦ [9] ¦ 12 ¦ 9 ¦ 5 ¦ 15 ¦ 0 ¦ ["assistant\\nc1 é\\na"] ¦ [{"role":"assistant","content":"a","reasoning_content":"c1 é"}] ¦ [[13],0] ¦ [[13],0] ¦ 12',
    ],
    [
      ["0"],
      '1 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\na"] ¦ [{"role":"assistant","content":"a","reasoning_content":0}] ¦ [[13],0] ¦ [[13],0] ¦ 9',
    ],
    [
      ["7"],
      '1 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\na"] ¦ [{"role":"assistant","content":"a","reasoning_content":7}] ¦ [[13],0] ¦ [[13],0] ¦ 9',
    ],
    [
      ["1.0"],
      '1 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\na"] ¦ [{"role":"assistant","content":"a","reasoning_content":1.0}] ¦ [[13],0] ¦ [[13],0] ¦ 9',
    ],
    [
      ["2^64"],
      '1 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\na"] ¦ [{"role":"assistant","content":"a","reasoning_content":18446744073709551616}] ¦ [[13],0] ¦ [[13],0] ¦ 9',
    ],
    [
      ["NaN"],
      '1 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\na"] ¦ <RangeError> ¦ [[13],0] ¦ [[13],0] ¦ 9',
    ],
    [
      ["true"],
      '1 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\na"] ¦ [{"role":"assistant","content":"a","reasoning_content":true}] ¦ [[13],0] ¦ [[13],0] ¦ 9',
    ],
    [
      ["false"],
      '1 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\na"] ¦ [{"role":"assistant","content":"a","reasoning_content":false}] ¦ [[13],0] ¦ [[13],0] ¦ 9',
    ],
    [
      ["[]"],
      '1 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\na"] ¦ [{"role":"assistant","content":"a","reasoning_content":[]}] ¦ [[13],0] ¦ [[13],0] ¦ 9',
    ],
    [
      ['["c1"]'],
      '1 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\na"] ¦ [{"role":"assistant","content":"a","reasoning_content":["c1"]}] ¦ [[13],0] ¦ [[13],0] ¦ 9',
    ],
    [
      ["{}"],
      '1 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\na"] ¦ [{"role":"assistant","content":"a","reasoning_content":{}}] ¦ [[13],0] ¦ [[13],0] ¦ 9',
    ],
    [
      ['{"a": 1}'],
      '1 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["assistant\\na"] ¦ [{"role":"assistant","content":"a","reasoning_content":{"a":1}}] ¦ [[13],0] ¦ [[13],0] ¦ 9',
    ],
  ],
  role: [
    [
      ["absent"],
      '7 ¦ 0 ¦ [10] ¦ [10] ¦ 13 ¦ 10 ¦ 5 ¦ 16 ¦ 0 ¦ ["texte é"] ¦ [{"content":"texte é"}] ¦ [[11],0] ¦ [[11],0] ¦ 7',
    ],
    [
      ["null"],
      '7 ¦ 0 ¦ [10] ¦ [10] ¦ 13 ¦ 10 ¦ 5 ¦ 16 ¦ 0 ¦ ["texte é"] ¦ [{"role":null,"content":"texte é"}] ¦ [[11],0] ¦ [[11],0] ¦ 7',
    ],
    [
      ['""'],
      '7 ¦ 0 ¦ [10] ¦ [10] ¦ 13 ¦ 10 ¦ 5 ¦ 16 ¦ 0 ¦ ["texte é"] ¦ [{"role":"","content":"texte é"}] ¦ [[11],0] ¦ [[11],0] ¦ 7',
    ],
    [
      ['"c1 é"'],
      '7 ¦ 0 ¦ [10] ¦ [10] ¦ 13 ¦ 10 ¦ 5 ¦ 16 ¦ 0 ¦ ["c1 é\\ntexte é"] ¦ [{"role":"c1 é","content":"texte é"}] ¦ [[14],0] ¦ [[14],0] ¦ 10',
    ],
    [
      ["0"],
      '7 ¦ 0 ¦ [10] ¦ [10] ¦ 13 ¦ 10 ¦ 5 ¦ 16 ¦ 0 ¦ ["texte é"] ¦ [{"role":0,"content":"texte é"}] ¦ [[11],0] ¦ [[11],0] ¦ 7',
    ],
    [
      ["7"],
      '7 ¦ 0 ¦ [10] ¦ [10] ¦ 13 ¦ 10 ¦ 5 ¦ 16 ¦ 0 ¦ ["7\\ntexte é"] ¦ [{"role":7,"content":"texte é"}] ¦ [[12],0] ¦ [[12],0] ¦ 8',
    ],
    [
      ["1.0"],
      '7 ¦ 0 ¦ [10] ¦ [10] ¦ 13 ¦ 10 ¦ 5 ¦ 16 ¦ 0 ¦ ["1.0\\ntexte é"] ¦ [{"role":1.0,"content":"texte é"}] ¦ [[13],0] ¦ [[13],0] ¦ 9',
    ],
    [
      ["2^64"],
      '7 ¦ 0 ¦ [10] ¦ [10] ¦ 13 ¦ 10 ¦ 5 ¦ 16 ¦ 0 ¦ ["18446744073709551616\\ntexte é"] ¦ [{"role":18446744073709551616,"content":"texte é"}] ¦ throw:TypeError ¦ throw:TypeError ¦ 18',
    ],
    [
      ["NaN"],
      '7 ¦ 0 ¦ [10] ¦ [10] ¦ 13 ¦ 10 ¦ 5 ¦ 16 ¦ 0 ¦ ["nan\\ntexte é"] ¦ <RangeError> ¦ [[11],0] ¦ [[11],0] ¦ 9',
    ],
    [
      ["true"],
      '7 ¦ 0 ¦ [10] ¦ [10] ¦ 13 ¦ 10 ¦ 5 ¦ 16 ¦ 0 ¦ ["True\\ntexte é"] ¦ [{"role":true,"content":"texte é"}] ¦ [[14],0] ¦ [[14],0] ¦ 10',
    ],
    [
      ["false"],
      '7 ¦ 0 ¦ [10] ¦ [10] ¦ 13 ¦ 10 ¦ 5 ¦ 16 ¦ 0 ¦ ["texte é"] ¦ [{"role":false,"content":"texte é"}] ¦ [[11],0] ¦ [[11],0] ¦ 7',
    ],
    [
      ["[]"],
      '7 ¦ 0 ¦ [10] ¦ [10] ¦ 13 ¦ 10 ¦ 5 ¦ 16 ¦ 0 ¦ ["texte é"] ¦ [{"role":[],"content":"texte é"}] ¦ [[11],0] ¦ [[11],0] ¦ 7',
    ],
    [
      ['["c1"]'],
      '7 ¦ 0 ¦ [10] ¦ [10] ¦ 13 ¦ 10 ¦ 5 ¦ 16 ¦ 0 ¦ ["[\'c1\']\\ntexte é"] ¦ [{"role":["c1"],"content":"texte é"}] ¦ [[15],0] ¦ [[15],0] ¦ 11',
    ],
    [
      ["{}"],
      '7 ¦ 0 ¦ [10] ¦ [10] ¦ 13 ¦ 10 ¦ 5 ¦ 16 ¦ 0 ¦ ["texte é"] ¦ [{"role":{},"content":"texte é"}] ¦ [[11],0] ¦ [[11],0] ¦ 7',
    ],
    [
      ['{"a": 1}'],
      '7 ¦ 0 ¦ [10] ¦ [10] ¦ 13 ¦ 10 ¦ 5 ¦ 16 ¦ 0 ¦ ["{\'a\': 1}\\ntexte é"] ¦ [{"role":{"a":1},"content":"texte é"}] ¦ [[16],0] ¦ [[16],0] ¦ 12',
    ],
  ],
  partText: [
    [
      ["absent", "null", "0", "7", "1.0", "2^64", "NaN", "true", "false", "[]", '["c1"]', "{}", '{"a": 1}'],
      '1 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["user\\nb"] ¦ [{"role":"user","content":"b"}] ¦ [[11],0] ¦ [[11],0] ¦ 7',
    ],
    [
      ['""'],
      '1 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["user\\nb"] ¦ [{"role":"user","content":" b"}] ¦ [[11],0] ¦ [[11],0] ¦ 7',
    ],
    [
      ['"c1 é"'],
      '5 ¦ 0 ¦ [9] ¦ [9] ¦ 12 ¦ 9 ¦ 5 ¦ 15 ¦ 0 ¦ ["user\\nc1 é\\nb"] ¦ [{"role":"user","content":"c1 é b"}] ¦ [[13],0] ¦ [[13],0] ¦ 9',
    ],
  ],
  partType: [
    [
      [
        "absent",
        "null",
        '""',
        '"c1 é"',
        "0",
        "7",
        "1.0",
        "2^64",
        "NaN",
        "true",
        "false",
        "[]",
        '["c1"]',
        "{}",
        '{"a": 1}',
      ],
      '1 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["user\\nt"] ¦ [{"role":"user","content":"t"}] ¦ [[11],0] ¦ [[11],0] ¦ 7',
    ],
  ],
  part: [
    [
      [
        "absent",
        "null",
        '""',
        '"c1 é"',
        "0",
        "7",
        "1.0",
        "2^64",
        "NaN",
        "true",
        "false",
        "[]",
        '["c1"]',
        "{}",
        '{"a": 1}',
      ],
      '0 ¦ 1 ¦ [1508] ¦ [1508] ¦ 1511 ¦ 1508 ¦ 5 ¦ 1514 ¦ 1500 ¦ ["user"] ¦ [{"role":"user","content":""}] ¦ [[1510],0] ¦ [[1510],0] ¦ 6',
    ],
  ],
  entry: [
    [
      ["absent"],
      '1 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["user\\nq"] ¦ [{"role":"user","content":"q"}] ¦ [[11],0] ¦ [[11],0] ¦ 7',
    ],
    [
      ["null", '""', '"c1 é"', "0", "7", "1.0", "2^64", "NaN", "true", "false", "[]", '["c1"]'],
      '1 ¦ 0 ¦ [8] ¦ [8] ¦ 11 ¦ 8 ¦ 5 ¦ 14 ¦ 0 ¦ ["user\\nq"] ¦ [{"role":"user","content":"q"}] ¦ [[11],0] ¦ [[11],0] ¦ throw:AttributeError',
    ],
    [
      ["{}"],
      '1 ¦ 0 ¦ [8,8] ¦ [8,8] ¦ 19 ¦ 16 ¦ 5 ¦ 22 ¦ 0 ¦ ["user\\nq",""] ¦ [{"role":"user","content":"q"},{}] ¦ [[11,8],0] ¦ [[11,8],0] ¦ 11',
    ],
    [
      ['{"a": 1}'],
      '1 ¦ 0 ¦ [8,8] ¦ [8,8] ¦ 19 ¦ 16 ¦ 5 ¦ 22 ¦ 0 ¦ ["user\\nq",""] ¦ [{"role":"user","content":"q"},{"a":1}] ¦ [[11,8],0] ¦ [[11,8],0] ¦ 11',
    ],
  ],
  unread: [
    [
      ["absent"],
      '24 ¦ 0 ¦ [15] ¦ [14] ¦ 18 ¦ 14 ¦ 12 ¦ 21 ¦ 0 ¦ ["assistant\\nread_file\\n{\\"path\\": \\"a é\\"}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"read_file","arguments":"{\\"path\\": \\"a é\\"}"}}]}] ¦ [[25],0] ¦ [[25],0] ¦ 21',
    ],
    [
      ["null"],
      '24 ¦ 0 ¦ [15] ¦ [14] ¦ 18 ¦ 14 ¦ 12 ¦ 21 ¦ 0 ¦ ["assistant\\nread_file\\n{\\"path\\": \\"a é\\"}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"read_file","arguments":"{\\"path\\": \\"a é\\"}","x":null}}]}] ¦ [[25],0] ¦ [[25],0] ¦ 21',
    ],
    [
      ['""'],
      '24 ¦ 0 ¦ [15] ¦ [14] ¦ 18 ¦ 14 ¦ 12 ¦ 21 ¦ 0 ¦ ["assistant\\nread_file\\n{\\"path\\": \\"a é\\"}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"read_file","arguments":"{\\"path\\": \\"a é\\"}","x":""}}]}] ¦ [[25],0] ¦ [[25],0] ¦ 21',
    ],
    [
      ['"c1 é"'],
      '24 ¦ 0 ¦ [15] ¦ [14] ¦ 18 ¦ 14 ¦ 12 ¦ 21 ¦ 0 ¦ ["assistant\\nread_file\\n{\\"path\\": \\"a é\\"}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"read_file","arguments":"{\\"path\\": \\"a é\\"}","x":"c1 é"}}]}] ¦ [[25],0] ¦ [[25],0] ¦ 21',
    ],
    [
      ["0"],
      '24 ¦ 0 ¦ [15] ¦ [14] ¦ 18 ¦ 14 ¦ 12 ¦ 21 ¦ 0 ¦ ["assistant\\nread_file\\n{\\"path\\": \\"a é\\"}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"read_file","arguments":"{\\"path\\": \\"a é\\"}","x":0}}]}] ¦ [[25],0] ¦ [[25],0] ¦ 21',
    ],
    [
      ["7"],
      '24 ¦ 0 ¦ [15] ¦ [14] ¦ 18 ¦ 14 ¦ 12 ¦ 21 ¦ 0 ¦ ["assistant\\nread_file\\n{\\"path\\": \\"a é\\"}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"read_file","arguments":"{\\"path\\": \\"a é\\"}","x":7}}]}] ¦ [[25],0] ¦ [[25],0] ¦ 21',
    ],
    [
      ["1.0"],
      '24 ¦ 0 ¦ [15] ¦ [14] ¦ 18 ¦ 14 ¦ 12 ¦ 21 ¦ 0 ¦ ["assistant\\nread_file\\n{\\"path\\": \\"a é\\"}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"read_file","arguments":"{\\"path\\": \\"a é\\"}","x":1.0}}]}] ¦ [[25],0] ¦ [[25],0] ¦ 21',
    ],
    [
      ["2^64"],
      '24 ¦ 0 ¦ [15] ¦ [14] ¦ 18 ¦ 14 ¦ 12 ¦ 21 ¦ 0 ¦ ["assistant\\nread_file\\n{\\"path\\": \\"a é\\"}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"read_file","arguments":"{\\"path\\": \\"a é\\"}","x":18446744073709551616}}]}] ¦ [[25],0] ¦ [[25],0] ¦ 21',
    ],
    [
      ["NaN"],
      '24 ¦ 0 ¦ [15] ¦ [14] ¦ 18 ¦ 14 ¦ 12 ¦ 21 ¦ 0 ¦ ["assistant\\nread_file\\n{\\"path\\": \\"a é\\"}"] ¦ <RangeError> ¦ [[25],0] ¦ [[25],0] ¦ 21',
    ],
    [
      ["true"],
      '24 ¦ 0 ¦ [15] ¦ [14] ¦ 18 ¦ 14 ¦ 12 ¦ 21 ¦ 0 ¦ ["assistant\\nread_file\\n{\\"path\\": \\"a é\\"}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"read_file","arguments":"{\\"path\\": \\"a é\\"}","x":true}}]}] ¦ [[25],0] ¦ [[25],0] ¦ 21',
    ],
    [
      ["false"],
      '24 ¦ 0 ¦ [15] ¦ [14] ¦ 18 ¦ 14 ¦ 12 ¦ 21 ¦ 0 ¦ ["assistant\\nread_file\\n{\\"path\\": \\"a é\\"}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"read_file","arguments":"{\\"path\\": \\"a é\\"}","x":false}}]}] ¦ [[25],0] ¦ [[25],0] ¦ 21',
    ],
    [
      ["[]"],
      '24 ¦ 0 ¦ [15] ¦ [14] ¦ 18 ¦ 14 ¦ 12 ¦ 21 ¦ 0 ¦ ["assistant\\nread_file\\n{\\"path\\": \\"a é\\"}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"read_file","arguments":"{\\"path\\": \\"a é\\"}","x":[]}}]}] ¦ [[25],0] ¦ [[25],0] ¦ 21',
    ],
    [
      ['["c1"]'],
      '24 ¦ 0 ¦ [15] ¦ [14] ¦ 18 ¦ 14 ¦ 12 ¦ 21 ¦ 0 ¦ ["assistant\\nread_file\\n{\\"path\\": \\"a é\\"}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"read_file","arguments":"{\\"path\\": \\"a é\\"}","x":["c1"]}}]}] ¦ [[25],0] ¦ [[25],0] ¦ 21',
    ],
    [
      ["{}"],
      '24 ¦ 0 ¦ [15] ¦ [14] ¦ 18 ¦ 14 ¦ 12 ¦ 21 ¦ 0 ¦ ["assistant\\nread_file\\n{\\"path\\": \\"a é\\"}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"read_file","arguments":"{\\"path\\": \\"a é\\"}","x":{}}}]}] ¦ [[25],0] ¦ [[25],0] ¦ 21',
    ],
    [
      ['{"a": 1}'],
      '24 ¦ 0 ¦ [15] ¦ [14] ¦ 18 ¦ 14 ¦ 12 ¦ 21 ¦ 0 ¦ ["assistant\\nread_file\\n{\\"path\\": \\"a é\\"}"] ¦ [{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"read_file","arguments":"{\\"path\\": \\"a é\\"}","x":{"a":1}}}]}] ¦ [[25],0] ¦ [[25],0] ¦ 21',
    ],
  ],
  writer:
    '124 ¦ 2 ¦ [11,3009,22,9,11,11,9,15] ¦ [11,3009,20,9,11,11,9,15] ¦ 3100 ¦ 3095 ¦ 47 ¦ 3103 ¦ 3000 ¦ ["system\\nS é 中文","user\\nlook é","assistant\\nthink 中\\nread_file\\nwrite_file\\n{\\"path\\": \\"b.txt\\"}\\n{}","tool\\nr0 😀","tool\\n{\\"ok\\": true}","tool\\nunknown tool","assistant\\nseen","user\\nunavailable tokenizer here"] ¦ [{"role":"system","content":"S é 中文"},{"role":"user","content":"look é"},{"role":"assistant","content":null,"reasoning_content":"think 中","tool_calls":[{"id":7,"type":"function","function":{"name":"read_file","arguments":{"path":"a.txt","n":1.0}}},{"id":"call_1","type":"function","function":{"name":"write_file","arguments":"{\\"path\\": \\"b.txt\\"}"}},{"id":"call_2","type":"function","function":{"name":"","arguments":"{}"}}]},{"role":"tool","tool_call_id":7,"content":"r0 😀"},{"role":"tool","tool_call_id":"call_1","content":"{\\"ok\\": true}"},{"role":"tool","tool_call_id":"call_2","content":"unknown tool"},{"role":"assistant","content":"seen"},{"role":"user","content":"unavailable tokenizer here"}] ¦ [[14,3013,37,12,16,16,15,15],1] ¦ [[14,3013,37,12,16,16,15,15],1] ¦ null',
  measured: [
    4,
    '124 ¦ 2 ¦ [10,3009,19,9,11,11,9,14] ¦ [11,3009,20,9,11,11,9,15] ¦ 3095 ¦ 3095 ¦ 45 ¦ 3097 ¦ 3000 ¦ ["system\\nS é 中文","user\\nlook é","assistant\\nthink 中\\nread_file\\nwrite_file\\n{\\"path\\": \\"b.txt\\"}\\n{}","tool\\nr0 😀","tool\\n{\\"ok\\": true}","tool\\nunknown tool","assistant\\nseen","user\\nunavailable tokenizer here"] ¦ [{"role":"system","content":"S é 中文"},{"role":"user","content":"look é"},{"role":"assistant","content":null,"reasoning_content":"think 中","tool_calls":[{"id":7,"type":"function","function":{"name":"read_file","arguments":{"path":"a.txt","n":1.0}}},{"id":"call_1","type":"function","function":{"name":"write_file","arguments":"{\\"path\\": \\"b.txt\\"}"}},{"id":"call_2","type":"function","function":{"name":"","arguments":"{}"}}]},{"role":"tool","tool_call_id":7,"content":"r0 😀"},{"role":"tool","tool_call_id":"call_1","content":"{\\"ok\\": true}"},{"role":"tool","tool_call_id":"call_2","content":"unknown tool"},{"role":"assistant","content":"seen"},{"role":"user","content":"unavailable tokenizer here"}] ¦ [[14,3013,37,12,16,16,15,14],1] ¦ [[14,3013,37,12,16,16,15,14],1] ¦ null',
  ],
};
