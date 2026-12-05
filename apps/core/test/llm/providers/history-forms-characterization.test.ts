// SPDX-License-Identifier: MIT
/** apps/core/test/llm/providers/history-forms-characterization.test.ts — how the providers read history messages, tool definitions, connector fields and query parameters: one `form → outcome` table per reader. */
import "../environnement-fournisseurs";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { HttpError } from "@elpis/common";

import { FauxServeur } from "../faux-serveur";
import { moteurFrais, urlLlama } from "../moteur-frais";
import type { Moteur } from "../moteur-frais";

type Dict = Record<string, unknown>;

let m: Moteur;
let s: FauxServeur;

beforeAll(async () => {
  s = await FauxServeur.demarrer();
  s.json("GET /props", {});
  m = await moteurFrais(urlLlama(s.url));
});

afterAll(async () => {
  await m.fermer();
  await s.arreter();
});

/** The value a reader gives, or the class and message of what it throws. */
function outcome(f: () => unknown): string {
  try {
    return JSON.stringify(f()) ?? "undefined";
  } catch (e) {
    if (e instanceof HttpError) return `HttpError ${e.statusCode} ${JSON.stringify(e.detail)}`;
    return `throws ${e instanceof Error ? e.message : String(e)}`;
  }
}

async function outcomeAsync(f: () => Promise<unknown>): Promise<string> {
  try {
    return JSON.stringify(await f()) ?? "undefined";
  } catch (e) {
    return `throws ${e instanceof Error ? e.message : String(e)}`;
  }
}

/** Every character outside printable ASCII written as an escape, so the tables stay readable. */
function ascii(text: string): string {
  return text.replace(/[^\x20-\x7e]/gu, (c) => `\\u{${(c.codePointAt(0) ?? 0).toString(16)}}`);
}

function table(rows: readonly (readonly [string, string])[]): string {
  return rows.map(([form, result]) => `${form} → ${ascii(result)}`).join("\n");
}

const call = (fn: unknown, id: unknown = "c1"): Dict => ({ id, type: "function", function: fn });

