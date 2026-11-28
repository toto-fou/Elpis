// SPDX-License-Identifier: MIT
/** apps/toolhost/test/files/git-credential-host.test.ts — the pair (user, token) the Git relay gets from the credential the callback returns: only the connector of the repository's exact host counts, the token is never printed. */
import { brancherJournal, journalStderr } from "@elpis/common";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { credential } from "../../src/files/git";
import type { SourceGit } from "../../src/files/git";
import type { GitCredential } from "../../src/files/git-credential-schema";

const BOB = { user_id: 1, username: "bob" };
const URL_ = "https://Git.Example.LAN:8443/o/r.git";
const HOST = "git.example.lan:8443";
const FAKE_TOKEN = "fake-token-for-tests";

let everything: string[] = [];
beforeEach(() => {
  everything = [];
  brancherJournal((d) => {
    const keep = (...a: unknown[]): void => {
      everything.push(a.map(String).join(" "));
    };
    return { ...journalStderr(d), warn: keep, error: keep };
  });
});
afterEach(() => brancherJournal(null));

const sourceOf = (reply: GitCredential | null): SourceGit => ({
  gitCredential: async () => reply,
  connectorHosts: async () => [],
  connectorScopes: async () => [],
});

const complete = (over: Partial<GitCredential> = {}): GitCredential => ({
  username: "u",
  token: FAKE_TOKEN,
  host: HOST,
  ...over,
});

/** `[user, token]` with the token shown as `T`; the token is searched for in every log line. */
async function outcome(reply: GitCredential | null, url = URL_): Promise<string> {
  const [user, token] = await credential(sourceOf(reply), BOB, url);
  expect(everything.join("\n")).not.toContain(FAKE_TOKEN);
  return `[${JSON.stringify(user)}, ${token === FAKE_TOKEN ? "T" : JSON.stringify(token)}]`;
}

describe("the credential the callback returns", () => {
  it("no credential: nothing", async () => {
    expect(await outcome(null)).toBe('["", ""]');
  });

  it.each([
    ["exact host", HOST, '["u", T]'],
    ["upper case host", HOST.toUpperCase(), '["u", T]'],
    ["other host", "other.lan:8443", '["", ""]'],
    ["other port", "git.example.lan:9", '["", ""]'],
    ["no port", "git.example.lan", '["", ""]'],
    ["padded host", ` ${HOST} `, '["", ""]'],
    ["empty host", "", '["", ""]'],
  ])("%s", async (_label, host, expected) => {
    expect(await outcome(complete({ host }))).toBe(expected);
  });

  it.each([
    ["text", complete(), '["u", T]'],
    ["empty text", complete({ username: "" }), '["", T]'],
    ["null", complete({ username: null }), '["", T]'],
    ["absent", { token: FAKE_TOKEN, host: HOST }, '["", T]'],
    ["with a colon", complete({ username: "a:b" }), '["a:b", T]'],
  ])("user name: %s", async (_label, reply, expected) => {
    expect(await outcome(reply)).toBe(expected);
  });

  it("hosts spelled like other values are plain text", async () => {
    expect(await outcome(complete({ host: "true" }), "https://true/o/r.git")).toBe('["u", T]');
    expect(await outcome(complete({ host: "None" }), "https://none/o/r.git")).toBe('["u", T]');
  });

  it("an account without a name or an id: no call to the core", async () => {
    let called = 0;
    const source: SourceGit = {
      gitCredential: async () => {
        called++;
        return complete();
      },
      connectorHosts: async () => [],
      connectorScopes: async () => [],
    };
    for (const c of [
      { user_id: 0, username: "bob" },
      { user_id: 1, username: "" },
    ])
      expect(await credential(source, c, URL_)).toEqual(["", ""]);
    expect(called).toBe(0);
  });
});
