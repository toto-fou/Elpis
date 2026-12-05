// SPDX-License-Identifier: MIT
/** apps/toolhost/test/tool-arguments-characterization.test.ts — how the tool host reads the arguments a model gives to its tools, sent over its streamable HTTP transport: per argument kind, form → value handed to the tool, or the error types of the refusal, and the exact correction texts. */
import type { AddressInfo } from "node:net";

import { isDeepStrictEqual } from "node:util";

import type { Dict } from "@elpis/common";
import { ResultatBrut, ServeurOutils, ServiceMcpHttp } from "@elpis/mcp-tools";
import type { ContexteAppel, ToolDefinition } from "@elpis/mcp-tools";
import Fastify from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { familleBrowser } from "../src/mcp/browser";
import { familleDesktop } from "../src/mcp/desktop";
import { outilsFs } from "../src/mcp/fs/famille";
import { outilsGit } from "../src/mcp/git/famille";
import { familleOffice } from "../src/mcp/office/famille";
import { familleShell } from "../src/mcp/shell/outil";
import { familleSkillRun } from "../src/mcp/skill-run/outil";
import { ClientRappel } from "../src/rappel";
import { configTest, journalMuet } from "./aides";

/** JSON text of a value as the next hop would receive it: a float written with a point keeps it (`5.0`), a long integer is shown as the text `<digits>n`. */
function jsonText(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) =>
    typeof x === "bigint" ? `${x}n` : typeof x === "number" && !Number.isFinite(x) ? String(x) : x,
  );
}

/** Copy with ordinary prototypes (the host builds its validated objects without one). */
function plain(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(plain);
  if (v !== null && typeof v === "object")
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  return v;
}

const refused = (...types: string[]): { refused: string[] } => ({ refused: types });

/** A form only Python's coercion read: the signature path hands `value` to the tool, a tool read by its own schema refuses it (`expected`). */
const retired = (value: unknown, expected: string): { retired: unknown; expected: string } => ({
  retired: value,
  expected,
});

/** What the typed path expects where the signature path names a Pydantic error type. */
const EXPECTED: Readonly<Record<string, string>> = {
  int_parsing: "an integer",
  int_type: "an integer",
  int_from_float: "an integer",
  bool_parsing: "true or false",
  bool_type: "true or false",
  string_type: "text",
  list_type: "a list",
  dict_type: "an object",
  float_parsing: "a number",
  float_type: "a number",
};

interface Received {
  readonly values: Dict;
  readonly raw: Dict;
}

let received: Received | null = null;
const rappel = new ClientRappel({ appUrl: "", jeton: "", journal: journalMuet });
const tc = configTest();
const FAMILIES: readonly (readonly [string, readonly ToolDefinition[]])[] = [
  ["fs", outilsFs()],
  ["shell", familleShell({}).outils],
  ["git", outilsGit(null)],
  ["office", familleOffice({ tc, rappel, journal: journalMuet }).outils],
  ["browser", familleBrowser({ journal: journalMuet }).outils],
  ["desktop", familleDesktop({ tc, rappel, journal: journalMuet }).outils],
  ["skill_run", familleSkillRun({}).outils],
];
const server = new ServeurOutils({ version: "0", limiteDebit: null, limiteConcurrence: null });
for (const [family, tools] of FAMILIES)
  server.enregistrerFamille(
    family,
    tools.map((d) => ({
      ...d,
      traiter: (values: Dict, _ctx: ContexteAppel, raw: Dict) => {
        received = { values, raw };
        return new ResultatBrut([{ type: "text", text: "ok" }]);
      },
    })),
  );
const DEFINITIONS = new Map(FAMILIES.flatMap(([, tools]) => tools.map((d) => [d.nom, d] as const)));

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
afterAll(() => harness.close());

/** One call with `json` as its argument text: what the tool received, or the correction text. */
async function call(name: string, json: string): Promise<{ received: Received } | { error: string }> {
  received = null;
  const r = await harness.call(name, json);
  if (r["isError"] === true) return { error: String(((r["content"] as Dict[])[0] as Dict)["text"]) };
  if (received === null) throw new Error(`${name}: the tool was not called (${JSON.stringify(r)})`);
  return { received };
}

const withParam = (base: string, param: string, form: string): string =>
  base === "{}" ? `{"${param}": ${form}}` : `${base.slice(0, -1)}, "${param}": ${form}}`;

/** The tool reads its arguments with its own schema (refusals are the `invalid_argument` envelope). */
const isTyped = (name: string): boolean => "arguments" in (DEFINITIONS.get(name) ?? {});