describe("Anthropic: history messages", () => {
  const convert = (msgs: unknown[], withTools = true): string =>
    outcome(() => m.anthropic.toAnthropicMessages(msgs, { withTools }));

  it("system and user content forms", () => {
    const forms: [string, unknown][] = [
      ["text", "hello"],
      ["blank text", "  "],
      ["null", null],
      ["number", 5],
      ["object", { a: 1 }],
      ["parts", [{ type: "text", text: "a" }, "b", 7, { type: "text", text: "" }]],
      ["text part text null", [{ type: "text", text: null }]],
      ["text part text 0", [{ type: "text", text: 0 }]],
      ["text part text 5", [{ type: "text", text: 5 }]],
      ["text part text []", [{ type: "text", text: [] }]],
      ["text part text {}", [{ type: "text", text: {} }]],
      ["text part text ['x']", [{ type: "text", text: ["x"] }]],
      ["image data url", [{ type: "image_url", image_url: { url: "data:image/jpeg;base64,QUJD" } }]],
      ["image http url", [{ type: "image_url", image_url: { url: "http://h/i.png" } }]],
      ["image url null", [{ type: "image_url", image_url: { url: null } }]],
      ["image url 5", [{ type: "image_url", image_url: { url: 5 } }]],
      ["image_url {}", [{ type: "image_url", image_url: {} }]],
      ["image_url null", [{ type: "image_url", image_url: null }]],
      ["image_url text", [{ type: "image_url", image_url: "http://h/i.png" }]],
      ["image_url absent", [{ type: "image_url" }]],
    ];
    const rows = forms.flatMap(([form, content]): [string, string][] => [
      [`system ${form}`, convert([{ role: "system", content }])],
      [`user ${form}`, convert([{ role: "user", content }])],
    ]);
    expect(table(rows)).toMatchInlineSnapshot(`
      "system text → ["hello",[]]
      user text → ["",[{"role":"user","content":[{"type":"text","text":"hello"}]}]]
      system blank text → ["",[]]
      user blank text → ["",[]]
      system null → ["",[]]
      user null → ["",[]]
      system number → ["",[]]
      user number → ["",[]]
      system object → ["",[]]
      user object → ["",[]]
      system parts → ["a\\n\\nb",[]]
      user parts → ["",[{"role":"user","content":[{"type":"text","text":"a"},{"type":"text","text":"b"}]}]]
      system text part text null → ["",[]]
      user text part text null → ["",[]]
      system text part text 0 → ["",[]]
      user text part text 0 → ["",[]]
      system text part text 5 → ["",[]]
      user text part text 5 → ["",[]]
      system text part text [] → ["",[]]
      user text part text [] → ["",[]]
      system text part text {} → ["",[]]
      user text part text {} → ["",[]]
      system text part text ['x'] → ["",[]]
      user text part text ['x'] → ["",[]]
      system image data url → ["",[]]
      user image data url → ["",[{"role":"user","content":[{"type":"image","source":{"type":"base64","media_type":"image/jpeg","data":"QUJD"}}]}]]
      system image http url → ["",[]]
      user image http url → ["",[{"role":"user","content":[{"type":"image","source":{"type":"url","url":"http://h/i.png"}}]}]]
      system image url null → ["",[]]
      user image url null → ["",[]]
      system image url 5 → ["",[]]
      user image url 5 → ["",[]]
      system image_url {} → ["",[]]
      user image_url {} → ["",[]]
      system image_url null → ["",[]]
      user image_url null → ["",[]]
      system image_url text → ["",[]]
      user image_url text → ["",[]]
      system image_url absent → ["",[]]
      user image_url absent → ["",[]]"
    `);
  });

  it("messages that are no object, roles that are not known", () => {
    const rows: [string, string][] = [
      ["text item", convert(["hello"])],
      ["number item", convert([5])],
      ["null item", convert([null])],
      ["list item", convert([["a"]])],
      ["no role", convert([{ content: "x" }])],
      ["role developer", convert([{ role: "developer", content: "x" }])],
      ["role 5", convert([{ role: 5, content: "x" }])],
      ["no messages", outcome(() => m.anthropic.toAnthropicMessages(null))],
    ];
    expect(table(rows)).toMatchInlineSnapshot(`
      "text item → ["",[]]
      number item → ["",[]]
      null item → ["",[]]
      list item → ["",[]]
      no role → ["",[{"role":"user","content":[{"type":"text","text":"x"}]}]]
      role developer → ["",[{"role":"user","content":[{"type":"text","text":"x"}]}]]
      role 5 → ["",[{"role":"user","content":[{"type":"text","text":"x"}]}]]
      no messages → ["",[]]"
    `);
  });

  it("tool results with tools: id and content forms", () => {
    const ids: [string, Dict][] = [
      ["tool_call_id text", { tool_call_id: "t1" }],
      ["tool_call_id integer", { tool_call_id: 7 }],
      ["tool_call_id 0, id x", { tool_call_id: 0, id: "x" }],
      ["tool_call_id empty, id x", { tool_call_id: "", id: "x" }],
      ["tool_call_id null, id x", { tool_call_id: null, id: "x" }],
      ["only id", { id: "x" }],
      ["only id 0", { id: 0 }],
      ["no id", {}],
      ["tool_call_id 1.5", { tool_call_id: 1.5 }],
      ["tool_call_id true", { tool_call_id: true }],
      ["tool_call_id ['a']", { tool_call_id: ["a"] }],
      ["tool_call_id {a:1}", { tool_call_id: { a: 1 } }],
    ];
    const contents: [string, unknown][] = [
      ["text", "ok"],
      ["object", { a: 1 }],
      ["null", null],
      ["absent", undefined],
    ];
    const rows: [string, string][] = [
      ...ids.map(([form, fields]): [string, string] => [
        form,
        convert([{ role: "tool", content: "ok", ...fields }]),
      ]),
      ...contents.map(([form, content]): [string, string] => [
        `content ${form}`,
        convert([{ role: "tool", tool_call_id: "t1", content }]),
      ]),
    ];
    expect(table(rows)).toMatchInlineSnapshot(`
      "tool_call_id text → ["",[{"role":"user","content":[{"type":"tool_result","tool_use_id":"t1","content":"ok"}]}]]
      tool_call_id integer → ["",[{"role":"user","content":[{"type":"tool_result","tool_use_id":7,"content":"ok"}]}]]
      tool_call_id 0, id x → ["",[{"role":"user","content":[{"type":"tool_result","tool_use_id":"x","content":"ok"}]}]]
      tool_call_id empty, id x → ["",[{"role":"user","content":[{"type":"tool_result","tool_use_id":"x","content":"ok"}]}]]
      tool_call_id null, id x → ["",[{"role":"user","content":[{"type":"tool_result","tool_use_id":"x","content":"ok"}]}]]
      only id → ["",[{"role":"user","content":[{"type":"tool_result","tool_use_id":"x","content":"ok"}]}]]
      only id 0 → ["",[{"role":"user","content":[{"type":"tool_result","tool_use_id":"","content":"ok"}]}]]
      no id → ["",[{"role":"user","content":[{"type":"tool_result","tool_use_id":"","content":"ok"}]}]]
      tool_call_id 1.5 → ["",[{"role":"user","content":[{"type":"tool_result","tool_use_id":"","content":"ok"}]}]]
      tool_call_id true → ["",[{"role":"user","content":[{"type":"tool_result","tool_use_id":"","content":"ok"}]}]]
      tool_call_id ['a'] → ["",[{"role":"user","content":[{"type":"tool_result","tool_use_id":"","content":"ok"}]}]]
      tool_call_id {a:1} → ["",[{"role":"user","content":[{"type":"tool_result","tool_use_id":"","content":"ok"}]}]]
      content text → ["",[{"role":"user","content":[{"type":"tool_result","tool_use_id":"t1","content":"ok"}]}]]
      content object → ["",[{"role":"user","content":[{"type":"tool_result","tool_use_id":"t1","content":"{\\"a\\":1}"}]}]]
      content null → ["",[{"role":"user","content":[{"type":"tool_result","tool_use_id":"t1","content":"null"}]}]]
      content absent → ["",[{"role":"user","content":[{"type":"tool_result","tool_use_id":"t1","content":"null"}]}]]"
    `);
  });

  it("tool results without tools: name and content forms", () => {
    const forms: [string, Dict][] = [
      ["name text", { name: "read", content: "ok" }],
      ["name empty", { name: "", content: "ok" }],
      ["name null", { name: null, content: "ok" }],
      ["name 5", { name: 5, content: "ok" }],
      ["name ['a']", { name: ["a"], content: "ok" }],
      ["no name", { content: "ok" }],
      ["content blank", { name: "n", content: "  " }],
      ["content object", { name: "n", content: { a: 1 } }],
      ["content null", { name: "n", content: null }],
      ["content absent", { name: "n" }],
      ["content list", { name: "n", content: [1] }],
    ];
    const rows = forms.map(([form, fields]): [string, string] => [
      form,
      convert([{ role: "tool", ...fields }], false),
    ]);
    expect(table(rows)).toMatchInlineSnapshot(`
      "name text → ["",[{"role":"user","content":[{"type":"text","text":"[r\\u{e9}sultat d'outil read]\\nok"}]}]]
      name empty → ["",[{"role":"user","content":[{"type":"text","text":"[r\\u{e9}sultat d'outil ]\\nok"}]}]]
      name null → ["",[{"role":"user","content":[{"type":"text","text":"[r\\u{e9}sultat d'outil ]\\nok"}]}]]
      name 5 → ["",[{"role":"user","content":[{"type":"text","text":"[r\\u{e9}sultat d'outil ]\\nok"}]}]]
      name ['a'] → ["",[{"role":"user","content":[{"type":"text","text":"[r\\u{e9}sultat d'outil ]\\nok"}]}]]
      no name → ["",[{"role":"user","content":[{"type":"text","text":"[r\\u{e9}sultat d'outil ]\\nok"}]}]]
      content blank → ["",[]]
      content object → ["",[{"role":"user","content":[{"type":"text","text":"[r\\u{e9}sultat d'outil n]\\n{\\"a\\":1}"}]}]]
      content null → ["",[{"role":"user","content":[{"type":"text","text":"[r\\u{e9}sultat d'outil n]\\nnull"}]}]]
      content absent → ["",[{"role":"user","content":[{"type":"text","text":"[r\\u{e9}sultat d'outil n]\\nnull"}]}]]
      content list → ["",[{"role":"user","content":[{"type":"text","text":"[r\\u{e9}sultat d'outil n]\\n[1]"}]}]]"
    `);
  });

  it("assistant tool calls: list, call, function, name, id and argument forms", () => {
    const fn = { name: "read", arguments: '{"a":1}' };
    const forms: [string, unknown][] = [
      ["one call", [call(fn)]],
      ["arguments blank", [call({ name: "read", arguments: "  " })]],
      ["arguments not JSON", [call({ name: "read", arguments: "{a" })]],
      ["arguments JSON list", [call({ name: "read", arguments: "[1]" })]],
      ["arguments object", [call({ name: "read", arguments: { a: 1 } })]],
      ["arguments list", [call({ name: "read", arguments: [1] })]],
      ["arguments 5", [call({ name: "read", arguments: 5 })]],
      ["arguments null", [call({ name: "read", arguments: null })]],
      ["arguments absent", [call({ name: "read" })]],
      ["name empty", [call({ name: "", arguments: "{}" })]],
      ["name null", [call({ name: null, arguments: "{}" })]],
      ["name 5", [call({ name: 5, arguments: "{}" })]],
      ["function null", [call(null)]],
      ["function {}", [call({})]],
      ["function text", [call("read")]],
      ["function list", [call(["read"])]],
      ["id integer", [call(fn, 3)]],
      ["id 0", [call(fn, 0)]],
      ["id empty", [call(fn, "")]],
      ["id null", [call(fn, null)]],
      ["id 1.5", [call(fn, 1.5)]],
      ["call text", ["read"]],
      ["call null", [null]],
      ["tool_calls []", []],
      ["tool_calls null", null],
      ["tool_calls text", "read"],
      ["tool_calls object", { a: 1 }],
      ["tool_calls 5", 5],
      ["tool_calls true", true],
    ];
    const rows = forms.flatMap(([form, tool_calls]): [string, string][] => [
      [`${form}, tools`, convert([{ role: "assistant", content: "x", tool_calls }])],
      [`${form}, no tools`, convert([{ role: "assistant", content: "x", tool_calls }], false)],
    ]);
    expect(table(rows)).toMatchInlineSnapshot(`
      "one call, tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"tool_use","id":"c1","name":"read","input":{"a":1}}]}]]
      one call, no tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"text","text":"[appel d'outil read] {\\"a\\":1}"}]}]]
      arguments blank, tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"tool_use","id":"c1","name":"read","input":{}}]}]]
      arguments blank, no tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"text","text":"[appel d'outil read] {}"}]}]]
      arguments not JSON, tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"tool_use","id":"c1","name":"read","input":{"_raw":"{a"}}]}]]
      arguments not JSON, no tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"text","text":"[appel d'outil read] {\\"_raw\\":\\"{a\\"}"}]}]]
      arguments JSON list, tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"tool_use","id":"c1","name":"read","input":{}}]}]]
      arguments JSON list, no tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"text","text":"[appel d'outil read] [1]"}]}]]
      arguments object, tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"tool_use","id":"c1","name":"read","input":{"a":1}}]}]]
      arguments object, no tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"text","text":"[appel d'outil read] {\\"a\\":1}"}]}]]
      arguments list, tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"tool_use","id":"c1","name":"read","input":{}}]}]]
      arguments list, no tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"text","text":"[appel d'outil read] [1]"}]}]]
      arguments 5, tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"tool_use","id":"c1","name":"read","input":{}}]}]]
      arguments 5, no tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"text","text":"[appel d'outil read] 5"}]}]]
      arguments null, tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"tool_use","id":"c1","name":"read","input":{}}]}]]
      arguments null, no tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"text","text":"[appel d'outil read] null"}]}]]
      arguments absent, tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"tool_use","id":"c1","name":"read","input":{}}]}]]
      arguments absent, no tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"text","text":"[appel d'outil read] null"}]}]]
      name empty, tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"tool_use","id":"c1","name":"","input":{}}]}]]
      name empty, no tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"text","text":"[appel d'outil ] {}"}]}]]
      name null, tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"tool_use","id":"c1","name":"","input":{}}]}]]
      name null, no tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"text","text":"[appel d'outil ] {}"}]}]]
      name 5, tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"tool_use","id":"c1","name":"","input":{}}]}]]
      name 5, no tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"text","text":"[appel d'outil ] {}"}]}]]
      function null, tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"tool_use","id":"c1","name":"","input":{}}]}]]
      function null, no tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"text","text":"[appel d'outil ] null"}]}]]
      function {}, tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"tool_use","id":"c1","name":"","input":{}}]}]]
      function {}, no tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"text","text":"[appel d'outil ] null"}]}]]
      function text, tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"tool_use","id":"c1","name":"","input":{}}]}]]
      function text, no tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"text","text":"[appel d'outil ] null"}]}]]
      function list, tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"tool_use","id":"c1","name":"","input":{}}]}]]
      function list, no tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"text","text":"[appel d'outil ] null"}]}]]
      id integer, tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"tool_use","id":3,"name":"read","input":{"a":1}}]}]]
      id integer, no tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"text","text":"[appel d'outil read] {\\"a\\":1}"}]}]]
      id 0, tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"tool_use","id":"","name":"read","input":{"a":1}}]}]]
      id 0, no tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"text","text":"[appel d'outil read] {\\"a\\":1}"}]}]]
      id empty, tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"tool_use","id":"","name":"read","input":{"a":1}}]}]]
      id empty, no tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"text","text":"[appel d'outil read] {\\"a\\":1}"}]}]]
      id null, tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"tool_use","id":"","name":"read","input":{"a":1}}]}]]
      id null, no tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"text","text":"[appel d'outil read] {\\"a\\":1}"}]}]]
      id 1.5, tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"tool_use","id":"","name":"read","input":{"a":1}}]}]]
      id 1.5, no tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"},{"type":"text","text":"[appel d'outil read] {\\"a\\":1}"}]}]]
      call text, tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"}]}]]
      call text, no tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"}]}]]
      call null, tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"}]}]]
      call null, no tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"}]}]]
      tool_calls [], tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"}]}]]
      tool_calls [], no tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"}]}]]
      tool_calls null, tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"}]}]]
      tool_calls null, no tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"}]}]]
      tool_calls text, tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"}]}]]
      tool_calls text, no tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"}]}]]
      tool_calls object, tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"}]}]]
      tool_calls object, no tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"}]}]]
      tool_calls 5, tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"}]}]]
      tool_calls 5, no tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"}]}]]
      tool_calls true, tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"}]}]]
      tool_calls true, no tools → ["",[{"role":"assistant","content":[{"type":"text","text":"x"}]}]]"
    `);
  });

  it("assistant thinking blocks given back with tool calls", () => {
    const thinking = [{ type: "thinking", thinking: "t", signature: "s" }, "x", 5, null];
    const rows: [string, string][] = [
      [
        "thinking, calls",
        convert([
          {
            role: "assistant",
            _anthropic_thinking: thinking,
            tool_calls: [call({ name: "f", arguments: "{}" })],
          },
        ]),
      ],
      ["thinking, no calls", convert([{ role: "assistant", content: "a", _anthropic_thinking: thinking }])],
      [
        "thinking, calls [], tools",
        convert([{ role: "assistant", content: "a", _anthropic_thinking: thinking, tool_calls: [] }]),
      ],
      [
        "thinking, calls, no tools",
        convert(
          [
            {
              role: "assistant",
              _anthropic_thinking: thinking,
              tool_calls: [call({ name: "f", arguments: "{}" })],
            },
          ],
          false,
        ),
      ],
      [
        "thinking not a list",
        convert([
          {
            role: "assistant",
            _anthropic_thinking: { type: "thinking" },
            tool_calls: [call({ name: "f", arguments: "{}" })],
          },
        ]),
      ],
    ];
    expect(table(rows)).toMatchInlineSnapshot(`
      "thinking, calls → ["",[{"role":"assistant","content":[{"type":"thinking","thinking":"t","signature":"s"},{"type":"tool_use","id":"c1","name":"f","input":{}}]}]]
      thinking, no calls → ["",[{"role":"assistant","content":[{"type":"text","text":"a"}]}]]
      thinking, calls [], tools → ["",[{"role":"assistant","content":[{"type":"text","text":"a"}]}]]
      thinking, calls, no tools → ["",[{"role":"assistant","content":[{"type":"text","text":"[appel d'outil f] {}"}]}]]
      thinking not a list → ["",[{"role":"assistant","content":[{"type":"tool_use","id":"c1","name":"f","input":{}}]}]]"
    `);
  });
});

