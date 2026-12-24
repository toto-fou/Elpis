// SPDX-License-Identifier: MIT
/** apps/toolhost/test/files/agent-frames-proof.test.ts — robustness of `parseFrame` on 10,000 seeded arbitrary values per schema: it returns a value the schema accepts again, or throws exactly `AgentError("bad_response", message)` (`agent_outdated` only for a schema holding integers written as text), and never touches its input (it does not check the schemas against the agent). */
import { describe, expect, it } from "vitest";
import type { z } from "zod";

import { AgentError, parseFrame, jsonObject } from "../../src/files/agent";
import {
  appendResultSchema,
  archiveDoneSchema,
  archiveItemSchema,
  archiveStartSchema,
  changedFileSchema,
  changesBeginSchema,
  changesDoneSchema,
  clearResultSchema,
  errorFrameSchema,
  extractResultSchema,
  fsopResultSchema,
  gitResultSchema,
  grepDoneSchema,
  grepFilesItemSchema,
  grepItemSchema,
  helloSchema,
  jobCardSchema,
  jobEventSchema,
  jobKilledSchema,
  jobStartedSchema,
  jobsReplySchema,
  listDoneSchema,
  listEntrySchema,
  readManyDoneSchema,
  readManyItemSchema,
  readStatSchema,
  refusalExtrasSchema,
  refusalSchema,
  statEntrySchema,
  statReplySchema,
  watchDoneSchema,
  writeResultSchema,
} from "../../src/files/agent-frames-schema";

