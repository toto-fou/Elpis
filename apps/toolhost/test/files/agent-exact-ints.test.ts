// SPDX-License-Identifier: MIT
/** apps/toolhost/test/files/agent-exact-ints.test.ts — pins how the sandbox agent's JSON answers are read: integers that can pass 2^53 arrive as decimal text and stay exact, JSON numbers read as `JSON.parse` reads them, too deep answers refused. */
import { describe, expect, it } from "vitest";

import { AgentError, entreeValide, objetJson, parseFrame } from "../../src/files/agent";
import { archiveItemSchema, readStatSchema, statEntrySchema } from "../../src/files/agent-frames-schema";
import { agentHttp } from "../../src/files/ecritures";
import { agentEnAnglais } from "../../src/mcp/anglais";
import { errAgent } from "../../src/mcp/fs/acces";
import { refusAgent } from "../../src/office/apercu";

const bytes = (t: string): Uint8Array => Buffer.from(t, "utf8");
const FRAME = '{"entry":"a.txt","kind":"file","size":"12","mtime_ns":"1764000000123456789","mode":420}';
const STAT =
  '{"path":"a","link":false,"kind":"file","size":"3","mtime_ns":"-1000000001","mode":420,"ino":"18446744073709551615","dev":65}';

describe("agent JSON answers", () => {
  it("keeps mtime_ns, size and ino as their exact digits, to be sent back unchanged", () => {
    const frame = parseFrame(archiveItemSchema, objetJson(bytes(FRAME)), "frame");
    if (!("entry" in frame)) throw new Error("not an entry");
    const e = entreeValide(frame, 0);
    expect([e.mtime_ns, e.size, e.mode]).toEqual(["1764000000123456789", "12", 420]);
    const st = parseFrame(statEntrySchema, objetJson(bytes(STAT)), "stat");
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
      expect(() => parseFrame(statEntrySchema, objetJson(bytes(text)), "stat"), `${field} ${raw}`).toThrow(
        AgentError,
      );
    }
  });
  it("reads JSON numbers as JSON.parse does: a long integer rounded, -0 kept", () => {
    const d = objetJson(bytes('{"a":-9223372036854775809,"b":-0,"c":1.0}'));
    expect(d?.["a"]).toBe(-9223372036854775808);
    expect(Object.is(d?.["b"], -0)).toBe(true);
    expect(d?.["c"]).toBe(1);
  });
  it("reads an integer of 4301 digits as Infinity, which no frame schema accepts", () => {
    expect(objetJson(bytes('{"a":' + "9".repeat(4301) + "}"))).toEqual({ a: Infinity });
  });
  it("refuses an answer nested deeper than 1,000 levels", () => {
    const nested = (n: number): string => "[".repeat(n) + "]".repeat(n);
    expect(objetJson(bytes('{"a":' + nested(999) + "}"))).not.toBeNull();
    expect(objetJson(bytes('{"a":' + nested(1000) + "}"))).toBeNull();
    expect(objetJson(bytes('{"a":' + nested(20000) + "}"))).toBeNull();
    expect(objetJson(bytes(nested(20000)))).toBeNull();
  });
  it("refuses a non-object, a truncated frame and invalid UTF-8", () => {
    expect(objetJson(bytes("[1]"))).toBeNull();
    expect(objetJson(bytes("{"))).toBeNull();
    expect(objetJson(Buffer.from([0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d]))).toBeNull();
  });
  it("refuses a bare NaN as an invalid frame (the agent is untrusted)", () => {
    expect(objetJson(bytes('{"a":NaN}'))).toBeNull();
    expect(objetJson(bytes('{"a":Infinity}'))).toBeNull();
  });
  it("a reply of an agent older than this host (stat integers as JSON numbers): refused as malformed, a generic text for model and user", () => {
    const old =
      '{"path":"a","link":false,"kind":"file","size":3,"mtime_ns":1764000000123456789,"mode":420,"ino":5,"dev":65}';
    const refusal = (): AgentError => {
      try {
        parseFrame(statEntrySchema, objetJson(bytes(old)), "stat");
      } catch (e) {
        if (e instanceof AgentError) return e;
        throw e;
      }
      throw new Error("accepted");
    };
    const e = refusal();
    expect([e.code, e.message]).toEqual(["bad_response", "stat"]);
    expect(() =>
      parseFrame(readStatSchema, { size: 3, mtime_ns: "1", ino: "5", dev: 1, mode: 1 }, "read"),
    ).toThrow(AgentError);
    expect(errAgent(e, "a.txt")).toMatchObject({
      error: "sandbox_unavailable",
      fix: "The sandbox container could not be reached; retry in a moment.",
    });
    expect(agentEnAnglais(e.code, e.message)).toBe("malformed response from the sandbox agent");
    expect([agentHttp(e, "Lecture").statusCode, agentHttp(e, "Lecture").detail]).toEqual([
      502,
      "Lecture : réponse invalide de l'environnement sandbox",
    ]);
    expect([refusAgent(e).status, refusAgent(e).message]).toEqual([
      502,
      "Réponse invalide de l'environnement sandbox",
    ]);
  });
  it("decodes a UTF-8 BOM; refuses a UTF-16 frame (the agent writes UTF-8)", () => {
    expect(objetJson(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), bytes('{"a":2}')]))).toEqual({ a: 2 });
    expect(objetJson(Buffer.from('{"a":1}', "utf16le"))).toBeNull();
  });
});