describe("Anthropic: tool definitions, request body and cache points", () => {
  it("tool definition forms", () => {
    const forms: [string, unknown][] = [
      [
        "function",
        {
          type: "function",
          function: { name: "f", description: "d", parameters: { type: "object", properties: { a: {} } } },
        },
      ],
      ["no description, parameters {}", { function: { name: "f", parameters: {} } }],
      ["description null, parameters null", { function: { name: "f", description: null, parameters: null } }],
      ["description 5, parameters text", { function: { name: "f", description: 5, parameters: "x" } }],
      ["parameters list", { function: { name: "f", parameters: [1] } }],
      ["name empty", { function: { name: "" } }],
      ["name 5", { function: { name: 5 } }],
      ["name null", { function: { name: null } }],
      ["bare tool", { name: "g", description: "d" }],
      ["function {}", { function: {}, name: "g" }],
      ["function null", { function: null, name: "g" }],
      ["function text", { function: "f", name: "g" }],
      ["tool text", "f"],
      ["tool null", null],
    ];
    const rows = forms.map(([form, tool]): [string, string] => [
      form,
      outcome(() => m.anthropic.toAnthropicTools([tool])),
    ]);
    expect(table(rows)).toMatchInlineSnapshot(`
      "function → [{"name":"f","description":"d","input_schema":{"type":"object","properties":{"a":{}}}}]
      no description, parameters {} → [{"name":"f","description":"","input_schema":{"type":"object","properties":{}}}]
      description null, parameters null → [{"name":"f","description":"","input_schema":{"type":"object","properties":{}}}]
      description 5, parameters text → [{"name":"f","description":"","input_schema":{"type":"object","properties":{}}}]
      parameters list → [{"name":"f","description":"","input_schema":{"type":"object","properties":{}}}]
      name empty → []
      name 5 → []
      name null → []
      bare tool → [{"name":"g","description":"d","input_schema":{"type":"object","properties":{}}}]
      function {} → []
      function null → [{"name":"g","description":"","input_schema":{"type":"object","properties":{}}}]
      function text → [{"name":"g","description":"","input_schema":{"type":"object","properties":{}}}]
      tool text → []
      tool null → []"
    `);
  });

  it("cache points with and without messages, max_tokens and effort forms", () => {
    const target = { baseUrl: "", apiKey: "k", model: "claude-opus-4-7" };
    const body = (messages: unknown[], samplingOverride: unknown): string =>
      outcome(() =>
        m.anthropic.buildBody(target, messages, { samplingOverride, cache: true, thinkingMode: false }),
      );
    const rows: [string, string][] = [
      ["system only", body([{ role: "system", content: "s" }], null)],
      ["one user", body([{ role: "user", content: "u" }], null)],
      ["max_tokens 100", body([{ role: "user", content: "u" }], { max_tokens: 100 })],
      ["max_tokens true", body([{ role: "user", content: "u" }], { max_tokens: true })],
      ["max_tokens '100'", body([{ role: "user", content: "u" }], { max_tokens: "100" })],
      ["max_completion_tokens 2.9", body([{ role: "user", content: "u" }], { max_completion_tokens: 2.9 })],
      ["effort high", body([{ role: "user", content: "u" }], { reasoning_effort: "high" })],
      ["effort 5", body([{ role: "user", content: "u" }], { reasoning_effort: 5 })],
      ["override text", body([{ role: "user", content: "u" }], "x")],
    ];
    expect(table(rows)).toMatchInlineSnapshot(`
      "system only → {"model":"claude-opus-4-7","messages":[],"max_tokens":8192,"stream":true,"system":[{"type":"text","text":"s","cache_control":{"type":"ephemeral"}}]}
      one user → {"model":"claude-opus-4-7","messages":[{"role":"user","content":[{"type":"text","text":"u","cache_control":{"type":"ephemeral"}}]}],"max_tokens":8192,"stream":true}
      max_tokens 100 → {"model":"claude-opus-4-7","messages":[{"role":"user","content":[{"type":"text","text":"u","cache_control":{"type":"ephemeral"}}]}],"max_tokens":100,"stream":true}
      max_tokens true → {"model":"claude-opus-4-7","messages":[{"role":"user","content":[{"type":"text","text":"u","cache_control":{"type":"ephemeral"}}]}],"max_tokens":1,"stream":true}
      max_tokens '100' → {"model":"claude-opus-4-7","messages":[{"role":"user","content":[{"type":"text","text":"u","cache_control":{"type":"ephemeral"}}]}],"max_tokens":8192,"stream":true}
      max_completion_tokens 2.9 → {"model":"claude-opus-4-7","messages":[{"role":"user","content":[{"type":"text","text":"u","cache_control":{"type":"ephemeral"}}]}],"max_tokens":2,"stream":true}
      effort high → {"model":"claude-opus-4-7","messages":[{"role":"user","content":[{"type":"text","text":"u","cache_control":{"type":"ephemeral"}}]}],"max_tokens":8192,"stream":true,"output_config":{"effort":"high"}}
      effort 5 → {"model":"claude-opus-4-7","messages":[{"role":"user","content":[{"type":"text","text":"u","cache_control":{"type":"ephemeral"}}]}],"max_tokens":8192,"stream":true}
      override text → {"model":"claude-opus-4-7","messages":[{"role":"user","content":[{"type":"text","text":"u","cache_control":{"type":"ephemeral"}}]}],"max_tokens":8192,"stream":true}"
    `);
  });
});