/** A valid frame of each schema, as the agent sends it (JSON text); the generator mutates them. */
const SEEDS: [string, z.ZodType, string][] = [
  ["errorFrameSchema", errorFrameSchema, '{"error":"denied","message":"m"}'],
  ["helloSchema", helloSchema, '{"version":"abc"}'],
  [
    "statEntrySchema",
    statEntrySchema,
    '{"path":"a","link":false,"kind":"file","size":"3","mtime_ns":"1764000000123456789","mode":420,"ino":"9007199254740993","dev":65}',
  ],
  [
    "statReplySchema",
    statReplySchema,
    '{"entries":[{"path":"a","kind":"missing"},{"path":"b","kind":"error","error":"e","message":"m"}]}',
  ],
  [
    "readStatSchema",
    readStatSchema,
    '{"size":"5","mtime_ns":"1764000000123456789","ino":"9007199254740993","dev":65,"mode":420}',
  ],
  [
    "listEntrySchema",
    listEntrySchema,
    '{"path":"a","kind":"file","size":"1","mtime_ns":"1764000000123456789","mode":420}',
  ],
  ["listDoneSchema", listDoneSchema, '{"done":true,"truncated":false,"errors":0,"undecodable":0,"count":1}'],
  [
    "grepDoneSchema",
    grepDoneSchema,
    '{"done":true,"hits_truncated":false,"skipped_large":0,"skipped_binary":0}',
  ],
  ["grepItemSchema", grepItemSchema, '{"file":"a","line":1,"col":1,"text":"x"}'],
  ["grepFilesItemSchema", grepFilesItemSchema, '{"file":"a"}'],
  ["readManyDoneSchema", readManyDoneSchema, '{"done":true}'],
  ["readManyItemSchema", readManyItemSchema, '{"path":"a","b64":"eA=="}'],
  [
    "writeResultSchema",
    writeResultSchema,
    '{"size":"1","sha256":"ab","mtime_ns":"1764000000123456789","created":false,"written":1}',
  ],
  ["appendResultSchema", appendResultSchema, '{"size":"7"}'],
  ["fsopResultSchema", fsopResultSchema, '{"ok":true,"removed":1}'],
  ["clearResultSchema", clearResultSchema, '{"ok":true,"removed":3,"failed":0}'],
  [
    "extractResultSchema",
    extractResultSchema,
    '{"files":1,"dirs":0,"bytes":3,"omitted":0,"conflicts":0,"conflict_paths":[]}',
  ],
  ["changesBeginSchema", changesBeginSchema, '{"id":"ab12","complete":true,"files":3}'],
  ["changesDoneSchema", changesDoneSchema, '{"done":true,"total":1,"complete":true}'],
  [
    "changedFileSchema",
    changedFileSchema,
    '{"path":"a","change":"modified","before":{"b64":"eA=="},"after":{"state":"absent"}}',
  ],
  [
    "gitResultSchema",
    gitResultSchema,
    '{"returncode":0,"timed_out":false,"truncated":false,"stdout":"o","stderr":"e","duration_ms":12}',
  ],
  ["archiveStartSchema", archiveStartSchema, '{"start":true,"files":1,"dirs":0,"bytes":3,"truncated":false}'],
  [
    "archiveDoneSchema",
    archiveDoneSchema,
    '{"done":true,"files":1,"dirs":0,"bytes":3,"truncated":false,"omitted":0,"skipped":[{"path":"p","error":"changed"}]}',
  ],
  [
    "archiveItemSchema",
    archiveItemSchema,
    '{"entry":"a.txt","kind":"file","size":"3","mtime_ns":"1764000000123456789","mode":420}',
  ],
  [
    "jobStartedSchema",
    jobStartedSchema,
    '{"id":"j-0000000a","pid":42,"state":"running","log":".bg/x.log","started_at":1.5,"wake_on":["exit"]}',
  ],
  [
    "jobKilledSchema",
    jobKilledSchema,
    '{"id":"j-0000000a","killed_pids":[42],"state":"killed","exit_code":null,"signal":"SIGTERM"}',
  ],
  [
    "jobCardSchema",
    jobCardSchema,
    '{"id":"j-0000000a","state":"running","pid":42,"alive":true,"runtime_s":1.5,"log_bytes":3,"log_lines":1,"last_line":"x","wake_on":[],"fired":[],"exit_code":null,"signal":null,"started_at":1.5,"ended_at":null,"disarmed":[{"spec":"s","reason":"r"}]}',
  ],
  ["jobsReplySchema", jobsReplySchema, '{"jobs":[]}'],
  [
    "jobEventSchema",
    jobEventSchema,
    '{"seq":3,"job_id":"j-0000000a","trigger":"exit","state":"exited","still_running":false,"exit_code":0,"tail":["x"]}',
  ],
  ["watchDoneSchema", watchDoneSchema, '{"done":true,"last_seq":4,"running":1,"reset":false}'],
  [
    "refusalExtrasSchema",
    refusalExtrasSchema,
    '{"state":"exited","sha256":"ab","mtime_ns":"9007199254740993"}',
  ],
  ["refusalSchema", refusalSchema, '{"error":"changed","message":"m","sha256":"ab"}'],
];

