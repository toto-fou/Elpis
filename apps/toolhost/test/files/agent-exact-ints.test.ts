// SPDX-License-Identifier: MIT
/** apps/toolhost/test/files/agent-exact-ints.test.ts — pins how the sandbox agent's JSON answers are read: integers that can pass 2^53 arrive as decimal text and stay exact, JSON numbers read as `JSON.parse` reads them, too deep answers refused. */
import { brancherJournal } from "@elpis/common";
import { RESTART_SANDBOX } from "@elpis/sandbox";
import { describe, expect, it } from "vitest";

import { AgentError, checkEntry, jsonObject, parseFrame } from "../../src/files/agent";
import {
  archiveItemSchema,
  archiveStartSchema,
  readStatSchema,
  statEntrySchema,
  statReplySchema,
  watchDoneSchema,
} from "../../src/files/agent-frames-schema";
import { agentHttp } from "../../src/files/ecritures";
import { AGENT_OUTDATED, agentErrorText } from "../../src/mcp/agent-errors";
import { errAgent } from "../../src/mcp/fs/acces";
import { agentRefusal } from "../../src/office/previews/source";

const bytes = (t: string): Uint8Array => Buffer.from(t, "utf8");
const FRAME = '{"entry":"a.txt","kind":"file","size":"12","mtime_ns":"1764000000123456789","mode":420}';
const STAT =
  '{"path":"a","link":false,"kind":"file","size":"3","mtime_ns":"-1000000001","mode":420,"ino":"18446744073709551615","dev":65}';