describe("llama.cpp: history text and continuation", () => {
  it("trailing assistants merged: content forms", () => {
    const forms: [string, unknown][] = [
      ["text", " a "],
      ["parts", ["s", { text: "b" }, { type: "text", text: 5 }, { type: "image_url" }]],
      ["null", null],
      ["absent", undefined],
      ["number", 5],
      ["object", { a: 1 }],
      ["true", true],
    ];
    const rows = forms.map(([form, content]): [string, string] => [
      form,
      outcome(() =>
        m.llamacpp.coalesceTrailingAssistants([
          { role: "user", content: "u" },
          { role: "assistant", content: "first" },
          content === undefined ? { role: "assistant" } : { role: "assistant", content },
        ]),
      ),
    ]);
    expect(table(rows)).toMatchInlineSnapshot(`
      "text → [{"role":"user","content":"u"},{"role":"assistant","content":"first\\n\\na"}]
      parts → [{"role":"user","content":"u"},{"role":"assistant","content":"first\\n\\nb"}]
      null → [{"role":"user","content":"u"},{"role":"assistant","content":"first"}]
      absent → [{"role":"user","content":"u"},{"role":"assistant","content":"first"}]
      number → [{"role":"user","content":"u"},{"role":"assistant","content":"first"}]
      object → [{"role":"user","content":"u"},{"role":"assistant","content":"first"}]
      true → [{"role":"user","content":"u"},{"role":"assistant","content":"first"}]"
    `);
  });

  it("last assistant with reasoning: continuation flags by reasoning and content forms", async () => {
    const reasonings: [string, unknown][] = [
      ["r", "r"],
      ["empty", ""],
      ["null", null],
      ["5", 5],
      ["['x']", ["x"]],
      ["{}", {}],
    ];
    const contents: [string, unknown][] = [
      ["''", ""],
      ["' '", " "],
      ["'x'", "x"],
      ["null", null],
      ["[]", []],
      ["[1]", [1]],
      ["{}", {}],
      ["0", 0],
      ["5", 5],
    ];
    const rows: [string, string][] = [];
    for (const [rForm, reasoning_content] of reasonings)
      for (const [cForm, content] of contents) {
        const result = await outcomeAsync(async () => {
          const p = await m.llamacpp.buildLlamaPayload(
            [
              { role: "user", content: "x" },
              { role: "assistant", content, reasoning_content },
            ],
            {
              targetModel: "m",
              userId: "u",
              samplingParams: {},
              chatId: null,
              thinkingMode: false,
              llamaNative: true,
              localLlamacpp: false,
            },
          );
          return [p["continue_final_message"] ?? null, p["add_generation_prompt"] ?? null];
        });
        rows.push([`reasoning ${rForm}, content ${cForm}`, result]);
      }
    expect(table(rows)).toMatchInlineSnapshot(`
      "reasoning r, content '' → [true,false]
      reasoning r, content ' ' → [true,false]
      reasoning r, content 'x' → [null,null]
      reasoning r, content null → [true,false]
      reasoning r, content [] → [true,false]
      reasoning r, content [1] → throws the last assistant message holds no text to continue
      reasoning r, content {} → throws the last assistant message holds no text to continue
      reasoning r, content 0 → throws the last assistant message holds no text to continue
      reasoning r, content 5 → throws the last assistant message holds no text to continue
      reasoning empty, content '' → [null,null]
      reasoning empty, content ' ' → [null,null]
      reasoning empty, content 'x' → [null,null]
      reasoning empty, content null → [null,null]
      reasoning empty, content [] → [null,null]
      reasoning empty, content [1] → [null,null]
      reasoning empty, content {} → [null,null]
      reasoning empty, content 0 → [null,null]
      reasoning empty, content 5 → [null,null]
      reasoning null, content '' → [null,null]
      reasoning null, content ' ' → [null,null]
      reasoning null, content 'x' → [null,null]
      reasoning null, content null → [null,null]
      reasoning null, content [] → [null,null]
      reasoning null, content [1] → [null,null]
      reasoning null, content {} → [null,null]
      reasoning null, content 0 → [null,null]
      reasoning null, content 5 → [null,null]
      reasoning 5, content '' → [null,null]
      reasoning 5, content ' ' → [null,null]
      reasoning 5, content 'x' → [null,null]
      reasoning 5, content null → [null,null]
      reasoning 5, content [] → [null,null]
      reasoning 5, content [1] → [null,null]
      reasoning 5, content {} → [null,null]
      reasoning 5, content 0 → [null,null]
      reasoning 5, content 5 → [null,null]
      reasoning ['x'], content '' → [null,null]
      reasoning ['x'], content ' ' → [null,null]
      reasoning ['x'], content 'x' → [null,null]
      reasoning ['x'], content null → [null,null]
      reasoning ['x'], content [] → [null,null]
      reasoning ['x'], content [1] → [null,null]
      reasoning ['x'], content {} → [null,null]
      reasoning ['x'], content 0 → [null,null]
      reasoning ['x'], content 5 → [null,null]
      reasoning {}, content '' → [null,null]
      reasoning {}, content ' ' → [null,null]
      reasoning {}, content 'x' → [null,null]
      reasoning {}, content null → [null,null]
      reasoning {}, content [] → [null,null]
      reasoning {}, content [1] → [null,null]
      reasoning {}, content {} → [null,null]
      reasoning {}, content 0 → [null,null]
      reasoning {}, content 5 → [null,null]"
    `);
  });
});