/** mulberry32: a small seeded generator, so a failing case can be replayed. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const KEYS = [
  "__proto__",
  "constructor",
  "toString",
  "done",
  "error",
  "message",
  "path",
  "kind",
  "size",
  "id",
  "jobs",
  "entries",
  "version",
  "mtime_ns",
  "ino",
  "bytes",
  "start",
  "b64",
  "state",
];
const SCALARS: unknown[] = [
  null,
  true,
  false,
  0,
  1,
  -1,
  7,
  1.5,
  -0,
  "",
  "abc",
  "j-0000000a",
  2 ** 53,
  "9007199254740993",
  "-9007199254740993",
  "007",
  NaN,
  Infinity,
  -Infinity,
];

function junk(r: () => number, depth: number): unknown {
  const k = r();
  if (depth > 6 || k < 0.45) return SCALARS[Math.floor(r() * SCALARS.length)];
  if (k < 0.7) return Array.from({ length: Math.floor(r() * 4) }, () => junk(r, depth + 1));
  const o: Record<string, unknown> = {};
  for (let i = Math.floor(r() * 5); i > 0; i--)
    Object.defineProperty(o, KEYS[Math.floor(r() * KEYS.length)] ?? "x", {
      value: junk(r, depth + 1),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  return o;
}

/** A seed with one random edit: a field replaced by junk, removed, an own `__proto__` key added, or the whole value replaced. */
function mutate(r: () => number, seed: string, depth = 0): unknown {
  const base = jsonObject(Buffer.from(seed)) as Record<string, unknown>;
  const edits = Math.floor(r() * 3);
  let cur: unknown = base;
  for (let i = 0; i < edits; i++) {
    if (cur === null || typeof cur !== "object" || Array.isArray(cur)) break;
    const o = cur as Record<string, unknown>;
    const keys = Object.keys(o);
    const key = keys[Math.floor(r() * keys.length)] ?? "x";
    const k = r();
    if (k < 0.5)
      Object.defineProperty(o, key, {
        value: junk(r, depth + 1),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    else if (k < 0.7) Reflect.deleteProperty(o, key);
    else if (k < 0.85)
      Object.defineProperty(o, "__proto__", {
        value: { done: true },
        enumerable: true,
        writable: true,
        configurable: true,
      });
    else cur = junk(r, depth + 1);
  }
  return cur;
}

/** Deterministic text of a value with every own key (also `__proto__`), to compare an input before and after. */
function fingerprint(v: unknown): string {
  if (typeof v === "bigint") return `${v}n`;
  if (typeof v === "number") return Object.is(v, -0) ? "-0" : String(v);
  if (Array.isArray(v)) return `[${v.map(fingerprint).join(",")}]`;
  if (v !== null && typeof v === "object")
    return `{${Reflect.ownKeys(v)
      .map((k) => `${String(k)}:${fingerprint((v as Record<PropertyKey, unknown>)[k])}`)
      .join(",")}}${Object.getPrototypeOf(v) === Object.prototype ? "" : "@proto"}`;
  return JSON.stringify(v) ?? String(v);
}

/** Schemas holding an integer the agent writes as decimal text: there a whole JSON number is the form of an older agent. */
const TEXT_INTEGER_SCHEMAS: ReadonlySet<string> = new Set([
  "statEntrySchema",
  "statReplySchema",
  "readStatSchema",
  "listEntrySchema",
  "writeResultSchema",
  "appendResultSchema",
  "fsopResultSchema",
  "archiveItemSchema",
  "refusalExtrasSchema",
  "refusalSchema",
]);

describe("frame schemas on arbitrary input", () => {
  it.each(SEEDS)(
    "%s: parses or refuses as bad_response (agent_outdated where integers are text), never throws else, never mutates",
    (name, schema, seed) => {
      const codes = TEXT_INTEGER_SCHEMAS.has(name) ? ["bad_response", "agent_outdated"] : ["bad_response"];
      const r = seeded([...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7));
      let accepted = 0;
      for (let i = 0; i < 10_000; i++) {
        const raw = i % 2 === 0 ? mutate(r, seed) : junk(r, 0);
        const before = fingerprint(raw);
        let res: unknown;
        try {
          res = parseFrame(schema, raw, "refused");
        } catch (e) {
          expect(e).toBeInstanceOf(AgentError);
          expect(codes).toContain((e as AgentError).code);
          expect([(e as AgentError).message, (e as AgentError).status]).toEqual(["refused", 0]);
          expect(fingerprint(raw)).toBe(before);
          continue;
        }
        accepted++;
        expect(schema.safeParse(res).success).toBe(true);
        expect(fingerprint(raw)).toBe(before);
      }
      // The seed itself is accepted, and unedited seeds make the success path run for every schema.
      expect(schema.safeParse(jsonObject(Buffer.from(seed))).success).toBe(true);
      expect(accepted).toBeGreaterThan(0);
    },
  );
});
