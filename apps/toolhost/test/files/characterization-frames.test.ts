// SPDX-License-Identifier: MIT
/** apps/toolhost/test/files/characterization-frames.test.ts — how every frame the sandbox agent sends back is read, through the package's public functions, against a scripted fake agent (HTTP on the agent socket): each field of each complete frame takes every wrong form. */
import { createServer } from "node:http";
import type { IncomingMessage, Server } from "node:http";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  AgentClient,
  AgentError,
  bilanArchive,
  entreeValide,
  objetJson,
  parseFrame,
  surchargerVersionAttendue,
} from "../../src/files/agent";
import { archiveDoneSchema, archiveItemSchema } from "../../src/files/agent-frames-schema";
import { sandboxAppendChunk, sandboxClear, sandboxStatMtime } from "../../src/files/ecritures";
import { findRepos } from "../../src/files/git";
import { BacTest, dossierTemporaire } from "./aides";

interface Reply {
  readonly status?: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body: string | Buffer;
}
type ReplyOf = Reply | ((route: string, query: string, body: Buffer) => Reply);
interface Case {
  readonly label: string;
  readonly reply?: ReplyOf;
  readonly run: (c: AgentClient) => Promise<unknown>;
}
type Base = readonly (readonly [string, string])[];

const json = (body: string, status = 200): Reply => ({
  status,
  headers: { "content-type": "application/json" },
  body,
});
const ndjson = (...lines: string[]): Reply => ({
  headers: { "content-type": "application/x-ndjson" },
  body: lines.map((l) => `${l}\n`).join(""),
});

/** Deterministic text of any value: bigint as `12n`, own keys sorted, a foreign prototype marked. */
function show(v: unknown): string {
  if (typeof v === "bigint") return `${v}n`;
  if (typeof v === "string") return JSON.stringify(v);
  if (Buffer.isBuffer(v)) return `buf(${JSON.stringify(v.toString("utf8"))})`;
  if (v instanceof Map) return `map(${[...v].map(([k, x]) => `${show(k)}=>${show(x)}`).join(",")})`;
  if (Array.isArray(v)) return `[${v.map(show).join(",")}]`;
  if (v !== null && typeof v === "object") {
    const o = v as Record<string, unknown>;
    const mark = Object.getPrototypeOf(v) === Object.prototype ? "" : "@proto";
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${k}:${show(o[k])}`)
      .join(",")}}${mark}`;
  }
  return Object.is(v, -0) ? "-0" : String(v);
}

async function outcome(f: () => Promise<unknown>): Promise<string> {
  try {
    return `ok ${show(await f())}`;
  } catch (e) {
    if (e instanceof AgentError) return `AgentError ${e.code} | ${e.message} | ${e.status} | ${show(e.data)}`;
    const x = e as Error;
    if (x.constructor.name === "ErreurPython") return `ErreurPython ${x.name} | ${x.message}`;
    return `${x.constructor.name} ${x.message}`;
  }
}

/** Raw JSON text of an object where `field` takes `raw` (`undefined`: the key is removed). */
function withField(base: Base, field: string, raw: string | undefined): string {
  const pairs = base.filter(([k]) => k !== field).map(([k, v]) => [k, v] as const);
  if (raw !== undefined) {
    const i = base.findIndex(([k]) => k === field);
    pairs.splice(i < 0 ? pairs.length : i, 0, [field, raw]);
  }
  return `{${pairs.map(([k, v]) => `${JSON.stringify(k)}:${v}`).join(",")}}`;
}
const text = (base: Base): string => withField(base, "", undefined);

const FORMS: readonly (readonly [string, string | undefined])[] = [
  ["absent", undefined],
  ["null", "null"],
  ["str", '"abc"'],
  ["numstr", '"7"'],
  ["truetext", '"true"'],
  ["emptystr", '""'],
  ["int", "7"],
  ["neg", "-3"],
  ["zero", "0"],
  ["one", "1"],
  ["float", "1.5"],
  ["intfloat", "7.0"],
  ["true", "true"],
  ["false", "false"],
  ["big", "9007199254740993"],
  ["negbig", "-9007199254740993"],
  ["arr", "[]"],
  ["arr1", "[7]"],
  ["obj", "{}"],
  ["obj1", '{"a":1}'],
];

/** One case per form of `field` in the frame `base`; `reply` turns the frame text into the reply. */
function formCases(
  group: string,
  base: Base,
  field: string,
  reply: (frame: string) => ReplyOf,
  run: Case["run"],
): Case[] {
  return FORMS.map(([name, raw]) => ({
    label: `${group}/${field}/${name}`,
    reply: reply(withField(base, field, raw)),
    run,
  }));
}

/** `formCases` for every field of the base. */
function allFields(group: string, base: Base, reply: (frame: string) => ReplyOf, run: Case["run"]): Case[] {
  return base.flatMap(([field]) => formCases(group, base, field, reply, run));
}

/** The frame with an extra own key (`__proto__`, `constructor`) as the agent's JSON could carry it. */
const trapped = (group: string, frame: string, reply: (t: string) => ReplyOf, run: Case["run"]): Case[] => [
  {
    label: `${group}/own-__proto__`,
    reply: reply(frame.replace("{", '{"__proto__":{"done":true,"x":1},')),
    run,
  },
  { label: `${group}/own-constructor`, reply: reply(frame.replace("{", '{"constructor":5,')), run },
];

// ── complete frames, as `services/sandbox-agent/server.py` builds them ──────────

const STAT_FILE: Base = [
  ["path", '"a"'],
  ["link", "false"],
  ["kind", '"file"'],
  ["size", '"3"'],
  ["mtime_ns", '"1764000000123456789"'],
  ["mode", "420"],
  ["ino", '"9007199254740993"'],
  ["dev", "65"],
];
const READ_STAT: Base = [
  ["size", '"5"'],
  ["mtime_ns", '"1764000000123456789"'],
  ["ino", '"9007199254740993"'],
  ["dev", "65"],
  ["mode", "420"],
];
const LIST_ENTRY: Base = [
  ["path", '"a"'],
  ["kind", '"file"'],
  ["size", '"1"'],
  ["mtime_ns", '"1764000000123456789"'],
  ["mode", "420"],
];
const LIST_END: Base = [
  ["done", "true"],
  ["truncated", "false"],
  ["errors", "0"],
  ["undecodable", "0"],
  ["count", "1"],
];
const GREP_HIT: Base = [
  ["file", '"a"'],
  ["line", "1"],
  ["col", "1"],
  ["text", '"x"'],
];
const GREP_END: Base = [
  ["done", "true"],
  ["hits_truncated", "false"],
  ["skipped_large", "0"],
  ["skipped_binary", "0"],
];
const READ_MANY_ITEM: Base = [
  ["path", '"a"'],
  ["b64", '"eA=="'],
];
const WRITE_RESULT: Base = [
  ["size", '"1"'],
  ["sha256", '"ab"'],
  ["mtime_ns", '"1764000000999999999"'],
  ["created", "false"],
  ["written", "1"],
];
const FSOP_DU: Base = [
  ["ok", "true"],
  ["bytes", '"3"'],
  ["entries", "1"],
  ["complete", "true"],
];
const EXTRACT_RESULT: Base = [
  ["files", "1"],
  ["dirs", "0"],
  ["bytes", "3"],
  ["omitted", "0"],
  ["conflicts", "1"],
  ["conflict_paths", '["x → x.1"]'],
];
const CHANGES_BEGIN: Base = [
  ["id", '"ab12"'],
  ["complete", "true"],
  ["files", "3"],
];
const CHANGES_LINE: Base = [
  ["path", '"a.txt"'],
  ["change", '"modified"'],
  ["before", '{"b64":"eA=="}'],
  ["after", '{"state":"absent"}'],
];
const CHANGES_END: Base = [
  ["done", "true"],
  ["total", "1"],
  ["complete", "true"],
];
const GIT_RESULT: Base = [
  ["returncode", "0"],
  ["timed_out", "false"],
  ["truncated", "false"],
  ["stdout", '"out"'],
  ["stderr", '"err"'],
  ["duration_ms", "12"],
];
const JOB_STARTED: Base = [
  ["id", '"j-0000000a"'],
  ["pid", "42"],
  ["state", '"running"'],
  ["log", '".bg/job-j-0000000a.log"'],
  ["started_at", "1764000000.5"],
  ["wake_on", '["exit"]'],
];
const JOB_KILLED: Base = [
  ["id", '"j-0000000a"'],
  ["killed_pids", "[42]"],
  ["state", '"killed"'],
  ["exit_code", "null"],
  ["signal", '"SIGTERM"'],
];
const CARD: Base = [
  ["id", '"j-0000000a"'],
  ["state", '"running"'],
  ["pid", "42"],
  ["alive", "true"],
  ["runtime_s", "1.5"],
  ["log_bytes", "3"],
  ["log_lines", "1"],
  ["last_line", '"x"'],
  ["wake_on", '["exit"]'],
  ["fired", "[]"],
  ["exit_code", "null"],
  ["signal", "null"],
  ["started_at", "1764000000.5"],
  ["ended_at", "null"],
  ["disarmed", '[{"spec":"s","reason":"r"}]'],
];
const EVENT: Base = [
  ["seq", "3"],
  ["job_id", '"j-0000000a"'],
  ["ts", "1764000001.5"],
  ["trigger", '"exit"'],
  ["spec", '"exit"'],
  ["state", '"exited"'],
  ["exit_code", "0"],
  ["signal", "null"],
  ["duration_s", "1.5"],
  ["line", "null"],
  ["context", "null"],
  ["tail", '["x"]'],
  ["log_lines", "1"],
  ["log_bytes", "2"],
  ["by", "null"],
  ["still_running", "false"],
];
const WATCH_END: Base = [
  ["done", "true"],
  ["last_seq", "4"],
  ["running", "1"],
  ["reset", "false"],
];
const ARCHIVE_START = '{"start":true,"files":1,"dirs":0,"bytes":3,"truncated":false}';
const ARCHIVE_START_BASE: Base = [
  ["start", "true"],
  ["files", "1"],
  ["dirs", "0"],
  ["bytes", "3"],
  ["truncated", "false"],
];
const ARCHIVE_ENTRY: Base = [
  ["entry", '"a.txt"'],
  ["kind", '"file"'],
  ["size", '"3"'],
  ["mtime_ns", '"1764000000123456789"'],
  ["mode", "420"],
];
const ARCHIVE_PROGRESS: Base = [
  ["progress", "true"],
  ["files", "1"],
  ["dirs", "0"],
  ["bytes", "1"],
  ["current", '"a"'],
];
const ARCHIVE_INCOMPLETE: Base = [
  ["incomplete", '"a"'],
  ["code", '"changed"'],
  ["bytes", "1"],
];
const ARCHIVE_END: Base = [
  ["done", "true"],
  ["files", "1"],
  ["dirs", "0"],
  ["bytes", "3"],
  ["truncated", "false"],
  ["omitted", "0"],
  ["skipped", '[{"path":"p","error":"changed"}]'],
];
const REFUSAL: Base = [
  ["error", '"changed"'],
  ["message", '"modified"'],
  ["mtime_ns", '"1764000000123456789"'],
  ["sha256", '"ab"'],
  ["state", '"exited"'],
  ["limit", '"count"'],
  ["max", "10"],
  ["stat", text(READ_STAT)],
];

// ── the fake agent ─────────────────────────────────────────────────────

let root = "";
let cleanup: () => void = () => undefined;
let bac: BacTest;
let server: Server;
let current: ReplyOf = json("{}");
let last = { route: "", query: "", body: "" };

beforeAll(async () => {
  [root, cleanup] = dossierTemporaire("elpis-frames-");
  bac = new BacTest(root);
  surchargerVersionAttendue("v-test");
  server = createServer((req: IncomingMessage, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (b: Buffer) => chunks.push(b));
    req.on("end", () => {
      const [route = "", query = ""] = (req.url ?? "").split("?");
      const body = Buffer.concat(chunks);
      last = { route, query, body: body.toString("utf8") };
      const r: Reply =
        route === "/v1/hello"
          ? json('{"agent":"elpis","version":"v-test"}')
          : typeof current === "function"
            ? current(route, query, body)
            : current;
      res.writeHead(r.status ?? 200, r.headers ?? { "content-type": "application/json" });
      res.end(r.body);
    });
  });
  await new Promise<void>((done) => server.listen(bac.socket, done));
});

afterAll(async () => {
  surchargerVersionAttendue(null);
  await new Promise((done) => server.close(done));
  cleanup();
});

async function play(cases: readonly Case[]): Promise<Record<string, string>> {
  const c = new AgentClient(bac);
  const out: Record<string, string> = {};
  for (const x of cases) {
    current = x.reply ?? json("{}");
    out[x.label] = await outcome(() => x.run(c));
  }
  return out;
}

/** Checks the group against the table at the bottom (or prints it when DUMP_FRAMES is set). */
async function check(group: string, cases: readonly Case[]): Promise<void> {
  const actual = await play(cases);
  if (process.env["DUMP_FRAMES"]) {
    process.stdout.write(`@@GROUP ${group}\n${JSON.stringify(actual)}\n`);
    return;
  }
  expect(actual).toEqual(EXPECTED[group]);
}

const END_LIST = text(LIST_END);