/** A refusal as a list: Pydantic error types on the signature path; on the typed path, per issue what was expected, `required` or `unknown argument`. */
function refusalOf(text: string): { refused: string[] } {
  if (!text.startsWith("{"))
    return refused(...[...text.matchAll(/\[type=([a-z_]+)/gu)].map((m) => m[1] ?? ""));
  const message = String((JSON.parse(text) as Dict)["message"]);
  const issues = message.slice(message.indexOf(": ") + 2).split("; ");
  return refused(
    ...issues.map((issue) => {
      const problem = issue.slice(issue.indexOf(": ") + 2);
      if (problem.startsWith("expected "))
        return problem.slice("expected ".length, problem.lastIndexOf(", got "));
      return problem.startsWith("unknown argument") ? "unknown argument" : problem;
    }),
  );
}

/** A table row as `name` must read it: a retired form or a Pydantic refusal turned into the typed path's verdict. */
function expectedFor(name: string, row: unknown): unknown {
  const typed = isTyped(name);
  if (row !== null && typeof row === "object" && "retired" in row && "expected" in row)
    return typed ? refused(String(row.expected)) : row.retired;
  if (typed && row !== null && typeof row === "object" && "refused" in row && Array.isArray(row.refused))
    return refused(...row.refused.map((t: unknown) => EXPECTED[String(t)] ?? String(t)));
  return row;
}

/** The value handed to the tool for `param`, or the refusal. */
async function outcome(name: string, base: string, param: string, form: string): Promise<unknown> {
  const r = await call(name, withParam(base, param, form));
  if ("error" in r) return refusalOf(r.error);
  return plain(r.received.values[param]);
}

/** The raw form of `param` handed next to the validated values, as JSON text. */
async function rawOutcome(name: string, base: string, param: string, form: string): Promise<unknown> {
  const r = await call(name, withParam(base, param, form));
  return "error" in r ? r.error : jsonText(r.received.raw[param]);
}

type Table = readonly (readonly [string, unknown])[];

const INTEGER: Table = [
  ["5", 5],
  ["-3", -3],
  ["5.0", 5],
  ["5.5", refused("int_from_float")],
  ["1e2", 100],
  ["12345678901234567890", retired(12345678901234567000, "an integer")],
  ['"5"', 5],
  ['" 5 "', 5],
  ['"+5"', 5],
  ['"05"', 5],
  ['"5.0"', 5],
  ['"5.5"', refused("int_parsing")],
  ['"1_000"', retired(1000, "an integer")],
  ['"\\u0665"', refused("int_parsing")],
  ['"0x10"', refused("int_parsing")],
  ['"1e3"', refused("int_parsing")],
  ['""', refused("int_parsing")],
  ['"abc"', refused("int_parsing")],
  ["true", retired(1, "an integer")],
  ["false", retired(0, "an integer")],
  ["null", refused("int_type")],
  ["[5]", refused("int_type")],
  ['{"v": 5}', refused("int_type")],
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

/** `list_files.since`: a text in one of the forms it reads (a duration, a date, an epoch); any other text is refused, the forms named. */
const SINCE_FORMS =
  "a relative duration (30m, 1h, 7d, 2w), a date (2025-01-01 or 2025-01-01 12:30:00) or an epoch in seconds";
const SINCE: Table = [
  ['"1h"', "1h"],
  ['""', ""],
  ['" 7d "', " 7d "],
  ['"2025-01-01"', "2025-01-01"],
  ['"a.txt"', refused(SINCE_FORMS)],
  ['"\\"1h\\""', refused(SINCE_FORMS)],
  ["5", refused("string_type")],
  ["true", refused("string_type")],
  ["null", refused("string_type")],
  ['["a"]', refused("string_type")],
];

const TEXT_LIST: Table = [
  ['["a", "b"]', ["a", "b"]],
  ["[]", []],
  ['"a"', refused("list_type")],
  ['"[\\"a\\", \\"b\\"]"', refused("list_type")],
  ['""', refused("list_type")],
  ["null", refused("list_type")],
  ["[1, 2]", refused("string_type", "string_type")],
  ["[true]", refused("string_type")],
  ["[null]", refused("string_type")],
  ['[["a"]]', refused("string_type")],
  ['{"a": "b"}', refused("list_type")],
];

const TEXT_MAP: Table = [
  ['{"A": "1"}', { A: "1" }],
  ["{}", {}],
  ['{"A": 1}', refused("string_type")],
  ['{"A": true}', refused("string_type")],
  ['{"A": null}', refused("string_type")],
  ['"{\\"A\\": \\"1\\"}"', refused("dict_type")],
  ["[]", refused("dict_type")],
  ["null", refused("dict_type")],
  ['[["A", "1"]]', refused("dict_type")],
];

const OPTIONAL_INTEGER: Table = [
  ["30", 30],
  ["null", null],
  ['"30"', 30],
  ["30.0", 30],
  ["30.5", refused("int_from_float")],
  ['"abc"', refused("int_parsing")],
  ['""', refused("int_parsing")],
];

const OPTIONAL_TEXT: Table = [
  ['"src"', "src"],
  ["null", null],
  ['""', ""],
  ["5", refused("string_type")],
];

const NUMBER: Table = [
  ["5", 5],
  ["2.5", 2.5],
  ["5.0", 5],
  ['"2.5"', 2.5],
  ['" 2.5 "', 2.5],
  ['"1e3"', 1000],
  ['"1_0.5"', 10.5],
  ['"nan"', NaN],
  ['"inf"', Infinity],
  ['"abc"', refused("float_parsing")],
  ['""', refused("float_parsing")],
  ["true", 1],
  ["null", refused("float_type")],
  ["[1]", refused("float_type")],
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

/** Kind of a parameter as the published schema shows it (office parameters are all `Any` underneath). */
function kindOf(name: string, param: string): Table | "enum" | "other" {
  const d = DEFINITIONS.get(name);
  if (d === undefined) throw new Error(name);
  if (d.famille === "office") return ANY;
  if (name === "list_files" && param === "since") return SINCE;
  const p = ((d.definition["inputSchema"] as Dict)["properties"] as Dict)[param] as Dict;
  if (Array.isArray(p["enum"])) return "enum";
  const any = JSON.stringify(p["anyOf"] ?? null);
  if (any === '[{"type":"integer"},{"type":"null"}]') return OPTIONAL_INTEGER;
  if (any === '[{"type":"string"},{"type":"null"}]') return OPTIONAL_TEXT;
  if (p["type"] === "integer") return INTEGER;
  if (p["type"] === "boolean") return BOOLEAN;
  if (p["type"] === "string") return TEXT;
  if (p["type"] === "number") return NUMBER;
  if (p["type"] === "array" && JSON.stringify(p["items"]) === '{"type":"string"}') return TEXT_LIST;
  if (p["type"] === "object" && JSON.stringify(p["additionalProperties"]) === '{"type":"string"}')
    return TEXT_MAP;
  return "other";
}

/** Only the required arguments, with a valid value each (the first choice of an enum). */
function requiredBase(name: string): string {
  const s = DEFINITIONS.get(name)?.definition["inputSchema"] as Dict;
  const props = s["properties"] as Dict;
  const required = (s["required"] as string[] | undefined) ?? [];
  const value = (k: string): unknown => {
    const p = props[k] as Dict;
    if (Array.isArray(p["enum"])) return p["enum"][0];
    return p["type"] === "boolean" ? true : p["type"] === "integer" ? 1 : p["type"] === "array" ? [] : "x";
  };
  return JSON.stringify(Object.fromEntries(required.map((k) => [k, value(k)])));
}

const SAMPLED = [
  ...(FAMILIES.find(([f]) => f === "fs")?.[1] ?? []).map((d) => d.nom),
  ...(FAMILIES.find(([f]) => f === "shell")?.[1] ?? []).map((d) => d.nom),
  "desktop_wait",
];

describe("arguments by kind: form → value handed to the tool, or refusal", () => {
  let checked = 0;
  /** The whole table of a kind is checked on its first parameter; the other parameters of that kind check the first and last row and the first row of each distinct verdict. */
  const fullyChecked = new Set<Table>();
  const representatives = (name: string, table: Table): Table => {
    if (!fullyChecked.has(table)) {
      fullyChecked.add(table);
      return table;
    }
    const seen = new Set<string>();
    return table.filter(([, expected], i) => {
      const verdict = String(JSON.stringify(expectedFor(name, expected)));
      const first = !seen.has(verdict);
      seen.add(verdict);
      return first || i === table.length - 1;
    });
  };
  for (const name of SAMPLED)
    it(`${name}: every argument follows the table of its kind`, async () => {
      const base = requiredBase(name);
      const props = Object.keys(
        (DEFINITIONS.get(name)?.definition["inputSchema"] as Dict)["properties"] as Dict,
      );
      for (const param of props) {
        const kind = kindOf(name, param);
        if (typeof kind === "string") continue;
        for (const [form, expected] of representatives(name, kind)) {
          expect(await outcome(name, base, param, form), `${name}.${param} = ${form}`).toStrictEqual(
            expectedFor(name, expected),
          );
          checked++;
        }
      }
    });

  it("every argument of the sampled tools was checked (fs, shell and desktop)", () => {
    expect(checked).toBe(604);
  });

  /** Enums read in any case with surrounding white space ignored, as the edit tool always read them. */
  const FOLDED = new Set(["edit_file.action", "edit_file.position"]);

  it("an enum takes its exact values only (no case folding, no trim, no null), edit_file's action and position aside", async () => {
    let checked = 0;
    for (const name of SAMPLED) {
      const base = requiredBase(name);
      const props = (DEFINITIONS.get(name)?.definition["inputSchema"] as Dict)["properties"] as Dict;
      for (const [param, p] of Object.entries(props)) {
        if (kindOf(name, param) !== "enum") continue;
        const values = (p as Dict)["enum"] as string[];
        for (const v of values) expect(await outcome(name, base, param, JSON.stringify(v))).toBe(v);
        const first = values.find((v) => v !== "") ?? "";
        const otherCase = first === first.toUpperCase() ? first.toLowerCase() : first.toUpperCase();
        const folded = FOLDED.has(`${name}.${param}`);
        for (const form of [otherCase, ` ${first}`])
          if (folded) expect(await outcome(name, base, param, JSON.stringify(form))).toBe(first);
        for (const form of folded ? [null, 1, true] : [otherCase, ` ${first}`, null, 1, true])
          expect(
            await outcome(name, base, param, JSON.stringify(form)),
            `${name}.${param} = ${form}`,
          ).toStrictEqual(
            refused(
              isTyped(name) ? `one of ${values.map((v) => JSON.stringify(v)).join(", ")}` : "literal_error",
            ),
          );
        checked++;
      }
    }
    expect(checked).toBe(10);
  });

  it("lists of lists and lists of objects (read_file.line_ranges, edit_file.edits)", async () => {
    const lineRanges: Table = [
      ["[[1, 2]]", [[1, 2]]],
      ['[["1", "2"]]', [[1, 2]]],
      ["[[1.0, 2.0]]", [[1, 2]]],
      ["[]", []],
      ["[1, 2]", refused("list_type", "list_type")],
      ['"[[1, 2]]"', refused("list_type")],
      ['[["a"]]', refused("int_parsing")],
    ];
    for (const [form, expected] of lineRanges)
      expect(await outcome("read_file", "{}", "line_ranges", form), form).toStrictEqual(
        expectedFor("read_file", expected),
      );
    const edits: Table = [
      ['[{"action": "insert", "new_str": "a"}]', [{ action: "insert", new_str: "a" }]],
      ['[{"action": " Insert ", "start_line": "2", "x": 1}]', [{ action: "insert", start_line: 2 }]],
      ['[{"action": "insert", "start_line": 2.0}]', [{ action: "insert", start_line: 2 }]],
      ['[{"action": "insert", "count": null}]', [{ action: "insert", count: null }]],
      ['[{"old_str": "a", "new_str": 1.0}]', refused("required", "text")],
      ['[{"action": "replace", "end_line": 12345678901234567890}]', refused("an integer")],
      ["[]", []],
      ['["a", "b"]', refused("dict_type", "dict_type")],
      ['{"old_str": "a"}', refused("list_type")],
      ['"[{}]"', refused("list_type")],
    ];
    const base = '{"path": "x", "action": "multi"}';
    for (const [form, expected] of edits)
      expect(await outcome("edit_file", base, "edits", form), form).toStrictEqual(
        expectedFor("edit_file", expected),
      );
  });

  // The raw form is the arguments as JSON reads them (`5.0` is 5), an integer beyond 2^53 with its digits.
  it("the raw form reaches the tool next to the validated value (`Any` parameters forward it)", async () => {
    const raw: Table = [
      ["5.0", "5"],
      ['"5"', '"5"'],
    ];
    for (const [form, expected] of raw)
      expect(await rawOutcome("read_file", "{}", "max_chars", form), form).toStrictEqual(expected);
    const office = '{"path": "x", "content": "x"}';
    const forwarded: Table = [...raw, ["12345678901234567890", '"12345678901234567890n"']];
    for (const [form, expected] of forwarded)
      expect(await rawOutcome("docx_create", office, "toc", form), form).toStrictEqual(expected);
  });
});

describe("absent arguments take their declared default", () => {
  it("defaults handed to the tool when only the required arguments are given", async () => {
    const defaults: Readonly<Record<string, Dict>> = {
      read_file: {
        path: "",
        paths: [],
        max_chars: 20000,
        start_line: 0,
        end_line: 0,
        head: 0,
        tail: 0,
        grep: "",
        grep_context: 0,
        ignore_case: true,
        with_line_numbers: true,
        line_ranges: [],
        offset: 0,
        length: 0,
        encoding: "",
        format: "",
        as_base64: false,
      },
      write_file: {
        path: "x",
        content: "",
        mode: "write",
        b64: "",
        encoding: "utf-8",
        expected_sha256: "",
        backup: false,
        dry_run: false,
      },
      list_files: {
        path: ".",
        pattern: "",
        search_text: "",
        recursive: false,
        ignore_case: true,
        max_results: 200,
        details: false,
        exclude: [],
        sort_by: "name",
        include_hidden: false,
        summary: false,
        cursor: "",
        since: "",
        include_git_status: false,
      },
      manage_files: {
        action: "copy",
        path: "",
        dest: "",
        recursive: false,
        paths: [],
        overwrite: true,
        dry_run: false,
      },
      code: {
        action: "outline",
        path: "",
        paths: [],
        symbol: "",
        scope: "",
        include_glob: "",
        exclude: [],
        max_depth: 4,
        max_results: 200,
        recursive: true,
      },
      execute_shell: {
        command: "x",
        cwd: null,
        timeout_sec: null,
        stdin: "",
        stdin_b64: "",
        env: {},
        save_stdout: "",
        background: false,
        strict: false,
        on_timeout: "kill",
      },
      shell_job: {
        action: "start",
        command: "",
        cwd: null,
        env: {},
        label: "",
        wake_on: ["exit"],
        resume_note: "",
        wake: true,
        job_id: "",
        tail: 40,
        grep: "",
        signal: "TERM",
      },
      git_query: {
        repo: "x",
        action: "status",
        target: "",
        target2: "",
        pattern: "",
        max_count: 200,
        ignore_case: true,
        start_line: 1,
        max_lines: 200,
      },
      docx_create: {
        path: "x",
        content: "x",
        title: null,
        subtitle: null,
        author: null,
        date: null,
        cover: null,
        toc: null,
        template: null,
        theme: null,
        page: null,
        header: null,
        footer: null,
        page_numbers: null,
        watermark: null,
        lang: null,
      },
      pw_wait: {
        seconds: 0,
        session_id: "",
        target: "",
        selector: "",
        condition: "hidden",
        expected_text: "",
        attribute: "",
        expected_value: "",
        max_wait_s: 60,
        poll_ms: 300,
      },
      desktop_wait: {
        kind: "stable",
        query: "",
        text: "",
        value: "",
        state: "",
        role: "",
        auto_id: "",
        title_re: "",
        op: "==",
        count: 0,
        match: false,
        timeout_ms: 8000,
      },
      skill_run_script: { name: "x", script: "x", args: null, env: null, timeout_sec: null },
    };
    for (const [name, expected] of Object.entries(defaults)) {
      const r = await call(name, requiredBase(name));
      expect("received" in r ? plain(r.received.values) : r, name).toStrictEqual(expected);
    }
    const edit = await call("edit_file", '{"path": "x", "action": "insert"}');
    expect("received" in edit ? plain(edit.received.values) : edit).toStrictEqual({
      path: "x",
      action: "insert",
      old_str: "",
      new_str: "",
      start_line: 0,
      end_line: 0,
      content: "",
      count: null,
      pattern: "",
      replacement: "",
      flags: "",
      edits: [],
      dry_run: false,
      expected_sha256: "",
      anchor_str: "",
      anchor_re: "",
      position: "after",
      occurrence: 1,
      indent_delta: 0,
      auto_format: false,
      before_context: [],
      after_context: [],
    });
  });
});

describe("correction texts given back to the model (English)", () => {
  const READ_FILE_ARGUMENTS =
    "path, paths, max_chars, start_line, end_line, head, tail, grep, grep_context, ignore_case, " +
    "with_line_numbers, line_ranges, offset, length, encoding, format, as_base64";
  const SHELL_ARGUMENTS =
    "command, cwd, timeout_sec, stdin, stdin_b64, env, save_stdout, background, strict, on_timeout";
  const envelope = (tool: string, message: string): Dict => ({
    ok: false,
    error: "invalid_argument",
    message: `${tool}: ${message}`,
    fix: `Call ${tool} again with these arguments corrected.`,
  });

  it("a tool read by its own schema: one `invalid_argument` envelope, each issue with the argument, what was expected and the value", async () => {
    const texts: readonly (readonly [string, string, Dict])[] = [
      [
        "read_file",
        '{"max_chars": "abc"}',
        envelope("read_file", 'max_chars: expected an integer, got "abc"'),
      ],
      [
        "read_file",
        '{"ignore_case": "maybe"}',
        envelope("read_file", 'ignore_case: expected true or false, got "maybe"'),
      ],
      ["read_file", '{"path": 5}', envelope("read_file", "path: expected text, got 5")],
      [
        "read_file",
        '{"format": "JSON"}',
        envelope("read_file", 'format: expected one of "", "json", "yaml", got "JSON"'),
      ],
      ["read_file", '{"paths": "a.txt"}', envelope("read_file", 'paths: expected a list, got "a.txt"')],
      ["read_file", '{"max_chars": 5.5}', envelope("read_file", "max_chars: expected an integer, got 5.5")],
      ["read_file", '{"max_chars": null}', envelope("read_file", "max_chars: expected an integer, got null")],
      [
        "read_file",
        '{"line_ranges": [[1, "x"]]}',
        envelope("read_file", 'line_ranges.0.1: expected an integer, got "x"'),
      ],
      [
        "read_file",
        `{"max_chars": "${"é".repeat(60)}"}`,
        envelope("read_file", `max_chars: expected an integer, got "${"é".repeat(48)}…`),
      ],
      [
        "read_file",
        '{"path": 5, "max_chars": "x", "foo": 1, "bar": [1]}',
        envelope(
          "read_file",
          'path: expected text, got 5; max_chars: expected an integer, got "x"; ' +
            `foo: unknown argument; bar: unknown argument (accepted: ${READ_FILE_ARGUMENTS})`,
        ),
      ],
      [
        "read_file",
        '{"__proto__": 1, "constructor": 2}',
        envelope(
          "read_file",
          `__proto__: unknown argument; constructor: unknown argument (accepted: ${READ_FILE_ARGUMENTS})`,
        ),
      ],
      ["execute_shell", "{}", envelope("execute_shell", "command: required")],
      [
        "execute_shell",
        '{"command": "ls", "env": []}',
        envelope("execute_shell", "env: expected an object, got []"),
      ],
      [
        "execute_shell",
        '{"command": "ls", "env": {"A": 1}}',
        envelope("execute_shell", "env.A: expected text, got 1"),
      ],
      [
        "execute_shell",
        '{"command": "ls", "_username": "bob"}',
        envelope("execute_shell", `_username: unknown argument (accepted: ${SHELL_ARGUMENTS})`),
      ],
      [
        "execute_shell",
        '{"command": ["ls", "-l"]}',
        envelope("execute_shell", 'command: expected text, got ["ls","-l"]'),
      ],
      [
        "shell_job",
        '{"action": "START"}',
        envelope(
          "shell_job",
          'action: expected one of "start", "status", "logs", "kill", "list", got "START"',
        ),
      ],
    ];
    for (const [name, json, expected] of texts) {
      const r = await call(name, json);
      expect("error" in r ? JSON.parse(r.error) : r, `${name} ${json}`).toStrictEqual(expected);
    }
  });

  it("a tool still read by its signature: the Pydantic 2.13 text, title `call[<python function>]`", async () => {
    const block = (loc: string, msg: string, type: string, input: string, inputType: string): string =>
      `${loc}\n  ${msg} [type=${type}, input_value=${input}, input_type=${inputType}]\n` +
      `    For further information visit https://errors.pydantic.dev/2.13/v/${type}`;
    const one = (fn: string, b: string): string => `1 validation error for call[${fn}]\n${b}`;
    const texts: readonly (readonly [string, string, string])[] = [
      [
        "desktop_wait",
        '{"timeout_ms": "soon"}',
        one(
          "wait",
          block(
            "timeout_ms",
            "Input should be a valid integer, unable to parse string as an integer",
            "int_parsing",
            "'soon'",
            "str",
          ),
        ),
      ],
    ];
    for (const [name, json, expected] of texts)
      expect(await call(name, json), `${name} ${json}`).toEqual({ error: expected });
  });
});

const OWN_FAMILIES = new Set(["git", "office", "browser", "skill_run"]);
const OWN_TOOLS = FAMILIES.filter(([f]) => OWN_FAMILIES.has(f)).flatMap(([, tools]) =>
  tools.map((d) => d.nom),
);

const REFUSAL = { refused: ["invalid_argument"] };

const isRefusal = (v: unknown): boolean =>
  v !== null && typeof v === "object" && Object.keys(v).join() === "refused";

/** The value handed to the handler, or the one refusal every tool gives (the correction envelope). */
async function outcomeNow(name: string, base: string, param: string, form: string): Promise<unknown> {
  const r = await call(name, withParam(base, param, form));
  if ("error" in r) {
    expect(JSON.parse(r.error), `${name}.${param} = ${form}`).toMatchObject({
      ok: false,
      error: "invalid_argument",
    });
    return REFUSAL;
  }
  return plain(r.received.values[param]);
}

const TABLE_LABELS = new Map<Table, string>([
  [INTEGER, "integer"],
  [BOOLEAN, "boolean"],
  [TEXT, "text"],
  [TEXT_LIST, "text list"],
  [OPTIONAL_INTEGER, "optional integer"],
  [OPTIONAL_TEXT, "optional text"],
  [NUMBER, "number"],
  [ANY, "forwarded"],
]);

/** Rows of the tables that the Python signature accepted and the schema refuses (side effects of Python's coercion), by kind and form, with how many tool arguments each row touched. */
const RETIRED_ROWS: Record<string, number> = {
  'integer: "1_000"': 25,
  "integer: 12345678901234567890": 25,
  "integer: false": 25,
  "integer: true": 25,
  'number: "1_0.5"': 2,
  'number: "inf"': 2,
  'number: "nan"': 2,
  "number: true": 2,
};

describe("every tool of git, office, browser and skill_run", () => {
  it("has 33 tools", () => {
    expect(OWN_TOOLS).toHaveLength(33);
  });

  it("every argument follows the table of its kind, except the retired rows (office: every argument is `Any`)", async () => {
    let checked = 0;
    const changed: Record<string, number> = {};
    for (const name of OWN_TOOLS) {
      const base = requiredBase(name);
      const props = Object.keys(
        (DEFINITIONS.get(name)?.definition["inputSchema"] as Dict)["properties"] as Dict,
      );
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
    expect(checked).toBe(CHECKED_OWN);
    expect(changed).toStrictEqual(RETIRED_ROWS);
  });

  it("an enum takes its exact values only (git)", async () => {
    let checked = 0;
    for (const name of OWN_TOOLS) {
      const base = requiredBase(name);
      const props = (DEFINITIONS.get(name)?.definition["inputSchema"] as Dict)["properties"] as Dict;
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
    expect(checked).toBe(7);
  });

  it("list, object and optional arguments that no kind table covers", async () => {
    const cases: readonly (readonly [string, string, Table])[] = [
      [
        "pw_act",
        "files",
        [
          ['["a", 1]', ["a", 1]],
          ["null", null],
          ["[]", []],
          ['"a"', REFUSAL],
          ['{"a": 1}', REFUSAL],
        ],
      ],
      [
        "pw_visual",
        "mask",
        [
          ['["a"]', ["a"]],
          ["null", null],
          ["[]", []],
          ["[1]", REFUSAL],
          ['"a"', REFUSAL],
        ],
      ],
      [
        "pw_chain",
        "actions",
        [
          ['[{"do": "click", "n": 1.0}]', [{ do: "click", n: 1 }]],
          ["[]", []],
          ['["a"]', REFUSAL],
          ["[1]", REFUSAL],
          ['{"do": "click"}', REFUSAL],
          ['"[]"', REFUSAL],
          ["null", REFUSAL],
        ],
      ],
      [
        "pw_act",
        "position",
        [
          ['{"x": 1, "y": 2.5}', { x: 1, y: 2.5 }],
          ['{"x": "1", "y": "2.5"}', { x: 1, y: 2.5 }],
          ["null", null],
          ["{}", {}],
          ['{"x": "a"}', REFUSAL],
          ['{"x": true}', REFUSAL],
          ['{"x": "nan"}', REFUSAL],
          ['"{}"', REFUSAL],
          ["[]", REFUSAL],
        ],
      ],
      [
        "skill_run_script",
        "env",
        [
          ['{"A": "1"}', { A: "1" }],
          ["null", null],
          ["{}", {}],
          ['{"A": 1}', { A: 1 }],
          ['{"A": 1.0}', { A: 1 }],
          ['{"A": 12345678901234567890}', { A: 12345678901234567890n }],
          ['{"A": "5", "B": 8080}', { A: "5", B: 8080 }],
          ['{"A": true}', REFUSAL],
          ['{"A": null}', REFUSAL],
          ['{"A": [1]}', REFUSAL],
          ['"{}"', REFUSAL],
          ["[]", REFUSAL],
        ],
      ],
      [
        "skill_run_script",
        "args",
        [
          ['["resize", 800, 600, 1.0]', ["resize", 800, 600, 1]],
          ["[12345678901234567890]", [12345678901234567890n]],
          ['["a", "b"]', ["a", "b"]],
          ["[true]", REFUSAL],
          ["[null]", REFUSAL],
          ["[[2]]", REFUSAL],
          ['[{"a": 3}]', REFUSAL],
          ['[1, [2], {"a": 3}, null, true]', REFUSAL],
          ["[]", []],
          ["null", null],
          ['"a"', REFUSAL],
          ['{"a": 1}', REFUSAL],
        ],
      ],
    ];
    for (const [name, param, table] of cases)
      for (const [form, expected] of table)
        expect(
          await outcomeNow(name, requiredBase(name), param, form),
          `${name}.${param} = ${form}`,
        ).toStrictEqual(expected);
  });

  it("unknown arguments are refused by every tool, and a missing required argument too", async () => {
    for (const name of OWN_TOOLS) {
      const base = requiredBase(name);
      const unknown = await call(name, withParam(base, "zz_unknown", "1"));
      expect("error" in unknown ? unknown.error : "accepted", name).toContain("zz_unknown: unknown argument");
      const required = ((DEFINITIONS.get(name)?.definition["inputSchema"] as Dict)["required"] ??
        []) as string[];
      for (const k of required) {
        const rest = JSON.stringify(
          Object.fromEntries(Object.entries(JSON.parse(base) as Dict).filter(([key]) => key !== k)),
        );
        const r = await call(name, rest);
        expect("error" in r ? r.error : "accepted", `${name} without ${k}`).toContain(`${k}: required`);
      }
    }
  });

  it("the raw form of the arguments reaches the handler next to the values", async () => {
    for (const [name, base, param, form, expected] of [
      ["git_query", requiredBase("git_query"), "max_count", "5.0", "5"],
      ["pw_wait", "{}", "seconds", "2.0", "2"],
      ["skill_run_script", requiredBase("skill_run_script"), "timeout_sec", "30.0", "30"],
      ["pw_act", requiredBase("pw_act"), "position", '{"x": 1.0}', '{"x":1}'],
      ["skill_run_script", requiredBase("skill_run_script"), "env", '{"A": 1.0}', '{"A":1}'],
      [
        "skill_run_script",
        requiredBase("skill_run_script"),
        "env",
        '{"A": 12345678901234567890}',
        '{"A":"12345678901234567890n"}',
      ],
      ["skill_run_script", requiredBase("skill_run_script"), "args", '[1.0, "a"]', '[1,"a"]'],
    ] as const)
      expect(await rawOutcome(name, base, param, form), `${name}.${param}`).toBe(expected);
  });

  it("tool by tool, an absent argument takes the published default (defaults handed to the handler)", async () => {
    const out: Record<string, unknown> = {};
    for (const name of OWN_TOOLS) {
      const r = await call(name, requiredBase(name));
      out[name] = "received" in r ? plain(r.received.values) : r;
    }
    expect(out).toStrictEqual(OWN_DEFAULTS);
  });

  it("correction texts of one tool per family: the one envelope", async () => {
    const got: Record<string, string> = {};
    for (const [name, json] of [
      ["git_query", '{"repo": "r", "action": "log", "max_count": "x"}'],
      ["git_query", '{"repo": "r", "action": "LOG"}'],
      ["git_commit", '{"repo": "r"}'],
      ["pw_wait", '{"seconds": "abc", "zz": 1}'],
      ["pw_act", '{"session_id": "s", "files": "a"}'],
      ["skill_run_script", '{"name": "n", "script": "s", "env": {"A": true}}'],
      ["docx_read", '{"path": "p", "zz": [1]}'],
      ["docx_read", "{}"],
    ] as const) {
      const r = await call(name, json);
      got[`${name} ${json}`] = "error" in r ? r.error : "accepted";
    }
    expect(got).toStrictEqual(CORRECTION_TEXTS);
  });
});

const CHECKED_OWN = 3188;
const OWN_DEFAULTS: Record<string, unknown> = {
  git_query: {
    repo: "x",
    action: "status",
    target: "",
    target2: "",
    pattern: "",
    max_count: 200,
    ignore_case: true,
    start_line: 1,
    max_lines: 200,
  },
  git_write: {
    repo: "x",
    action: "write",
    path: "x",
    content: "",
    find: "",
    replace: "",
    regex: false,
    mode: "overwrite",
    dry_run: false,
  },
  git_action: {
    repo: "x",
    action: "init",
    branch: "",
    paths: [],
    create: false,
    message: "",
    target: "",
    strategy: "ff-only",
    dry_run: false,
  },
  git_rf: {
    repo: "x",
    action: "scan",
    subfolder: "",
    keyword_name: "",
    keywords_used: [],
    test_file_path: "",
    suite_doc: "",
    fuzzy: true,
  },
  git_inspect: { repo: "x" },
  git_start_work: { repo: "x", branch_intent: "x", base: "" },
  git_commit: { repo: "x", message: "x", scope: "auto", paths: [], allow_secrets: false },
  git_submit: { repo: "x", title: "x", body: "", base: "", draft: true },
  git_abandon: { repo: "x", keep_branch: false },
  git_clone: { url: "x", into_path: "", branch: "" },
  docx_create: {
    path: "x",
    content: "x",
    title: null,
    subtitle: null,
    author: null,
    date: null,
    cover: null,
    toc: null,
    template: null,
    theme: null,
    page: null,
    header: null,
    footer: null,
    page_numbers: null,
    watermark: null,
    lang: null,
  },
  docx_read: { path: "x", find: null, start: null, limit: null, table: null },
  docx_edit: { path: "x", ops: [], save_as: null },
  pptx_create: {
    path: "x",
    slides: null,
    title: null,
    author: null,
    theme: null,
    template: null,
    size: null,
    footer: null,
    slide_numbers: null,
    markdown: null,
    lang: null,
  },
  pptx_read: { path: "x", slide: null, find: null },
  pptx_edit: { path: "x", ops: [], save_as: null },
  office_export: { path: "x", to: null, save_as: null },
  pw_session: {
    action: "x",
    url: "",
    session_id: "",
    secret: "",
    load_state_id: null,
    record_har: false,
    url_filter: "",
    device: "",
    viewport: "",
    locale: "",
    timezone: "",
    color_scheme: "",
    touch: null,
    isolated: false,
    trace: false,
    record_video: false,
  },
  pw_find: {
    session_id: "x",
    target: "",
    role: "",
    name: "",
    text: "",
    label: "",
    placeholder: "",
    test_id: "",
    css: "",
    xpath: "",
    alt: "",
    title: "",
    nth: -1,
    max: 5,
    max_items: 0,
    include_frames: false,
    selector: "",
  },
  pw_act: {
    session_id: "x",
    do: "",
    target: "",
    ref: "",
    role: "",
    name: "",
    text: "",
    label: "",
    placeholder: "",
    test_id: "",
    css: "",
    xpath: "",
    alt: "",
    title: "",
    v: "",
    url: "",
    wait_after: "",
    observe: true,
    max_items: 25,
    action: "",
    value: "",
    selector: "",
    option_label: "",
    option_value: "",
    direction: "",
    amount: 0,
    to: "",
    files: null,
    strict: false,
    position: null,
  },
  pw_page: {
    session_id: "x",
    op: "",
    selector: "",
    v: "",
    index: -1,
    max: 50,
    level: "lite",
    since_step: 0,
    viewport_only: true,
    max_items: 30,
    skip_screenshot: false,
    target: "",
    full_page: false,
    action: "",
    value: "",
    include_frames: false,
    pierce_shadow: true,
    switch: false,
    offset: 0,
  },
  pw_dialog: { session_id: "x", action: "status", text: "", times: 1, sticky: false },
  pw_wait: {
    seconds: 0,
    session_id: "",
    target: "",
    selector: "",
    condition: "hidden",
    expected_text: "",
    attribute: "",
    expected_value: "",
    max_wait_s: 60,
    poll_ms: 300,
  },
  pw_expect: {
    session_id: "x",
    assertion: "",
    target: "",
    value: "",
    timeout_ms: 5000,
    action: "",
    selector: "",
    v: "",
  },
  pw_chain: {
    session_id: "x",
    actions: [],
    stop_on_error: true,
    screenshot_on_fail: true,
    observe: true,
    max_items: 25,
  },
  pw_login: {
    session_id: "x",
    secret: "",
    username_target: "",
    password_target: "",
    submit_target: "",
    wait_for: "",
  },
  pw_mock: {
    session_id: "x",
    action: "x",
    url_pattern: "",
    status: 200,
    body: "",
    content_type: "application/json",
    delay_ms: 0,
    times: -1,
    is_regex: false,
  },
  pw_recorder: { session_id: "x", action: "x", format: "playwright" },
  pw_observe: {
    session_id: "x",
    mode: "indexed",
    viewport_only: true,
    max_items: 30,
    since_step: 0,
    action: "",
    pierce_shadow: true,
  },
  pw_a11y: { session_id: "x", scope: "", selector: "", target: "" },
  pw_visual: {
    session_id: "x",
    name: "default",
    selector: "",
    threshold: null,
    update: false,
    target: "",
    mask: null,
  },
  pw_memory: {
    op: "",
    action: "",
    site: "",
    path: "",
    to_path: "",
    from_path: "",
    query: "",
    limit: 20,
    max_depth: 6,
  },
  skill_run_script: { name: "x", script: "x", args: null, env: null, timeout_sec: null },
};
const CORRECTION_TEXTS: Record<string, string> = {
  'docx_read {"path": "p", "zz": [1]}':
    '{"ok":false,"error":"invalid_argument","message":"docx_read: zz: unknown argument (accepted: path, find, start, limit, table)","fix":"Call docx_read again with these arguments corrected."}',
  "docx_read {}":
    '{"ok":false,"error":"invalid_argument","message":"docx_read: path: required","fix":"Call docx_read again with these arguments corrected."}',
  'git_commit {"repo": "r"}':
    '{"ok":false,"error":"invalid_argument","message":"git_commit: message: required","fix":"Call git_commit again with these arguments corrected."}',
  'git_query {"repo": "r", "action": "LOG"}':
    '{"ok":false,"error":"invalid_argument","message":"git_query: action: expected one of \\"status\\", \\"log\\", \\"diff\\", \\"show\\", \\"blame\\", \\"branches\\", \\"tags\\", \\"remotes\\", \\"conflicts\\", \\"grep\\", \\"files\\", \\"find_text\\", \\"read\\", \\"repos\\", got \\"LOG\\"","fix":"Call git_query again with these arguments corrected."}',
  'git_query {"repo": "r", "action": "log", "max_count": "x"}':
    '{"ok":false,"error":"invalid_argument","message":"git_query: max_count: expected an integer, got \\"x\\"","fix":"Call git_query again with these arguments corrected."}',
  'pw_act {"session_id": "s", "files": "a"}':
    '{"ok":false,"error":"invalid_argument","message":"pw_act: files: expected a list, got \\"a\\"","fix":"Call pw_act again with these arguments corrected."}',
  'pw_wait {"seconds": "abc", "zz": 1}':
    '{"ok":false,"error":"invalid_argument","message":"pw_wait: seconds: expected a number, got \\"abc\\"; zz: unknown argument (accepted: seconds, session_id, target, selector, condition, expected_text, attribute, expected_value, max_wait_s, poll_ms)","fix":"Call pw_wait again with these arguments corrected."}',
  'skill_run_script {"name": "n", "script": "s", "env": {"A": true}}':
    '{"ok":false,"error":"invalid_argument","message":"skill_run_script: env.A: expected text or a number, got true","fix":"Call skill_run_script again with these arguments corrected."}',
};
