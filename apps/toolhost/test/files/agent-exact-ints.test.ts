// SPDX-License-Identifier: MIT
/** apps/toolhost/test/files/agent-exact-ints.test.ts — pins how the sandbox agent's JSON answers are read: exact big integers, oversized or too deep answers refused. */
import { describe, expect, it } from "vitest";

import { entreeValide, objetJson, parseFrame } from "../../src/files/agent";
import { archiveItemSchema } from "../../src/files/agent-frames-schema";

const bytes = (t: string): Uint8Array => Buffer.from(t, "utf8");
const FRAME =
  '{"entry":"a.txt","kind":"file","size":12,"mtime_ns":1764000000123456789,"mode":420,"ino":9007199254740993}';

describe("agent JSON answers", () => {
  it("keeps mtime_ns and ino as exact bigints, to be sent back unchanged", () => {
    const d = objetJson(bytes(FRAME));
    expect(d?.["mtime_ns"]).toBe(1764000000123456789n);
    expect(d?.["ino"]).toBe(9007199254740993n);
    expect(String(d?.["mtime_ns"])).toBe("1764000000123456789");
    const frame = parseFrame(archiveItemSchema, d, "frame");
    if (!("entry" in frame)) throw new Error("not an entry");
    const e = entreeValide(frame, 0);
    expect(e["mtime_ns"]).toBe(1764000000123456789n);
    expect(e["size"]).toBe(12);
    expect(e["mode"]).toBe(420);
  });
  it("reads a large negative integer exactly and -0 as 0", () => {
    const d = objetJson(bytes('{"a":-9223372036854775809,"b":-0}'));
    expect(d?.["a"]).toBe(-9223372036854775809n);
    expect(Object.is(d?.["b"], -0)).toBe(false);
  });
  it("accepts 4300 digits and refuses 4301", () => {
    expect(objetJson(bytes('{"a":' + "9".repeat(4300) + "}"))).not.toBeNull();
    expect(objetJson(bytes('{"a":' + "9".repeat(4301) + "}"))).toBeNull();
  });
  it("refuses a 20000-level nested answer cleanly", () => {
    const deep = "[".repeat(20000) + "]".repeat(20000);
    expect(objetJson(bytes(deep))).toBeNull();
    expect(objetJson(bytes('{"a":' + deep + "}"))).toBeNull();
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
  it("reads a float-spelled integer as the plain number", () => {
    expect(objetJson(bytes('{"size":1.0}'))).toEqual({ size: 1 });
  });
  it("decodes a UTF-8 BOM; refuses a UTF-16 frame (the agent writes UTF-8)", () => {
    expect(objetJson(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), bytes('{"a":2}')]))).toEqual({ a: 2 });
    expect(objetJson(Buffer.from('{"a":1}', "utf16le"))).toBeNull();
  });
});
