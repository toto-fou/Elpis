// SPDX-License-Identifier: MIT
/** packages/fichiers/test/characterization-git-credential.test.ts — how the credential the core returns for a repository is read: each field of the complete reply takes every wrong form. The token is a fixed fake and never printed. */
import { brancherJournal, journalStderr } from "@elpis/common";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { credential } from "../src/git";
import type { SourceGit } from "../src/git";

const BOB = { user_id: 1, username: "bob" };
const URL_ = "https://Git.Example.LAN:8443/o/r.git";
const HOST = "git.example.lan:8443";
const FAKE_TOKEN = "fake-token-for-tests";

let logs: string[] = [];
beforeEach(() => {
  logs = [];
  brancherJournal((d) => ({
    ...journalStderr(d),
    warn: (...a: unknown[]) => logs.push(a.map(String).join(" ")),
    error: (...a: unknown[]) => logs.push(a.map(String).join(" ")),
  }));
});
afterEach(() => brancherJournal(null));

const sourceOf = (reply: unknown): SourceGit => ({
  gitCredential: async () => reply as never,
  connectorHosts: async () => [],
  connectorScopes: async () => [],
});

/** `[user, token]` with the token shown as `T`; a throw as `throws Name: message`; a log line as ` + log`. */
async function outcome(reply: unknown, url = URL_): Promise<string> {
  logs = [];
  let out: string;
  try {
    const [user, token] = await credential(sourceOf(reply), BOB, url);
    out = `[${JSON.stringify(user)}, ${token === FAKE_TOKEN ? "T" : JSON.stringify(token)}]`;
  } catch (e) {
    out = `throws ${(e as Error).name}: ${(e as Error).message}`;
  }
  expect(logs.join("\n")).not.toContain(FAKE_TOKEN);
  expect(out).not.toContain(FAKE_TOKEN);
  return logs.length ? `${out} + ${logs.length} log` : out;
}

type Cred = Record<string, unknown>;
const complete = (over: Cred = {}): Cred => ({ username: "u", token: FAKE_TOKEN, host: HOST, ...over });
const without = (k: string): Cred => {
  const c = complete();
  delete c[k];
  return c;
};

const GROUPS: Record<string, Record<string, string[]>> = {};
async function table(name: string, rows: readonly (readonly [string, unknown])[], url = URL_): Promise<void> {
  const groups: Record<string, string[]> = {};
  for (const [label, reply] of rows) (groups[await outcome(reply, url)] ??= []).push(label);
  GROUPS[name] = groups;
  if (!process.env["RECORD_OUT"]) expect(groups, name).toEqual(EXPECTED[name]);
}
afterEach(async () => {
  if (process.env["RECORD_OUT"])
    (await import("node:fs")).writeFileSync(process.env["RECORD_OUT"], JSON.stringify(GROUPS, null, 1));
});

const EXPECTED: Record<string, Record<string, string[]>> = {
  reply: {
    '["u", T]': ["complete", "extra keys"],
    '["", ""]': ["null", "undefined", "empty dict", "empty text", "zero"],
    "throws AttributeError: 'str' object has no attribute 'get'": ["text"],
    "throws AttributeError: 'int' object has no attribute 'get'": ["number"],
    "throws AttributeError: 'bool' object has no attribute 'get'": ["true"],
    "throws AttributeError: 'list' object has no attribute 'get'": ["empty array", "array"],
    '["", T]': ["own __proto__ key"],
  },
  token: {
    '["u", T]': ["text"],
    '["", ""]': ["absent", "null", "empty text", "number", "zero", "true", "array", "dict"],
    '["u", " "]': ["blank text"],
  },
  host: {
    '["u", T]': ["exact", "upper case"],
    '["", ""] + 1 log': [
      "other host",
      "other port",
      "no port",
      "absent",
      "null",
      "empty text",
      "padded",
      "number",
      "true",
      "array",
      "dict",
    ],
  },
  "host-true": {
    '["u", T]': ["true", "text true", "text True"],
  },
  "host-none": {
    '["", ""] + 1 log': ["null"],
    '["u", T]': ["text None"],
  },
  username: {
    '["u", T]': ["text"],
    '["", T]': ["empty text", "absent", "null"],
    '["5", T]': ["number"],
    '["0", T]': ["zero"],
    '["True", T]': ["true"],
    '["False", T]': ["false"],
    "[\"['a']\", T]": ["array"],
    "[\"{'a': 1}\", T]": ["dict"],
    '["a:b", T]': ["with colon"],
  },
};