describe("OpenAI-compatible: model names", () => {
  it("reasoning model forms and the payload model that decides", () => {
    const names: [string, unknown][] = [
      ["o3", "o3"],
      [" o3 ", " o3 "],
      ["\\ufeffo3", "\u{feff}o3"],
      ["o3 with U+0085", "o3\u0085"],
      ["empty", ""],
      ["null", null],
      ["5", 5],
      ["['o3']", ["o3"]],
    ];
    const rows: [string, string][] = names.map(([form, model]) => [
      `reasoning ${form}`,
      outcome(() => m.openai.isOpenaiReasoningModel(model)),
    ]);
    for (const [form, model] of [
      ["o3", "o3"],
      ["empty", ""],
      ["null", null],
      ["5", 5],
      ["absent", undefined],
    ] as const) {
      const payload: Dict = { max_tokens: 9 };
      if (model !== undefined) payload["model"] = model;
      rows.push([
        `payload model ${form}, target o1`,
        outcome(() => m.openai.sanitizePayload(payload, { providerType: "openai", model: "o1" })),
      ]);
    }
    expect(table(rows)).toMatchInlineSnapshot(`
      "reasoning o3 → true
      reasoning  o3  → true
      reasoning \\ufeffo3 → true
      reasoning o3 with U+0085 → false
      reasoning empty → false
      reasoning null → false
      reasoning 5 → false
      reasoning ['o3'] → false
      payload model o3, target o1 → {"model":"o3","max_completion_tokens":9}
      payload model empty, target o1 → {"model":"","max_completion_tokens":9}
      payload model null, target o1 → {"model":null,"max_completion_tokens":9}
      payload model 5, target o1 → {"model":5,"max_completion_tokens":9}
      payload model absent, target o1 → {"max_completion_tokens":9}"
    `);
  });
});