describe("frames of the sandbox agent", () => {
  it("stat: the entries list and every entry field", async () => {
    const run = (c: AgentClient): Promise<unknown> => c.stat(["a"]);
    const entries = (t: string): ReplyOf => json(`{"entries":[${t}]}`);
    const cases: Case[] = [
      ...formCases("stat", [["entries", `[${text(STAT_FILE)}]`]], "entries", (t) => json(t), run),
      ...allFields("stat-entry", STAT_FILE, entries, run),
      ...formCases("stat-entry", STAT_FILE, "sha256", entries, run).slice(1),
      ...["fifo", "socket", "char_device", "block_device", "other", ""].map((special) => ({
        label: `stat-special/${special}`,
        reply: entries(withField([...STAT_FILE, ["special", '"x"']], "special", JSON.stringify(special))),
        run,
      })),
      {
        label: "stat/elements-not-objects",
        reply: json('{"entries":[1,null,"x",[],{}]}'),
        run,
      },
      {
        label: "stat/missing-error-and-link-entries",
        reply: json(
          '{"entries":[{"path":"a","kind":"missing"},{"path":"b","kind":"error","error":"denied","message":"m"},{"path":"c","link":true,"kind":"link","target":"t","outside":true},{"path":"d","link":true,"kind":"link","target":"t"},{"path":"e","link":true,"kind":"dir","target":"t","size":"0","mtime_ns":"1","mode":493,"ino":"1","dev":1}]}',
        ),
        run: (c) => c.stat(["a", "b", "c", "d", "e"]),
      },
      ...trapped("stat", `{"entries":[${text(STAT_FILE)}]}`, (t) => json(t), run),
      ...["[1]", '"x"', "1", "null", "", "{", "[]"].map((body) => ({
        label: `stat/not-an-object/${body}`,
        reply: json(body),
        run,
      })),
    ];
    await check("stat", cases);
  });

  it("stat then write: the big mtime_ns travels back to the agent digit for digit", async () => {
    const cases: Case[] = [
      {
        label: "write-precondition/exact",
        reply: (route) =>
          route === "/v1/stat" ? json(`{"entries":[${text(STAT_FILE)}]}`) : json(text(WRITE_RESULT)),
        run: async (c) => {
          const [e] = await c.stat(["a"]);
          const mtime = e !== undefined && "mtime_ns" in e ? e.mtime_ns : "0";
          const r = await c.write("a", Buffer.from("x"), { ifMtimeNs: mtime });
          return [mtime, last.query, r];
        },
      },
    ];
    await check("write-precondition", cases);
  });

  it("read: the stat header is read as JSON text and refused when it does not fit", async () => {
    const withHeader = (v: string | undefined): Reply => ({
      headers: {
        "content-type": "application/octet-stream",
        ...(v === undefined ? {} : { "x-elpis-stat": v }),
      },
      body: "hello",
    });
    const values: [string, string | undefined][] = [
      ["normal", text(READ_STAT)],
      ["absent", undefined],
      ["empty", ""],
      ["array", "[1]"],
      ["scalar", "7"],
      ["null", "null"],
      ["invalid", "{nope"],
      ["float-ints", withField(READ_STAT, "size", "5.0")],
      ["nan", withField(READ_STAT, "size", "NaN")],
      ["own-__proto__", `{"__proto__":{"a":1},${text(READ_STAT).slice(1)}`],
      ["forms", '{"size":"5","mtime_ns":null,"ino":true,"mode":[1],"dev":{"a":1}}'],
    ];
    const cases: Case[] = values.map(([name, v]) => ({
      label: `read-header/${name}`,
      reply: withHeader(v),
      run: (c) => c.read("a"),
    }));
    for (const field of ["size", "mtime_ns", "ino", "dev", "mode"])
      for (const [name, raw] of FORMS)
        cases.push({
          label: `read-header/${field}/${name}`,
          reply: withHeader(withField(READ_STAT, field, raw)),
          run: (c) => c.read("a"),
        });
    cases.push({
      label: "read-header/refusal-changed",
      reply: json(`{"error":"changed","message":"x","stat":${text(READ_STAT)}}`, 412),
      run: (c) => c.read("a", { expectMtimeNs: "1" }),
    });
    await check("read", cases);
  });

  it("list: the end frame, the entry fields and the entry path", async () => {
    const run = (c: AgentClient): Promise<unknown> => c.list("", { maxEntries: 3 });
    const entry = text(LIST_ENTRY);
    const cases: Case[] = [
      ...allFields("list-end", LIST_END, (t) => ndjson(entry, t), run),
      ...allFields("list-entry", LIST_ENTRY, (t) => ndjson(t, END_LIST), run),
      ...formCases(
        "list-entry",
        [...LIST_ENTRY, ["special", '"fifo"']],
        "special",
        (t) => ndjson(t, END_LIST),
        run,
      ),
      ...["a/b", "/a", "../a", "a/../b", "a//b", "a/./b", "", "a\\u0000b", "é"].map((p) => ({
        label: `list-path/${p}`,
        reply: ndjson(withField(LIST_ENTRY, "path", JSON.stringify(p)), END_LIST),
        run,
      })),
      {
        label: "list/under-a-folder",
        reply: ndjson(
          withField(LIST_ENTRY, "path", '"d/a"'),
          withField(LIST_ENTRY, "path", '"x/a"'),
          END_LIST,
        ),
        run: (c) => c.list("d", {}),
      },
      {
        label: "list/ticks-and-done-lines",
        reply: ndjson(
          '{"tick":true}',
          entry,
          '{"done":0}',
          '{"done":""}',
          '{"done":[]}',
          '{"done":"false"}',
          "{}",
        ),
        run,
      },
      { label: "list/error-line", reply: ndjson('{"error":"denied","message":"m"}'), run },
      { label: "list/error-line-no-message", reply: ndjson('{"error":"denied"}'), run },
      { label: "list/no-end", reply: ndjson(entry), run },
      { label: "list/too-many-entries", reply: ndjson(entry, entry, entry, entry), run },
      { label: "list/line-not-an-object", reply: ndjson("[1]"), run },
      { label: "list/line-not-json", reply: ndjson("{nope"), run },
      {
        label: "list/own-__proto__-entry",
        reply: ndjson(`{"__proto__":{"done":true},${entry.slice(1)}`, END_LIST),
        run,
      },
      {
        label: "list/own-constructor-entry",
        reply: ndjson(`{"constructor":5,${entry.slice(1)}`, END_LIST),
        run,
      },
      {
        label: "list/end-with-own-__proto__",
        reply: ndjson(entry, `{"__proto__":{"errors":9},${END_LIST.slice(1)}`),
        run,
      },
    ];
    await check("list", cases);
  });

  it("grep: the file name and fields of a hit, the end frame", async () => {
    const search = (c: AgentClient): Promise<unknown> => c.grep(["a"], "x", { maxHits: 2 });
    const filesOnly = (c: AgentClient): Promise<unknown> =>
      c.grep(["a"], "x", { maxHits: 2, filesOnly: true });
    const hit = text(GREP_HIT);
    const end = text(GREP_END);
    const started = '{"started":true}';
    const cases: Case[] = [
      ...allFields("grep-end", [...GREP_END, ["timed_out", "false"]], (t) => ndjson(started, hit, t), search),
      ...allFields(
        "grep-hit",
        [...GREP_HIT, ["match_start", "0"], ["match_end", "1"]],
        (t) => ndjson(started, t, end),
        search,
      ),
      ...formCases("grep-file-only", [["file", '"a"']], "file", (t) => ndjson(started, t, end), filesOnly),
      ...formCases("grep-file-only", [["file", '"a"']], "extra", (t) => ndjson(started, t, end), filesOnly),
      ...formCases("grep-started", [["started", "true"]], "started", (t) => ndjson(t, hit, end), search),
      { label: "grep/no-opener", reply: ndjson(hit, end), run: search },
      { label: "grep/line-without-marker", reply: ndjson(started, '{"line":1}', end), run: search },
      { label: "grep/tick", reply: ndjson(started, '{"tick":true}', hit, end), run: search },
      {
        label: "grep/error-line",
        reply: ndjson(started, '{"error":"bad_regex","message":"m"}'),
        run: search,
      },
      { label: "grep/too-many-hits", reply: ndjson(hit, hit, hit), run: search },
      { label: "grep/no-end", reply: ndjson(hit), run: search },
      {
        label: "grep/own-__proto__-hit",
        reply: ndjson(started, `{"__proto__":{"done":true},${hit.slice(1)}`, end),
        run: search,
      },
      {
        label: "grep/full-hit-in-files-only-mode",
        reply: ndjson(started, hit, end),
        run: filesOnly,
      },
      {
        label: "grep/files-only-line-in-full-mode",
        reply: ndjson(started, '{"file":"a"}', end),
        run: search,
      },
    ];
    await check("grep", cases);
  });

  it("readmany: opener, item, skip code and end", async () => {
    const read = (c: AgentClient): Promise<unknown> => c.readMany(["a", "b"], { maxFile: 4 });
    const item = text(READ_MANY_ITEM);
    const end = '{"done":true}';
    const cases: Case[] = [
      ...formCases(
        "readmany-done",
        [["done", "true"]],
        "done",
        (t) => ndjson('{"started":true}', item, t),
        read,
      ),
      ...formCases("readmany-started", [["started", "true"]], "started", (t) => ndjson(t, item, end), read),
      ...allFields("readmany-item", READ_MANY_ITEM, (t) => ndjson('{"started":true}', t, end), read),
      ...allFields(
        "readmany-skip",
        [
          ["path", '"a"'],
          ["skip", '"too_large"'],
        ],
        (t) => ndjson('{"started":true}', t, end),
        read,
      ),
      ...[
        "eA",
        "eA=",
        "e",
        "e===",
        "eA==eA==",
        "eA==\\n",
        "====",
        "eA==x",
        "%%%%",
        "eHh4eHg=",
        "",
        "eHh4eA==",
      ].map((b) => ({
        label: `readmany-b64-text/${b}`,
        reply: ndjson('{"started":true}', `{"path":"a","b64":"${b}"}`, end),
        run: read,
      })),
      {
        label: "readmany/skip-and-item",
        reply: ndjson('{"started":true}', '{"path":"a","skip":"not_found"}', item.replace('"a"', '"b"'), end),
        run: read,
      },
      { label: "readmany/duplicate-path", reply: ndjson(item, item, end), run: read },
      { label: "readmany/no-end", reply: ndjson(item), run: read },
      { label: "readmany/error-line", reply: ndjson('{"error":"internal","message":"m"}'), run: read },
    ];
    await check("readmany", cases);
  });

  it("refusals (status 400 and above): code, message and extras", async () => {
    const write = (c: AgentClient): Promise<unknown> => c.write("a", Buffer.from("x"), {});
    const cases: Case[] = [
      ...allFields("refusal", REFUSAL, (t) => json(t, 412), write),
      ...["x".repeat(100), "__proto__", "é".repeat(70)].map((v) => ({
        label: `refusal/long-error/${v.slice(0, 4)}${v.length}`,
        reply: json(withField(REFUSAL, "error", JSON.stringify(v)), 412),
        run: write,
      })),
      {
        label: `refusal/long-message/600`,
        reply: json(withField(REFUSAL, "message", JSON.stringify("x".repeat(600))), 409),
        run: write,
      },
      ...["", "nope", "[1]", "{", "1", "null"].map((body) => ({
        label: `refusal/body/${body}`,
        reply: json(body, 500),
        run: write,
      })),
      {
        label: "refusal/body-over-64k",
        reply: json(`{"error":"x","pad":"${"p".repeat(70000)}"}`, 500),
        run: write,
      },
      {
        label: "refusal/own-__proto__",
        reply: json('{"error":"e","__proto__":{"error":"x"}}', 400),
        run: write,
      },
      { label: "refusal/status-404-no-error", reply: json('{"message":"m"}', 404), run: write },
      {
        label: "refusal/job-not-running-data",
        reply: json('{"error":"job_not_running","message":"fini","state":"exited"}', 409),
        run: (c) => c.jobsKill({ id: "j-0000000a" }),
      },
      {
        label: "refusal/read-changed-with-stat",
        reply: json(`{"error":"changed","message":"x","stat":${text(READ_STAT)}}`, 412),
        run: (c) => c.read("a", { expectSize: "1" }),
      },
    ];
    await check("refusal", cases);
  });

  it("single-object frames: hello, write, append, fsop, extract, changes begin, jobs start and kill", async () => {
    const calls: [string, Base, (c: AgentClient) => Promise<unknown>][] = [
      ["write", WRITE_RESULT, (c) => c.write("a", Buffer.from("x"), {})],
      ["append", [["size", '"7"']], (c) => c.append("a", Buffer.from("x"), {})],
      ["fsop-du", FSOP_DU, (c) => c.fsop("du", { path: "a" })],
      [
        "extract",
        EXTRACT_RESULT,
        (c) => c.extract("a", Buffer.from("x"), { maxBytes: 1, maxFile: 1, maxMembers: 1 }),
      ],
      ["changes-begin", CHANGES_BEGIN, (c) => c.changesBegin([])],
      ["jobs-start", JOB_STARTED, (c) => c.jobsStart({ id: "j-0000000a", command: "true" })],
      ["jobs-kill", JOB_KILLED, (c) => c.jobsKill({ id: "j-0000000a" })],
      [
        "hello",
        [
          ["agent", '"elpis"'],
          ["version", '"v-test"'],
          ["pid", "1"],
        ],
        (c) => c.hello(),
      ],
    ];
    const junk = [
      '{"__proto__":{"x":1},"a":1}',
      "{}",
      "[1]",
      '"x"',
      "7",
      "null",
      "",
      "{",
      "   ",
      '{"a":NaN}',
    ];
    const cases: Case[] = calls.flatMap(([name, base, run]) => [
      { label: `single/${name}/complete`, reply: json(text(base)), run },
      ...allFields(`single/${name}`, base, (t) => json(t), run),
      ...junk.map((t, i) => ({ label: `single/${name}/junk-${i}`, reply: json(t), run })),
    ]);
    cases.push({
      label: "single/fsop-remove-and-rename",
      reply: json('{"ok":true,"removed":0}'),
      run: async (c) => [await c.fsop("remove", { path: "a" }), await c.fsop("mkdir", { path: "a" })],
    });
    await check("single", cases);
  });

  it("append chunk: the size field", async () => {
    const run = (c: AgentClient): Promise<unknown> =>
      sandboxAppendChunk(c, "a.part", Buffer.from("x"), { truncate: false });
    await check(
      "append",
      formCases("append-size", [["size", '"7"']], "size", (t) => json(t), run),
    );
  });

  it("clear: the failed and removed counts", async () => {
    const run = (c: AgentClient): Promise<unknown> => sandboxClear(c, 1);
    const base: Base = [
      ["ok", "true"],
      ["removed", "3"],
      ["failed", "0"],
    ];
    await check(
      "clear",
      allFields("clear", base, (t) => json(t), run),
    );
  });

  it("stat mtime: the mtime_ns of the single entry", async () => {
    const run = (c: AgentClient): Promise<unknown> => sandboxStatMtime(c, "a");
    const cases: Case[] = [
      ...formCases("stat-mtime", STAT_FILE, "mtime_ns", (t) => json(`{"entries":[${t}]}`), run),
      ...["-1", "-1000000001", "1764000000123456789", "9007199254740993", "0"].map((v) => ({
        label: `stat-mtime/value/${v}`,
        reply: json(`{"entries":[${withField(STAT_FILE, "mtime_ns", JSON.stringify(v))}]}`),
        run,
      })),
      {
        label: "stat-mtime/two-entries",
        reply: json(`{"entries":[${text(STAT_FILE)},${text(STAT_FILE)}]}`),
        run,
      },
      { label: "stat-mtime/no-entries", reply: json('{"entries":[]}'), run },
      { label: "stat-mtime/entry-not-object", reply: json('{"entries":[7]}'), run },
      { label: "stat-mtime/entry-null", reply: json('{"entries":[null]}'), run },
      { label: "stat-mtime/missing-entry", reply: json('{"entries":[{"path":"a","kind":"missing"}]}'), run },
      { label: "stat-mtime/refusal", reply: json('{"error":"denied","message":"m"}', 403), run },
    ];
    await check("stat-mtime", cases);
  });

  it("find repos: path and kind of the listed entries", async () => {
    const run = (c: AgentClient): Promise<unknown> => findRepos(c, {});
    const base: Base = [
      ["path", '"p/.git"'],
      ["kind", '"dir"'],
      ["size", '"0"'],
      ["mtime_ns", '"1764000000123456789"'],
      ["mode", "493"],
    ];
    const entry = (path: string, kind: string): string =>
      text(
        base.map(
          ([k, v]) =>
            [k, k === "path" ? JSON.stringify(path) : k === "kind" ? JSON.stringify(kind) : v] as const,
        ),
      );
    const cases: Case[] = [
      ...allFields("repos", base, (t) => ndjson(t, END_LIST), run),
      {
        label: "repos/mixed",
        reply: ndjson(
          entry("b/.git", "file"),
          entry("a/.git", "dir"),
          entry("c/.gitx", "dir"),
          entry(".git", "dir"),
          entry("a/b/.git", "dir"),
          entry("d/.git", "link"),
          END_LIST,
        ),
        run,
      },
    ];
    await check("repos", cases);
  });

  it("git: returncode, streams and counters", async () => {
    const run = (c: AgentClient): Promise<unknown> => c.git("", ["status"], { maxOut: 2 });
    const cases: Case[] = [
      ...allFields("git", GIT_RESULT, (t) => json(t), run),
      ...["-1", "124", "9007199254740993", "1e3", "2.0"].map((v) => ({
        label: `git/returncode-value/${v}`,
        reply: json(withField(GIT_RESULT, "returncode", v)),
        run,
      })),
      ...['"12"', '" 12 "', '"1_0"', '"1.5"', '"0x1"', '"+5"', "1e3", "-0", "9007199254740993", "1e400"].map(
        (v) => ({
          label: `git/duration-value/${v}`,
          reply: json(withField(GIT_RESULT, "duration_ms", v)),
          run,
        }),
      ),
      ...['"false"', '"0"', '"no"', "[0]", '{"a":0}', "0.0", "-0"].map((v) => ({
        label: `git/flags-value/${v}`,
        reply: json(
          withField(
            GIT_RESULT.map(([k, x]) => [k, k === "truncated" ? v : x] as const),
            "timed_out",
            v,
          ),
        ),
        run,
      })),
      ...trapped("git", text(GIT_RESULT), (t) => json(t), run),
    ];
    await check("git", cases);
  });

  it("changes: begin, the lines of the end stream and the end frame", async () => {
    const run = (c: AgentClient): Promise<unknown> => c.changesEnd("id1", { maxFiles: 2 });
    const line = text(CHANGES_LINE);
    const other =
      '{"path":"l","change":"created","kind":"link","before":{"state":"absent"},"after":{"kind":"link","target":"t"}}';
    const cases: Case[] = [
      ...allFields("changes-end", CHANGES_END, (t) => ndjson(line, t), run),
      ...allFields("changes-line", CHANGES_LINE, (t) => ndjson(t, text(CHANGES_END)), run),
      ...formCases("changes-line", CHANGES_LINE, "kind", (t) => ndjson(t, text(CHANGES_END)), run),
      ...["absent", "unknown", "too_big", "other", ""].map((s) => ({
        label: `changes-state/${s}`,
        reply: ndjson(withField(CHANGES_LINE, "after", `{"state":"${s}"}`), text(CHANGES_END)),
        run,
      })),
      { label: "changes/other-kinds", reply: ndjson(other, line, text(CHANGES_END)), run },
      {
        label: "changes/other-kind-without-target",
        reply: ndjson(other.replace(',"target":"t"', ""), text(CHANGES_END)),
        run,
      },
      { label: "changes/error-line", reply: ndjson('{"error":"not_found","message":"expired"}'), run },
      { label: "changes/too-many", reply: ndjson(line, line, line), run },
      { label: "changes/no-end", reply: ndjson(line), run },
      {
        label: "changes/path-outside",
        reply: ndjson(withField(CHANGES_LINE, "path", '"../x"'), text(CHANGES_END)),
        run,
      },
      {
        label: "changes/own-__proto__",
        reply: ndjson(`{"__proto__":{"done":true},${line.slice(1)}`, text(CHANGES_END)),
        run,
      },
    ];
    await check("changes-end", cases);
  });

  it("jobs status and list: the list, each card, one bad card among good ones", async () => {
    const status = (c: AgentClient): Promise<unknown> => c.jobsStatus("");
    const list = (c: AgentClient): Promise<unknown> => c.jobsList();
    const card = text(CARD);
    const other = withField(CARD, "id", '"j-0000000b"');
    const cases: Case[] = [
      ...formCases("jobs-status", [["jobs", `[${card}]`]], "jobs", (t) => json(t), status),
      ...formCases("jobs-list", [["jobs", `[${card}]`]], "jobs", (t) => json(t), list),
      ...allFields("jobs-card", CARD, (t) => json(`{"jobs":[${t}]}`), status),
      ...[
        "j-0000000a",
        "j-0000000A",
        "j-0000000",
        "j-00000000a",
        "j-0000000g",
        " j-0000000a",
        "j-0000000a\\n",
        "J-0000000a",
      ].map((id) => ({
        label: `jobs-id/${id}`,
        reply: json(`{"jobs":[${withField(CARD, "id", JSON.stringify(id))}]}`),
        run: status,
      })),
      {
        label: "jobs/elements-not-objects",
        reply: json(`{"jobs":[1,null,"j-0000000a",[],${card}]}`),
        run: status,
      },
      {
        label: "jobs/one-bad-card-among-good-ones",
        reply: json(`{"jobs":[${card},${withField(CARD, "log_lines", "-1")},${other}]}`),
        run: list,
      },
      {
        label: "jobs/huge-pid",
        reply: json(`{"jobs":[${withField(CARD, "pid", "123456789012345678901234567890")},${other}]}`),
        run: list,
      },
      {
        label: "jobs/card-own-__proto__",
        reply: json(`{"jobs":[{"__proto__":{"id":"x"},${card.slice(1)}]}`),
        run: status,
      },
    ];
    await check("jobs-status", cases);
  });

  it("jobs watch: the end frame, each event, an unreadable event skipped with the cursor moving on", async () => {
    const watch = (c: AgentClient): Promise<unknown> => c.jobsWatch(0, { waitS: 1 });
    const event = text(EVENT);
    const end = text(WATCH_END);
    const cases: Case[] = [
      ...allFields("watch-end", WATCH_END, (t) => ndjson('{"tick":true}', event, t), watch),
      ...allFields("watch-event", EVENT, (t) => ndjson(t, end), watch),
      ...["j-0000000a", "j-zzzzzzzz", "j-0000000", "J-0000000A"].map((id) => ({
        label: `watch-job-id/${id}`,
        reply: ndjson(withField(EVENT, "job_id", JSON.stringify(id)), end),
        run: watch,
      })),
      ...["0", "-1", "9007199254740993", "3.0", "3.5", "true"].map((seq) => ({
        label: `watch-seq/${seq}`,
        reply: ndjson(withField(EVENT, "seq", seq), end),
        run: watch,
      })),
      ...["0", "-1", "9007199254740993", "123456789012345678901234567890", "4.0", "4.5", "true"].map((v) => ({
        label: `watch-last-seq/${v}`,
        reply: ndjson(withField(WATCH_END, "last_seq", v)),
        run: watch,
      })),
      {
        label: "watch/unreadable-event-skipped",
        reply: ndjson(
          event,
          '{"seq":5,"job_id":"j-0000000a"}',
          withField(EVENT, "seq", "6"),
          withField(WATCH_END, "last_seq", "6"),
        ),
        run: watch,
      },
      {
        label: "watch/only-an-unreadable-event",
        reply: ndjson('{"seq":5,"job_id":"j-0000000a"}', withField(WATCH_END, "last_seq", "5")),
        run: watch,
      },
      { label: "watch/error-line", reply: ndjson('{"error":"internal","message":"m"}'), run: watch },
      { label: "watch/no-end", reply: ndjson(event), run: watch },
      {
        label: "watch/event-own-__proto__",
        reply: ndjson(`{"__proto__":{"seq":9},${event.slice(1)}`, end),
        run: watch,
      },
    ];
    await check("jobs-watch", cases);
  });

  /** Binary archive frames: kind letter, 4-byte length, body. */
  const frame = (kind: "J" | "D", body: string | Buffer): Buffer => {
    const b = Buffer.isBuffer(body) ? body : Buffer.from(body, "utf8");
    const n = Buffer.alloc(4);
    n.writeUInt32BE(b.length);
    return Buffer.concat([Buffer.from(kind, "latin1"), n, b]);
  };
  const stream = (...frames: Buffer[]): Reply => ({
    headers: { "content-type": "application/x-elpis-frames" },
    body: Buffer.concat(frames),
  });
  const archive = async (c: AgentClient): Promise<unknown> => {
    const a = await c.archive(["a"], { maxBytes: 100, maxFiles: 5, format: "raw" });
    const seen: unknown[] = [];
    try {
      for await (const x of a) seen.push(x);
      return { start: a.debut, items: seen, end: a.fin };
    } finally {
      await a.fermer();
    }
  };

  it("archive frames: start, entry, progress, end, error and skipped items", async () => {
    const end = text(ARCHIVE_END);
    const entry = text(ARCHIVE_ENTRY);
    const afterStart = (...frames: string[]): Reply =>
      stream(frame("J", ARCHIVE_START), ...frames.map((f) => frame("J", f)));
    const errorBase: Base = [
      ["error", '"too_large"'],
      ["message", '"m"'],
    ];
    const longSkipped = `[{"path":"${"p".repeat(5000)}","error":"${"e".repeat(100)}"},{"path":"q","error":"changed"}]`;
    const cases: Case[] = [
      ...allFields(
        "archive-start",
        ARCHIVE_START_BASE,
        (t) => stream(frame("J", t), frame("J", end)),
        archive,
      ),
      ...allFields(
        "archive-entry",
        ARCHIVE_ENTRY,
        (t) => stream(frame("J", ARCHIVE_START), frame("J", t), frame("D", "abc"), frame("J", end)),
        archive,
      ),
      ...allFields("archive-progress", ARCHIVE_PROGRESS, (t) => afterStart(t, end), archive),
      ...allFields("archive-incomplete", ARCHIVE_INCOMPLETE, (t) => afterStart(t, end), archive),
      ...allFields("archive-end", ARCHIVE_END, (t) => afterStart(t), archive),
      ...allFields("archive-error", errorBase, (t) => afterStart(t), archive),
      { label: "archive/start-missing-frame", reply: stream(frame("D", "abc")), run: archive },
      {
        label: "archive/more-bytes-than-announced",
        reply: stream(
          frame("J", ARCHIVE_START),
          frame("J", withField(ARCHIVE_ENTRY, "size", '"2"')),
          frame("D", "abc"),
        ),
        run: archive,
      },
      {
        label: "archive/progress-and-incomplete-frames",
        reply: afterStart(text(ARCHIVE_PROGRESS), text(ARCHIVE_INCOMPLETE), end),
        run: archive,
      },
      { label: "archive/interrupted", reply: afterStart(entry), run: archive },
      {
        label: "archive/long-skipped-list-is-truncated",
        reply: afterStart(withField(ARCHIVE_END, "skipped", longSkipped)),
        run: archive,
      },
      {
        label: "archive/over-1000-skipped",
        reply: afterStart(
          withField(ARCHIVE_END, "skipped", `[${Array(1001).fill('{"path":"p","error":"e"}').join(",")}]`),
        ),
        run: async (c) => {
          const a = await c.archive(["a"], { maxBytes: 100, maxFiles: 5, format: "raw" });
          try {
            for await (const x of a) void x;
            const skipped = a.fin?.skipped;
            return Array.isArray(skipped) ? skipped.length : null;
          } finally {
            await a.fermer();
          }
        },
      },
      { label: "archive/unknown-frame", reply: afterStart('{"hello":true}', end), run: archive },
      { label: "archive/done-false", reply: afterStart('{"done":false}', end), run: archive },
      {
        label: "archive/bad-frame-kind",
        reply: stream(Buffer.from("X\u0000\u0000\u0000\u0001z", "latin1")),
        run: archive,
      },
      {
        label: "archive/own-__proto__-end",
        reply: afterStart(`{"__proto__":{"files":9},${end.slice(1)}`),
        run: archive,
      },
    ];
    await check("archive", cases);
  });

  it("entry and summary checks of an archive, called directly", () => {
    const read = (t: string): unknown => objetJson(Buffer.from(t));
    // BEGIN ADAPTER
    const checkEntry = (raw: unknown, max: number): unknown => {
      const f = parseFrame(archiveItemSchema, raw, "trame JSON invalide");
      if (!("entry" in f)) throw new Error("not an entry");
      return entreeValide(f, max);
    };
    const checkEnd = (raw: unknown): unknown =>
      bilanArchive(parseFrame(archiveDoneSchema, raw, "trame JSON invalide"));
    // END ADAPTER
    const out: Record<string, string> = {};
    const note = (label: string, f: () => unknown): void => {
      try {
        out[label] = `ok ${show(f())}`;
      } catch (e) {
        out[label] =
          e instanceof AgentError
            ? `AgentError ${e.code} | ${e.message}`
            : `${(e as Error).constructor.name} ${(e as Error).message}`;
      }
    };
    for (const [field] of ARCHIVE_ENTRY)
      for (const [name, raw] of FORMS)
        note(`entry/${field}/${name}`, () => checkEntry(read(withField(ARCHIVE_ENTRY, field, raw)), 100));
    for (const n of [
      "a",
      "a/b",
      "/a",
      "../a",
      "a/../b",
      "a//b",
      "",
      "a\\u0000b",
      "é".repeat(2049),
      "é".repeat(2048),
    ])
      note(`entry-name/${n.slice(0, 6)}${n.length}`, () =>
        checkEntry(read(withField(ARCHIVE_ENTRY, "entry", JSON.stringify(n))), 100),
      );
    for (const k of ["dir", "link", "other", "File", "missing"])
      note(`entry-kind/${k}`, () =>
        checkEntry(read(withField(ARCHIVE_ENTRY, "kind", JSON.stringify(k))), 100),
      );
    for (const [label, size, max] of [
      ["size-at-limit", "100", 100],
      ["size-over-limit", "101", 100],
      ["size-no-limit-2^50", "1125899906842624", 0],
      ["size-no-limit-over-2^50", "1125899906842625", 0],
      ["size-huge", "9007199254740993", 0],
    ] as const)
      note(`entry-limit/${label}`, () =>
        checkEntry(read(withField(ARCHIVE_ENTRY, "size", JSON.stringify(size))), max),
      );
    for (const [label, mtime] of [
      ["mtime-2^100", "1267650600228229401496703205376"],
      ["mtime-over-2^100", "1267650600228229401496703205377"],
      ["mtime-neg-2^100", "-1267650600228229401496703205376"],
      ["mtime-neg-over-2^100", "-1267650600228229401496703205377"],
    ] as const)
      note(`entry-limit/${label}`, () =>
        checkEntry(read(withField(ARCHIVE_ENTRY, "mtime_ns", JSON.stringify(mtime))), 100),
      );
    for (const [label, mode] of [
      ["mode-7777", "4095"],
      ["mode-over", "4096"],
      ["mode-neg", "-1"],
    ] as const)
      note(`entry-limit/${label}`, () => checkEntry(read(withField(ARCHIVE_ENTRY, "mode", mode)), 100));
    note("entry/own-__proto__", () =>
      checkEntry(read(`{"__proto__":{"entry":"x"},${text(ARCHIVE_ENTRY).slice(1)}`), 100),
    );
    note("entry/extra-keys-dropped", () => checkEntry(read(withField(ARCHIVE_ENTRY, "extra", "1")), 100));
    for (const [field] of ARCHIVE_END)
      for (const [name, raw] of FORMS)
        note(`end/${field}/${name}`, () => checkEnd(read(withField(ARCHIVE_END, field, raw))));
    note("end/own-__proto__", () => checkEnd(read(`{"__proto__":{"files":9},${text(ARCHIVE_END).slice(1)}`)));
    note("end/1001-skipped", () => {
      const r = checkEnd(
        read(
          withField(ARCHIVE_END, "skipped", `[${Array(1001).fill('{"path":"p","error":"e"}').join(",")}]`),
        ),
      );
      return (r as { skipped: unknown[] }).skipped.length;
    });
    note("end/skipped-text-bounds", () =>
      checkEnd(
        read(
          withField(
            ARCHIVE_END,
            "skipped",
            `[{"path":"${"p".repeat(5000)}","error":"${"e".repeat(100)}"},{"path":"é","error":"é"}]`,
          ),
        ),
      ),
    );
    if (process.env["DUMP_FRAMES"]) {
      process.stdout.write(`@@GROUP direct\n${JSON.stringify(out)}\n`);
      return;
    }
    expect(out).toEqual(EXPECTED["direct"]);
  });

  it("JSON object reading: own __proto__ and constructor keys, numbers as JSON.parse reads them", () => {
    const out: Record<string, string> = {};
    for (const t of [
      '{"__proto__":{"done":true}}',
      '{"constructor":{"x":1},"toString":2}',
      '{"a":1,"a":2}',
      '{"a":9007199254740993,"b":-9007199254740993,"c":9007199254740992,"d":1e21,"e":1.0,"f":-0.0,"g":1E2}',
      '{"a":"\\ud800"}',
      "[]",
    ]) {
      const d = objetJson(Buffer.from(t));
      out[t] =
        d === null
          ? "null"
          : `${show(d)} own-proto=${Object.hasOwn(d, "__proto__")} plain=${Object.getPrototypeOf(d) === Object.prototype}`;
    }
    if (process.env["DUMP_FRAMES"]) {
      process.stdout.write(`@@GROUP json\n${JSON.stringify(out)}\n`);
      return;
    }
    expect(out).toEqual(EXPECTED["json"]);
  });
});

