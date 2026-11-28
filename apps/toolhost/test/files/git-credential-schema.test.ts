// SPDX-License-Identifier: MIT
/** apps/toolhost/test/files/git-credential-schema.test.ts — the credential reply is read as what the core builds; a reply that does not fit is refused with the key paths only. */
import { brancherJournal, journalStderr } from "@elpis/common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { parseGitCredential } from "../../src/files/git-credential-schema";

const FAKE_TOKEN = "fake-token-for-tests";
let lines: string[] = [];
let tick = 0;

beforeEach(() => {
  lines = [];
  vi.spyOn(Date, "now").mockImplementation(() => 1_700_000_000_000 + ++tick * 3_600_000);
  brancherJournal((d) => ({
    ...journalStderr(d),
    warn: (...a: unknown[]) => lines.push(a.map(String).join(" ")),
  }));
});
afterEach(() => {
  brancherJournal(null);
  vi.restoreAllMocks();
});

describe("parseGitCredential", () => {
  it("the reply the core builds, with or without extra keys, is read", () => {
    expect(parseGitCredential({ username: "u", token: FAKE_TOKEN, host: "h:1" })).toEqual({
      username: "u",
      token: FAKE_TOKEN,
      host: "h:1",
    });
    expect(parseGitCredential({ token: FAKE_TOKEN, host: "h", username: null, api_base: "x" })?.token).toBe(
      FAKE_TOKEN,
    );
    expect(parseGitCredential({ token: FAKE_TOKEN, host: "h" })?.username).toBeUndefined();
  });

  it.each([
    ["no token", { username: "u", host: "h" }, "token"],
    ["empty token", { token: "", host: "h" }, "token"],
    ["token not text", { token: 5, host: "h" }, "token"],
    ["no host", { token: FAKE_TOKEN, username: "u" }, "host"],
    ["host not text", { token: FAKE_TOKEN, host: true }, "host"],
    ["username not text", { token: FAKE_TOKEN, host: "h", username: 5 }, "username"],
    ["not an object", "text", "(root)"],
    ["array", [FAKE_TOKEN], "(root)"],
  ])("%s: refused, one warning with the key path and no value", (_label, reply, key) => {
    expect(parseGitCredential(reply)).toBeNull();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(key);
    expect(lines.join("\n")).not.toContain(FAKE_TOKEN);
  });

  it("10,000 arbitrary values: a credential with a non-empty token or null, never a throw, input untouched", () => {
    let a = 3;
    const r = (): number => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const leaf = (): unknown => [null, true, 0, 5, "", "h", FAKE_TOKEN, [], {}][Math.floor(r() * 9)];
    for (let i = 0; i < 10_000; i++) {
      const reply = r() < 0.2 ? leaf() : { token: leaf(), host: leaf(), username: leaf(), x: leaf() };
      const before = JSON.stringify(reply);
      const c = parseGitCredential(reply);
      expect(JSON.stringify(reply)).toBe(before);
      if (c !== null) expect(c.token.length).toBeGreaterThan(0);
    }
  });
});