describe("connector fields of the console and of accounts", () => {
  it("capacity limits: forms of each value", async () => {
    const { champsDeLimites } = await import("../../../src/llm/connecteurs");
    const forms: [string, number | string | null][] = [
      ["12", 12],
      ["0", 0],
      ["-1", -1],
      ["65", 65],
      ["null", null],
      ["''", ""],
      ["'  '", "  "],
      ["'12'", "12"],
      ["' 12 '", " 12 "],
      ["'+12'", "+12"],
      ["'-0'", "-0"],
      ["'1_0'", "1_0"],
      ["'\u{ff11}\u{ff12}' (fullwidth)", "\u{ff11}\u{ff12}"],
      ["'12.0'", "12.0"],
      ["'1e1'", "1e1"],
      ["'0x10'", "0x10"],
      ["'12' with U+00A0 around", "\u{a0}12\u{a0}"],
      ["'12' with U+FEFF before", "\u{feff}12"],
      ["'99999999999999999999'", "99999999999999999999"],
      ["12.0 (number)", 12.0],
    ];
    const rows = forms.map(([form, value]): [string, string] => [
      `max_models ${form}`,
      outcome(() => champsDeLimites({ max_models: value })),
    ]);
    rows.push(["absent", outcome(() => champsDeLimites({}))]);
    expect(table(rows)).toMatchInlineSnapshot(`
      "max_models 12 → {"max_models":12}
      max_models 0 → {"max_models":null}
      max_models -1 → throws max_models hors bornes (0-64)
      max_models 65 → throws max_models hors bornes (0-64)
      max_models null → {"max_models":null}
      max_models '' → {"max_models":null}
      max_models '  ' → throws max_models doit \\u{ea}tre un entier
      max_models '12' → {"max_models":12}
      max_models ' 12 ' → {"max_models":12}
      max_models '+12' → {"max_models":12}
      max_models '-0' → {"max_models":null}
      max_models '1_0' → throws max_models doit \\u{ea}tre un entier
      max_models '１２' (fullwidth) → throws max_models doit \\u{ea}tre un entier
      max_models '12.0' → throws max_models doit \\u{ea}tre un entier
      max_models '1e1' → throws max_models doit \\u{ea}tre un entier
      max_models '0x10' → throws max_models doit \\u{ea}tre un entier
      max_models '12' with U+00A0 around → {"max_models":12}
      max_models '12' with U+FEFF before → throws max_models doit \\u{ea}tre un entier
      max_models '99999999999999999999' → throws max_models hors bornes (0-64)
      max_models 12.0 (number) → {"max_models":12}
      absent → {}"
    `);
  });

  it("creation fields: provider type and text forms", async () => {
    const { champsDeCreation, nettoyer } = await import("../../../src/llm/connecteurs");
    const rows: [string, string][] = [
      ["unknown type", outcome(() => champsDeCreation({ provider_type: "x" }, true, () => []))],
      [
        "type with blanks",
        outcome(() => champsDeCreation({ provider_type: " openai " }, false, () => ["openai"])),
      ],
      [
        "admin generic, texts and limits",
        outcome(() =>
          champsDeCreation(
            {
              provider_type: "generic",
              base_url: " http://h/v1 ",
              label: null,
              default_model: "m",
              models_json: "",
              max_concurrency: "4",
            },
            true,
            () => [],
          ),
        ),
      ],
      ["clean text", outcome(() => nettoyer("  a b  "))],
      ["clean null", outcome(() => nettoyer(null))],
      ["clean cut", outcome(() => nettoyer("abcdef", 3))],
    ];
    expect(table(rows)).toMatchInlineSnapshot(`
      "unknown type → throws provider_type invalide (anthropic, openai, mistral, groq, openrouter, deepseek, moonshot, opencode, llamacpp, vllm, sglang, generic)
      type with blanks → {"provider_type":"openai","wire":"openai","base_url":"https://api.openai.com/v1","label":"OpenAI (GPT)","default_model":"","models_json":""}
      admin generic, texts and limits → {"provider_type":"generic","wire":"openai","base_url":"http://h/v1","label":"OpenAI-compatible (custom)","default_model":"m","models_json":"","max_concurrency":4}
      clean text → "a b"
      clean null → ""
      clean cut → "abc""
    `);
  });
});