describe("the reply of the core", () => {
  it("the whole reply", async () => {
    await table("reply", [
      ["complete", complete()],
      ["null", null],
      ["undefined", undefined],
      ["empty dict", {}],
      ["empty text", ""],
      ["text", "x"],
      ["zero", 0],
      ["number", 5],
      ["true", true],
      ["empty array", []],
      ["array", [1]],
      ["extra keys", { ...complete(), api_base: "x", provider_type: "gitea" }],
      [
        "own __proto__ key",
        JSON.parse(`{"__proto__": {"token": "x"}, "token": "${FAKE_TOKEN}", "host": "${HOST}"}`),
      ],
    ]);
  });

  it("token", async () => {
    await table("token", [
      ["text", complete()],
      ["absent", without("token")],
      ["null", complete({ token: null })],
      ["empty text", complete({ token: "" })],
      ["blank text", complete({ token: " " })],
      ["number", complete({ token: 5 })],
      ["zero", complete({ token: 0 })],
      ["true", complete({ token: true })],
      ["array", complete({ token: [FAKE_TOKEN] })],
      ["dict", complete({ token: { v: FAKE_TOKEN } })],
    ]);
  });

  it("host", async () => {
    await table("host", [
      ["exact", complete()],
      ["upper case", complete({ host: HOST.toUpperCase() })],
      ["other host", complete({ host: "other.lan:8443" })],
      ["other port", complete({ host: "git.example.lan:9" })],
      ["no port", complete({ host: "git.example.lan" })],
      ["absent", without("host")],
      ["null", complete({ host: null })],
      ["empty text", complete({ host: "" })],
      ["padded", complete({ host: ` ${HOST} ` })],
      ["number", complete({ host: 5 })],
      ["true", complete({ host: true })],
      ["array", complete({ host: [HOST] })],
      ["dict", complete({ host: { h: HOST } })],
    ]);
  });

  it("host that spells like a non-text value", async () => {
    await table(
      "host-true",
      [
        ["true", complete({ host: true })],
        ["text true", complete({ host: "true" })],
        ["text True", complete({ host: "True" })],
      ],
      "https://true/o/r.git",
    );
    await table(
      "host-none",
      [
        ["null", complete({ host: null })],
        ["text None", complete({ host: "None" })],
      ],
      "https://none/o/r.git",
    );
  });

  it("username", async () => {
    await table("username", [
      ["text", complete()],
      ["empty text", complete({ username: "" })],
      ["absent", without("username")],
      ["null", complete({ username: null })],
      ["number", complete({ username: 5 })],
      ["zero", complete({ username: 0 })],
      ["true", complete({ username: true })],
      ["false", complete({ username: false })],
      ["array", complete({ username: ["a"] })],
      ["dict", complete({ username: { a: 1 } })],
      ["with colon", complete({ username: "a:b" })],
    ]);
  });

  it("an account without a name: no call to the core", async () => {
    let called = 0;
    const source: SourceGit = {
      gitCredential: async () => {
        called++;
        return complete() as never;
      },
      connectorHosts: async () => [],
      connectorScopes: async () => [],
    };
    for (const c of [
      { user_id: 0, username: "bob" },
      { user_id: 1, username: "" },
    ]) {
      expect(await credential(source, c, URL_)).toEqual(["", ""]);
    }
    expect(called).toBe(0);
  });
});
