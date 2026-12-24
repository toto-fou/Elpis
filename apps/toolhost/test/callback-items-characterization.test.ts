// SPDX-License-Identifier: MIT
/** apps/toolhost/test/callback-items-characterization.test.ts — lists the core returns to the callback client, read item by item: an item that does not read is left out (an AX import line counts as failed), the others are kept in order; a reply without its list is no answer. */
import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, describe, expect, it } from "vitest";

import { CallbackClient } from "../src/callback";
import { journalMuet, SVC } from "./aides";

const servers: Server[] = [];

afterEach(async () => {
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    await new Promise((done) => s.close(done));
  }
});

/** A core that answers every request with `body` (status 200). */
async function core(body: unknown): Promise<string> {
  const s = createServer((req, res) => {
    req.resume();
    req.on("end", () => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body)));
  });
  await new Promise<void>((done) => s.listen(0, "127.0.0.1", done));
  servers.push(s);
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}/`;
}

const call = { user_id: 7, username: "bob", chat_id: "c1" };
const secret = { name: "site", kind: "web-login", username: "u", origins: ["https://a.lan"], tls: "strict" };

describe("secrets that cover an origin", () => {
  it("a secret that does not read is left out, the others are kept in order", async () => {
    const url = await core({
      secrets: [secret, { name: 5 }, "x", { ...secret, name: "proxy", kind: "http-auth", subagents: true }],
    });
    const c = new CallbackClient({ appUrl: url, jeton: SVC, journal: journalMuet });
    expect(await c.matchingSecrets(call, { origin: "https://a.lan" })).toEqual({
      ok: true,
      valeur: [
        { ...secret, subagents: false },
        { ...secret, name: "proxy", kind: "http-auth", subagents: true },
      ],
    });
  });

  it("a reply without a list of secrets is no answer", async () => {
    for (const body of [{}, { secrets: "x" }, { secrets: null }]) {
      const c = new CallbackClient({ appUrl: await core(body), jeton: SVC, journal: journalMuet });
      expect(await c.matchingSecrets(call, { origin: "https://a.lan" })).toBeNull();
    }
  });
});

describe("AX import report", () => {
  it("one outcome per line in order; a line that does not read counts as failed", async () => {
    const url = await core({
      results: [
        { status: "imported", name: "a.lan" },
        { status: 5, name: "b.lan" },
        "x",
        { status: "exists" },
      ],
    });
    const c = new CallbackClient({ appUrl: url, jeton: SVC, journal: journalMuet });
    const line = { site: "https://a.lan", username: "u", password: "p" };
    expect(await c.importAx({ user_id: 7, username: "bob" }, [line, line, line, line])).toEqual([
      { status: "imported", reason: "", name: "a.lan" },
      { status: "failed", reason: "", name: "" },
      { status: "failed", reason: "", name: "" },
      { status: "exists", reason: "", name: "" },
    ]);
  });
});
