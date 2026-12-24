// SPDX-License-Identifier: MIT
/** apps/toolhost/test/git-credential-callback.test.ts — what the repository's git identity becomes from the reply of the core to the host's callback, up to the pair (user, token) the Git relay uses: each field of the complete reply takes every wrong form. The token is a fixed fake and never printed. */
import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

import { brancherJournal, journalStderr } from "@elpis/common";
import { credential } from "../src/files";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CallbackClient } from "../src/callback";
import { journalMuet, SVC } from "./aides";

const BOB = { user_id: 1, username: "bob" };
const URL_ = "https://Git.Example.LAN:8443/o/r.git";
const HOST = "git.example.lan:8443";
const FAKE_TOKEN = "fake-token-for-tests";

/** Lines of the `git` journal (what the rule itself says) and of every journal (searched for the token). */
let logs: string[] = [];
let everything: string[] = [];
let tick = 0;
let reply: unknown;
let server: Server | null = null;

beforeEach(() => {
  // Every call is an hour later, so a throttled warning is never hidden by the one before it.
  vi.spyOn(Date, "now").mockImplementation(() => 1_700_000_000_000 + ++tick * 3_600_000);
  logs = [];
  everything = [];
  brancherJournal((d) => {
    const keep = (...a: unknown[]): void => {
      const line = a.map(String).join(" ");
      everything.push(line);
      if (d === "git") logs.push(line);
    };
    return { ...journalStderr(d), warn: keep, error: keep };
  });
});
afterEach(async () => {
  brancherJournal(null);
  vi.restoreAllMocks();
});

/** A core whose credential route answers `{"ok": true, "credential": <reply>}`; a `undefined` reply leaves the key out. */
async function coreAppUrl(): Promise<string> {
  server = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      const body = reply === undefined ? { ok: true } : { ok: true, credential: reply };
      const texte = JSON.stringify(body);
      res.writeHead(200, { "content-type": "application/json" }).end(texte);
    });
  });
  await new Promise<void>((fin) => server?.listen(0, "127.0.0.1", fin));
  return `http://127.0.0.1:${((server as Server).address() as AddressInfo).port}/`;
}

/** `[user, token]` with the token shown as `T`; a throw as `throws Name: message`; a log line as ` + log`. */
async function outcome(raw: unknown, url = URL_): Promise<string> {
  logs = [];
  everything = [];
  reply = raw;
  const rappel = new CallbackClient({ appUrl: await coreAppUrl(), jeton: SVC, journal: journalMuet });
  let out: string;
  try {
    const [user, token] = await credential(rappel, BOB, url);
    out = `[${JSON.stringify(user)}, ${token === FAKE_TOKEN ? "T" : JSON.stringify(token)}]`;
  } catch (e) {
    out = `throws ${(e as Error).name}: ${(e as Error).message}`;
  }
  expect(everything.join("\n")).not.toContain(FAKE_TOKEN);
  expect(out).not.toContain(FAKE_TOKEN);
  server?.closeAllConnections();
  await new Promise((fin) => server?.close(fin));
  server = null;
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
  for (const [label, r] of rows) (groups[await outcome(r, url)] ??= []).push(label);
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
    '["", ""]': ["null", "undefined"],
    '["", ""] + 1 log': [
      "empty dict",
      "empty text",
      "text",
      "zero",
      "number",
      "true",
      "empty array",
      "array",
    ],
    '["", T]': ["own __proto__ key"],
  },
  token: {
    '["u", T]': ["text"],
    '["", ""] + 1 log': ["absent", "null", "empty text", "number", "zero", "true", "array", "dict"],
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
    '["", ""] + 1 log': ["true"],
    '["u", T]': ["text true", "text True"],
  },
  "host-none": {
    '["", ""] + 1 log': ["null"],
    '["u", T]': ["text None"],
  },
  username: {
    '["u", T]': ["text"],
    '["", T]': ["empty text", "absent", "null"],
    '["", ""] + 1 log': ["number", "zero", "true", "false", "array", "dict"],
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
});