describe("agent JSON answers", () => {
  it("keeps mtime_ns, size and ino as their exact digits, to be sent back unchanged", () => {
    const frame = parseFrame(archiveItemSchema, jsonObject(bytes(FRAME)), "frame");
    if (!("entry" in frame)) throw new Error("not an entry");
    const e = checkEntry(frame, 0);
    expect([e.mtime_ns, e.size, e.mode]).toEqual(["1764000000123456789", "12", 420]);
    const st = parseFrame(statEntrySchema, jsonObject(bytes(STAT)), "stat");
    expect(st).toMatchObject({ mtime_ns: "-1000000001", ino: "18446744073709551615", size: "3", dev: 65 });
  });
  it("refuses those fields as JSON numbers, padded or signed text, and a negative size or inode", () => {
    for (const [field, raw] of [
      ["mtime_ns", "1764000000123456789"],
      ["mtime_ns", '"01"'],
      ["mtime_ns", '"-0"'],
      ["mtime_ns", '"+1"'],
      ["mtime_ns", '" 1"'],
      ["mtime_ns", '"1.0"'],
      ["mtime_ns", '"1e3"'],
      ["size", "3"],
      ["size", '"-3"'],
      ["ino", '"-1"'],
      ["ino", "9007199254740993"],
    ] as const) {
      const text = STAT.replace(new RegExp(`"${field}":("[^"]*"|-?[0-9]+)`, "u"), `"${field}":${raw}`);
      expect(() => parseFrame(statEntrySchema, jsonObject(bytes(text)), "stat"), `${field} ${raw}`).toThrow(
        AgentError,
      );
    }
  });
  it("reads JSON numbers as JSON.parse does: a long integer rounded, -0 kept", () => {
    const d = jsonObject(bytes('{"a":-9223372036854775809,"b":-0,"c":1.0}'));
    expect(d?.["a"]).toBe(-9223372036854775808);
    expect(Object.is(d?.["b"], -0)).toBe(true);
    expect(d?.["c"]).toBe(1);
  });
  it("reads an integer of 4301 digits as Infinity, which no frame schema accepts", () => {
    expect(jsonObject(bytes('{"a":' + "9".repeat(4301) + "}"))).toEqual({ a: Infinity });
  });
  it("refuses an answer nested deeper than 1,000 levels", () => {
    const nested = (n: number): string => "[".repeat(n) + "]".repeat(n);
    expect(jsonObject(bytes('{"a":' + nested(999) + "}"))).not.toBeNull();
    expect(jsonObject(bytes('{"a":' + nested(1000) + "}"))).toBeNull();
    expect(jsonObject(bytes('{"a":' + nested(20000) + "}"))).toBeNull();
    expect(jsonObject(bytes(nested(20000)))).toBeNull();
  });
  it("refuses a decimal text of 41 digits, naming the field, and accepts 40", () => {
    const lines: string[] = [];
    brancherJournal(() => ({
      debug: () => undefined,
      info: () => undefined,
      warn: (...a: unknown[]) => void lines.push(a.map(String).join(" ")),
      error: () => undefined,
    }));
    try {
      for (const field of ["size", "mtime_ns"] as const) {
        const ok = STAT.replace(new RegExp(`"${field}":"[^"]*"`, "u"), `"${field}":"${"1".repeat(40)}"`);
        expect(parseFrame(statEntrySchema, jsonObject(bytes(ok)), `stat ${field}`)).toMatchObject({
          [field]: "1".repeat(40),
        });
        const bad = STAT.replace(new RegExp(`"${field}":"[^"]*"`, "u"), `"${field}":"${"1".repeat(41)}"`);
        expect(() => parseFrame(statEntrySchema, jsonObject(bytes(bad)), `stat ${field}`), field).toThrow(
          AgentError,
        );
        expect(lines.at(-1)).toContain(field);
      }
    } finally {
      brancherJournal(null);
    }
  });
  it("reads a job watch cursor up to 2^53-1 and refuses 2^53 (the agent never emits it)", () => {
    const done = (n: number): unknown => ({ done: true, last_seq: n, running: 0, reset: false });
    expect(watchDoneSchema.safeParse(done(Number.MAX_SAFE_INTEGER)).success).toBe(true);
    expect(watchDoneSchema.safeParse(done(2 ** 53)).success).toBe(false);
  });
  it("refuses a non-object, a truncated frame and invalid UTF-8", () => {
    expect(jsonObject(bytes("[1]"))).toBeNull();
    expect(jsonObject(bytes("{"))).toBeNull();
    expect(jsonObject(Buffer.from([0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d]))).toBeNull();
  });
  it("refuses a bare NaN as an invalid frame (the agent is untrusted)", () => {
    expect(jsonObject(bytes('{"a":NaN}'))).toBeNull();
    expect(jsonObject(bytes('{"a":Infinity}'))).toBeNull();
  });
  /** The refusal of `raw` read with `schema` at the site `message`. */
  const refusal = (schema: Parameters<typeof parseFrame>[0], raw: unknown, message: string): AgentError => {
    try {
      parseFrame(schema, raw, message);
    } catch (e) {
      if (e instanceof AgentError) return e;
      throw e;
    }
    throw new Error("accepted");
  };
  const OLD_STAT = {
    path: "a",
    link: false,
    kind: "file",
    size: 3,
    mtime_ns: 1764000000000000000,
    mode: 420,
    ino: 5,
    dev: 65,
  };

  // Changed (F4.2b): refused as `agent_outdated`, naming the cause (it was a generic `bad_response`).
  it("a reply of an agent older than this host (stat integers as JSON numbers): the model and the log name the cause, the user is sent to the administrator", () => {
    const lines: string[] = [];
    brancherJournal(() => ({
      debug: () => undefined,
      info: () => undefined,
      warn: (...a: unknown[]) => void lines.push(a.map(String).join(" ")),
      error: () => undefined,
    }));
    let e: AgentError;
    try {
      e = refusal(statEntrySchema, jsonObject(bytes(JSON.stringify(OLD_STAT))), "stat of an old agent");
    } finally {
      brancherJournal(null);
    }
    expect([e.code, e.message]).toEqual(["agent_outdated", "stat of an old agent"]);
    expect(lines).toEqual([
      "[files] sandbox agent out of date (stat of an old agent): Error: its stat integers arrive as JSON numbers: the sandbox must restart to run the agent of this version",
    ]);
    // Changed (F4.2c): reworded (it read "is out of date: the sandbox must be restarted. Do not retry before").
    expect(AGENT_OUTDATED).toBe(
      "The sandbox agent is out of date and the sandbox must restart. Do not retry until then; tell the user, " +
        "who can ask their administrator if it persists.",
    );
    expect(errAgent(e, "a.txt")).toMatchObject({ error: "sandbox_outdated", fix: AGENT_OUTDATED });
    expect(agentErrorText(e.code, e.message)).toBe(AGENT_OUTDATED);
    expect([agentHttp(e, "Lecture").statusCode, agentHttp(e, "Lecture").detail]).toEqual([
      503,
      RESTART_SANDBOX,
    ]);
    expect([agentRefusal(e).status, agentRefusal(e).message]).toEqual([503, RESTART_SANDBOX]);
  });

  it("an older agent is recognised in every frame that carries those integers, and only there", () => {
    const code = (schema: Parameters<typeof parseFrame>[0], raw: unknown): string =>
      refusal(schema, raw, "x").code;
    expect([
      code(readStatSchema, { size: 3, mtime_ns: "1", ino: "5", dev: 1, mode: 1 }),
      code(statReplySchema, { entries: [OLD_STAT] }),
      code(archiveItemSchema, { entry: "a.txt", kind: "file", size: 12, mtime_ns: "1", mode: 420 }),
      // A count written as a JSON number is the current form: another fault stays a malformed reply.
      code(archiveStartSchema, { start: true, files: 1, dirs: 0, bytes: 5, truncated: "no" }),
      code(statEntrySchema, { ...OLD_STAT, size: "03", mtime_ns: "1", ino: "5" }),
      code(statEntrySchema, { ...OLD_STAT, size: "3", mtime_ns: "1", ino: "5", dev: "65" }),
    ]).toEqual([
      "agent_outdated",
      "agent_outdated",
      "agent_outdated",
      "bad_response",
      "bad_response",
      "bad_response",
    ]);
  });
  it("decodes a UTF-8 BOM; refuses a UTF-16 frame (the agent writes UTF-8)", () => {
    expect(jsonObject(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), bytes('{"a":2}')]))).toEqual({ a: 2 });
    expect(jsonObject(Buffer.from('{"a":1}', "utf16le"))).toBeNull();
  });
});