/** Outcome of every case. A row changes only where a frame schema refuses what the agent cannot send. */
// Changed (F4.2b): a whole JSON number in a field the agent writes as decimal text (size, mtime_ns, ino, bytes) is the form of an older agent, refused as `agent_outdated` (it was `bad_response`); the editor's HTTP refusal then sends the user to the administrator.
const EXPECTED: Record<string, Record<string, string>> = {
  stat: {
    "stat/entries/absent": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/entries/null": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/entries/str": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/entries/numstr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/entries/truetext": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/entries/emptystr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/entries/int": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/entries/neg": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/entries/zero": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/entries/one": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/entries/float": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/entries/intfloat": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/entries/true": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/entries/false": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/entries/big": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/entries/negbig": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/entries/arr": "ok []",
    "stat/entries/arr1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/entries/obj": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/entries/obj1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/path/absent": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/path/null": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/path/str":
      'ok [{dev:65,ino:"9007199254740993",kind:"file",link:false,mode:420,mtime_ns:"1764000000123456789",path:"abc",size:"3"}]',
    "stat-entry/path/numstr":
      'ok [{dev:65,ino:"9007199254740993",kind:"file",link:false,mode:420,mtime_ns:"1764000000123456789",path:"7",size:"3"}]',
    "stat-entry/path/truetext":
      'ok [{dev:65,ino:"9007199254740993",kind:"file",link:false,mode:420,mtime_ns:"1764000000123456789",path:"true",size:"3"}]',
    "stat-entry/path/emptystr":
      'ok [{dev:65,ino:"9007199254740993",kind:"file",link:false,mode:420,mtime_ns:"1764000000123456789",path:"",size:"3"}]',
    "stat-entry/path/int": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/path/neg": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/path/zero": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/path/one": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/path/float": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/path/intfloat": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/path/true": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/path/false": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/path/big": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/path/negbig": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/path/arr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/path/arr1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/path/obj": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/path/obj1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/link/absent": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/link/null": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/link/str": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/link/numstr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/link/truetext": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/link/emptystr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/link/int": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/link/neg": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/link/zero": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/link/one": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/link/float": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/link/intfloat": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/link/true":
      'ok [{dev:65,ino:"9007199254740993",kind:"file",link:true,mode:420,mtime_ns:"1764000000123456789",path:"a",size:"3"}]',
    "stat-entry/link/false":
      'ok [{dev:65,ino:"9007199254740993",kind:"file",link:false,mode:420,mtime_ns:"1764000000123456789",path:"a",size:"3"}]',
    "stat-entry/link/big": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/link/negbig": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/link/arr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/link/arr1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/link/obj": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/link/obj1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/absent": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/null": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/str": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/numstr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/truetext": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/emptystr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/int": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/neg": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/zero": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/one": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/float": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/intfloat": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/true": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/false": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/big": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/negbig": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/arr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/arr1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/obj": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/obj1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/size/absent": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/size/null": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/size/str": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/size/numstr":
      'ok [{dev:65,ino:"9007199254740993",kind:"file",link:false,mode:420,mtime_ns:"1764000000123456789",path:"a",size:"7"}]',
    "stat-entry/size/truetext": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/size/emptystr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/size/int": "AgentError agent_outdated | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/size/neg": "AgentError agent_outdated | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/size/zero": "AgentError agent_outdated | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/size/one": "AgentError agent_outdated | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/size/float": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/size/intfloat": "AgentError agent_outdated | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/size/true": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/size/false": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/size/big": "AgentError agent_outdated | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/size/negbig": "AgentError agent_outdated | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/size/arr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/size/arr1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/size/obj": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/size/obj1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mtime_ns/absent": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mtime_ns/null": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mtime_ns/str": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mtime_ns/numstr":
      'ok [{dev:65,ino:"9007199254740993",kind:"file",link:false,mode:420,mtime_ns:"7",path:"a",size:"3"}]',
    "stat-entry/mtime_ns/truetext": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mtime_ns/emptystr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mtime_ns/int": "AgentError agent_outdated | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mtime_ns/neg": "AgentError agent_outdated | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mtime_ns/zero": "AgentError agent_outdated | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mtime_ns/one": "AgentError agent_outdated | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mtime_ns/float": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mtime_ns/intfloat": "AgentError agent_outdated | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mtime_ns/true": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mtime_ns/false": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mtime_ns/big": "AgentError agent_outdated | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mtime_ns/negbig": "AgentError agent_outdated | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mtime_ns/arr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mtime_ns/arr1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mtime_ns/obj": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mtime_ns/obj1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mode/absent": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mode/null": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mode/str": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mode/numstr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mode/truetext": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mode/emptystr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mode/int":
      'ok [{dev:65,ino:"9007199254740993",kind:"file",link:false,mode:7,mtime_ns:"1764000000123456789",path:"a",size:"3"}]',
    "stat-entry/mode/neg":
      'ok [{dev:65,ino:"9007199254740993",kind:"file",link:false,mode:-3,mtime_ns:"1764000000123456789",path:"a",size:"3"}]',
    "stat-entry/mode/zero":
      'ok [{dev:65,ino:"9007199254740993",kind:"file",link:false,mode:0,mtime_ns:"1764000000123456789",path:"a",size:"3"}]',
    "stat-entry/mode/one":
      'ok [{dev:65,ino:"9007199254740993",kind:"file",link:false,mode:1,mtime_ns:"1764000000123456789",path:"a",size:"3"}]',
    "stat-entry/mode/float": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mode/intfloat":
      'ok [{dev:65,ino:"9007199254740993",kind:"file",link:false,mode:7,mtime_ns:"1764000000123456789",path:"a",size:"3"}]',
    "stat-entry/mode/true": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mode/false": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mode/big": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mode/negbig": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mode/arr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mode/arr1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mode/obj": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mode/obj1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/ino/absent": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/ino/null": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/ino/str": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/ino/numstr":
      'ok [{dev:65,ino:"7",kind:"file",link:false,mode:420,mtime_ns:"1764000000123456789",path:"a",size:"3"}]',
    "stat-entry/ino/truetext": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/ino/emptystr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/ino/int": "AgentError agent_outdated | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/ino/neg": "AgentError agent_outdated | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/ino/zero": "AgentError agent_outdated | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/ino/one": "AgentError agent_outdated | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/ino/float": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/ino/intfloat": "AgentError agent_outdated | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/ino/true": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/ino/false": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/ino/big": "AgentError agent_outdated | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/ino/negbig": "AgentError agent_outdated | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/ino/arr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/ino/arr1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/ino/obj": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/ino/obj1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/dev/absent": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/dev/null": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/dev/str": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/dev/numstr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/dev/truetext": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/dev/emptystr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/dev/int":
      'ok [{dev:7,ino:"9007199254740993",kind:"file",link:false,mode:420,mtime_ns:"1764000000123456789",path:"a",size:"3"}]',
    "stat-entry/dev/neg": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/dev/zero":
      'ok [{dev:0,ino:"9007199254740993",kind:"file",link:false,mode:420,mtime_ns:"1764000000123456789",path:"a",size:"3"}]',
    "stat-entry/dev/one":
      'ok [{dev:1,ino:"9007199254740993",kind:"file",link:false,mode:420,mtime_ns:"1764000000123456789",path:"a",size:"3"}]',
    "stat-entry/dev/float": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/dev/intfloat":
      'ok [{dev:7,ino:"9007199254740993",kind:"file",link:false,mode:420,mtime_ns:"1764000000123456789",path:"a",size:"3"}]',
    "stat-entry/dev/true": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/dev/false": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/dev/big": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/dev/negbig": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/dev/arr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/dev/arr1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/dev/obj": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/dev/obj1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/sha256/null": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/sha256/str":
      'ok [{dev:65,ino:"9007199254740993",kind:"file",link:false,mode:420,mtime_ns:"1764000000123456789",path:"a",sha256:"abc",size:"3"}]',
    "stat-entry/sha256/numstr":
      'ok [{dev:65,ino:"9007199254740993",kind:"file",link:false,mode:420,mtime_ns:"1764000000123456789",path:"a",sha256:"7",size:"3"}]',
    "stat-entry/sha256/truetext":
      'ok [{dev:65,ino:"9007199254740993",kind:"file",link:false,mode:420,mtime_ns:"1764000000123456789",path:"a",sha256:"true",size:"3"}]',
    "stat-entry/sha256/emptystr":
      'ok [{dev:65,ino:"9007199254740993",kind:"file",link:false,mode:420,mtime_ns:"1764000000123456789",path:"a",sha256:"",size:"3"}]',
    "stat-entry/sha256/int": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/sha256/neg": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/sha256/zero": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/sha256/one": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/sha256/float": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/sha256/intfloat": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/sha256/true": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/sha256/false": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/sha256/big": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/sha256/negbig": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/sha256/arr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/sha256/arr1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/sha256/obj": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/sha256/obj1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-special/fifo":
      'ok [{dev:65,ino:"9007199254740993",kind:"file",link:false,mode:420,mtime_ns:"1764000000123456789",path:"a",size:"3",special:"fifo"}]',
    "stat-special/socket":
      'ok [{dev:65,ino:"9007199254740993",kind:"file",link:false,mode:420,mtime_ns:"1764000000123456789",path:"a",size:"3",special:"socket"}]',
    "stat-special/char_device":
      'ok [{dev:65,ino:"9007199254740993",kind:"file",link:false,mode:420,mtime_ns:"1764000000123456789",path:"a",size:"3",special:"char_device"}]',
    "stat-special/block_device":
      'ok [{dev:65,ino:"9007199254740993",kind:"file",link:false,mode:420,mtime_ns:"1764000000123456789",path:"a",size:"3",special:"block_device"}]',
    "stat-special/other": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-special/": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/elements-not-objects": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/missing-error-and-link-entries":
      'ok [{kind:"missing",path:"a"},{error:"denied",kind:"error",message:"m",path:"b"},{kind:"link",link:true,outside:true,path:"c",target:"t"},{kind:"link",link:true,path:"d",target:"t"},{dev:1,ino:"1",kind:"dir",link:true,mode:493,mtime_ns:"1",path:"e",size:"0",target:"t"}]',
    "stat/own-__proto__":
      'ok [{dev:65,ino:"9007199254740993",kind:"file",link:false,mode:420,mtime_ns:"1764000000123456789",path:"a",size:"3"}]',
    "stat/own-constructor":
      'ok [{dev:65,ino:"9007199254740993",kind:"file",link:false,mode:420,mtime_ns:"1764000000123456789",path:"a",size:"3"}]',
    "stat/not-an-object/[1]": "AgentError bad_response | objet JSON attendu | 0 | {}",
    'stat/not-an-object/"x"': "AgentError bad_response | objet JSON attendu | 0 | {}",
    "stat/not-an-object/1": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "stat/not-an-object/null": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "stat/not-an-object/": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "stat/not-an-object/{": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "stat/not-an-object/[]": "AgentError bad_response | objet JSON attendu | 0 | {}",
  },
  "write-precondition": {
    "write-precondition/exact":
      'ok ["1764000000123456789","path=a&max=1&if_mtime_ns=1764000000123456789",{created:false,mtime_ns:"1764000000999999999",sha256:"ab",size:"1",written:1}]',
  },
  read: {
    "read-header/normal":
      'ok {data:buf("hello"),stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"}}',
    "read-header/absent": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/empty": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/array": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/scalar": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/null": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/invalid": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/float-ints": "AgentError agent_outdated | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/nan": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/own-__proto__":
      'ok {data:buf("hello"),stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"}}',
    "read-header/forms": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/size/absent": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/size/null": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/size/str": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/size/numstr":
      'ok {data:buf("hello"),stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"7"}}',
    "read-header/size/truetext": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/size/emptystr": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/size/int": "AgentError agent_outdated | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/size/neg": "AgentError agent_outdated | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/size/zero": "AgentError agent_outdated | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/size/one": "AgentError agent_outdated | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/size/float": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/size/intfloat": "AgentError agent_outdated | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/size/true": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/size/false": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/size/big": "AgentError agent_outdated | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/size/negbig": "AgentError agent_outdated | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/size/arr": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/size/arr1": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/size/obj": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/size/obj1": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/mtime_ns/absent": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/mtime_ns/null": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/mtime_ns/str": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/mtime_ns/numstr":
      'ok {data:buf("hello"),stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"7",size:"5"}}',
    "read-header/mtime_ns/truetext": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/mtime_ns/emptystr": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/mtime_ns/int": "AgentError agent_outdated | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/mtime_ns/neg": "AgentError agent_outdated | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/mtime_ns/zero": "AgentError agent_outdated | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/mtime_ns/one": "AgentError agent_outdated | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/mtime_ns/float": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/mtime_ns/intfloat": "AgentError agent_outdated | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/mtime_ns/true": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/mtime_ns/false": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/mtime_ns/big": "AgentError agent_outdated | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/mtime_ns/negbig": "AgentError agent_outdated | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/mtime_ns/arr": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/mtime_ns/arr1": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/mtime_ns/obj": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/mtime_ns/obj1": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/ino/absent": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/ino/null": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/ino/str": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/ino/numstr":
      'ok {data:buf("hello"),stat:{dev:65,ino:"7",mode:420,mtime_ns:"1764000000123456789",size:"5"}}',
    "read-header/ino/truetext": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/ino/emptystr": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/ino/int": "AgentError agent_outdated | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/ino/neg": "AgentError agent_outdated | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/ino/zero": "AgentError agent_outdated | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/ino/one": "AgentError agent_outdated | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/ino/float": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/ino/intfloat": "AgentError agent_outdated | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/ino/true": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/ino/false": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/ino/big": "AgentError agent_outdated | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/ino/negbig": "AgentError agent_outdated | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/ino/arr": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/ino/arr1": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/ino/obj": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/ino/obj1": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/dev/absent": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/dev/null": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/dev/str": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/dev/numstr": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/dev/truetext": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/dev/emptystr": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/dev/int":
      'ok {data:buf("hello"),stat:{dev:7,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"}}',
    "read-header/dev/neg": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/dev/zero":
      'ok {data:buf("hello"),stat:{dev:0,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"}}',
    "read-header/dev/one":
      'ok {data:buf("hello"),stat:{dev:1,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"}}',
    "read-header/dev/float": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/dev/intfloat":
      'ok {data:buf("hello"),stat:{dev:7,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"}}',
    "read-header/dev/true": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/dev/false": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/dev/big": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/dev/negbig": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/dev/arr": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/dev/arr1": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/dev/obj": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/dev/obj1": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/mode/absent": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/mode/null": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/mode/str": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/mode/numstr": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/mode/truetext": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/mode/emptystr": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/mode/int":
      'ok {data:buf("hello"),stat:{dev:65,ino:"9007199254740993",mode:7,mtime_ns:"1764000000123456789",size:"5"}}',
    "read-header/mode/neg":
      'ok {data:buf("hello"),stat:{dev:65,ino:"9007199254740993",mode:-3,mtime_ns:"1764000000123456789",size:"5"}}',
    "read-header/mode/zero":
      'ok {data:buf("hello"),stat:{dev:65,ino:"9007199254740993",mode:0,mtime_ns:"1764000000123456789",size:"5"}}',
    "read-header/mode/one":
      'ok {data:buf("hello"),stat:{dev:65,ino:"9007199254740993",mode:1,mtime_ns:"1764000000123456789",size:"5"}}',
    "read-header/mode/float": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/mode/intfloat":
      'ok {data:buf("hello"),stat:{dev:65,ino:"9007199254740993",mode:7,mtime_ns:"1764000000123456789",size:"5"}}',
    "read-header/mode/true": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/mode/false": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/mode/big": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/mode/negbig": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/mode/arr": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/mode/arr1": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/mode/obj": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/mode/obj1": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/refusal-changed":
      'AgentError changed | x | 412 | {stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"}}',
  },
  list: {
    "list-end/done/absent": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/done/null": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/done/str": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/done/numstr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/done/truetext": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/done/emptystr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/done/int": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/done/neg": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/done/zero": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/done/one": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/done/float": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/done/intfloat": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/done/true":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:"1764000000123456789",path:"a",size:"1"}],errors:0,truncated:false}',
    "list-end/done/false": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/done/big": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/done/negbig": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/done/arr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/done/arr1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/done/obj": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/done/obj1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/truncated/absent": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/truncated/null": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/truncated/str": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/truncated/numstr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/truncated/truetext": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/truncated/emptystr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/truncated/int": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/truncated/neg": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/truncated/zero": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/truncated/one": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/truncated/float": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/truncated/intfloat": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/truncated/true":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:"1764000000123456789",path:"a",size:"1"}],errors:0,truncated:true}',
    "list-end/truncated/false":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:"1764000000123456789",path:"a",size:"1"}],errors:0,truncated:false}',
    "list-end/truncated/big": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/truncated/negbig": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/truncated/arr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/truncated/arr1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/truncated/obj": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/truncated/obj1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/errors/absent": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/errors/null": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/errors/str": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/errors/numstr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/errors/truetext": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/errors/emptystr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/errors/int":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:"1764000000123456789",path:"a",size:"1"}],errors:7,truncated:false}',
    "list-end/errors/neg": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/errors/zero":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:"1764000000123456789",path:"a",size:"1"}],errors:0,truncated:false}',
    "list-end/errors/one":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:"1764000000123456789",path:"a",size:"1"}],errors:1,truncated:false}',
    "list-end/errors/float": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/errors/intfloat":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:"1764000000123456789",path:"a",size:"1"}],errors:7,truncated:false}',
    "list-end/errors/true": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/errors/false": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/errors/big": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/errors/negbig": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/errors/arr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/errors/arr1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/errors/obj": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/errors/obj1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/undecodable/absent": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/undecodable/null": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/undecodable/str": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/undecodable/numstr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/undecodable/truetext": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/undecodable/emptystr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/undecodable/int":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:"1764000000123456789",path:"a",size:"1"}],errors:0,truncated:false}',
    "list-end/undecodable/neg": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/undecodable/zero":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:"1764000000123456789",path:"a",size:"1"}],errors:0,truncated:false}',
    "list-end/undecodable/one":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:"1764000000123456789",path:"a",size:"1"}],errors:0,truncated:false}',
    "list-end/undecodable/float": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/undecodable/intfloat":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:"1764000000123456789",path:"a",size:"1"}],errors:0,truncated:false}',
    "list-end/undecodable/true": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/undecodable/false": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/undecodable/big": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/undecodable/negbig": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/undecodable/arr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/undecodable/arr1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/undecodable/obj": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/undecodable/obj1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/count/absent": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/count/null": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/count/str": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/count/numstr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/count/truetext": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/count/emptystr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/count/int":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:"1764000000123456789",path:"a",size:"1"}],errors:0,truncated:false}',
    "list-end/count/neg": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/count/zero":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:"1764000000123456789",path:"a",size:"1"}],errors:0,truncated:false}',
    "list-end/count/one":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:"1764000000123456789",path:"a",size:"1"}],errors:0,truncated:false}',
    "list-end/count/float": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/count/intfloat":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:"1764000000123456789",path:"a",size:"1"}],errors:0,truncated:false}',
    "list-end/count/true": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/count/false": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/count/big": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/count/negbig": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/count/arr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/count/arr1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/count/obj": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/count/obj1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/path/absent": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/path/null": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/path/str":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:"1764000000123456789",path:"abc",size:"1"}],errors:0,truncated:false}',
    "list-entry/path/numstr":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:"1764000000123456789",path:"7",size:"1"}],errors:0,truncated:false}',
    "list-entry/path/truetext":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:"1764000000123456789",path:"true",size:"1"}],errors:0,truncated:false}',
    "list-entry/path/emptystr": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list-entry/path/int": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/path/neg": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/path/zero": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/path/one": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/path/float": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/path/intfloat": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/path/true": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/path/false": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/path/big": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/path/negbig": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/path/arr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/path/arr1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/path/obj": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/path/obj1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/absent": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/null": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/str": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/numstr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/truetext": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/emptystr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/int": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/neg": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/zero": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/one": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/float": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/intfloat": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/true": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/false": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/big": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/negbig": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/arr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/arr1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/obj": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/obj1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/size/absent": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/size/null": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/size/str": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/size/numstr":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:"1764000000123456789",path:"a",size:"7"}],errors:0,truncated:false}',
    "list-entry/size/truetext": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/size/emptystr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/size/int": "AgentError agent_outdated | ligne de liste invalide | 0 | {}",
    "list-entry/size/neg": "AgentError agent_outdated | ligne de liste invalide | 0 | {}",
    "list-entry/size/zero": "AgentError agent_outdated | ligne de liste invalide | 0 | {}",
    "list-entry/size/one": "AgentError agent_outdated | ligne de liste invalide | 0 | {}",
    "list-entry/size/float": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/size/intfloat": "AgentError agent_outdated | ligne de liste invalide | 0 | {}",
    "list-entry/size/true": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/size/false": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/size/big": "AgentError agent_outdated | ligne de liste invalide | 0 | {}",
    "list-entry/size/negbig": "AgentError agent_outdated | ligne de liste invalide | 0 | {}",
    "list-entry/size/arr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/size/arr1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/size/obj": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/size/obj1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mtime_ns/absent": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mtime_ns/null": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mtime_ns/str": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mtime_ns/numstr":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:"7",path:"a",size:"1"}],errors:0,truncated:false}',
    "list-entry/mtime_ns/truetext": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mtime_ns/emptystr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mtime_ns/int": "AgentError agent_outdated | ligne de liste invalide | 0 | {}",
    "list-entry/mtime_ns/neg": "AgentError agent_outdated | ligne de liste invalide | 0 | {}",
    "list-entry/mtime_ns/zero": "AgentError agent_outdated | ligne de liste invalide | 0 | {}",
    "list-entry/mtime_ns/one": "AgentError agent_outdated | ligne de liste invalide | 0 | {}",
    "list-entry/mtime_ns/float": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mtime_ns/intfloat": "AgentError agent_outdated | ligne de liste invalide | 0 | {}",
    "list-entry/mtime_ns/true": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mtime_ns/false": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mtime_ns/big": "AgentError agent_outdated | ligne de liste invalide | 0 | {}",
    "list-entry/mtime_ns/negbig": "AgentError agent_outdated | ligne de liste invalide | 0 | {}",
    "list-entry/mtime_ns/arr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mtime_ns/arr1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mtime_ns/obj": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mtime_ns/obj1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mode/absent": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mode/null": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mode/str": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mode/numstr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mode/truetext": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mode/emptystr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mode/int":
      'ok {entries:[{kind:"file",mode:7,mtime_ns:"1764000000123456789",path:"a",size:"1"}],errors:0,truncated:false}',
    "list-entry/mode/neg":
      'ok {entries:[{kind:"file",mode:-3,mtime_ns:"1764000000123456789",path:"a",size:"1"}],errors:0,truncated:false}',
    "list-entry/mode/zero":
      'ok {entries:[{kind:"file",mode:0,mtime_ns:"1764000000123456789",path:"a",size:"1"}],errors:0,truncated:false}',
    "list-entry/mode/one":
      'ok {entries:[{kind:"file",mode:1,mtime_ns:"1764000000123456789",path:"a",size:"1"}],errors:0,truncated:false}',
    "list-entry/mode/float": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mode/intfloat":
      'ok {entries:[{kind:"file",mode:7,mtime_ns:"1764000000123456789",path:"a",size:"1"}],errors:0,truncated:false}',
    "list-entry/mode/true": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mode/false": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mode/big": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mode/negbig": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mode/arr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mode/arr1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mode/obj": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mode/obj1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/special/absent":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:"1764000000123456789",path:"a",size:"1"}],errors:0,truncated:false}',
    "list-entry/special/null": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/special/str": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/special/numstr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/special/truetext": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/special/emptystr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/special/int": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/special/neg": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/special/zero": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/special/one": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/special/float": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/special/intfloat": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/special/true": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/special/false": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/special/big": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/special/negbig": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/special/arr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/special/arr1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/special/obj": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/special/obj1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-path/a/b":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:"1764000000123456789",path:"a/b",size:"1"}],errors:0,truncated:false}',
    "list-path//a": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list-path/../a": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list-path/a/../b": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list-path/a//b": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list-path/a/./b": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list-path/": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list-path/a\\u0000b":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:"1764000000123456789",path:"a\\\\u0000b",size:"1"}],errors:0,truncated:false}',
    "list-path/\u00e9":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:"1764000000123456789",path:"\u00e9",size:"1"}],errors:0,truncated:false}',
    "list/under-a-folder": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list/ticks-and-done-lines": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list/error-line": "AgentError denied | m | 0 | {}",
    "list/error-line-no-message": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list/no-end": "AgentError bad_response | liste interrompue | 0 | {}",
    "list/too-many-entries": "AgentError bad_response | plus d'entr\u00e9es que demand\u00e9 | 0 | {}",
    "list/line-not-an-object": "AgentError bad_response | ligne NDJSON invalide | 0 | {}",
    "list/line-not-json": "AgentError bad_response | ligne NDJSON invalide | 0 | {}",
    "list/own-__proto__-entry":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:"1764000000123456789",path:"a",size:"1"}],errors:0,truncated:false}',
    "list/own-constructor-entry":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:"1764000000123456789",path:"a",size:"1"}],errors:0,truncated:false}',
    "list/end-with-own-__proto__":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:"1764000000123456789",path:"a",size:"1"}],errors:0,truncated:false}',
  },
  grep: {
    "grep-end/done/absent": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/done/null": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/done/str": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/done/numstr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/done/truetext": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/done/emptystr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/done/int": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/done/neg": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/done/zero": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/done/one": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/done/float": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/done/intfloat": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/done/true":
      'ok [[{col:1,file:"a",line:1,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0,timed_out:false}]',
    "grep-end/done/false": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/done/big": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/done/negbig": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/done/arr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/done/arr1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/done/obj": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/done/obj1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/hits_truncated/absent": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/hits_truncated/null": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/hits_truncated/str": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/hits_truncated/numstr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/hits_truncated/truetext": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/hits_truncated/emptystr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/hits_truncated/int": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/hits_truncated/neg": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/hits_truncated/zero": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/hits_truncated/one": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/hits_truncated/float": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/hits_truncated/intfloat": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/hits_truncated/true":
      'ok [[{col:1,file:"a",line:1,text:"x"}],{done:true,hits_truncated:true,skipped_binary:0,skipped_large:0,timed_out:false}]',
    "grep-end/hits_truncated/false":
      'ok [[{col:1,file:"a",line:1,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0,timed_out:false}]',
    "grep-end/hits_truncated/big": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/hits_truncated/negbig": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/hits_truncated/arr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/hits_truncated/arr1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/hits_truncated/obj": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/hits_truncated/obj1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_large/absent": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_large/null": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_large/str": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_large/numstr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_large/truetext": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_large/emptystr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_large/int":
      'ok [[{col:1,file:"a",line:1,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:7,timed_out:false}]',
    "grep-end/skipped_large/neg": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_large/zero":
      'ok [[{col:1,file:"a",line:1,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0,timed_out:false}]',
    "grep-end/skipped_large/one":
      'ok [[{col:1,file:"a",line:1,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:1,timed_out:false}]',
    "grep-end/skipped_large/float": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_large/intfloat":
      'ok [[{col:1,file:"a",line:1,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:7,timed_out:false}]',
    "grep-end/skipped_large/true": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_large/false": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_large/big": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_large/negbig": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_large/arr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_large/arr1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_large/obj": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_large/obj1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_binary/absent": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_binary/null": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_binary/str": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_binary/numstr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_binary/truetext": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_binary/emptystr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_binary/int":
      'ok [[{col:1,file:"a",line:1,text:"x"}],{done:true,hits_truncated:false,skipped_binary:7,skipped_large:0,timed_out:false}]',
    "grep-end/skipped_binary/neg": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_binary/zero":
      'ok [[{col:1,file:"a",line:1,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0,timed_out:false}]',
    "grep-end/skipped_binary/one":
      'ok [[{col:1,file:"a",line:1,text:"x"}],{done:true,hits_truncated:false,skipped_binary:1,skipped_large:0,timed_out:false}]',
    "grep-end/skipped_binary/float": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_binary/intfloat":
      'ok [[{col:1,file:"a",line:1,text:"x"}],{done:true,hits_truncated:false,skipped_binary:7,skipped_large:0,timed_out:false}]',
    "grep-end/skipped_binary/true": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_binary/false": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_binary/big": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_binary/negbig": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_binary/arr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_binary/arr1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_binary/obj": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_binary/obj1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/timed_out/absent":
      'ok [[{col:1,file:"a",line:1,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-end/timed_out/null": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/timed_out/str": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/timed_out/numstr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/timed_out/truetext": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/timed_out/emptystr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/timed_out/int": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/timed_out/neg": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/timed_out/zero": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/timed_out/one": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/timed_out/float": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/timed_out/intfloat": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/timed_out/true":
      'ok [[{col:1,file:"a",line:1,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0,timed_out:true}]',
    "grep-end/timed_out/false":
      'ok [[{col:1,file:"a",line:1,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0,timed_out:false}]',
    "grep-end/timed_out/big": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/timed_out/negbig": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/timed_out/arr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/timed_out/arr1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/timed_out/obj": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/timed_out/obj1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/file/absent": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/file/null": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/file/str": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "grep-hit/file/numstr": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "grep-hit/file/truetext": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "grep-hit/file/emptystr": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "grep-hit/file/int": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/file/neg": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/file/zero": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/file/one": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/file/float": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/file/intfloat": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/file/true": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/file/false": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/file/big": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/file/negbig": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/file/arr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/file/arr1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/file/obj": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/file/obj1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/line/absent": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/line/null": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/line/str": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/line/numstr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/line/truetext": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/line/emptystr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/line/int":
      'ok [[{col:1,file:"a",line:7,match_end:1,match_start:0,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/line/neg": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/line/zero":
      'ok [[{col:1,file:"a",line:0,match_end:1,match_start:0,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/line/one":
      'ok [[{col:1,file:"a",line:1,match_end:1,match_start:0,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/line/float": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/line/intfloat":
      'ok [[{col:1,file:"a",line:7,match_end:1,match_start:0,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/line/true": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/line/false": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/line/big": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/line/negbig": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/line/arr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/line/arr1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/line/obj": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/line/obj1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/col/absent": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/col/null": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/col/str": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/col/numstr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/col/truetext": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/col/emptystr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/col/int":
      'ok [[{col:7,file:"a",line:1,match_end:1,match_start:0,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/col/neg": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/col/zero":
      'ok [[{col:0,file:"a",line:1,match_end:1,match_start:0,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/col/one":
      'ok [[{col:1,file:"a",line:1,match_end:1,match_start:0,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/col/float": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/col/intfloat":
      'ok [[{col:7,file:"a",line:1,match_end:1,match_start:0,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/col/true": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/col/false": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/col/big": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/col/negbig": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/col/arr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/col/arr1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/col/obj": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/col/obj1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/text/absent": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/text/null": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/text/str":
      'ok [[{col:1,file:"a",line:1,match_end:1,match_start:0,text:"abc"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/text/numstr":
      'ok [[{col:1,file:"a",line:1,match_end:1,match_start:0,text:"7"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/text/truetext":
      'ok [[{col:1,file:"a",line:1,match_end:1,match_start:0,text:"true"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/text/emptystr":
      'ok [[{col:1,file:"a",line:1,match_end:1,match_start:0,text:""}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/text/int": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/text/neg": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/text/zero": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/text/one": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/text/float": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/text/intfloat": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/text/true": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/text/false": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/text/big": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/text/negbig": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/text/arr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/text/arr1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/text/obj": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/text/obj1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_start/absent":
      'ok [[{col:1,file:"a",line:1,match_end:1,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/match_start/null": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_start/str": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_start/numstr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_start/truetext": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_start/emptystr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_start/int":
      'ok [[{col:1,file:"a",line:1,match_end:1,match_start:7,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/match_start/neg": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_start/zero":
      'ok [[{col:1,file:"a",line:1,match_end:1,match_start:0,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/match_start/one":
      'ok [[{col:1,file:"a",line:1,match_end:1,match_start:1,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/match_start/float": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_start/intfloat":
      'ok [[{col:1,file:"a",line:1,match_end:1,match_start:7,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/match_start/true": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_start/false": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_start/big": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_start/negbig": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_start/arr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_start/arr1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_start/obj": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_start/obj1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_end/absent":
      'ok [[{col:1,file:"a",line:1,match_start:0,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/match_end/null": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_end/str": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_end/numstr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_end/truetext": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_end/emptystr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_end/int":
      'ok [[{col:1,file:"a",line:1,match_end:7,match_start:0,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/match_end/neg": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_end/zero":
      'ok [[{col:1,file:"a",line:1,match_end:0,match_start:0,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/match_end/one":
      'ok [[{col:1,file:"a",line:1,match_end:1,match_start:0,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/match_end/float": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_end/intfloat":
      'ok [[{col:1,file:"a",line:1,match_end:7,match_start:0,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/match_end/true": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_end/false": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_end/big": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_end/negbig": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_end/arr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_end/arr1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_end/obj": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_end/obj1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-file-only/file/absent": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-file-only/file/null": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-file-only/file/str": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "grep-file-only/file/numstr": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "grep-file-only/file/truetext": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "grep-file-only/file/emptystr": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "grep-file-only/file/int": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-file-only/file/neg": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-file-only/file/zero": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-file-only/file/one": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-file-only/file/float": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-file-only/file/intfloat": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-file-only/file/true": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-file-only/file/false": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-file-only/file/big": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-file-only/file/negbig": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-file-only/file/arr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-file-only/file/arr1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-file-only/file/obj": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-file-only/file/obj1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-file-only/extra/absent":
      'ok [[{file:"a"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-file-only/extra/null":
      'ok [[{file:"a"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-file-only/extra/str":
      'ok [[{file:"a"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-file-only/extra/numstr":
      'ok [[{file:"a"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-file-only/extra/truetext":
      'ok [[{file:"a"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-file-only/extra/emptystr":
      'ok [[{file:"a"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-file-only/extra/int":
      'ok [[{file:"a"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-file-only/extra/neg":
      'ok [[{file:"a"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-file-only/extra/zero":
      'ok [[{file:"a"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-file-only/extra/one":
      'ok [[{file:"a"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-file-only/extra/float":
      'ok [[{file:"a"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-file-only/extra/intfloat":
      'ok [[{file:"a"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-file-only/extra/true":
      'ok [[{file:"a"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-file-only/extra/false":
      'ok [[{file:"a"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-file-only/extra/big":
      'ok [[{file:"a"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-file-only/extra/negbig":
      'ok [[{file:"a"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-file-only/extra/arr":
      'ok [[{file:"a"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-file-only/extra/arr1":
      'ok [[{file:"a"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-file-only/extra/obj":
      'ok [[{file:"a"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-file-only/extra/obj1":
      'ok [[{file:"a"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-started/started/absent": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-started/started/null": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-started/started/str": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-started/started/numstr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-started/started/truetext": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-started/started/emptystr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-started/started/int": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-started/started/neg": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-started/started/zero": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-started/started/one": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-started/started/float": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-started/started/intfloat": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-started/started/true":
      'ok [[{col:1,file:"a",line:1,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-started/started/false": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-started/started/big": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-started/started/negbig": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-started/started/arr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-started/started/arr1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-started/started/obj": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-started/started/obj1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep/no-opener":
      'ok [[{col:1,file:"a",line:1,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep/line-without-marker": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep/tick":
      'ok [[{col:1,file:"a",line:1,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep/error-line": "AgentError bad_regex | m | 0 | {}",
    "grep/too-many-hits": "AgentError bad_response | plus de lignes que demand\u00e9 | 0 | {}",
    "grep/no-end": "AgentError bad_response | recherche interrompue | 0 | {}",
    "grep/own-__proto__-hit":
      'ok [[{col:1,file:"a",line:1,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep/full-hit-in-files-only-mode":
      'ok [[{file:"a"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep/files-only-line-in-full-mode": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
  },
  readmany: {
    "readmany-done/done/absent": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-done/done/null": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-done/done/str": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-done/done/numstr": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-done/done/truetext": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-done/done/emptystr": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-done/done/int": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-done/done/neg": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-done/done/zero": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-done/done/one": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-done/done/float": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-done/done/intfloat": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-done/done/true": 'ok map("a"=>buf("x"))',
    "readmany-done/done/false": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-done/done/big": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-done/done/negbig": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-done/done/arr": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-done/done/arr1": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-done/done/obj": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-done/done/obj1": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-started/started/absent": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-started/started/null": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-started/started/str": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-started/started/numstr": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-started/started/truetext": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-started/started/emptystr": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-started/started/int": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-started/started/neg": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-started/started/zero": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-started/started/one": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-started/started/float": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-started/started/intfloat": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-started/started/true": 'ok map("a"=>buf("x"))',
    "readmany-started/started/false": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-started/started/big": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-started/started/negbig": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-started/started/arr": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-started/started/arr1": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-started/started/obj": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-started/started/obj1": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-item/path/absent": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-item/path/null": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-item/path/str": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-item/path/numstr": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-item/path/truetext": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-item/path/emptystr": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-item/path/int": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-item/path/neg": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-item/path/zero": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-item/path/one": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-item/path/float": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-item/path/intfloat": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-item/path/true": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-item/path/false": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-item/path/big": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-item/path/negbig": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-item/path/arr": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-item/path/arr1": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-item/path/obj": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-item/path/obj1": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-item/b64/absent": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-item/b64/null": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-item/b64/str": "AgentError bad_response | base64 invalide | 0 | {}",
    "readmany-item/b64/numstr": "AgentError bad_response | base64 invalide | 0 | {}",
    "readmany-item/b64/truetext": 'ok map("a"=>buf("\ufffd\ufffd\ufffd"))',
    "readmany-item/b64/emptystr": 'ok map("a"=>buf(""))',
    "readmany-item/b64/int": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-item/b64/neg": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-item/b64/zero": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-item/b64/one": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-item/b64/float": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-item/b64/intfloat": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-item/b64/true": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-item/b64/false": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-item/b64/big": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-item/b64/negbig": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-item/b64/arr": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-item/b64/arr1": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-item/b64/obj": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-item/b64/obj1": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-skip/path/absent": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-skip/path/null": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-skip/path/str": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-skip/path/numstr": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-skip/path/truetext": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-skip/path/emptystr": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-skip/path/int": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-skip/path/neg": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-skip/path/zero": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-skip/path/one": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-skip/path/float": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-skip/path/intfloat": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-skip/path/true": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-skip/path/false": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-skip/path/big": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-skip/path/negbig": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-skip/path/arr": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-skip/path/arr1": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-skip/path/obj": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-skip/path/obj1": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-skip/skip/absent": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-skip/skip/null": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-skip/skip/str": 'ok map("a"=>null)',
    "readmany-skip/skip/numstr": 'ok map("a"=>null)',
    "readmany-skip/skip/truetext": 'ok map("a"=>null)',
    "readmany-skip/skip/emptystr": 'ok map("a"=>null)',
    "readmany-skip/skip/int": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-skip/skip/neg": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-skip/skip/zero": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-skip/skip/one": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-skip/skip/float": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-skip/skip/intfloat": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-skip/skip/true": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-skip/skip/false": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-skip/skip/big": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-skip/skip/negbig": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-skip/skip/arr": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-skip/skip/arr1": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-skip/skip/obj": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-skip/skip/obj1": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-b64-text/eA": "AgentError bad_response | base64 invalide | 0 | {}",
    "readmany-b64-text/eA=": "AgentError bad_response | base64 invalide | 0 | {}",
    "readmany-b64-text/e": "AgentError bad_response | base64 invalide | 0 | {}",
    "readmany-b64-text/e===": "AgentError bad_response | base64 invalide | 0 | {}",
    "readmany-b64-text/eA==eA==": "AgentError bad_response | base64 invalide | 0 | {}",
    "readmany-b64-text/eA==\\n": "AgentError bad_response | base64 invalide | 0 | {}",
    "readmany-b64-text/====": "AgentError bad_response | base64 invalide | 0 | {}",
    "readmany-b64-text/eA==x": "AgentError bad_response | base64 invalide | 0 | {}",
    "readmany-b64-text/%%%%": "AgentError bad_response | base64 invalide | 0 | {}",
    "readmany-b64-text/eHh4eHg=": "AgentError bad_response | fichier plus gros que demand\u00e9 | 0 | {}",
    "readmany-b64-text/": 'ok map("a"=>buf(""))',
    "readmany-b64-text/eHh4eA==": 'ok map("a"=>buf("xxxx"))',
    "readmany/skip-and-item": 'ok map("a"=>null,"b"=>buf("x"))',
    "readmany/duplicate-path": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany/no-end": "AgentError bad_response | lecture interrompue | 0 | {}",
    "readmany/error-line": "AgentError internal | m | 0 | {}",
  },
  refusal: {
    "refusal/error/absent":
      'AgentError http_412 | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/error/null":
      'AgentError http_412 | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/error/str":
      'AgentError abc | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/error/numstr":
      'AgentError 7 | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/error/truetext":
      'AgentError true | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/error/emptystr":
      'AgentError http_412 | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/error/int":
      'AgentError http_412 | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/error/neg":
      'AgentError http_412 | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/error/zero":
      'AgentError http_412 | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/error/one":
      'AgentError http_412 | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/error/float":
      'AgentError http_412 | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/error/intfloat":
      'AgentError http_412 | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/error/true":
      'AgentError http_412 | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/error/false":
      'AgentError http_412 | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/error/big":
      'AgentError http_412 | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/error/negbig":
      'AgentError http_412 | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/error/arr":
      'AgentError http_412 | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/error/arr1":
      'AgentError http_412 | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/error/obj":
      'AgentError http_412 | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/error/obj1":
      'AgentError http_412 | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/message/absent":
      'AgentError changed |  | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/message/null":
      'AgentError changed |  | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/message/str":
      'AgentError changed | abc | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/message/numstr":
      'AgentError changed | 7 | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/message/truetext":
      'AgentError changed | true | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/message/emptystr":
      'AgentError changed |  | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/message/int":
      'AgentError changed |  | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/message/neg":
      'AgentError changed |  | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/message/zero":
      'AgentError changed |  | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/message/one":
      'AgentError changed |  | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/message/float":
      'AgentError changed |  | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/message/intfloat":
      'AgentError changed |  | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/message/true":
      'AgentError changed |  | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/message/false":
      'AgentError changed |  | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/message/big":
      'AgentError changed |  | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/message/negbig":
      'AgentError changed |  | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/message/arr":
      'AgentError changed |  | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/message/arr1":
      'AgentError changed |  | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/message/obj":
      'AgentError changed |  | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/message/obj1":
      'AgentError changed |  | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/mtime_ns/absent":
      'AgentError changed | modified | 412 | {limit:"count",max:10,sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/mtime_ns/null":
      'AgentError changed | modified | 412 | {limit:"count",max:10,sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/mtime_ns/str":
      'AgentError changed | modified | 412 | {limit:"count",max:10,sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/mtime_ns/numstr":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"7",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/mtime_ns/truetext":
      'AgentError changed | modified | 412 | {limit:"count",max:10,sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/mtime_ns/emptystr":
      'AgentError changed | modified | 412 | {limit:"count",max:10,sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/mtime_ns/int":
      'AgentError changed | modified | 412 | {limit:"count",max:10,sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/mtime_ns/neg":
      'AgentError changed | modified | 412 | {limit:"count",max:10,sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/mtime_ns/zero":
      'AgentError changed | modified | 412 | {limit:"count",max:10,sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/mtime_ns/one":
      'AgentError changed | modified | 412 | {limit:"count",max:10,sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/mtime_ns/float":
      'AgentError changed | modified | 412 | {limit:"count",max:10,sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/mtime_ns/intfloat":
      'AgentError changed | modified | 412 | {limit:"count",max:10,sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/mtime_ns/true":
      'AgentError changed | modified | 412 | {limit:"count",max:10,sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/mtime_ns/false":
      'AgentError changed | modified | 412 | {limit:"count",max:10,sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/mtime_ns/big":
      'AgentError changed | modified | 412 | {limit:"count",max:10,sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/mtime_ns/negbig":
      'AgentError changed | modified | 412 | {limit:"count",max:10,sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/mtime_ns/arr":
      'AgentError changed | modified | 412 | {limit:"count",max:10,sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/mtime_ns/arr1":
      'AgentError changed | modified | 412 | {limit:"count",max:10,sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/mtime_ns/obj":
      'AgentError changed | modified | 412 | {limit:"count",max:10,sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/mtime_ns/obj1":
      'AgentError changed | modified | 412 | {limit:"count",max:10,sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/sha256/absent":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/sha256/null":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/sha256/str":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"abc",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/sha256/numstr":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"7",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/sha256/truetext":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"true",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/sha256/emptystr":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/sha256/int":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/sha256/neg":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/sha256/zero":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/sha256/one":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/sha256/float":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/sha256/intfloat":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/sha256/true":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/sha256/false":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/sha256/big":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/sha256/negbig":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/sha256/arr":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/sha256/arr1":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/sha256/obj":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/sha256/obj1":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/state/absent":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"}}',
    "refusal/state/null":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"}}',
    "refusal/state/str":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"abc"}',
    "refusal/state/numstr":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"7"}',
    "refusal/state/truetext":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"true"}',
    "refusal/state/emptystr":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:""}',
    "refusal/state/int":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"}}',
    "refusal/state/neg":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"}}',
    "refusal/state/zero":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"}}',
    "refusal/state/one":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"}}',
    "refusal/state/float":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"}}',
    "refusal/state/intfloat":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"}}',
    "refusal/state/true":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"}}',
    "refusal/state/false":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"}}',
    "refusal/state/big":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"}}',
    "refusal/state/negbig":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"}}',
    "refusal/state/arr":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"}}',
    "refusal/state/arr1":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"}}',
    "refusal/state/obj":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"}}',
    "refusal/state/obj1":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"}}',
    "refusal/limit/absent":
      'AgentError changed | modified | 412 | {max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/limit/null":
      'AgentError changed | modified | 412 | {max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/limit/str":
      'AgentError changed | modified | 412 | {limit:"abc",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/limit/numstr":
      'AgentError changed | modified | 412 | {limit:"7",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/limit/truetext":
      'AgentError changed | modified | 412 | {limit:"true",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/limit/emptystr":
      'AgentError changed | modified | 412 | {limit:"",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/limit/int":
      'AgentError changed | modified | 412 | {max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/limit/neg":
      'AgentError changed | modified | 412 | {max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/limit/zero":
      'AgentError changed | modified | 412 | {max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/limit/one":
      'AgentError changed | modified | 412 | {max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/limit/float":
      'AgentError changed | modified | 412 | {max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/limit/intfloat":
      'AgentError changed | modified | 412 | {max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/limit/true":
      'AgentError changed | modified | 412 | {max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/limit/false":
      'AgentError changed | modified | 412 | {max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/limit/big":
      'AgentError changed | modified | 412 | {max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/limit/negbig":
      'AgentError changed | modified | 412 | {max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/limit/arr":
      'AgentError changed | modified | 412 | {max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/limit/arr1":
      'AgentError changed | modified | 412 | {max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/limit/obj":
      'AgentError changed | modified | 412 | {max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/limit/obj1":
      'AgentError changed | modified | 412 | {max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/max/absent":
      'AgentError changed | modified | 412 | {limit:"count",mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/max/null":
      'AgentError changed | modified | 412 | {limit:"count",mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/max/str":
      'AgentError changed | modified | 412 | {limit:"count",mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/max/numstr":
      'AgentError changed | modified | 412 | {limit:"count",mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/max/truetext":
      'AgentError changed | modified | 412 | {limit:"count",mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/max/emptystr":
      'AgentError changed | modified | 412 | {limit:"count",mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/max/int":
      'AgentError changed | modified | 412 | {limit:"count",max:7,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/max/neg":
      'AgentError changed | modified | 412 | {limit:"count",mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/max/zero":
      'AgentError changed | modified | 412 | {limit:"count",max:0,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/max/one":
      'AgentError changed | modified | 412 | {limit:"count",max:1,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/max/float":
      'AgentError changed | modified | 412 | {limit:"count",mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/max/intfloat":
      'AgentError changed | modified | 412 | {limit:"count",max:7,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/max/true":
      'AgentError changed | modified | 412 | {limit:"count",mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/max/false":
      'AgentError changed | modified | 412 | {limit:"count",mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/max/big":
      'AgentError changed | modified | 412 | {limit:"count",mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/max/negbig":
      'AgentError changed | modified | 412 | {limit:"count",mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/max/arr":
      'AgentError changed | modified | 412 | {limit:"count",mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/max/arr1":
      'AgentError changed | modified | 412 | {limit:"count",mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/max/obj":
      'AgentError changed | modified | 412 | {limit:"count",mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/max/obj1":
      'AgentError changed | modified | 412 | {limit:"count",mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/stat/absent":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",state:"exited"}',
    "refusal/stat/null":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",state:"exited"}',
    "refusal/stat/str":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",state:"exited"}',
    "refusal/stat/numstr":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",state:"exited"}',
    "refusal/stat/truetext":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",state:"exited"}',
    "refusal/stat/emptystr":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",state:"exited"}',
    "refusal/stat/int":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",state:"exited"}',
    "refusal/stat/neg":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",state:"exited"}',
    "refusal/stat/zero":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",state:"exited"}',
    "refusal/stat/one":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",state:"exited"}',
    "refusal/stat/float":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",state:"exited"}',
    "refusal/stat/intfloat":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",state:"exited"}',
    "refusal/stat/true":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",state:"exited"}',
    "refusal/stat/false":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",state:"exited"}',
    "refusal/stat/big":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",state:"exited"}',
    "refusal/stat/negbig":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",state:"exited"}',
    "refusal/stat/arr":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",state:"exited"}',
    "refusal/stat/arr1":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",state:"exited"}',
    "refusal/stat/obj":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",state:"exited"}',
    "refusal/stat/obj1":
      'AgentError changed | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",state:"exited"}',
    "refusal/long-error/xxxx100":
      'AgentError xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/long-error/__pr9":
      'AgentError __proto__ | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/long-error/\u00e9\u00e9\u00e9\u00e970":
      'AgentError \u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9 | modified | 412 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/long-message/600":
      'AgentError changed | xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx | 409 | {limit:"count",max:10,mtime_ns:"1764000000123456789",sha256:"ab",stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"},state:"exited"}',
    "refusal/body/": "AgentError http_500 |  | 500 | {}",
    "refusal/body/nope": "AgentError http_500 |  | 500 | {}",
    "refusal/body/[1]": "AgentError http_500 |  | 500 | {}",
    "refusal/body/{": "AgentError http_500 |  | 500 | {}",
    "refusal/body/1": "AgentError http_500 |  | 500 | {}",
    "refusal/body/null": "AgentError http_500 |  | 500 | {}",
    "refusal/body-over-64k": "AgentError http_500 |  | 500 | {}",
    "refusal/own-__proto__": "AgentError e |  | 400 | {}",
    "refusal/status-404-no-error": "AgentError http_404 | m | 404 | {}",
    "refusal/job-not-running-data": 'AgentError job_not_running | fini | 409 | {state:"exited"}',
    "refusal/read-changed-with-stat":
      'AgentError changed | x | 412 | {stat:{dev:65,ino:"9007199254740993",mode:420,mtime_ns:"1764000000123456789",size:"5"}}',
  },
  single: {
    "single/write/complete":
      'ok {created:false,mtime_ns:"1764000000999999999",sha256:"ab",size:"1",written:1}',
    "single/write/size/absent": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/size/null": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/size/str": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/size/numstr":
      'ok {created:false,mtime_ns:"1764000000999999999",sha256:"ab",size:"7",written:1}',
    "single/write/size/truetext": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/size/emptystr": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/size/int": "AgentError agent_outdated | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/size/neg": "AgentError agent_outdated | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/size/zero": "AgentError agent_outdated | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/size/one": "AgentError agent_outdated | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/size/float": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/size/intfloat":
      "AgentError agent_outdated | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/size/true": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/size/false": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/size/big": "AgentError agent_outdated | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/size/negbig": "AgentError agent_outdated | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/size/arr": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/size/arr1": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/size/obj": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/size/obj1": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/sha256/absent": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/sha256/null": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/sha256/str":
      'ok {created:false,mtime_ns:"1764000000999999999",sha256:"abc",size:"1",written:1}',
    "single/write/sha256/numstr":
      'ok {created:false,mtime_ns:"1764000000999999999",sha256:"7",size:"1",written:1}',
    "single/write/sha256/truetext":
      'ok {created:false,mtime_ns:"1764000000999999999",sha256:"true",size:"1",written:1}',
    "single/write/sha256/emptystr":
      'ok {created:false,mtime_ns:"1764000000999999999",sha256:"",size:"1",written:1}',
    "single/write/sha256/int": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/sha256/neg": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/sha256/zero": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/sha256/one": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/sha256/float": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/sha256/intfloat":
      "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/sha256/true": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/sha256/false": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/sha256/big": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/sha256/negbig": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/sha256/arr": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/sha256/arr1": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/sha256/obj": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/sha256/obj1": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/mtime_ns/absent":
      "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/mtime_ns/null": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/mtime_ns/str": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/mtime_ns/numstr": 'ok {created:false,mtime_ns:"7",sha256:"ab",size:"1",written:1}',
    "single/write/mtime_ns/truetext":
      "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/mtime_ns/emptystr":
      "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/mtime_ns/int": "AgentError agent_outdated | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/mtime_ns/neg": "AgentError agent_outdated | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/mtime_ns/zero":
      "AgentError agent_outdated | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/mtime_ns/one": "AgentError agent_outdated | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/mtime_ns/float": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/mtime_ns/intfloat":
      "AgentError agent_outdated | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/mtime_ns/true": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/mtime_ns/false": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/mtime_ns/big": "AgentError agent_outdated | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/mtime_ns/negbig":
      "AgentError agent_outdated | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/mtime_ns/arr": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/mtime_ns/arr1": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/mtime_ns/obj": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/mtime_ns/obj1": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/created/absent": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/created/null": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/created/str": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/created/numstr": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/created/truetext":
      "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/created/emptystr":
      "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/created/int": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/created/neg": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/created/zero": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/created/one": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/created/float": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/created/intfloat":
      "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/created/true":
      'ok {created:true,mtime_ns:"1764000000999999999",sha256:"ab",size:"1",written:1}',
    "single/write/created/false":
      'ok {created:false,mtime_ns:"1764000000999999999",sha256:"ab",size:"1",written:1}',
    "single/write/created/big": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/created/negbig": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/created/arr": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/created/arr1": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/created/obj": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/created/obj1": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/written/absent": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/written/null": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/written/str": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/written/numstr": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/written/truetext":
      "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/written/emptystr":
      "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/written/int":
      'ok {created:false,mtime_ns:"1764000000999999999",sha256:"ab",size:"1",written:7}',
    "single/write/written/neg": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/written/zero":
      'ok {created:false,mtime_ns:"1764000000999999999",sha256:"ab",size:"1",written:0}',
    "single/write/written/one":
      'ok {created:false,mtime_ns:"1764000000999999999",sha256:"ab",size:"1",written:1}',
    "single/write/written/float": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/written/intfloat":
      'ok {created:false,mtime_ns:"1764000000999999999",sha256:"ab",size:"1",written:7}',
    "single/write/written/true": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/written/false": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/written/big": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/written/negbig": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/written/arr": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/written/arr1": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/written/obj": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/written/obj1": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/junk-0": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/junk-1": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "single/write/junk-2": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/write/junk-3": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/write/junk-4": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/write/junk-5": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/write/junk-6": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/write/junk-7": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/write/junk-8": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/write/junk-9": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/append/complete": 'ok {size:"7"}',
    "single/append/size/absent": "AgentError bad_response | r\u00e9ponse d'ajout invalide | 0 | {}",
    "single/append/size/null": "AgentError bad_response | r\u00e9ponse d'ajout invalide | 0 | {}",
    "single/append/size/str": "AgentError bad_response | r\u00e9ponse d'ajout invalide | 0 | {}",
    "single/append/size/numstr": 'ok {size:"7"}',
    "single/append/size/truetext": "AgentError bad_response | r\u00e9ponse d'ajout invalide | 0 | {}",
    "single/append/size/emptystr": "AgentError bad_response | r\u00e9ponse d'ajout invalide | 0 | {}",
    "single/append/size/int": "AgentError agent_outdated | r\u00e9ponse d'ajout invalide | 0 | {}",
    "single/append/size/neg": "AgentError agent_outdated | r\u00e9ponse d'ajout invalide | 0 | {}",
    "single/append/size/zero": "AgentError agent_outdated | r\u00e9ponse d'ajout invalide | 0 | {}",
    "single/append/size/one": "AgentError agent_outdated | r\u00e9ponse d'ajout invalide | 0 | {}",
    "single/append/size/float": "AgentError bad_response | r\u00e9ponse d'ajout invalide | 0 | {}",
    "single/append/size/intfloat": "AgentError agent_outdated | r\u00e9ponse d'ajout invalide | 0 | {}",
    "single/append/size/true": "AgentError bad_response | r\u00e9ponse d'ajout invalide | 0 | {}",
    "single/append/size/false": "AgentError bad_response | r\u00e9ponse d'ajout invalide | 0 | {}",
    "single/append/size/big": "AgentError agent_outdated | r\u00e9ponse d'ajout invalide | 0 | {}",
    "single/append/size/negbig": "AgentError agent_outdated | r\u00e9ponse d'ajout invalide | 0 | {}",
    "single/append/size/arr": "AgentError bad_response | r\u00e9ponse d'ajout invalide | 0 | {}",
    "single/append/size/arr1": "AgentError bad_response | r\u00e9ponse d'ajout invalide | 0 | {}",
    "single/append/size/obj": "AgentError bad_response | r\u00e9ponse d'ajout invalide | 0 | {}",
    "single/append/size/obj1": "AgentError bad_response | r\u00e9ponse d'ajout invalide | 0 | {}",
    "single/append/junk-0": "AgentError bad_response | r\u00e9ponse d'ajout invalide | 0 | {}",
    "single/append/junk-1": "AgentError bad_response | r\u00e9ponse d'ajout invalide | 0 | {}",
    "single/append/junk-2": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/append/junk-3": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/append/junk-4": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/append/junk-5": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/append/junk-6": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/append/junk-7": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/append/junk-8": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/append/junk-9": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/fsop-du/complete": 'ok {bytes:"3",complete:true,entries:1,ok:true}',
    "single/fsop-du/ok/absent": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/ok/null": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/ok/str": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/ok/numstr": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/ok/truetext": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/ok/emptystr": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/ok/int": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/ok/neg": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/ok/zero": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/ok/one": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/ok/float": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/ok/intfloat": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/ok/true": 'ok {bytes:"3",complete:true,entries:1,ok:true}',
    "single/fsop-du/ok/false": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/ok/big": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/ok/negbig": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/ok/arr": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/ok/arr1": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/ok/obj": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/ok/obj1": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/bytes/absent": "ok {complete:true,entries:1,ok:true}",
    "single/fsop-du/bytes/null": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/bytes/str": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/bytes/numstr": 'ok {bytes:"7",complete:true,entries:1,ok:true}',
    "single/fsop-du/bytes/truetext":
      "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/bytes/emptystr":
      "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/bytes/int": "AgentError agent_outdated | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/bytes/neg": "AgentError agent_outdated | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/bytes/zero":
      "AgentError agent_outdated | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/bytes/one": "AgentError agent_outdated | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/bytes/float": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/bytes/intfloat":
      "AgentError agent_outdated | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/bytes/true": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/bytes/false": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/bytes/big": "AgentError agent_outdated | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/bytes/negbig":
      "AgentError agent_outdated | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/bytes/arr": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/bytes/arr1": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/bytes/obj": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/bytes/obj1": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/entries/absent": 'ok {bytes:"3",complete:true,ok:true}',
    "single/fsop-du/entries/null":
      "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/entries/str": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/entries/numstr":
      "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/entries/truetext":
      "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/entries/emptystr":
      "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/entries/int": 'ok {bytes:"3",complete:true,entries:7,ok:true}',
    "single/fsop-du/entries/neg": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/entries/zero": 'ok {bytes:"3",complete:true,entries:0,ok:true}',
    "single/fsop-du/entries/one": 'ok {bytes:"3",complete:true,entries:1,ok:true}',
    "single/fsop-du/entries/float":
      "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/entries/intfloat": 'ok {bytes:"3",complete:true,entries:7,ok:true}',
    "single/fsop-du/entries/true":
      "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/entries/false":
      "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/entries/big": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/entries/negbig":
      "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/entries/arr": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/entries/arr1":
      "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/entries/obj": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/entries/obj1":
      "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/complete/absent": 'ok {bytes:"3",entries:1,ok:true}',
    "single/fsop-du/complete/null":
      "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/complete/str":
      "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/complete/numstr":
      "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/complete/truetext":
      "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/complete/emptystr":
      "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/complete/int":
      "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/complete/neg":
      "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/complete/zero":
      "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/complete/one":
      "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/complete/float":
      "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/complete/intfloat":
      "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/complete/true": 'ok {bytes:"3",complete:true,entries:1,ok:true}',
    "single/fsop-du/complete/false": 'ok {bytes:"3",complete:false,entries:1,ok:true}',
    "single/fsop-du/complete/big":
      "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/complete/negbig":
      "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/complete/arr":
      "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/complete/arr1":
      "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/complete/obj":
      "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/complete/obj1":
      "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/junk-0": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/junk-1": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "single/fsop-du/junk-2": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/fsop-du/junk-3": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/fsop-du/junk-4": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/fsop-du/junk-5": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/fsop-du/junk-6": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/fsop-du/junk-7": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/fsop-du/junk-8": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/fsop-du/junk-9": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/extract/complete":
      'ok {bytes:3,conflict_paths:["x \u2192 x.1"],conflicts:1,dirs:0,files:1,omitted:0}',
    "single/extract/files/absent": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/files/null": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/files/str": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/files/numstr": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/files/truetext": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/files/emptystr": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/files/int":
      'ok {bytes:3,conflict_paths:["x \u2192 x.1"],conflicts:1,dirs:0,files:7,omitted:0}',
    "single/extract/files/neg": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/files/zero":
      'ok {bytes:3,conflict_paths:["x \u2192 x.1"],conflicts:1,dirs:0,files:0,omitted:0}',
    "single/extract/files/one":
      'ok {bytes:3,conflict_paths:["x \u2192 x.1"],conflicts:1,dirs:0,files:1,omitted:0}',
    "single/extract/files/float": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/files/intfloat":
      'ok {bytes:3,conflict_paths:["x \u2192 x.1"],conflicts:1,dirs:0,files:7,omitted:0}',
    "single/extract/files/true": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/files/false": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/files/big": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/files/negbig": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/files/arr": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/files/arr1": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/files/obj": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/files/obj1": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/dirs/absent": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/dirs/null": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/dirs/str": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/dirs/numstr": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/dirs/truetext": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/dirs/emptystr": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/dirs/int":
      'ok {bytes:3,conflict_paths:["x \u2192 x.1"],conflicts:1,dirs:7,files:1,omitted:0}',
    "single/extract/dirs/neg": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/dirs/zero":
      'ok {bytes:3,conflict_paths:["x \u2192 x.1"],conflicts:1,dirs:0,files:1,omitted:0}',
    "single/extract/dirs/one":
      'ok {bytes:3,conflict_paths:["x \u2192 x.1"],conflicts:1,dirs:1,files:1,omitted:0}',
    "single/extract/dirs/float": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/dirs/intfloat":
      'ok {bytes:3,conflict_paths:["x \u2192 x.1"],conflicts:1,dirs:7,files:1,omitted:0}',
    "single/extract/dirs/true": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/dirs/false": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/dirs/big": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/dirs/negbig": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/dirs/arr": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/dirs/arr1": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/dirs/obj": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/dirs/obj1": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/bytes/absent": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/bytes/null": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/bytes/str": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/bytes/numstr": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/bytes/truetext": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/bytes/emptystr": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/bytes/int":
      'ok {bytes:7,conflict_paths:["x \u2192 x.1"],conflicts:1,dirs:0,files:1,omitted:0}',
    "single/extract/bytes/neg": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/bytes/zero":
      'ok {bytes:0,conflict_paths:["x \u2192 x.1"],conflicts:1,dirs:0,files:1,omitted:0}',
    "single/extract/bytes/one":
      'ok {bytes:1,conflict_paths:["x \u2192 x.1"],conflicts:1,dirs:0,files:1,omitted:0}',
    "single/extract/bytes/float": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/bytes/intfloat":
      'ok {bytes:7,conflict_paths:["x \u2192 x.1"],conflicts:1,dirs:0,files:1,omitted:0}',
    "single/extract/bytes/true": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/bytes/false": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/bytes/big": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/bytes/negbig": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/bytes/arr": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/bytes/arr1": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/bytes/obj": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/bytes/obj1": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/omitted/absent": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/omitted/null": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/omitted/str": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/omitted/numstr": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/omitted/truetext":
      "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/omitted/emptystr":
      "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/omitted/int":
      'ok {bytes:3,conflict_paths:["x \u2192 x.1"],conflicts:1,dirs:0,files:1,omitted:7}',
    "single/extract/omitted/neg": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/omitted/zero":
      'ok {bytes:3,conflict_paths:["x \u2192 x.1"],conflicts:1,dirs:0,files:1,omitted:0}',
    "single/extract/omitted/one":
      'ok {bytes:3,conflict_paths:["x \u2192 x.1"],conflicts:1,dirs:0,files:1,omitted:1}',
    "single/extract/omitted/float": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/omitted/intfloat":
      'ok {bytes:3,conflict_paths:["x \u2192 x.1"],conflicts:1,dirs:0,files:1,omitted:7}',
    "single/extract/omitted/true": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/omitted/false": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/omitted/big": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/omitted/negbig": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/omitted/arr": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/omitted/arr1": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/omitted/obj": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/omitted/obj1": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/conflicts/absent":
      "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/conflicts/null": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/conflicts/str": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/conflicts/numstr":
      "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/conflicts/truetext":
      "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/conflicts/emptystr":
      "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/conflicts/int":
      'ok {bytes:3,conflict_paths:["x \u2192 x.1"],conflicts:7,dirs:0,files:1,omitted:0}',
    "single/extract/conflicts/neg": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/conflicts/zero":
      'ok {bytes:3,conflict_paths:["x \u2192 x.1"],conflicts:0,dirs:0,files:1,omitted:0}',
    "single/extract/conflicts/one":
      'ok {bytes:3,conflict_paths:["x \u2192 x.1"],conflicts:1,dirs:0,files:1,omitted:0}',
    "single/extract/conflicts/float": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/conflicts/intfloat":
      'ok {bytes:3,conflict_paths:["x \u2192 x.1"],conflicts:7,dirs:0,files:1,omitted:0}',
    "single/extract/conflicts/true": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/conflicts/false": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/conflicts/big": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/conflicts/negbig":
      "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/conflicts/arr": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/conflicts/arr1": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/conflicts/obj": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/conflicts/obj1": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/conflict_paths/absent":
      "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/conflict_paths/null":
      "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/conflict_paths/str":
      "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/conflict_paths/numstr":
      "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/conflict_paths/truetext":
      "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/conflict_paths/emptystr":
      "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/conflict_paths/int":
      "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/conflict_paths/neg":
      "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/conflict_paths/zero":
      "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/conflict_paths/one":
      "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/conflict_paths/float":
      "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/conflict_paths/intfloat":
      "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/conflict_paths/true":
      "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/conflict_paths/false":
      "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/conflict_paths/big":
      "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/conflict_paths/negbig":
      "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/conflict_paths/arr":
      "ok {bytes:3,conflict_paths:[],conflicts:1,dirs:0,files:1,omitted:0}",
    "single/extract/conflict_paths/arr1":
      "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/conflict_paths/obj":
      "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/conflict_paths/obj1":
      "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/junk-0": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/junk-1": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "single/extract/junk-2": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/extract/junk-3": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/extract/junk-4": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/extract/junk-5": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/extract/junk-6": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/extract/junk-7": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/extract/junk-8": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/extract/junk-9": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/changes-begin/complete": 'ok {complete:true,files:3,id:"ab12"}',
    "single/changes-begin/id/absent":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/id/null": "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/id/str": 'ok {complete:true,files:3,id:"abc"}',
    "single/changes-begin/id/numstr": 'ok {complete:true,files:3,id:"7"}',
    "single/changes-begin/id/truetext": 'ok {complete:true,files:3,id:"true"}',
    "single/changes-begin/id/emptystr": 'ok {complete:true,files:3,id:""}',
    "single/changes-begin/id/int": "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/id/neg": "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/id/zero": "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/id/one": "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/id/float":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/id/intfloat":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/id/true": "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/id/false":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/id/big": "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/id/negbig":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/id/arr": "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/id/arr1": "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/id/obj": "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/id/obj1": "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/complete/absent":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/complete/null":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/complete/str":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/complete/numstr":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/complete/truetext":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/complete/emptystr":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/complete/int":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/complete/neg":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/complete/zero":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/complete/one":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/complete/float":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/complete/intfloat":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/complete/true": 'ok {complete:true,files:3,id:"ab12"}',
    "single/changes-begin/complete/false": 'ok {complete:false,files:3,id:"ab12"}',
    "single/changes-begin/complete/big":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/complete/negbig":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/complete/arr":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/complete/arr1":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/complete/obj":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/complete/obj1":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/files/absent":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/files/null":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/files/str":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/files/numstr":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/files/truetext":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/files/emptystr":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/files/int": 'ok {complete:true,files:7,id:"ab12"}',
    "single/changes-begin/files/neg":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/files/zero": 'ok {complete:true,files:0,id:"ab12"}',
    "single/changes-begin/files/one": 'ok {complete:true,files:1,id:"ab12"}',
    "single/changes-begin/files/float":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/files/intfloat": 'ok {complete:true,files:7,id:"ab12"}',
    "single/changes-begin/files/true":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/files/false":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/files/big":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/files/negbig":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/files/arr":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/files/arr1":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/files/obj":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/files/obj1":
      "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/junk-0": "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/junk-1": "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "single/changes-begin/junk-2": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/changes-begin/junk-3": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/changes-begin/junk-4": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/changes-begin/junk-5": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/changes-begin/junk-6": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/changes-begin/junk-7": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/changes-begin/junk-8": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/changes-begin/junk-9": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/jobs-start/complete":
      'ok {id:"j-0000000a",log:".bg/job-j-0000000a.log",pid:42,started_at:1764000000.5,state:"running",wake_on:["exit"]}',
    "single/jobs-start/id/absent": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/id/null": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/id/str": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/id/numstr": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/id/truetext": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/id/emptystr": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/id/int": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/id/neg": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/id/zero": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/id/one": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/id/float": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/id/intfloat": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/id/true": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/id/false": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/id/big": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/id/negbig": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/id/arr": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/id/arr1": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/id/obj": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/id/obj1": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/pid/absent": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/pid/null": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/pid/str": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/pid/numstr": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/pid/truetext": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/pid/emptystr": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/pid/int":
      'ok {id:"j-0000000a",log:".bg/job-j-0000000a.log",pid:7,started_at:1764000000.5,state:"running",wake_on:["exit"]}',
    "single/jobs-start/pid/neg":
      'ok {id:"j-0000000a",log:".bg/job-j-0000000a.log",pid:-3,started_at:1764000000.5,state:"running",wake_on:["exit"]}',
    "single/jobs-start/pid/zero":
      'ok {id:"j-0000000a",log:".bg/job-j-0000000a.log",pid:0,started_at:1764000000.5,state:"running",wake_on:["exit"]}',
    "single/jobs-start/pid/one":
      'ok {id:"j-0000000a",log:".bg/job-j-0000000a.log",pid:1,started_at:1764000000.5,state:"running",wake_on:["exit"]}',
    "single/jobs-start/pid/float": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/pid/intfloat":
      'ok {id:"j-0000000a",log:".bg/job-j-0000000a.log",pid:7,started_at:1764000000.5,state:"running",wake_on:["exit"]}',
    "single/jobs-start/pid/true": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/pid/false": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/pid/big": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/pid/negbig": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/pid/arr": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/pid/arr1": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/pid/obj": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/pid/obj1": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/state/absent": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/state/null": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/state/str":
      'ok {id:"j-0000000a",log:".bg/job-j-0000000a.log",pid:42,started_at:1764000000.5,state:"abc",wake_on:["exit"]}',
    "single/jobs-start/state/numstr":
      'ok {id:"j-0000000a",log:".bg/job-j-0000000a.log",pid:42,started_at:1764000000.5,state:"7",wake_on:["exit"]}',
    "single/jobs-start/state/truetext":
      'ok {id:"j-0000000a",log:".bg/job-j-0000000a.log",pid:42,started_at:1764000000.5,state:"true",wake_on:["exit"]}',
    "single/jobs-start/state/emptystr":
      'ok {id:"j-0000000a",log:".bg/job-j-0000000a.log",pid:42,started_at:1764000000.5,state:"",wake_on:["exit"]}',
    "single/jobs-start/state/int": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/state/neg": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/state/zero": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/state/one": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/state/float": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/state/intfloat":
      "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/state/true": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/state/false": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/state/big": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/state/negbig": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/state/arr": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/state/arr1": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/state/obj": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/state/obj1": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/log/absent": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/log/null": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/log/str":
      'ok {id:"j-0000000a",log:"abc",pid:42,started_at:1764000000.5,state:"running",wake_on:["exit"]}',
    "single/jobs-start/log/numstr":
      'ok {id:"j-0000000a",log:"7",pid:42,started_at:1764000000.5,state:"running",wake_on:["exit"]}',
    "single/jobs-start/log/truetext":
      'ok {id:"j-0000000a",log:"true",pid:42,started_at:1764000000.5,state:"running",wake_on:["exit"]}',
    "single/jobs-start/log/emptystr":
      'ok {id:"j-0000000a",log:"",pid:42,started_at:1764000000.5,state:"running",wake_on:["exit"]}',
    "single/jobs-start/log/int": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/log/neg": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/log/zero": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/log/one": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/log/float": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/log/intfloat": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/log/true": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/log/false": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/log/big": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/log/negbig": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/log/arr": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/log/arr1": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/log/obj": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/log/obj1": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/started_at/absent":
      "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/started_at/null":
      "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/started_at/str":
      "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/started_at/numstr":
      "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/started_at/truetext":
      "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/started_at/emptystr":
      "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/started_at/int":
      'ok {id:"j-0000000a",log:".bg/job-j-0000000a.log",pid:42,started_at:7,state:"running",wake_on:["exit"]}',
    "single/jobs-start/started_at/neg":
      'ok {id:"j-0000000a",log:".bg/job-j-0000000a.log",pid:42,started_at:-3,state:"running",wake_on:["exit"]}',
    "single/jobs-start/started_at/zero":
      'ok {id:"j-0000000a",log:".bg/job-j-0000000a.log",pid:42,started_at:0,state:"running",wake_on:["exit"]}',
    "single/jobs-start/started_at/one":
      'ok {id:"j-0000000a",log:".bg/job-j-0000000a.log",pid:42,started_at:1,state:"running",wake_on:["exit"]}',
    "single/jobs-start/started_at/float":
      'ok {id:"j-0000000a",log:".bg/job-j-0000000a.log",pid:42,started_at:1.5,state:"running",wake_on:["exit"]}',
    "single/jobs-start/started_at/intfloat":
      'ok {id:"j-0000000a",log:".bg/job-j-0000000a.log",pid:42,started_at:7,state:"running",wake_on:["exit"]}',
    "single/jobs-start/started_at/true":
      "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/started_at/false":
      "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/started_at/big":
      'ok {id:"j-0000000a",log:".bg/job-j-0000000a.log",pid:42,started_at:9007199254740992,state:"running",wake_on:["exit"]}',
    "single/jobs-start/started_at/negbig":
      'ok {id:"j-0000000a",log:".bg/job-j-0000000a.log",pid:42,started_at:-9007199254740992,state:"running",wake_on:["exit"]}',
    "single/jobs-start/started_at/arr":
      "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/started_at/arr1":
      "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/started_at/obj":
      "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/started_at/obj1":
      "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/wake_on/absent":
      "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/wake_on/null": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/wake_on/str": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/wake_on/numstr":
      "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/wake_on/truetext":
      "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/wake_on/emptystr":
      "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/wake_on/int": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/wake_on/neg": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/wake_on/zero": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/wake_on/one": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/wake_on/float":
      "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/wake_on/intfloat":
      "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/wake_on/true": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/wake_on/false":
      "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/wake_on/big": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/wake_on/negbig":
      "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/wake_on/arr":
      'ok {id:"j-0000000a",log:".bg/job-j-0000000a.log",pid:42,started_at:1764000000.5,state:"running",wake_on:[]}',
    "single/jobs-start/wake_on/arr1": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/wake_on/obj": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/wake_on/obj1": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/junk-0": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/junk-1": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "single/jobs-start/junk-2": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/jobs-start/junk-3": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/jobs-start/junk-4": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/jobs-start/junk-5": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/jobs-start/junk-6": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/jobs-start/junk-7": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/jobs-start/junk-8": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/jobs-start/junk-9": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/jobs-kill/complete":
      'ok {exit_code:null,id:"j-0000000a",killed_pids:[42],signal:"SIGTERM",state:"killed"}',
    "single/jobs-kill/id/absent": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/id/null": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/id/str": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/id/numstr": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/id/truetext": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/id/emptystr": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/id/int": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/id/neg": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/id/zero": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/id/one": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/id/float": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/id/intfloat": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/id/true": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/id/false": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/id/big": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/id/negbig": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/id/arr": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/id/arr1": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/id/obj": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/id/obj1": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/killed_pids/absent":
      "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/killed_pids/null":
      "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/killed_pids/str":
      "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/killed_pids/numstr":
      "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/killed_pids/truetext":
      "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/killed_pids/emptystr":
      "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/killed_pids/int":
      "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/killed_pids/neg":
      "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/killed_pids/zero":
      "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/killed_pids/one":
      "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/killed_pids/float":
      "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/killed_pids/intfloat":
      "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/killed_pids/true":
      "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/killed_pids/false":
      "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/killed_pids/big":
      "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/killed_pids/negbig":
      "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/killed_pids/arr":
      'ok {exit_code:null,id:"j-0000000a",killed_pids:[],signal:"SIGTERM",state:"killed"}',
    "single/jobs-kill/killed_pids/arr1":
      'ok {exit_code:null,id:"j-0000000a",killed_pids:[7],signal:"SIGTERM",state:"killed"}',
    "single/jobs-kill/killed_pids/obj":
      "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/killed_pids/obj1":
      "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/state/absent": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/state/null": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/state/str":
      'ok {exit_code:null,id:"j-0000000a",killed_pids:[42],signal:"SIGTERM",state:"abc"}',
    "single/jobs-kill/state/numstr":
      'ok {exit_code:null,id:"j-0000000a",killed_pids:[42],signal:"SIGTERM",state:"7"}',
    "single/jobs-kill/state/truetext":
      'ok {exit_code:null,id:"j-0000000a",killed_pids:[42],signal:"SIGTERM",state:"true"}',
    "single/jobs-kill/state/emptystr":
      'ok {exit_code:null,id:"j-0000000a",killed_pids:[42],signal:"SIGTERM",state:""}',
    "single/jobs-kill/state/int": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/state/neg": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/state/zero": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/state/one": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/state/float": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/state/intfloat":
      "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/state/true": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/state/false": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/state/big": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/state/negbig": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/state/arr": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/state/arr1": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/state/obj": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/state/obj1": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/exit_code/absent":
      "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/exit_code/null":
      'ok {exit_code:null,id:"j-0000000a",killed_pids:[42],signal:"SIGTERM",state:"killed"}',
    "single/jobs-kill/exit_code/str": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/exit_code/numstr":
      "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/exit_code/truetext":
      "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/exit_code/emptystr":
      "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/exit_code/int":
      'ok {exit_code:7,id:"j-0000000a",killed_pids:[42],signal:"SIGTERM",state:"killed"}',
    "single/jobs-kill/exit_code/neg":
      'ok {exit_code:-3,id:"j-0000000a",killed_pids:[42],signal:"SIGTERM",state:"killed"}',
    "single/jobs-kill/exit_code/zero":
      'ok {exit_code:0,id:"j-0000000a",killed_pids:[42],signal:"SIGTERM",state:"killed"}',
    "single/jobs-kill/exit_code/one":
      'ok {exit_code:1,id:"j-0000000a",killed_pids:[42],signal:"SIGTERM",state:"killed"}',
    "single/jobs-kill/exit_code/float":
      "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/exit_code/intfloat":
      'ok {exit_code:7,id:"j-0000000a",killed_pids:[42],signal:"SIGTERM",state:"killed"}',
    "single/jobs-kill/exit_code/true":
      "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/exit_code/false":
      "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/exit_code/big": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/exit_code/negbig":
      "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/exit_code/arr": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/exit_code/arr1":
      "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/exit_code/obj": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/exit_code/obj1":
      "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/signal/absent": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/signal/null":
      'ok {exit_code:null,id:"j-0000000a",killed_pids:[42],signal:null,state:"killed"}',
    "single/jobs-kill/signal/str":
      'ok {exit_code:null,id:"j-0000000a",killed_pids:[42],signal:"abc",state:"killed"}',
    "single/jobs-kill/signal/numstr":
      'ok {exit_code:null,id:"j-0000000a",killed_pids:[42],signal:"7",state:"killed"}',
    "single/jobs-kill/signal/truetext":
      'ok {exit_code:null,id:"j-0000000a",killed_pids:[42],signal:"true",state:"killed"}',
    "single/jobs-kill/signal/emptystr":
      'ok {exit_code:null,id:"j-0000000a",killed_pids:[42],signal:"",state:"killed"}',
    "single/jobs-kill/signal/int": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/signal/neg": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/signal/zero": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/signal/one": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/signal/float": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/signal/intfloat":
      "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/signal/true": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/signal/false": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/signal/big": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/signal/negbig": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/signal/arr": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/signal/arr1": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/signal/obj": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/signal/obj1": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/junk-0": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/junk-1": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "single/jobs-kill/junk-2": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/jobs-kill/junk-3": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/jobs-kill/junk-4": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/jobs-kill/junk-5": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/jobs-kill/junk-6": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/jobs-kill/junk-7": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/jobs-kill/junk-8": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/jobs-kill/junk-9": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "single/hello/complete": 'ok {version:"v-test"}',
    "single/hello/agent/absent": 'ok {version:"v-test"}',
    "single/hello/agent/null": 'ok {version:"v-test"}',
    "single/hello/agent/str": 'ok {version:"v-test"}',
    "single/hello/agent/numstr": 'ok {version:"v-test"}',
    "single/hello/agent/truetext": 'ok {version:"v-test"}',
    "single/hello/agent/emptystr": 'ok {version:"v-test"}',
    "single/hello/agent/int": 'ok {version:"v-test"}',
    "single/hello/agent/neg": 'ok {version:"v-test"}',
    "single/hello/agent/zero": 'ok {version:"v-test"}',
    "single/hello/agent/one": 'ok {version:"v-test"}',
    "single/hello/agent/float": 'ok {version:"v-test"}',
    "single/hello/agent/intfloat": 'ok {version:"v-test"}',
    "single/hello/agent/true": 'ok {version:"v-test"}',
    "single/hello/agent/false": 'ok {version:"v-test"}',
    "single/hello/agent/big": 'ok {version:"v-test"}',
    "single/hello/agent/negbig": 'ok {version:"v-test"}',
    "single/hello/agent/arr": 'ok {version:"v-test"}',
    "single/hello/agent/arr1": 'ok {version:"v-test"}',
    "single/hello/agent/obj": 'ok {version:"v-test"}',
    "single/hello/agent/obj1": 'ok {version:"v-test"}',
    "single/hello/version/absent": 'ok {version:"v-test"}',
    "single/hello/version/null": 'ok {version:"v-test"}',
    "single/hello/version/str": 'ok {version:"v-test"}',
    "single/hello/version/numstr": 'ok {version:"v-test"}',
    "single/hello/version/truetext": 'ok {version:"v-test"}',
    "single/hello/version/emptystr": 'ok {version:"v-test"}',
    "single/hello/version/int": 'ok {version:"v-test"}',
    "single/hello/version/neg": 'ok {version:"v-test"}',
    "single/hello/version/zero": 'ok {version:"v-test"}',
    "single/hello/version/one": 'ok {version:"v-test"}',
    "single/hello/version/float": 'ok {version:"v-test"}',
    "single/hello/version/intfloat": 'ok {version:"v-test"}',
    "single/hello/version/true": 'ok {version:"v-test"}',
    "single/hello/version/false": 'ok {version:"v-test"}',
    "single/hello/version/big": 'ok {version:"v-test"}',
    "single/hello/version/negbig": 'ok {version:"v-test"}',
    "single/hello/version/arr": 'ok {version:"v-test"}',
    "single/hello/version/arr1": 'ok {version:"v-test"}',
    "single/hello/version/obj": 'ok {version:"v-test"}',
    "single/hello/version/obj1": 'ok {version:"v-test"}',
    "single/hello/pid/absent": 'ok {version:"v-test"}',
    "single/hello/pid/null": 'ok {version:"v-test"}',
    "single/hello/pid/str": 'ok {version:"v-test"}',
    "single/hello/pid/numstr": 'ok {version:"v-test"}',
    "single/hello/pid/truetext": 'ok {version:"v-test"}',
    "single/hello/pid/emptystr": 'ok {version:"v-test"}',
    "single/hello/pid/int": 'ok {version:"v-test"}',
    "single/hello/pid/neg": 'ok {version:"v-test"}',
    "single/hello/pid/zero": 'ok {version:"v-test"}',
    "single/hello/pid/one": 'ok {version:"v-test"}',
    "single/hello/pid/float": 'ok {version:"v-test"}',
    "single/hello/pid/intfloat": 'ok {version:"v-test"}',
    "single/hello/pid/true": 'ok {version:"v-test"}',
    "single/hello/pid/false": 'ok {version:"v-test"}',
    "single/hello/pid/big": 'ok {version:"v-test"}',
    "single/hello/pid/negbig": 'ok {version:"v-test"}',
    "single/hello/pid/arr": 'ok {version:"v-test"}',
    "single/hello/pid/arr1": 'ok {version:"v-test"}',
    "single/hello/pid/obj": 'ok {version:"v-test"}',
    "single/hello/pid/obj1": 'ok {version:"v-test"}',
    "single/hello/junk-0": 'ok {version:"v-test"}',
    "single/hello/junk-1": 'ok {version:"v-test"}',
    "single/hello/junk-2": 'ok {version:"v-test"}',
    "single/hello/junk-3": 'ok {version:"v-test"}',
    "single/hello/junk-4": 'ok {version:"v-test"}',
    "single/hello/junk-5": 'ok {version:"v-test"}',
    "single/hello/junk-6": 'ok {version:"v-test"}',
    "single/hello/junk-7": 'ok {version:"v-test"}',
    "single/hello/junk-8": 'ok {version:"v-test"}',
    "single/hello/junk-9": 'ok {version:"v-test"}',
    "single/fsop-remove-and-rename": "ok [{ok:true,removed:0},{ok:true,removed:0}]",
  },
  append: {
    "append-size/size/absent": "HttpError Upload (chunk) : r\u00e9ponse invalide de l'environnement sandbox",
    "append-size/size/null": "HttpError Upload (chunk) : r\u00e9ponse invalide de l'environnement sandbox",
    "append-size/size/str": "HttpError Upload (chunk) : r\u00e9ponse invalide de l'environnement sandbox",
    "append-size/size/numstr": "ok 7",
    "append-size/size/truetext":
      "HttpError Upload (chunk) : r\u00e9ponse invalide de l'environnement sandbox",
    "append-size/size/emptystr":
      "HttpError Upload (chunk) : r\u00e9ponse invalide de l'environnement sandbox",
    "append-size/size/int":
      "HttpError La sandbox doit \u00eatre relanc\u00e9e. Si le probl\u00e8me persiste, demandez \u00e0 votre administrateur.",
    "append-size/size/neg":
      "HttpError La sandbox doit \u00eatre relanc\u00e9e. Si le probl\u00e8me persiste, demandez \u00e0 votre administrateur.",
    "append-size/size/zero":
      "HttpError La sandbox doit \u00eatre relanc\u00e9e. Si le probl\u00e8me persiste, demandez \u00e0 votre administrateur.",
    "append-size/size/one":
      "HttpError La sandbox doit \u00eatre relanc\u00e9e. Si le probl\u00e8me persiste, demandez \u00e0 votre administrateur.",
    "append-size/size/float": "HttpError Upload (chunk) : r\u00e9ponse invalide de l'environnement sandbox",
    "append-size/size/intfloat":
      "HttpError La sandbox doit \u00eatre relanc\u00e9e. Si le probl\u00e8me persiste, demandez \u00e0 votre administrateur.",
    "append-size/size/true": "HttpError Upload (chunk) : r\u00e9ponse invalide de l'environnement sandbox",
    "append-size/size/false": "HttpError Upload (chunk) : r\u00e9ponse invalide de l'environnement sandbox",
    "append-size/size/big":
      "HttpError La sandbox doit \u00eatre relanc\u00e9e. Si le probl\u00e8me persiste, demandez \u00e0 votre administrateur.",
    "append-size/size/negbig":
      "HttpError La sandbox doit \u00eatre relanc\u00e9e. Si le probl\u00e8me persiste, demandez \u00e0 votre administrateur.",
    "append-size/size/arr": "HttpError Upload (chunk) : r\u00e9ponse invalide de l'environnement sandbox",
    "append-size/size/arr1": "HttpError Upload (chunk) : r\u00e9ponse invalide de l'environnement sandbox",
    "append-size/size/obj": "HttpError Upload (chunk) : r\u00e9ponse invalide de l'environnement sandbox",
    "append-size/size/obj1": "HttpError Upload (chunk) : r\u00e9ponse invalide de l'environnement sandbox",
  },
  clear: {
    "clear/ok/absent": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/ok/null": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/ok/str": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/ok/numstr": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/ok/truetext": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/ok/emptystr": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/ok/int": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/ok/neg": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/ok/zero": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/ok/one": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/ok/float": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/ok/intfloat": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/ok/true": "ok 3",
    "clear/ok/false": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/ok/big": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/ok/negbig": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/ok/arr": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/ok/arr1": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/ok/obj": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/ok/obj1": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/removed/absent": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/removed/null": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/removed/str": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/removed/numstr": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/removed/truetext": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/removed/emptystr": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/removed/int": "ok 7",
    "clear/removed/neg": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/removed/zero": "ok 0",
    "clear/removed/one": "ok 1",
    "clear/removed/float": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/removed/intfloat": "ok 7",
    "clear/removed/true": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/removed/false": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/removed/big": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/removed/negbig": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/removed/arr": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/removed/arr1": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/removed/obj": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/removed/obj1": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/failed/absent": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/failed/null": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/failed/str": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/failed/numstr": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/failed/truetext": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/failed/emptystr": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/failed/int": "ok 3",
    "clear/failed/neg": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/failed/zero": "ok 3",
    "clear/failed/one": "ok 3",
    "clear/failed/float": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/failed/intfloat": "ok 3",
    "clear/failed/true": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/failed/false": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/failed/big": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/failed/negbig": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/failed/arr": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/failed/arr1": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/failed/obj": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/failed/obj1": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
  },
  "stat-mtime": {
    "stat-mtime/mtime_ns/absent": "ok null",
    "stat-mtime/mtime_ns/null": "ok null",
    "stat-mtime/mtime_ns/str": "ok null",
    "stat-mtime/mtime_ns/numstr": "ok 7.000000000000001e-9",
    "stat-mtime/mtime_ns/truetext": "ok null",
    "stat-mtime/mtime_ns/emptystr": "ok null",
    "stat-mtime/mtime_ns/int": "ok null",
    "stat-mtime/mtime_ns/neg": "ok null",
    "stat-mtime/mtime_ns/zero": "ok null",
    "stat-mtime/mtime_ns/one": "ok null",
    "stat-mtime/mtime_ns/float": "ok null",
    "stat-mtime/mtime_ns/intfloat": "ok null",
    "stat-mtime/mtime_ns/true": "ok null",
    "stat-mtime/mtime_ns/false": "ok null",
    "stat-mtime/mtime_ns/big": "ok null",
    "stat-mtime/mtime_ns/negbig": "ok null",
    "stat-mtime/mtime_ns/arr": "ok null",
    "stat-mtime/mtime_ns/arr1": "ok null",
    "stat-mtime/mtime_ns/obj": "ok null",
    "stat-mtime/mtime_ns/obj1": "ok null",
    "stat-mtime/value/-1": "ok -9.999999717180685e-10",
    "stat-mtime/value/-1000000001": "ok -1.000000001",
    "stat-mtime/value/1764000000123456789": "ok 1764000000.1234567",
    "stat-mtime/value/9007199254740993": "ok 9007199.254740993",
    "stat-mtime/value/0": "ok 0",
    "stat-mtime/two-entries": "ok null",
    "stat-mtime/no-entries": "ok null",
    "stat-mtime/entry-not-object": "ok null",
    "stat-mtime/entry-null": "ok null",
    "stat-mtime/missing-entry": "ok null",
    "stat-mtime/refusal": "ok null",
  },
  repos: {
    "repos/path/absent": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/path/null": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/path/str": "ok []",
    "repos/path/numstr": "ok []",
    "repos/path/truetext": "ok []",
    "repos/path/emptystr": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "repos/path/int": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/path/neg": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/path/zero": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/path/one": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/path/float": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/path/intfloat": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/path/true": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/path/false": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/path/big": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/path/negbig": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/path/arr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/path/arr1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/path/obj": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/path/obj1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/absent": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/null": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/str": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/numstr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/truetext": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/emptystr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/int": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/neg": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/zero": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/one": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/float": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/intfloat": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/true": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/false": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/big": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/negbig": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/arr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/arr1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/obj": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/obj1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/size/absent": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/size/null": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/size/str": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/size/numstr": 'ok ["p"]',
    "repos/size/truetext": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/size/emptystr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/size/int": "AgentError agent_outdated | ligne de liste invalide | 0 | {}",
    "repos/size/neg": "AgentError agent_outdated | ligne de liste invalide | 0 | {}",
    "repos/size/zero": "AgentError agent_outdated | ligne de liste invalide | 0 | {}",
    "repos/size/one": "AgentError agent_outdated | ligne de liste invalide | 0 | {}",
    "repos/size/float": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/size/intfloat": "AgentError agent_outdated | ligne de liste invalide | 0 | {}",
    "repos/size/true": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/size/false": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/size/big": "AgentError agent_outdated | ligne de liste invalide | 0 | {}",
    "repos/size/negbig": "AgentError agent_outdated | ligne de liste invalide | 0 | {}",
    "repos/size/arr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/size/arr1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/size/obj": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/size/obj1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/mtime_ns/absent": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/mtime_ns/null": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/mtime_ns/str": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/mtime_ns/numstr": 'ok ["p"]',
    "repos/mtime_ns/truetext": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/mtime_ns/emptystr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/mtime_ns/int": "AgentError agent_outdated | ligne de liste invalide | 0 | {}",
    "repos/mtime_ns/neg": "AgentError agent_outdated | ligne de liste invalide | 0 | {}",
    "repos/mtime_ns/zero": "AgentError agent_outdated | ligne de liste invalide | 0 | {}",
    "repos/mtime_ns/one": "AgentError agent_outdated | ligne de liste invalide | 0 | {}",
    "repos/mtime_ns/float": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/mtime_ns/intfloat": "AgentError agent_outdated | ligne de liste invalide | 0 | {}",
    "repos/mtime_ns/true": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/mtime_ns/false": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/mtime_ns/big": "AgentError agent_outdated | ligne de liste invalide | 0 | {}",
    "repos/mtime_ns/negbig": "AgentError agent_outdated | ligne de liste invalide | 0 | {}",
    "repos/mtime_ns/arr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/mtime_ns/arr1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/mtime_ns/obj": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/mtime_ns/obj1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/mode/absent": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/mode/null": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/mode/str": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/mode/numstr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/mode/truetext": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/mode/emptystr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/mode/int": 'ok ["p"]',
    "repos/mode/neg": 'ok ["p"]',
    "repos/mode/zero": 'ok ["p"]',
    "repos/mode/one": 'ok ["p"]',
    "repos/mode/float": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/mode/intfloat": 'ok ["p"]',
    "repos/mode/true": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/mode/false": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/mode/big": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/mode/negbig": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/mode/arr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/mode/arr1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/mode/obj": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/mode/obj1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/mixed": 'ok ["a","b"]',
  },
  git: {
    "git/returncode/absent": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode/null": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode/str": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode/numstr": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode/truetext": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode/emptystr": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode/int":
      'ok {duration_ms:12,returncode:7,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
    "git/returncode/neg":
      'ok {duration_ms:12,returncode:-3,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
    "git/returncode/zero":
      'ok {duration_ms:12,returncode:0,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
    "git/returncode/one":
      'ok {duration_ms:12,returncode:1,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
    "git/returncode/float": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode/intfloat":
      'ok {duration_ms:12,returncode:7,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
    "git/returncode/true": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode/false": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode/big": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode/negbig": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode/arr": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode/arr1": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode/obj": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode/obj1": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/timed_out/absent": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/timed_out/null": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/timed_out/str": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/timed_out/numstr": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/timed_out/truetext": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/timed_out/emptystr": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/timed_out/int": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/timed_out/neg": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/timed_out/zero": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/timed_out/one": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/timed_out/float": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/timed_out/intfloat": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/timed_out/true":
      'ok {duration_ms:12,returncode:0,stderr:"er",stdout:"ou",timed_out:true,truncated:false}',
    "git/timed_out/false":
      'ok {duration_ms:12,returncode:0,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
    "git/timed_out/big": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/timed_out/negbig": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/timed_out/arr": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/timed_out/arr1": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/timed_out/obj": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/timed_out/obj1": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/truncated/absent": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/truncated/null": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/truncated/str": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/truncated/numstr": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/truncated/truetext": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/truncated/emptystr": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/truncated/int": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/truncated/neg": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/truncated/zero": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/truncated/one": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/truncated/float": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/truncated/intfloat": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/truncated/true":
      'ok {duration_ms:12,returncode:0,stderr:"er",stdout:"ou",timed_out:false,truncated:true}',
    "git/truncated/false":
      'ok {duration_ms:12,returncode:0,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
    "git/truncated/big": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/truncated/negbig": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/truncated/arr": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/truncated/arr1": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/truncated/obj": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/truncated/obj1": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stdout/absent": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stdout/null": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stdout/str":
      'ok {duration_ms:12,returncode:0,stderr:"er",stdout:"ab",timed_out:false,truncated:false}',
    "git/stdout/numstr":
      'ok {duration_ms:12,returncode:0,stderr:"er",stdout:"7",timed_out:false,truncated:false}',
    "git/stdout/truetext":
      'ok {duration_ms:12,returncode:0,stderr:"er",stdout:"tr",timed_out:false,truncated:false}',
    "git/stdout/emptystr":
      'ok {duration_ms:12,returncode:0,stderr:"er",stdout:"",timed_out:false,truncated:false}',
    "git/stdout/int": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stdout/neg": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stdout/zero": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stdout/one": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stdout/float": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stdout/intfloat": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stdout/true": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stdout/false": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stdout/big": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stdout/negbig": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stdout/arr": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stdout/arr1": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stdout/obj": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stdout/obj1": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stderr/absent": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stderr/null": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stderr/str":
      'ok {duration_ms:12,returncode:0,stderr:"ab",stdout:"ou",timed_out:false,truncated:false}',
    "git/stderr/numstr":
      'ok {duration_ms:12,returncode:0,stderr:"7",stdout:"ou",timed_out:false,truncated:false}',
    "git/stderr/truetext":
      'ok {duration_ms:12,returncode:0,stderr:"tr",stdout:"ou",timed_out:false,truncated:false}',
    "git/stderr/emptystr":
      'ok {duration_ms:12,returncode:0,stderr:"",stdout:"ou",timed_out:false,truncated:false}',
    "git/stderr/int": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stderr/neg": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stderr/zero": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stderr/one": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stderr/float": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stderr/intfloat": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stderr/true": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stderr/false": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stderr/big": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stderr/negbig": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stderr/arr": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stderr/arr1": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stderr/obj": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stderr/obj1": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/duration_ms/absent": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/duration_ms/null": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/duration_ms/str": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/duration_ms/numstr": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/duration_ms/truetext": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/duration_ms/emptystr": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/duration_ms/int":
      'ok {duration_ms:7,returncode:0,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
    "git/duration_ms/neg": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/duration_ms/zero":
      'ok {duration_ms:0,returncode:0,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
    "git/duration_ms/one":
      'ok {duration_ms:1,returncode:0,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
    "git/duration_ms/float": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/duration_ms/intfloat":
      'ok {duration_ms:7,returncode:0,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
    "git/duration_ms/true": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/duration_ms/false": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/duration_ms/big": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/duration_ms/negbig": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/duration_ms/arr": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/duration_ms/arr1": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/duration_ms/obj": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/duration_ms/obj1": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode-value/-1":
      'ok {duration_ms:12,returncode:-1,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
    "git/returncode-value/124":
      'ok {duration_ms:12,returncode:124,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
    "git/returncode-value/9007199254740993":
      "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode-value/1e3":
      'ok {duration_ms:12,returncode:1000,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
    "git/returncode-value/2.0":
      'ok {duration_ms:12,returncode:2,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
    'git/duration-value/"12"': "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    'git/duration-value/" 12 "': "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    'git/duration-value/"1_0"': "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    'git/duration-value/"1.5"': "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    'git/duration-value/"0x1"': "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    'git/duration-value/"+5"': "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/duration-value/1e3":
      'ok {duration_ms:1000,returncode:0,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
    "git/duration-value/-0":
      'ok {duration_ms:-0,returncode:0,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
    "git/duration-value/9007199254740993":
      "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/duration-value/1e400": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    'git/flags-value/"false"': "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    'git/flags-value/"0"': "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    'git/flags-value/"no"': "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/flags-value/[0]": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    'git/flags-value/{"a":0}': "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/flags-value/0.0": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/flags-value/-0": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/own-__proto__":
      'ok {duration_ms:12,returncode:0,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
    "git/own-constructor":
      'ok {duration_ms:12,returncode:0,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
  },
  "changes-end": {
    "changes-end/done/absent": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/null": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/str": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/numstr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/truetext": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/emptystr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/int": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/neg": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/zero": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/one": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/float": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/intfloat": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/true":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-end/done/false": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/big": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/negbig": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/arr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/arr1": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/obj": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/obj1": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/total/absent": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/total/null": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/total/str": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/total/numstr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/total/truetext": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/total/emptystr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/total/int":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:true,done:true,total:7}]',
    "changes-end/total/neg": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/total/zero":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:true,done:true,total:0}]',
    "changes-end/total/one":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-end/total/float": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/total/intfloat":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:true,done:true,total:7}]',
    "changes-end/total/true": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/total/false": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/total/big": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/total/negbig": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/total/arr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/total/arr1": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/total/obj": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/total/obj1": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/complete/absent": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/complete/null": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/complete/str": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/complete/numstr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/complete/truetext": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/complete/emptystr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/complete/int": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/complete/neg": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/complete/zero": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/complete/one": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/complete/float": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/complete/intfloat": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/complete/true":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-end/complete/false":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:false,done:true,total:1}]',
    "changes-end/complete/big": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/complete/negbig": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/complete/arr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/complete/arr1": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/complete/obj": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/complete/obj1": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/absent": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/null": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/str":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"abc"}],{complete:true,done:true,total:1}]',
    "changes-line/path/numstr":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"7"}],{complete:true,done:true,total:1}]',
    "changes-line/path/truetext":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"true"}],{complete:true,done:true,total:1}]',
    "changes-line/path/emptystr": "AgentError bad_response | chemin de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/int": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/neg": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/zero": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/one": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/float": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/intfloat": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/true": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/false": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/big": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/negbig": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/arr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/arr1": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/obj": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/obj1": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/absent": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/null": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/str": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/numstr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/truetext": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/emptystr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/int": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/neg": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/zero": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/one": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/float": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/intfloat": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/true": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/false": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/big": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/negbig": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/arr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/arr1": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/obj": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/obj1": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/absent": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/null": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/str": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/numstr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/truetext": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/emptystr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/int": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/neg": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/zero": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/one": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/float": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/intfloat": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/true": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/false": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/big": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/negbig": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/arr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/arr1": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/obj": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/obj1": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/absent": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/null": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/str": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/numstr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/truetext": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/emptystr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/int": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/neg": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/zero": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/one": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/float": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/intfloat": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/true": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/false": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/big": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/negbig": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/arr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/arr1": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/obj": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/obj1": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/kind/absent":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-line/kind/null":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-line/kind/str":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-line/kind/numstr":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-line/kind/truetext":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-line/kind/emptystr":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-line/kind/int":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-line/kind/neg":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-line/kind/zero":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-line/kind/one":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-line/kind/float":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-line/kind/intfloat":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-line/kind/true":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-line/kind/false":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-line/kind/big":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-line/kind/negbig":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-line/kind/arr":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-line/kind/arr1":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-line/kind/obj":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-line/kind/obj1":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-state/absent":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-state/unknown":
      'ok [[{after:{state:"unknown"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-state/too_big":
      'ok [[{after:{state:"too_big"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-state/other": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-state/": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes/other-kinds":
      'ok [[{after:{kind:"link",target:"t"},before:{state:"absent"},change:"created",kind:"link",path:"l"},{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes/other-kind-without-target":
      'ok [[{after:{kind:"link"},before:{state:"absent"},change:"created",kind:"link",path:"l"}],{complete:true,done:true,total:1}]',
    "changes/error-line": "AgentError not_found | expired | 0 | {}",
    "changes/too-many": "AgentError bad_response | plus de fichiers que demand\u00e9 | 0 | {}",
    "changes/no-end": "AgentError bad_response | relev\u00e9 interrompu | 0 | {}",
    "changes/path-outside": "AgentError bad_response | chemin de relev\u00e9 invalide | 0 | {}",
    "changes/own-__proto__":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
  },
  "jobs-status": {
    "jobs-status/jobs/absent": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-status/jobs/null": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-status/jobs/str": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-status/jobs/numstr": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-status/jobs/truetext": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-status/jobs/emptystr": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-status/jobs/int": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-status/jobs/neg": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-status/jobs/zero": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-status/jobs/one": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-status/jobs/float": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-status/jobs/intfloat": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-status/jobs/true": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-status/jobs/false": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-status/jobs/big": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-status/jobs/negbig": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-status/jobs/arr": "ok []",
    "jobs-status/jobs/arr1": "ok []",
    "jobs-status/jobs/obj": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-status/jobs/obj1": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-list/jobs/absent": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-list/jobs/null": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-list/jobs/str": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-list/jobs/numstr": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-list/jobs/truetext": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-list/jobs/emptystr": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-list/jobs/int": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-list/jobs/neg": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-list/jobs/zero": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-list/jobs/one": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-list/jobs/float": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-list/jobs/intfloat": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-list/jobs/true": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-list/jobs/false": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-list/jobs/big": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-list/jobs/negbig": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-list/jobs/arr": "ok []",
    "jobs-list/jobs/arr1": "ok []",
    "jobs-list/jobs/obj": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-list/jobs/obj1": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/id/absent": "ok []",
    "jobs-card/id/null": "ok []",
    "jobs-card/id/str": "ok []",
    "jobs-card/id/numstr": "ok []",
    "jobs-card/id/truetext": "ok []",
    "jobs-card/id/emptystr": "ok []",
    "jobs-card/id/int": "ok []",
    "jobs-card/id/neg": "ok []",
    "jobs-card/id/zero": "ok []",
    "jobs-card/id/one": "ok []",
    "jobs-card/id/float": "ok []",
    "jobs-card/id/intfloat": "ok []",
    "jobs-card/id/true": "ok []",
    "jobs-card/id/false": "ok []",
    "jobs-card/id/big": "ok []",
    "jobs-card/id/negbig": "ok []",
    "jobs-card/id/arr": "ok []",
    "jobs-card/id/arr1": "ok []",
    "jobs-card/id/obj": "ok []",
    "jobs-card/id/obj1": "ok []",
    "jobs-card/state/absent": "ok []",
    "jobs-card/state/null": "ok []",
    "jobs-card/state/str":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"abc",wake_on:["exit"]}]',
    "jobs-card/state/numstr":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"7",wake_on:["exit"]}]',
    "jobs-card/state/truetext":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"true",wake_on:["exit"]}]',
    "jobs-card/state/emptystr":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"",wake_on:["exit"]}]',
    "jobs-card/state/int": "ok []",
    "jobs-card/state/neg": "ok []",
    "jobs-card/state/zero": "ok []",
    "jobs-card/state/one": "ok []",
    "jobs-card/state/float": "ok []",
    "jobs-card/state/intfloat": "ok []",
    "jobs-card/state/true": "ok []",
    "jobs-card/state/false": "ok []",
    "jobs-card/state/big": "ok []",
    "jobs-card/state/negbig": "ok []",
    "jobs-card/state/arr": "ok []",
    "jobs-card/state/arr1": "ok []",
    "jobs-card/state/obj": "ok []",
    "jobs-card/state/obj1": "ok []",
    "jobs-card/pid/absent": "ok []",
    "jobs-card/pid/null": "ok []",
    "jobs-card/pid/str": "ok []",
    "jobs-card/pid/numstr": "ok []",
    "jobs-card/pid/truetext": "ok []",
    "jobs-card/pid/emptystr": "ok []",
    "jobs-card/pid/int":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:7,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/pid/neg":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:-3,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/pid/zero":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:0,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/pid/one":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:1,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/pid/float": "ok []",
    "jobs-card/pid/intfloat":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:7,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/pid/true": "ok []",
    "jobs-card/pid/false": "ok []",
    "jobs-card/pid/big": "ok []",
    "jobs-card/pid/negbig": "ok []",
    "jobs-card/pid/arr": "ok []",
    "jobs-card/pid/arr1": "ok []",
    "jobs-card/pid/obj": "ok []",
    "jobs-card/pid/obj1": "ok []",
    "jobs-card/alive/absent": "ok []",
    "jobs-card/alive/null": "ok []",
    "jobs-card/alive/str": "ok []",
    "jobs-card/alive/numstr": "ok []",
    "jobs-card/alive/truetext": "ok []",
    "jobs-card/alive/emptystr": "ok []",
    "jobs-card/alive/int": "ok []",
    "jobs-card/alive/neg": "ok []",
    "jobs-card/alive/zero": "ok []",
    "jobs-card/alive/one": "ok []",
    "jobs-card/alive/float": "ok []",
    "jobs-card/alive/intfloat": "ok []",
    "jobs-card/alive/true":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/alive/false":
      'ok [{alive:false,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/alive/big": "ok []",
    "jobs-card/alive/negbig": "ok []",
    "jobs-card/alive/arr": "ok []",
    "jobs-card/alive/arr1": "ok []",
    "jobs-card/alive/obj": "ok []",
    "jobs-card/alive/obj1": "ok []",
    "jobs-card/runtime_s/absent": "ok []",
    "jobs-card/runtime_s/null": "ok []",
    "jobs-card/runtime_s/str": "ok []",
    "jobs-card/runtime_s/numstr": "ok []",
    "jobs-card/runtime_s/truetext": "ok []",
    "jobs-card/runtime_s/emptystr": "ok []",
    "jobs-card/runtime_s/int":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:7,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/runtime_s/neg":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:-3,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/runtime_s/zero":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:0,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/runtime_s/one":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/runtime_s/float":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/runtime_s/intfloat":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:7,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/runtime_s/true": "ok []",
    "jobs-card/runtime_s/false": "ok []",
    "jobs-card/runtime_s/big":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:9007199254740992,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/runtime_s/negbig":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:-9007199254740992,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/runtime_s/arr": "ok []",
    "jobs-card/runtime_s/arr1": "ok []",
    "jobs-card/runtime_s/obj": "ok []",
    "jobs-card/runtime_s/obj1": "ok []",
    "jobs-card/log_bytes/absent": "ok []",
    "jobs-card/log_bytes/null": "ok []",
    "jobs-card/log_bytes/str": "ok []",
    "jobs-card/log_bytes/numstr": "ok []",
    "jobs-card/log_bytes/truetext": "ok []",
    "jobs-card/log_bytes/emptystr": "ok []",
    "jobs-card/log_bytes/int":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:7,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/log_bytes/neg": "ok []",
    "jobs-card/log_bytes/zero":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:0,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/log_bytes/one":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:1,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/log_bytes/float": "ok []",
    "jobs-card/log_bytes/intfloat":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:7,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/log_bytes/true": "ok []",
    "jobs-card/log_bytes/false": "ok []",
    "jobs-card/log_bytes/big": "ok []",
    "jobs-card/log_bytes/negbig": "ok []",
    "jobs-card/log_bytes/arr": "ok []",
    "jobs-card/log_bytes/arr1": "ok []",
    "jobs-card/log_bytes/obj": "ok []",
    "jobs-card/log_bytes/obj1": "ok []",
    "jobs-card/log_lines/absent": "ok []",
    "jobs-card/log_lines/null": "ok []",
    "jobs-card/log_lines/str": "ok []",
    "jobs-card/log_lines/numstr": "ok []",
    "jobs-card/log_lines/truetext": "ok []",
    "jobs-card/log_lines/emptystr": "ok []",
    "jobs-card/log_lines/int":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:7,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/log_lines/neg": "ok []",
    "jobs-card/log_lines/zero":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:0,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/log_lines/one":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/log_lines/float": "ok []",
    "jobs-card/log_lines/intfloat":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:7,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/log_lines/true": "ok []",
    "jobs-card/log_lines/false": "ok []",
    "jobs-card/log_lines/big": "ok []",
    "jobs-card/log_lines/negbig": "ok []",
    "jobs-card/log_lines/arr": "ok []",
    "jobs-card/log_lines/arr1": "ok []",
    "jobs-card/log_lines/obj": "ok []",
    "jobs-card/log_lines/obj1": "ok []",
    "jobs-card/last_line/absent": "ok []",
    "jobs-card/last_line/null": "ok []",
    "jobs-card/last_line/str":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"abc",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/last_line/numstr":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"7",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/last_line/truetext":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"true",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/last_line/emptystr":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/last_line/int": "ok []",
    "jobs-card/last_line/neg": "ok []",
    "jobs-card/last_line/zero": "ok []",
    "jobs-card/last_line/one": "ok []",
    "jobs-card/last_line/float": "ok []",
    "jobs-card/last_line/intfloat": "ok []",
    "jobs-card/last_line/true": "ok []",
    "jobs-card/last_line/false": "ok []",
    "jobs-card/last_line/big": "ok []",
    "jobs-card/last_line/negbig": "ok []",
    "jobs-card/last_line/arr": "ok []",
    "jobs-card/last_line/arr1": "ok []",
    "jobs-card/last_line/obj": "ok []",
    "jobs-card/last_line/obj1": "ok []",
    "jobs-card/wake_on/absent": "ok []",
    "jobs-card/wake_on/null": "ok []",
    "jobs-card/wake_on/str": "ok []",
    "jobs-card/wake_on/numstr": "ok []",
    "jobs-card/wake_on/truetext": "ok []",
    "jobs-card/wake_on/emptystr": "ok []",
    "jobs-card/wake_on/int": "ok []",
    "jobs-card/wake_on/neg": "ok []",
    "jobs-card/wake_on/zero": "ok []",
    "jobs-card/wake_on/one": "ok []",
    "jobs-card/wake_on/float": "ok []",
    "jobs-card/wake_on/intfloat": "ok []",
    "jobs-card/wake_on/true": "ok []",
    "jobs-card/wake_on/false": "ok []",
    "jobs-card/wake_on/big": "ok []",
    "jobs-card/wake_on/negbig": "ok []",
    "jobs-card/wake_on/arr":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:[]}]',
    "jobs-card/wake_on/arr1": "ok []",
    "jobs-card/wake_on/obj": "ok []",
    "jobs-card/wake_on/obj1": "ok []",
    "jobs-card/fired/absent": "ok []",
    "jobs-card/fired/null": "ok []",
    "jobs-card/fired/str": "ok []",
    "jobs-card/fired/numstr": "ok []",
    "jobs-card/fired/truetext": "ok []",
    "jobs-card/fired/emptystr": "ok []",
    "jobs-card/fired/int": "ok []",
    "jobs-card/fired/neg": "ok []",
    "jobs-card/fired/zero": "ok []",
    "jobs-card/fired/one": "ok []",
    "jobs-card/fired/float": "ok []",
    "jobs-card/fired/intfloat": "ok []",
    "jobs-card/fired/true": "ok []",
    "jobs-card/fired/false": "ok []",
    "jobs-card/fired/big": "ok []",
    "jobs-card/fired/negbig": "ok []",
    "jobs-card/fired/arr":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/fired/arr1": "ok []",
    "jobs-card/fired/obj": "ok []",
    "jobs-card/fired/obj1": "ok []",
    "jobs-card/exit_code/absent": "ok []",
    "jobs-card/exit_code/null":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/exit_code/str": "ok []",
    "jobs-card/exit_code/numstr": "ok []",
    "jobs-card/exit_code/truetext": "ok []",
    "jobs-card/exit_code/emptystr": "ok []",
    "jobs-card/exit_code/int":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:7,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/exit_code/neg":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:-3,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/exit_code/zero":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:0,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/exit_code/one":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:1,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/exit_code/float": "ok []",
    "jobs-card/exit_code/intfloat":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:7,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/exit_code/true": "ok []",
    "jobs-card/exit_code/false": "ok []",
    "jobs-card/exit_code/big": "ok []",
    "jobs-card/exit_code/negbig": "ok []",
    "jobs-card/exit_code/arr": "ok []",
    "jobs-card/exit_code/arr1": "ok []",
    "jobs-card/exit_code/obj": "ok []",
    "jobs-card/exit_code/obj1": "ok []",
    "jobs-card/signal/absent": "ok []",
    "jobs-card/signal/null":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/signal/str":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:"abc",started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/signal/numstr":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:"7",started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/signal/truetext":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:"true",started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/signal/emptystr":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:"",started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/signal/int": "ok []",
    "jobs-card/signal/neg": "ok []",
    "jobs-card/signal/zero": "ok []",
    "jobs-card/signal/one": "ok []",
    "jobs-card/signal/float": "ok []",
    "jobs-card/signal/intfloat": "ok []",
    "jobs-card/signal/true": "ok []",
    "jobs-card/signal/false": "ok []",
    "jobs-card/signal/big": "ok []",
    "jobs-card/signal/negbig": "ok []",
    "jobs-card/signal/arr": "ok []",
    "jobs-card/signal/arr1": "ok []",
    "jobs-card/signal/obj": "ok []",
    "jobs-card/signal/obj1": "ok []",
    "jobs-card/started_at/absent": "ok []",
    "jobs-card/started_at/null": "ok []",
    "jobs-card/started_at/str": "ok []",
    "jobs-card/started_at/numstr": "ok []",
    "jobs-card/started_at/truetext": "ok []",
    "jobs-card/started_at/emptystr": "ok []",
    "jobs-card/started_at/int":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:7,state:"running",wake_on:["exit"]}]',
    "jobs-card/started_at/neg":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:-3,state:"running",wake_on:["exit"]}]',
    "jobs-card/started_at/zero":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:0,state:"running",wake_on:["exit"]}]',
    "jobs-card/started_at/one":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1,state:"running",wake_on:["exit"]}]',
    "jobs-card/started_at/float":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/started_at/intfloat":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:7,state:"running",wake_on:["exit"]}]',
    "jobs-card/started_at/true": "ok []",
    "jobs-card/started_at/false": "ok []",
    "jobs-card/started_at/big":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:9007199254740992,state:"running",wake_on:["exit"]}]',
    "jobs-card/started_at/negbig":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:-9007199254740992,state:"running",wake_on:["exit"]}]',
    "jobs-card/started_at/arr": "ok []",
    "jobs-card/started_at/arr1": "ok []",
    "jobs-card/started_at/obj": "ok []",
    "jobs-card/started_at/obj1": "ok []",
    "jobs-card/ended_at/absent": "ok []",
    "jobs-card/ended_at/null":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/ended_at/str": "ok []",
    "jobs-card/ended_at/numstr": "ok []",
    "jobs-card/ended_at/truetext": "ok []",
    "jobs-card/ended_at/emptystr": "ok []",
    "jobs-card/ended_at/int":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:7,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/ended_at/neg":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:-3,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/ended_at/zero":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:0,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/ended_at/one":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:1,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/ended_at/float":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:1.5,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/ended_at/intfloat":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:7,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/ended_at/true": "ok []",
    "jobs-card/ended_at/false": "ok []",
    "jobs-card/ended_at/big":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:9007199254740992,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/ended_at/negbig":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:-9007199254740992,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/ended_at/arr": "ok []",
    "jobs-card/ended_at/arr1": "ok []",
    "jobs-card/ended_at/obj": "ok []",
    "jobs-card/ended_at/obj1": "ok []",
    "jobs-card/disarmed/absent": "ok []",
    "jobs-card/disarmed/null": "ok []",
    "jobs-card/disarmed/str": "ok []",
    "jobs-card/disarmed/numstr": "ok []",
    "jobs-card/disarmed/truetext": "ok []",
    "jobs-card/disarmed/emptystr": "ok []",
    "jobs-card/disarmed/int": "ok []",
    "jobs-card/disarmed/neg": "ok []",
    "jobs-card/disarmed/zero": "ok []",
    "jobs-card/disarmed/one": "ok []",
    "jobs-card/disarmed/float": "ok []",
    "jobs-card/disarmed/intfloat": "ok []",
    "jobs-card/disarmed/true": "ok []",
    "jobs-card/disarmed/false": "ok []",
    "jobs-card/disarmed/big": "ok []",
    "jobs-card/disarmed/negbig": "ok []",
    "jobs-card/disarmed/arr":
      'ok [{alive:true,disarmed:[],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-card/disarmed/arr1": "ok []",
    "jobs-card/disarmed/obj": "ok []",
    "jobs-card/disarmed/obj1": "ok []",
    "jobs-id/j-0000000a":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs-id/j-0000000A": "ok []",
    "jobs-id/j-0000000": "ok []",
    "jobs-id/j-00000000a": "ok []",
    "jobs-id/j-0000000g": "ok []",
    "jobs-id/ j-0000000a": "ok []",
    "jobs-id/j-0000000a\\n": "ok []",
    "jobs-id/J-0000000a": "ok []",
    "jobs/elements-not-objects":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs/one-bad-card-among-good-ones":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]},{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000b",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs/huge-pid":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000b",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
    "jobs/card-own-__proto__":
      'ok [{alive:true,disarmed:[{reason:"r",spec:"s"}],ended_at:null,exit_code:null,fired:[],id:"j-0000000a",last_line:"x",log_bytes:3,log_lines:1,pid:42,runtime_s:1.5,signal:null,started_at:1764000000.5,state:"running",wake_on:["exit"]}]',
  },
  "jobs-watch": {
    "watch-end/done/absent": "AgentError bad_response | veille interrompue | 0 | {}",
    "watch-end/done/null": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/done/str": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/done/numstr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/done/truetext": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/done/emptystr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/done/int": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/done/neg": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/done/zero": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/done/one": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/done/float": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/done/intfloat": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/done/true":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-end/done/false": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/done/big": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/done/negbig": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/done/arr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/done/arr1": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/done/obj": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/done/obj1": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/last_seq/absent": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/last_seq/null": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/last_seq/str": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/last_seq/numstr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/last_seq/truetext": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/last_seq/emptystr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/last_seq/int":
      'ok {done:{last_seq:7,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-end/last_seq/neg": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/last_seq/zero":
      'ok {done:{last_seq:0,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-end/last_seq/one":
      'ok {done:{last_seq:1,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-end/last_seq/float": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/last_seq/intfloat":
      'ok {done:{last_seq:7,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-end/last_seq/true": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/last_seq/false": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/last_seq/big": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/last_seq/negbig": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/last_seq/arr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/last_seq/arr1": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/last_seq/obj": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/last_seq/obj1": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/running/absent": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/running/null": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/running/str": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/running/numstr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/running/truetext": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/running/emptystr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/running/int":
      'ok {done:{last_seq:4,reset:false,running:7},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-end/running/neg": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/running/zero":
      'ok {done:{last_seq:4,reset:false,running:0},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-end/running/one":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-end/running/float": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/running/intfloat":
      'ok {done:{last_seq:4,reset:false,running:7},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-end/running/true": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/running/false": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/running/big": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/running/negbig": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/running/arr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/running/arr1": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/running/obj": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/running/obj1": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/reset/absent": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/reset/null": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/reset/str": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/reset/numstr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/reset/truetext": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/reset/emptystr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/reset/int": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/reset/neg": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/reset/zero": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/reset/one": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/reset/float": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/reset/intfloat": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/reset/true":
      'ok {done:{last_seq:4,reset:true,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-end/reset/false":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-end/reset/big": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/reset/negbig": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/reset/arr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/reset/arr1": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/reset/obj": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/reset/obj1": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/seq/absent": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/seq/null": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/seq/str": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/seq/numstr": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/seq/truetext": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/seq/emptystr": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/seq/int":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:7,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/seq/neg": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/seq/zero": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/seq/one":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:1,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/seq/float": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/seq/intfloat":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:7,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/seq/true": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/seq/false": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/seq/big": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/seq/negbig": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/seq/arr": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/seq/arr1": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/seq/obj": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/seq/obj1": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/job_id/absent": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/job_id/null": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/job_id/str": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/job_id/numstr": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/job_id/truetext": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/job_id/emptystr": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/job_id/int": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/job_id/neg": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/job_id/zero": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/job_id/one": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/job_id/float": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/job_id/intfloat": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/job_id/true": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/job_id/false": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/job_id/big": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/job_id/negbig": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/job_id/arr": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/job_id/arr1": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/job_id/obj": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/job_id/obj1": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/ts/absent":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit"}]}',
    "watch-event/ts/null":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:null}]}',
    "watch-event/ts/str":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:"abc"}]}',
    "watch-event/ts/numstr":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:"7"}]}',
    "watch-event/ts/truetext":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:"true"}]}',
    "watch-event/ts/emptystr":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:""}]}',
    "watch-event/ts/int":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:7}]}',
    "watch-event/ts/neg":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:-3}]}',
    "watch-event/ts/zero":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:0}]}',
    "watch-event/ts/one":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1}]}',
    "watch-event/ts/float":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1.5}]}',
    "watch-event/ts/intfloat":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:7}]}',
    "watch-event/ts/true":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:true}]}',
    "watch-event/ts/false":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:false}]}',
    "watch-event/ts/big":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:9007199254740992}]}',
    "watch-event/ts/negbig":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:-9007199254740992}]}',
    "watch-event/ts/arr":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:[]}]}',
    "watch-event/ts/arr1":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:[7]}]}',
    "watch-event/ts/obj":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:{}}]}',
    "watch-event/ts/obj1":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:{a:1}}]}',
    "watch-event/trigger/absent": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/trigger/null": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/trigger/str":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"abc",ts:1764000001.5}]}',
    "watch-event/trigger/numstr":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"7",ts:1764000001.5}]}',
    "watch-event/trigger/truetext":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"true",ts:1764000001.5}]}',
    "watch-event/trigger/emptystr":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"",ts:1764000001.5}]}',
    "watch-event/trigger/int": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/trigger/neg": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/trigger/zero": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/trigger/one": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/trigger/float": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/trigger/intfloat": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/trigger/true": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/trigger/false": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/trigger/big": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/trigger/negbig": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/trigger/arr": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/trigger/arr1": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/trigger/obj": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/trigger/obj1": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/spec/absent":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/spec/null":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:null,state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/spec/str":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"abc",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/spec/numstr":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"7",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/spec/truetext":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"true",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/spec/emptystr":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/spec/int":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:7,state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/spec/neg":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:-3,state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/spec/zero":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:0,state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/spec/one":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:1,state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/spec/float":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:1.5,state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/spec/intfloat":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:7,state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/spec/true":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:true,state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/spec/false":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:false,state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/spec/big":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:9007199254740992,state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/spec/negbig":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:-9007199254740992,state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/spec/arr":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:[],state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/spec/arr1":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:[7],state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/spec/obj":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:{},state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/spec/obj1":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:{a:1},state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/state/absent": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/state/null": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/state/str":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"abc",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/state/numstr":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"7",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/state/truetext":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"true",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/state/emptystr":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/state/int": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/state/neg": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/state/zero": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/state/one": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/state/float": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/state/intfloat": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/state/true": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/state/false": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/state/big": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/state/negbig": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/state/arr": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/state/arr1": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/state/obj": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/state/obj1": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/exit_code/absent":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/exit_code/null":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:null,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/exit_code/str":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:"abc",job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/exit_code/numstr":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:"7",job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/exit_code/truetext":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:"true",job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/exit_code/emptystr":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:"",job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/exit_code/int":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:7,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/exit_code/neg":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:-3,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/exit_code/zero":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/exit_code/one":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:1,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/exit_code/float":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:1.5,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/exit_code/intfloat":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:7,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/exit_code/true":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:true,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/exit_code/false":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:false,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/exit_code/big":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:9007199254740992,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/exit_code/negbig":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:-9007199254740992,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/exit_code/arr":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:[],job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/exit_code/arr1":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:[7],job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/exit_code/obj":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:{},job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/exit_code/obj1":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:{a:1},job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/signal/absent":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/signal/null":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/signal/str":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:"abc",spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/signal/numstr":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:"7",spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/signal/truetext":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:"true",spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/signal/emptystr":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:"",spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/signal/int":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:7,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/signal/neg":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:-3,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/signal/zero":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:0,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/signal/one":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:1,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/signal/float":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:1.5,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/signal/intfloat":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:7,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/signal/true":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:true,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/signal/false":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:false,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/signal/big":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:9007199254740992,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/signal/negbig":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:-9007199254740992,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/signal/arr":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:[],spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/signal/arr1":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:[7],spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/signal/obj":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:{},spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/signal/obj1":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:{a:1},spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/duration_s/absent":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/duration_s/null":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:null,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/duration_s/str":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:"abc",exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/duration_s/numstr":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:"7",exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/duration_s/truetext":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:"true",exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/duration_s/emptystr":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:"",exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/duration_s/int":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:7,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/duration_s/neg":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:-3,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/duration_s/zero":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:0,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/duration_s/one":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/duration_s/float":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/duration_s/intfloat":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:7,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/duration_s/true":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:true,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/duration_s/false":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:false,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/duration_s/big":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:9007199254740992,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/duration_s/negbig":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:-9007199254740992,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/duration_s/arr":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:[],exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/duration_s/arr1":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:[7],exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/duration_s/obj":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:{},exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/duration_s/obj1":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:{a:1},exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/line/absent":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/line/null":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/line/str":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:"abc",log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/line/numstr":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:"7",log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/line/truetext":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:"true",log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/line/emptystr":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:"",log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/line/int":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:7,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/line/neg":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:-3,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/line/zero":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:0,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/line/one":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:1,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/line/float":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:1.5,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/line/intfloat":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:7,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/line/true":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:true,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/line/false":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:false,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/line/big":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:9007199254740992,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/line/negbig":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:-9007199254740992,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/line/arr":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:[],log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/line/arr1":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:[7],log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/line/obj":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:{},log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/line/obj1":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:{a:1},log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/context/absent":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/context/null":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/context/str":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:"abc",duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/context/numstr":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:"7",duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/context/truetext":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:"true",duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/context/emptystr":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:"",duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/context/int":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:7,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/context/neg":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:-3,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/context/zero":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:0,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/context/one":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:1,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/context/float":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:1.5,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/context/intfloat":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:7,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/context/true":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:true,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/context/false":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:false,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/context/big":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:9007199254740992,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/context/negbig":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:-9007199254740992,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/context/arr":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:[],duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/context/arr1":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:[7],duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/context/obj":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:{},duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/context/obj1":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:{a:1},duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/tail/absent":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,trigger:"exit",ts:1764000001.5}]}',
    "watch-event/tail/null":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:null,trigger:"exit",ts:1764000001.5}]}',
    "watch-event/tail/str":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:"abc",trigger:"exit",ts:1764000001.5}]}',
    "watch-event/tail/numstr":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:"7",trigger:"exit",ts:1764000001.5}]}',
    "watch-event/tail/truetext":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:"true",trigger:"exit",ts:1764000001.5}]}',
    "watch-event/tail/emptystr":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:"",trigger:"exit",ts:1764000001.5}]}',
    "watch-event/tail/int":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:7,trigger:"exit",ts:1764000001.5}]}',
    "watch-event/tail/neg":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:-3,trigger:"exit",ts:1764000001.5}]}',
    "watch-event/tail/zero":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:0,trigger:"exit",ts:1764000001.5}]}',
    "watch-event/tail/one":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:1,trigger:"exit",ts:1764000001.5}]}',
    "watch-event/tail/float":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:1.5,trigger:"exit",ts:1764000001.5}]}',
    "watch-event/tail/intfloat":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:7,trigger:"exit",ts:1764000001.5}]}',
    "watch-event/tail/true":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:true,trigger:"exit",ts:1764000001.5}]}',
    "watch-event/tail/false":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:false,trigger:"exit",ts:1764000001.5}]}',
    "watch-event/tail/big":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:9007199254740992,trigger:"exit",ts:1764000001.5}]}',
    "watch-event/tail/negbig":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:-9007199254740992,trigger:"exit",ts:1764000001.5}]}',
    "watch-event/tail/arr":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:[],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/tail/arr1":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:[7],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/tail/obj":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:{},trigger:"exit",ts:1764000001.5}]}',
    "watch-event/tail/obj1":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:{a:1},trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_lines/absent":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_lines/null":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:null,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_lines/str":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:"abc",seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_lines/numstr":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:"7",seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_lines/truetext":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:"true",seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_lines/emptystr":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:"",seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_lines/int":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:7,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_lines/neg":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:-3,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_lines/zero":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:0,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_lines/one":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_lines/float":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1.5,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_lines/intfloat":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:7,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_lines/true":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:true,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_lines/false":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:false,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_lines/big":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:9007199254740992,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_lines/negbig":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:-9007199254740992,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_lines/arr":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:[],seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_lines/arr1":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:[7],seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_lines/obj":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:{},seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_lines/obj1":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:{a:1},seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_bytes/absent":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_bytes/null":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:null,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_bytes/str":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:"abc",log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_bytes/numstr":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:"7",log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_bytes/truetext":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:"true",log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_bytes/emptystr":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:"",log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_bytes/int":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:7,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_bytes/neg":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:-3,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_bytes/zero":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:0,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_bytes/one":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:1,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_bytes/float":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:1.5,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_bytes/intfloat":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:7,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_bytes/true":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:true,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_bytes/false":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:false,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_bytes/big":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:9007199254740992,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_bytes/negbig":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:-9007199254740992,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_bytes/arr":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:[],log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_bytes/arr1":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:[7],log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_bytes/obj":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:{},log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/log_bytes/obj1":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:{a:1},log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/by/absent":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/by/null":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/by/str":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:"abc",context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/by/numstr":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:"7",context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/by/truetext":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:"true",context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/by/emptystr":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:"",context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/by/int":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:7,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/by/neg":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:-3,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/by/zero":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:0,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/by/one":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:1,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/by/float":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:1.5,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/by/intfloat":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:7,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/by/true":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:true,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/by/false":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:false,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/by/big":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:9007199254740992,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/by/negbig":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:-9007199254740992,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/by/arr":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:[],context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/by/arr1":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:[7],context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/by/obj":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:{},context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/by/obj1":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:{a:1},context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/still_running/absent": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/still_running/null": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/still_running/str": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/still_running/numstr": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/still_running/truetext": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/still_running/emptystr": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/still_running/int": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/still_running/neg": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/still_running/zero": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/still_running/one": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/still_running/float": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/still_running/intfloat": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/still_running/true":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:true,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/still_running/false":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-event/still_running/big": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/still_running/negbig": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/still_running/arr": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/still_running/arr1": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/still_running/obj": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-event/still_running/obj1": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-job-id/j-0000000a":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-job-id/j-zzzzzzzz": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-job-id/j-0000000": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-job-id/J-0000000A": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-seq/0": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-seq/-1": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-seq/9007199254740993": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-seq/3.0":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch-seq/3.5": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-seq/true": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-last-seq/0": "ok {done:{last_seq:0,reset:false,running:1},events:[]}",
    "watch-last-seq/-1": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-last-seq/9007199254740993": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-last-seq/123456789012345678901234567890":
      "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-last-seq/4.0": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-last-seq/4.5": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-last-seq/true": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch/unreadable-event-skipped":
      'ok {done:{last_seq:6,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5},{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:6,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
    "watch/only-an-unreadable-event": "ok {done:{last_seq:5,reset:false,running:1},events:[]}",
    "watch/error-line": "AgentError internal | m | 0 | {}",
    "watch/no-end": "AgentError bad_response | veille interrompue | 0 | {}",
    "watch/event-own-__proto__":
      'ok {done:{last_seq:4,reset:false,running:1},events:[{by:null,context:null,duration_s:1.5,exit_code:0,job_id:"j-0000000a",line:null,log_bytes:2,log_lines:1,seq:3,signal:null,spec:"exit",state:"exited",still_running:false,tail:["x"],trigger:"exit",ts:1764000001.5}]}',
  },
  archive: {
    "archive-start/start/absent": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/null": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/str": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/numstr": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/truetext": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/emptystr": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/int": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/neg": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/zero": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/one": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/float": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/intfloat": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/true":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-start/start/false": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/big": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/negbig": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/arr": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/arr1": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/obj": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/obj1": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/files/absent": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/files/null": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/files/str": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/files/numstr": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/files/truetext": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/files/emptystr": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/files/int":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[],start:{bytes:3,dirs:0,files:7,start:true,truncated:false}}',
    "archive-start/files/neg": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/files/zero":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[],start:{bytes:3,dirs:0,files:0,start:true,truncated:false}}',
    "archive-start/files/one":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-start/files/float": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/files/intfloat":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[],start:{bytes:3,dirs:0,files:7,start:true,truncated:false}}',
    "archive-start/files/true": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/files/false": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/files/big": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/files/negbig": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/files/arr": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/files/arr1": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/files/obj": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/files/obj1": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/dirs/absent": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/dirs/null": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/dirs/str": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/dirs/numstr": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/dirs/truetext": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/dirs/emptystr": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/dirs/int":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[],start:{bytes:3,dirs:7,files:1,start:true,truncated:false}}',
    "archive-start/dirs/neg": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/dirs/zero":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-start/dirs/one":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[],start:{bytes:3,dirs:1,files:1,start:true,truncated:false}}',
    "archive-start/dirs/float": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/dirs/intfloat":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[],start:{bytes:3,dirs:7,files:1,start:true,truncated:false}}',
    "archive-start/dirs/true": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/dirs/false": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/dirs/big": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/dirs/negbig": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/dirs/arr": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/dirs/arr1": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/dirs/obj": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/dirs/obj1": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/bytes/absent": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/bytes/null": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/bytes/str": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/bytes/numstr": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/bytes/truetext": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/bytes/emptystr": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/bytes/int":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[],start:{bytes:7,dirs:0,files:1,start:true,truncated:false}}',
    "archive-start/bytes/neg": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/bytes/zero":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[],start:{bytes:0,dirs:0,files:1,start:true,truncated:false}}',
    "archive-start/bytes/one":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[],start:{bytes:1,dirs:0,files:1,start:true,truncated:false}}',
    "archive-start/bytes/float": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/bytes/intfloat":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[],start:{bytes:7,dirs:0,files:1,start:true,truncated:false}}',
    "archive-start/bytes/true": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/bytes/false": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/bytes/big": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/bytes/negbig": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/bytes/arr": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/bytes/arr1": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/bytes/obj": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/bytes/obj1": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/truncated/absent": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/truncated/null": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/truncated/str": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/truncated/numstr": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/truncated/truetext": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/truncated/emptystr": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/truncated/int": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/truncated/neg": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/truncated/zero": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/truncated/one": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/truncated/float": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/truncated/intfloat": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/truncated/true":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[],start:{bytes:3,dirs:0,files:1,start:true,truncated:true}}',
    "archive-start/truncated/false":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-start/truncated/big": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/truncated/negbig": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/truncated/arr": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/truncated/arr1": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/truncated/obj": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/truncated/obj1": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-entry/entry/absent": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/entry/null": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/entry/str":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{entry:"abc",kind:"file",mode:420,mtime_ns:"1764000000123456789",size:"3"},buf("abc")],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-entry/entry/numstr":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{entry:"7",kind:"file",mode:420,mtime_ns:"1764000000123456789",size:"3"},buf("abc")],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-entry/entry/truetext":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{entry:"true",kind:"file",mode:420,mtime_ns:"1764000000123456789",size:"3"},buf("abc")],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-entry/entry/emptystr": "AgentError bad_response | nom d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/entry/int": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/entry/neg": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/entry/zero": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/entry/one": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/entry/float": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/entry/intfloat": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/entry/true": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/entry/false": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/entry/big": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/entry/negbig": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/entry/arr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/entry/arr1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/entry/obj": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/entry/obj1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/absent": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/null": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/str": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/numstr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/truetext": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/emptystr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/int": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/neg": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/zero": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/one": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/float": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/intfloat": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/true": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/false": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/big": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/negbig": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/arr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/arr1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/obj": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/obj1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/size/absent": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/size/null": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/size/str": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/size/numstr":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{entry:"a.txt",kind:"file",mode:420,mtime_ns:"1764000000123456789",size:"7"},buf("abc")],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-entry/size/truetext": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/size/emptystr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/size/int": "AgentError agent_outdated | trame JSON invalide | 0 | {}",
    "archive-entry/size/neg": "AgentError agent_outdated | trame JSON invalide | 0 | {}",
    "archive-entry/size/zero": "AgentError agent_outdated | trame JSON invalide | 0 | {}",
    "archive-entry/size/one": "AgentError agent_outdated | trame JSON invalide | 0 | {}",
    "archive-entry/size/float": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/size/intfloat": "AgentError agent_outdated | trame JSON invalide | 0 | {}",
    "archive-entry/size/true": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/size/false": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/size/big": "AgentError agent_outdated | trame JSON invalide | 0 | {}",
    "archive-entry/size/negbig": "AgentError agent_outdated | trame JSON invalide | 0 | {}",
    "archive-entry/size/arr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/size/arr1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/size/obj": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/size/obj1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mtime_ns/absent": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mtime_ns/null": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mtime_ns/str": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mtime_ns/numstr":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{entry:"a.txt",kind:"file",mode:420,mtime_ns:"7",size:"3"},buf("abc")],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-entry/mtime_ns/truetext": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mtime_ns/emptystr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mtime_ns/int": "AgentError agent_outdated | trame JSON invalide | 0 | {}",
    "archive-entry/mtime_ns/neg": "AgentError agent_outdated | trame JSON invalide | 0 | {}",
    "archive-entry/mtime_ns/zero": "AgentError agent_outdated | trame JSON invalide | 0 | {}",
    "archive-entry/mtime_ns/one": "AgentError agent_outdated | trame JSON invalide | 0 | {}",
    "archive-entry/mtime_ns/float": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mtime_ns/intfloat": "AgentError agent_outdated | trame JSON invalide | 0 | {}",
    "archive-entry/mtime_ns/true": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mtime_ns/false": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mtime_ns/big": "AgentError agent_outdated | trame JSON invalide | 0 | {}",
    "archive-entry/mtime_ns/negbig": "AgentError agent_outdated | trame JSON invalide | 0 | {}",
    "archive-entry/mtime_ns/arr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mtime_ns/arr1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mtime_ns/obj": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mtime_ns/obj1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mode/absent": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mode/null": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mode/str": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mode/numstr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mode/truetext": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mode/emptystr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mode/int":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{entry:"a.txt",kind:"file",mode:7,mtime_ns:"1764000000123456789",size:"3"},buf("abc")],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-entry/mode/neg": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/mode/zero":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{entry:"a.txt",kind:"file",mode:0,mtime_ns:"1764000000123456789",size:"3"},buf("abc")],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-entry/mode/one":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{entry:"a.txt",kind:"file",mode:1,mtime_ns:"1764000000123456789",size:"3"},buf("abc")],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-entry/mode/float": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mode/intfloat":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{entry:"a.txt",kind:"file",mode:7,mtime_ns:"1764000000123456789",size:"3"},buf("abc")],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-entry/mode/true": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mode/false": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mode/big": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mode/negbig": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mode/arr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mode/arr1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mode/obj": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mode/obj1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/progress/absent": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/progress/null": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/progress/str": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/progress/numstr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/progress/truetext": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/progress/emptystr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/progress/int": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/progress/neg": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/progress/zero": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/progress/one": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/progress/float": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/progress/intfloat": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/progress/true":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{bytes:1,current:"a",dirs:0,files:1,progress:true}],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-progress/progress/false": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/progress/big": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/progress/negbig": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/progress/arr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/progress/arr1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/progress/obj": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/progress/obj1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/files/absent": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/files/null": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/files/str": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/files/numstr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/files/truetext": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/files/emptystr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/files/int":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{bytes:1,current:"a",dirs:0,files:7,progress:true}],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-progress/files/neg": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/files/zero":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{bytes:1,current:"a",dirs:0,files:0,progress:true}],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-progress/files/one":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{bytes:1,current:"a",dirs:0,files:1,progress:true}],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-progress/files/float": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/files/intfloat":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{bytes:1,current:"a",dirs:0,files:7,progress:true}],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-progress/files/true": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/files/false": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/files/big": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/files/negbig": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/files/arr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/files/arr1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/files/obj": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/files/obj1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/dirs/absent": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/dirs/null": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/dirs/str": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/dirs/numstr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/dirs/truetext": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/dirs/emptystr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/dirs/int":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{bytes:1,current:"a",dirs:7,files:1,progress:true}],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-progress/dirs/neg": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/dirs/zero":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{bytes:1,current:"a",dirs:0,files:1,progress:true}],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-progress/dirs/one":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{bytes:1,current:"a",dirs:1,files:1,progress:true}],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-progress/dirs/float": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/dirs/intfloat":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{bytes:1,current:"a",dirs:7,files:1,progress:true}],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-progress/dirs/true": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/dirs/false": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/dirs/big": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/dirs/negbig": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/dirs/arr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/dirs/arr1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/dirs/obj": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/dirs/obj1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/bytes/absent": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/bytes/null": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/bytes/str": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/bytes/numstr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/bytes/truetext": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/bytes/emptystr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/bytes/int":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{bytes:7,current:"a",dirs:0,files:1,progress:true}],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-progress/bytes/neg": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/bytes/zero":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{bytes:0,current:"a",dirs:0,files:1,progress:true}],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-progress/bytes/one":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{bytes:1,current:"a",dirs:0,files:1,progress:true}],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-progress/bytes/float": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/bytes/intfloat":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{bytes:7,current:"a",dirs:0,files:1,progress:true}],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-progress/bytes/true": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/bytes/false": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/bytes/big": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/bytes/negbig": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/bytes/arr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/bytes/arr1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/bytes/obj": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/bytes/obj1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/current/absent": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/current/null": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/current/str":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{bytes:1,current:"abc",dirs:0,files:1,progress:true}],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-progress/current/numstr":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{bytes:1,current:"7",dirs:0,files:1,progress:true}],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-progress/current/truetext":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{bytes:1,current:"true",dirs:0,files:1,progress:true}],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-progress/current/emptystr":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{bytes:1,current:"",dirs:0,files:1,progress:true}],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-progress/current/int": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/current/neg": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/current/zero": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/current/one": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/current/float": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/current/intfloat": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/current/true": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/current/false": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/current/big": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/current/negbig": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/current/arr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/current/arr1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/current/obj": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-progress/current/obj1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/incomplete/absent": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/incomplete/null": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/incomplete/str":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{bytes:1,code:"changed",incomplete:"abc"}],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-incomplete/incomplete/numstr":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{bytes:1,code:"changed",incomplete:"7"}],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-incomplete/incomplete/truetext":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{bytes:1,code:"changed",incomplete:"true"}],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-incomplete/incomplete/emptystr":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{bytes:1,code:"changed",incomplete:""}],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-incomplete/incomplete/int": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/incomplete/neg": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/incomplete/zero": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/incomplete/one": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/incomplete/float": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/incomplete/intfloat": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/incomplete/true": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/incomplete/false": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/incomplete/big": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/incomplete/negbig": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/incomplete/arr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/incomplete/arr1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/incomplete/obj": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/incomplete/obj1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/code/absent": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/code/null": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/code/str":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{bytes:1,code:"abc",incomplete:"a"}],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-incomplete/code/numstr":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{bytes:1,code:"7",incomplete:"a"}],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-incomplete/code/truetext":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{bytes:1,code:"true",incomplete:"a"}],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-incomplete/code/emptystr":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{bytes:1,code:"",incomplete:"a"}],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-incomplete/code/int": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/code/neg": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/code/zero": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/code/one": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/code/float": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/code/intfloat": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/code/true": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/code/false": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/code/big": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/code/negbig": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/code/arr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/code/arr1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/code/obj": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/code/obj1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/bytes/absent": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/bytes/null": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/bytes/str": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/bytes/numstr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/bytes/truetext": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/bytes/emptystr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/bytes/int":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{bytes:7,code:"changed",incomplete:"a"}],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-incomplete/bytes/neg": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/bytes/zero":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{bytes:0,code:"changed",incomplete:"a"}],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-incomplete/bytes/one":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{bytes:1,code:"changed",incomplete:"a"}],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-incomplete/bytes/float": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/bytes/intfloat":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{bytes:7,code:"changed",incomplete:"a"}],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-incomplete/bytes/true": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/bytes/false": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/bytes/big": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/bytes/negbig": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/bytes/arr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/bytes/arr1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/bytes/obj": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-incomplete/bytes/obj1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/done/absent": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/done/null": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/done/str": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/done/numstr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/done/truetext": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/done/emptystr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/done/int": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/done/neg": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/done/zero": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/done/one": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/done/float": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/done/intfloat": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/done/true":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-end/done/false": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/done/big": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/done/negbig": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/done/arr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/done/arr1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/done/obj": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/done/obj1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/files/absent": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/files/null": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/files/str": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/files/numstr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/files/truetext": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/files/emptystr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/files/int":
      'ok {end:{bytes:3,dirs:0,done:true,files:7,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-end/files/neg": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/files/zero":
      'ok {end:{bytes:3,dirs:0,done:true,files:0,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-end/files/one":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-end/files/float": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/files/intfloat":
      'ok {end:{bytes:3,dirs:0,done:true,files:7,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-end/files/true": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/files/false": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/files/big": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/files/negbig": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/files/arr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/files/arr1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/files/obj": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/files/obj1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/dirs/absent": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/dirs/null": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/dirs/str": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/dirs/numstr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/dirs/truetext": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/dirs/emptystr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/dirs/int":
      'ok {end:{bytes:3,dirs:7,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-end/dirs/neg": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/dirs/zero":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-end/dirs/one":
      'ok {end:{bytes:3,dirs:1,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-end/dirs/float": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/dirs/intfloat":
      'ok {end:{bytes:3,dirs:7,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-end/dirs/true": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/dirs/false": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/dirs/big": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/dirs/negbig": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/dirs/arr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/dirs/arr1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/dirs/obj": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/dirs/obj1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/bytes/absent": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/bytes/null": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/bytes/str": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/bytes/numstr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/bytes/truetext": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/bytes/emptystr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/bytes/int":
      'ok {end:{bytes:7,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-end/bytes/neg": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/bytes/zero":
      'ok {end:{bytes:0,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-end/bytes/one":
      'ok {end:{bytes:1,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-end/bytes/float": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/bytes/intfloat":
      'ok {end:{bytes:7,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-end/bytes/true": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/bytes/false": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/bytes/big": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/bytes/negbig": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/bytes/arr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/bytes/arr1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/bytes/obj": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/bytes/obj1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/truncated/absent": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/truncated/null": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/truncated/str": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/truncated/numstr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/truncated/truetext": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/truncated/emptystr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/truncated/int": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/truncated/neg": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/truncated/zero": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/truncated/one": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/truncated/float": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/truncated/intfloat": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/truncated/true":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:true},items:[],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-end/truncated/false":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-end/truncated/big": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/truncated/negbig": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/truncated/arr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/truncated/arr1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/truncated/obj": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/truncated/obj1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/omitted/absent": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/omitted/null": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/omitted/str": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/omitted/numstr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/omitted/truetext": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/omitted/emptystr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/omitted/int":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:7,skipped:[{error:"changed",path:"p"}],truncated:false},items:[],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-end/omitted/neg": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/omitted/zero":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-end/omitted/one":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:1,skipped:[{error:"changed",path:"p"}],truncated:false},items:[],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-end/omitted/float": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/omitted/intfloat":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:7,skipped:[{error:"changed",path:"p"}],truncated:false},items:[],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive-end/omitted/true": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/omitted/false": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/omitted/big": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/omitted/negbig": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/omitted/arr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/omitted/arr1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/omitted/obj": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/omitted/obj1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/skipped/absent": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/skipped/null": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/skipped/str": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/skipped/numstr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/skipped/truetext": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/skipped/emptystr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/skipped/int": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/skipped/neg": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/skipped/zero": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/skipped/one": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/skipped/float": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/skipped/intfloat": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/skipped/true": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/skipped/false": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/skipped/big": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/skipped/negbig": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/skipped/arr":
      "ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[],truncated:false},items:[],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}",
    "archive-end/skipped/arr1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/skipped/obj": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/skipped/obj1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/error/absent": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/error/null": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/error/str": "AgentError abc | m | 0 | {}",
    "archive-error/error/numstr": "AgentError 7 | m | 0 | {}",
    "archive-error/error/truetext": "AgentError true | m | 0 | {}",
    "archive-error/error/emptystr": "AgentError  | m | 0 | {}",
    "archive-error/error/int": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/error/neg": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/error/zero": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/error/one": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/error/float": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/error/intfloat": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/error/true": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/error/false": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/error/big": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/error/negbig": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/error/arr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/error/arr1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/error/obj": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/error/obj1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/message/absent": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/message/null": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/message/str": "AgentError too_large | abc | 0 | {}",
    "archive-error/message/numstr": "AgentError too_large | 7 | 0 | {}",
    "archive-error/message/truetext": "AgentError too_large | true | 0 | {}",
    "archive-error/message/emptystr": "AgentError too_large |  | 0 | {}",
    "archive-error/message/int": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/message/neg": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/message/zero": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/message/one": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/message/float": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/message/intfloat": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/message/true": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/message/false": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/message/big": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/message/negbig": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/message/arr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/message/arr1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/message/obj": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/message/obj1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive/start-missing-frame": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive/more-bytes-than-announced":
      "AgentError bad_response | plus d'octets que la taille annonc\u00e9e | 0 | {}",
    "archive/progress-and-incomplete-frames":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[{bytes:1,current:"a",dirs:0,files:1,progress:true},{bytes:1,code:"changed",incomplete:"a"}],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive/interrupted": "AgentError bad_response | archive interrompue | 0 | {}",
    "archive/long-skipped-list-is-truncated":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",path:"pppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppp"},{error:"changed",path:"q"}],truncated:false},items:[],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
    "archive/over-1000-skipped": "ok 1000",
    "archive/unknown-frame": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive/done-false": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive/bad-frame-kind": "AgentError bad_response | trame invalide | 0 | {}",
    "archive/own-__proto__-end":
      'ok {end:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},items:[],start:{bytes:3,dirs:0,files:1,start:true,truncated:false}}',
  },
  direct: {
    "entry/entry/absent": "AgentError bad_response | trame JSON invalide",
    "entry/entry/null": "AgentError bad_response | trame JSON invalide",
    "entry/entry/str": 'ok {entry:"abc",kind:"file",mode:420,mtime_ns:"1764000000123456789",size:"3"}',
    "entry/entry/numstr": 'ok {entry:"7",kind:"file",mode:420,mtime_ns:"1764000000123456789",size:"3"}',
    "entry/entry/truetext": 'ok {entry:"true",kind:"file",mode:420,mtime_ns:"1764000000123456789",size:"3"}',
    "entry/entry/emptystr": "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry/entry/int": "AgentError bad_response | trame JSON invalide",
    "entry/entry/neg": "AgentError bad_response | trame JSON invalide",
    "entry/entry/zero": "AgentError bad_response | trame JSON invalide",
    "entry/entry/one": "AgentError bad_response | trame JSON invalide",
    "entry/entry/float": "AgentError bad_response | trame JSON invalide",
    "entry/entry/intfloat": "AgentError bad_response | trame JSON invalide",
    "entry/entry/true": "AgentError bad_response | trame JSON invalide",
    "entry/entry/false": "AgentError bad_response | trame JSON invalide",
    "entry/entry/big": "AgentError bad_response | trame JSON invalide",
    "entry/entry/negbig": "AgentError bad_response | trame JSON invalide",
    "entry/entry/arr": "AgentError bad_response | trame JSON invalide",
    "entry/entry/arr1": "AgentError bad_response | trame JSON invalide",
    "entry/entry/obj": "AgentError bad_response | trame JSON invalide",
    "entry/entry/obj1": "AgentError bad_response | trame JSON invalide",
    "entry/kind/absent": "AgentError bad_response | trame JSON invalide",
    "entry/kind/null": "AgentError bad_response | trame JSON invalide",
    "entry/kind/str": "AgentError bad_response | trame JSON invalide",
    "entry/kind/numstr": "AgentError bad_response | trame JSON invalide",
    "entry/kind/truetext": "AgentError bad_response | trame JSON invalide",
    "entry/kind/emptystr": "AgentError bad_response | trame JSON invalide",
    "entry/kind/int": "AgentError bad_response | trame JSON invalide",
    "entry/kind/neg": "AgentError bad_response | trame JSON invalide",
    "entry/kind/zero": "AgentError bad_response | trame JSON invalide",
    "entry/kind/one": "AgentError bad_response | trame JSON invalide",
    "entry/kind/float": "AgentError bad_response | trame JSON invalide",
    "entry/kind/intfloat": "AgentError bad_response | trame JSON invalide",
    "entry/kind/true": "AgentError bad_response | trame JSON invalide",
    "entry/kind/false": "AgentError bad_response | trame JSON invalide",
    "entry/kind/big": "AgentError bad_response | trame JSON invalide",
    "entry/kind/negbig": "AgentError bad_response | trame JSON invalide",
    "entry/kind/arr": "AgentError bad_response | trame JSON invalide",
    "entry/kind/arr1": "AgentError bad_response | trame JSON invalide",
    "entry/kind/obj": "AgentError bad_response | trame JSON invalide",
    "entry/kind/obj1": "AgentError bad_response | trame JSON invalide",
    "entry/size/absent": "AgentError bad_response | trame JSON invalide",
    "entry/size/null": "AgentError bad_response | trame JSON invalide",
    "entry/size/str": "AgentError bad_response | trame JSON invalide",
    "entry/size/numstr": 'ok {entry:"a.txt",kind:"file",mode:420,mtime_ns:"1764000000123456789",size:"7"}',
    "entry/size/truetext": "AgentError bad_response | trame JSON invalide",
    "entry/size/emptystr": "AgentError bad_response | trame JSON invalide",
    "entry/size/int": "AgentError agent_outdated | trame JSON invalide",
    "entry/size/neg": "AgentError agent_outdated | trame JSON invalide",
    "entry/size/zero": "AgentError agent_outdated | trame JSON invalide",
    "entry/size/one": "AgentError agent_outdated | trame JSON invalide",
    "entry/size/float": "AgentError bad_response | trame JSON invalide",
    "entry/size/intfloat": "AgentError agent_outdated | trame JSON invalide",
    "entry/size/true": "AgentError bad_response | trame JSON invalide",
    "entry/size/false": "AgentError bad_response | trame JSON invalide",
    "entry/size/big": "AgentError agent_outdated | trame JSON invalide",
    "entry/size/negbig": "AgentError agent_outdated | trame JSON invalide",
    "entry/size/arr": "AgentError bad_response | trame JSON invalide",
    "entry/size/arr1": "AgentError bad_response | trame JSON invalide",
    "entry/size/obj": "AgentError bad_response | trame JSON invalide",
    "entry/size/obj1": "AgentError bad_response | trame JSON invalide",
    "entry/mtime_ns/absent": "AgentError bad_response | trame JSON invalide",
    "entry/mtime_ns/null": "AgentError bad_response | trame JSON invalide",
    "entry/mtime_ns/str": "AgentError bad_response | trame JSON invalide",
    "entry/mtime_ns/numstr": 'ok {entry:"a.txt",kind:"file",mode:420,mtime_ns:"7",size:"3"}',
    "entry/mtime_ns/truetext": "AgentError bad_response | trame JSON invalide",
    "entry/mtime_ns/emptystr": "AgentError bad_response | trame JSON invalide",
    "entry/mtime_ns/int": "AgentError agent_outdated | trame JSON invalide",
    "entry/mtime_ns/neg": "AgentError agent_outdated | trame JSON invalide",
    "entry/mtime_ns/zero": "AgentError agent_outdated | trame JSON invalide",
    "entry/mtime_ns/one": "AgentError agent_outdated | trame JSON invalide",
    "entry/mtime_ns/float": "AgentError bad_response | trame JSON invalide",
    "entry/mtime_ns/intfloat": "AgentError agent_outdated | trame JSON invalide",
    "entry/mtime_ns/true": "AgentError bad_response | trame JSON invalide",
    "entry/mtime_ns/false": "AgentError bad_response | trame JSON invalide",
    "entry/mtime_ns/big": "AgentError agent_outdated | trame JSON invalide",
    "entry/mtime_ns/negbig": "AgentError agent_outdated | trame JSON invalide",
    "entry/mtime_ns/arr": "AgentError bad_response | trame JSON invalide",
    "entry/mtime_ns/arr1": "AgentError bad_response | trame JSON invalide",
    "entry/mtime_ns/obj": "AgentError bad_response | trame JSON invalide",
    "entry/mtime_ns/obj1": "AgentError bad_response | trame JSON invalide",
    "entry/mode/absent": "AgentError bad_response | trame JSON invalide",
    "entry/mode/null": "AgentError bad_response | trame JSON invalide",
    "entry/mode/str": "AgentError bad_response | trame JSON invalide",
    "entry/mode/numstr": "AgentError bad_response | trame JSON invalide",
    "entry/mode/truetext": "AgentError bad_response | trame JSON invalide",
    "entry/mode/emptystr": "AgentError bad_response | trame JSON invalide",
    "entry/mode/int": 'ok {entry:"a.txt",kind:"file",mode:7,mtime_ns:"1764000000123456789",size:"3"}',
    "entry/mode/neg": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/mode/zero": 'ok {entry:"a.txt",kind:"file",mode:0,mtime_ns:"1764000000123456789",size:"3"}',
    "entry/mode/one": 'ok {entry:"a.txt",kind:"file",mode:1,mtime_ns:"1764000000123456789",size:"3"}',
    "entry/mode/float": "AgentError bad_response | trame JSON invalide",
    "entry/mode/intfloat": 'ok {entry:"a.txt",kind:"file",mode:7,mtime_ns:"1764000000123456789",size:"3"}',
    "entry/mode/true": "AgentError bad_response | trame JSON invalide",
    "entry/mode/false": "AgentError bad_response | trame JSON invalide",
    "entry/mode/big": "AgentError bad_response | trame JSON invalide",
    "entry/mode/negbig": "AgentError bad_response | trame JSON invalide",
    "entry/mode/arr": "AgentError bad_response | trame JSON invalide",
    "entry/mode/arr1": "AgentError bad_response | trame JSON invalide",
    "entry/mode/obj": "AgentError bad_response | trame JSON invalide",
    "entry/mode/obj1": "AgentError bad_response | trame JSON invalide",
    "entry-name/a1": 'ok {entry:"a",kind:"file",mode:420,mtime_ns:"1764000000123456789",size:"3"}',
    "entry-name/a/b3": 'ok {entry:"a/b",kind:"file",mode:420,mtime_ns:"1764000000123456789",size:"3"}',
    "entry-name//a2": "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry-name/../a4": "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry-name/a/../b6": "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry-name/a//b4": "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry-name/0": "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry-name/a\\u0008":
      'ok {entry:"a\\\\u0000b",kind:"file",mode:420,mtime_ns:"1764000000123456789",size:"3"}',
    "entry-name/\u00e9\u00e9\u00e9\u00e9\u00e9\u00e92049":
      "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry-name/\u00e9\u00e9\u00e9\u00e9\u00e9\u00e92048":
      'ok {entry:"\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9",kind:"file",mode:420,mtime_ns:"1764000000123456789",size:"3"}',
    "entry-kind/dir": 'ok {entry:"a.txt",kind:"dir",mode:420,mtime_ns:"1764000000123456789",size:"3"}',
    "entry-kind/link": "AgentError bad_response | trame JSON invalide",
    "entry-kind/other": "AgentError bad_response | trame JSON invalide",
    "entry-kind/File": "AgentError bad_response | trame JSON invalide",
    "entry-kind/missing": "AgentError bad_response | trame JSON invalide",
    "entry-limit/size-at-limit":
      'ok {entry:"a.txt",kind:"file",mode:420,mtime_ns:"1764000000123456789",size:"100"}',
    "entry-limit/size-over-limit": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry-limit/size-no-limit-2^50":
      'ok {entry:"a.txt",kind:"file",mode:420,mtime_ns:"1764000000123456789",size:"1125899906842624"}',
    "entry-limit/size-no-limit-over-2^50": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry-limit/size-huge": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry-limit/mtime-2^100":
      'ok {entry:"a.txt",kind:"file",mode:420,mtime_ns:"1267650600228229401496703205376",size:"3"}',
    "entry-limit/mtime-over-2^100": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry-limit/mtime-neg-2^100":
      'ok {entry:"a.txt",kind:"file",mode:420,mtime_ns:"-1267650600228229401496703205376",size:"3"}',
    "entry-limit/mtime-neg-over-2^100": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry-limit/mode-7777":
      'ok {entry:"a.txt",kind:"file",mode:4095,mtime_ns:"1764000000123456789",size:"3"}',
    "entry-limit/mode-over": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry-limit/mode-neg": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/own-__proto__": 'ok {entry:"a.txt",kind:"file",mode:420,mtime_ns:"1764000000123456789",size:"3"}',
    "entry/extra-keys-dropped":
      'ok {entry:"a.txt",kind:"file",mode:420,mtime_ns:"1764000000123456789",size:"3"}',
    "end/done/absent": "AgentError bad_response | trame JSON invalide",
    "end/done/null": "AgentError bad_response | trame JSON invalide",
    "end/done/str": "AgentError bad_response | trame JSON invalide",
    "end/done/numstr": "AgentError bad_response | trame JSON invalide",
    "end/done/truetext": "AgentError bad_response | trame JSON invalide",
    "end/done/emptystr": "AgentError bad_response | trame JSON invalide",
    "end/done/int": "AgentError bad_response | trame JSON invalide",
    "end/done/neg": "AgentError bad_response | trame JSON invalide",
    "end/done/zero": "AgentError bad_response | trame JSON invalide",
    "end/done/one": "AgentError bad_response | trame JSON invalide",
    "end/done/float": "AgentError bad_response | trame JSON invalide",
    "end/done/intfloat": "AgentError bad_response | trame JSON invalide",
    "end/done/true":
      'ok {bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "end/done/false": "AgentError bad_response | trame JSON invalide",
    "end/done/big": "AgentError bad_response | trame JSON invalide",
    "end/done/negbig": "AgentError bad_response | trame JSON invalide",
    "end/done/arr": "AgentError bad_response | trame JSON invalide",
    "end/done/arr1": "AgentError bad_response | trame JSON invalide",
    "end/done/obj": "AgentError bad_response | trame JSON invalide",
    "end/done/obj1": "AgentError bad_response | trame JSON invalide",
    "end/files/absent": "AgentError bad_response | trame JSON invalide",
    "end/files/null": "AgentError bad_response | trame JSON invalide",
    "end/files/str": "AgentError bad_response | trame JSON invalide",
    "end/files/numstr": "AgentError bad_response | trame JSON invalide",
    "end/files/truetext": "AgentError bad_response | trame JSON invalide",
    "end/files/emptystr": "AgentError bad_response | trame JSON invalide",
    "end/files/int":
      'ok {bytes:3,dirs:0,done:true,files:7,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "end/files/neg": "AgentError bad_response | trame JSON invalide",
    "end/files/zero":
      'ok {bytes:3,dirs:0,done:true,files:0,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "end/files/one":
      'ok {bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "end/files/float": "AgentError bad_response | trame JSON invalide",
    "end/files/intfloat":
      'ok {bytes:3,dirs:0,done:true,files:7,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "end/files/true": "AgentError bad_response | trame JSON invalide",
    "end/files/false": "AgentError bad_response | trame JSON invalide",
    "end/files/big": "AgentError bad_response | trame JSON invalide",
    "end/files/negbig": "AgentError bad_response | trame JSON invalide",
    "end/files/arr": "AgentError bad_response | trame JSON invalide",
    "end/files/arr1": "AgentError bad_response | trame JSON invalide",
    "end/files/obj": "AgentError bad_response | trame JSON invalide",
    "end/files/obj1": "AgentError bad_response | trame JSON invalide",
    "end/dirs/absent": "AgentError bad_response | trame JSON invalide",
    "end/dirs/null": "AgentError bad_response | trame JSON invalide",
    "end/dirs/str": "AgentError bad_response | trame JSON invalide",
    "end/dirs/numstr": "AgentError bad_response | trame JSON invalide",
    "end/dirs/truetext": "AgentError bad_response | trame JSON invalide",
    "end/dirs/emptystr": "AgentError bad_response | trame JSON invalide",
    "end/dirs/int":
      'ok {bytes:3,dirs:7,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "end/dirs/neg": "AgentError bad_response | trame JSON invalide",
    "end/dirs/zero":
      'ok {bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "end/dirs/one":
      'ok {bytes:3,dirs:1,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "end/dirs/float": "AgentError bad_response | trame JSON invalide",
    "end/dirs/intfloat":
      'ok {bytes:3,dirs:7,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "end/dirs/true": "AgentError bad_response | trame JSON invalide",
    "end/dirs/false": "AgentError bad_response | trame JSON invalide",
    "end/dirs/big": "AgentError bad_response | trame JSON invalide",
    "end/dirs/negbig": "AgentError bad_response | trame JSON invalide",
    "end/dirs/arr": "AgentError bad_response | trame JSON invalide",
    "end/dirs/arr1": "AgentError bad_response | trame JSON invalide",
    "end/dirs/obj": "AgentError bad_response | trame JSON invalide",
    "end/dirs/obj1": "AgentError bad_response | trame JSON invalide",
    "end/bytes/absent": "AgentError bad_response | trame JSON invalide",
    "end/bytes/null": "AgentError bad_response | trame JSON invalide",
    "end/bytes/str": "AgentError bad_response | trame JSON invalide",
    "end/bytes/numstr": "AgentError bad_response | trame JSON invalide",
    "end/bytes/truetext": "AgentError bad_response | trame JSON invalide",
    "end/bytes/emptystr": "AgentError bad_response | trame JSON invalide",
    "end/bytes/int":
      'ok {bytes:7,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "end/bytes/neg": "AgentError bad_response | trame JSON invalide",
    "end/bytes/zero":
      'ok {bytes:0,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "end/bytes/one":
      'ok {bytes:1,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "end/bytes/float": "AgentError bad_response | trame JSON invalide",
    "end/bytes/intfloat":
      'ok {bytes:7,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "end/bytes/true": "AgentError bad_response | trame JSON invalide",
    "end/bytes/false": "AgentError bad_response | trame JSON invalide",
    "end/bytes/big": "AgentError bad_response | trame JSON invalide",
    "end/bytes/negbig": "AgentError bad_response | trame JSON invalide",
    "end/bytes/arr": "AgentError bad_response | trame JSON invalide",
    "end/bytes/arr1": "AgentError bad_response | trame JSON invalide",
    "end/bytes/obj": "AgentError bad_response | trame JSON invalide",
    "end/bytes/obj1": "AgentError bad_response | trame JSON invalide",
    "end/truncated/absent": "AgentError bad_response | trame JSON invalide",
    "end/truncated/null": "AgentError bad_response | trame JSON invalide",
    "end/truncated/str": "AgentError bad_response | trame JSON invalide",
    "end/truncated/numstr": "AgentError bad_response | trame JSON invalide",
    "end/truncated/truetext": "AgentError bad_response | trame JSON invalide",
    "end/truncated/emptystr": "AgentError bad_response | trame JSON invalide",
    "end/truncated/int": "AgentError bad_response | trame JSON invalide",
    "end/truncated/neg": "AgentError bad_response | trame JSON invalide",
    "end/truncated/zero": "AgentError bad_response | trame JSON invalide",
    "end/truncated/one": "AgentError bad_response | trame JSON invalide",
    "end/truncated/float": "AgentError bad_response | trame JSON invalide",
    "end/truncated/intfloat": "AgentError bad_response | trame JSON invalide",
    "end/truncated/true":
      'ok {bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:true}',
    "end/truncated/false":
      'ok {bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "end/truncated/big": "AgentError bad_response | trame JSON invalide",
    "end/truncated/negbig": "AgentError bad_response | trame JSON invalide",
    "end/truncated/arr": "AgentError bad_response | trame JSON invalide",
    "end/truncated/arr1": "AgentError bad_response | trame JSON invalide",
    "end/truncated/obj": "AgentError bad_response | trame JSON invalide",
    "end/truncated/obj1": "AgentError bad_response | trame JSON invalide",
    "end/omitted/absent": "AgentError bad_response | trame JSON invalide",
    "end/omitted/null": "AgentError bad_response | trame JSON invalide",
    "end/omitted/str": "AgentError bad_response | trame JSON invalide",
    "end/omitted/numstr": "AgentError bad_response | trame JSON invalide",
    "end/omitted/truetext": "AgentError bad_response | trame JSON invalide",
    "end/omitted/emptystr": "AgentError bad_response | trame JSON invalide",
    "end/omitted/int":
      'ok {bytes:3,dirs:0,done:true,files:1,omitted:7,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "end/omitted/neg": "AgentError bad_response | trame JSON invalide",
    "end/omitted/zero":
      'ok {bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "end/omitted/one":
      'ok {bytes:3,dirs:0,done:true,files:1,omitted:1,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "end/omitted/float": "AgentError bad_response | trame JSON invalide",
    "end/omitted/intfloat":
      'ok {bytes:3,dirs:0,done:true,files:1,omitted:7,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "end/omitted/true": "AgentError bad_response | trame JSON invalide",
    "end/omitted/false": "AgentError bad_response | trame JSON invalide",
    "end/omitted/big": "AgentError bad_response | trame JSON invalide",
    "end/omitted/negbig": "AgentError bad_response | trame JSON invalide",
    "end/omitted/arr": "AgentError bad_response | trame JSON invalide",
    "end/omitted/arr1": "AgentError bad_response | trame JSON invalide",
    "end/omitted/obj": "AgentError bad_response | trame JSON invalide",
    "end/omitted/obj1": "AgentError bad_response | trame JSON invalide",
    "end/skipped/absent": "AgentError bad_response | trame JSON invalide",
    "end/skipped/null": "AgentError bad_response | trame JSON invalide",
    "end/skipped/str": "AgentError bad_response | trame JSON invalide",
    "end/skipped/numstr": "AgentError bad_response | trame JSON invalide",
    "end/skipped/truetext": "AgentError bad_response | trame JSON invalide",
    "end/skipped/emptystr": "AgentError bad_response | trame JSON invalide",
    "end/skipped/int": "AgentError bad_response | trame JSON invalide",
    "end/skipped/neg": "AgentError bad_response | trame JSON invalide",
    "end/skipped/zero": "AgentError bad_response | trame JSON invalide",
    "end/skipped/one": "AgentError bad_response | trame JSON invalide",
    "end/skipped/float": "AgentError bad_response | trame JSON invalide",
    "end/skipped/intfloat": "AgentError bad_response | trame JSON invalide",
    "end/skipped/true": "AgentError bad_response | trame JSON invalide",
    "end/skipped/false": "AgentError bad_response | trame JSON invalide",
    "end/skipped/big": "AgentError bad_response | trame JSON invalide",
    "end/skipped/negbig": "AgentError bad_response | trame JSON invalide",
    "end/skipped/arr": "ok {bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[],truncated:false}",
    "end/skipped/arr1": "AgentError bad_response | trame JSON invalide",
    "end/skipped/obj": "AgentError bad_response | trame JSON invalide",
    "end/skipped/obj1": "AgentError bad_response | trame JSON invalide",
    "end/own-__proto__":
      'ok {bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "end/1001-skipped": "ok 1000",
    "end/skipped-text-bounds":
      'ok {bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",path:"pppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppp"},{error:"\u00e9",path:"\u00e9"}],truncated:false}',
  },
  json: {
    '{"__proto__":{"done":true}}': "{__proto__:{done:true}} own-proto=true plain=true",
    '{"constructor":{"x":1},"toString":2}': "{constructor:{x:1},toString:2} own-proto=false plain=true",
    '{"a":1,"a":2}': "{a:2} own-proto=false plain=true",
    '{"a":9007199254740993,"b":-9007199254740993,"c":9007199254740992,"d":1e21,"e":1.0,"f":-0.0,"g":1E2}':
      "{a:9007199254740992,b:-9007199254740992,c:9007199254740992,d:1e+21,e:1,f:-0,g:100} own-proto=false plain=true",
    '{"a":"\\ud800"}': '{a:"\\ud800"} own-proto=false plain=true',
    "[]": "null",
  },
};