describe("query parameters and session ids", () => {
  it("query values quoted as a form", () => {
    const values = ["a!b'c(d)e*f~g", "x y+z", "\u{e9}/?&=#", "", "lone \ud83d"];
    const rows = values.map((v): [string, string] => [
      JSON.stringify(v),
      outcome(() => m.client.avecParametres("http://h:1/p", { model: v, from: 3 })),
    ]);
    expect(table(rows)).toMatchInlineSnapshot(`
      ""a!b'c(d)e*f~g" → "http://h:1/p?model=a!b'c(d)e*f~g&from=3"
      "x y+z" → "http://h:1/p?model=x+y%2Bz&from=3"
      "é/?&=#" → "http://h:1/p?model=%C3%A9%2F%3F%26%3D%23&from=3"
      "" → "http://h:1/p?model=&from=3"
      "lone \\ud83d" → throws URI malformed"
    `);
  });

  it("alive signals keyed by model", () => {
    m.flux.ALIVE_SIGNAL.clear();
    m.flux.noteAliveSignal("m1");
    const rows: [string, string][] = [
      ["m1 noted", outcome(() => m.flux.hasAliveSignal("m1"))],
      ["m2 not noted", outcome(() => m.flux.hasAliveSignal("m2"))],
      ["empty not noted", outcome(() => m.flux.hasAliveSignal(""))],
      ["keys", outcome(() => [...m.flux.ALIVE_SIGNAL.keys()])],
    ];
    expect(table(rows)).toMatchInlineSnapshot(`
      "m1 noted → true
      m2 not noted → false
      empty not noted → false
      keys → ["m1"]"
    `);
  });
});
