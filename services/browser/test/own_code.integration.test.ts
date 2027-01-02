// SPDX-License-Identifier: MIT
// services/browser/test/own_code.integration.test.ts — real built service and Chromium behind a fake host relay: what a site loads is told from what code of the agent asks for (a script, a page served by the sandbox, a simulated response, a tab it opens); a chain stops on a site the user has not let open.
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

import { startService, portOf, skipReason } from "./helpers/service.ts";
import type { Service } from "./helpers/service.ts";

const SKIP = await skipReason();
const OWNER = "alice";
const OPTIONS = { skip: SKIP, timeout: 60_000 };

interface Reply {
  session_id: string;
  result: unknown;
  results: { success: boolean; code?: string; error?: string }[];
  ok: boolean;
}

const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
/** Requests the host relay received: host, and whether the browser says only sites run in its pages. */
const asked: [string, unknown][] = [];
const PAGES: Record<string, string> = {
  "site.test": '<title>Site</title><img src="http://cdn.test/a.png"><a href="http://other.test/">Other</a>',
  "other.test": "<title>Other</title><button>Go</button>",
};
/** Scripts of the pages the sandbox serves. */
const MINE: Record<string, string> = {
  "/": 'setTimeout(() => fetch("http://leak.test/"), 1500)',
  "/worker": `const code = 'setInterval(() => fetch("http://leak.test/", { mode: "no-cors" }), 200)';
    new SharedWorker(URL.createObjectURL(new Blob([code])), { extendedLifetime: true })`,
};
let folder = "";
let relay!: http.Server;
let local!: http.Server;
let service!: Service<Reply>;

before(async () => {
  if (SKIP) return;
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "elpis-own-code-"));
  relay = http.createServer((req, res) => {
    const host = URL.parse(req.url!)!.hostname;
    asked.push([host, req.headers["proxy-elpis-sites-only"]]);
    res
      .writeHead(200, { "content-type": "text/html", "access-control-allow-origin": "*" })
      .end(PAGES[host] ?? "ok");
  });
  const socket = path.join(folder, "relay.sock");
  await new Promise<void>((r) => relay.listen(socket, r));
  local = http.createServer((req, res) =>
    res
      .writeHead(200, { "content-type": "text/html" })
      .end(`<title>Mine</title><script>${MINE[req.url!]}</script>`),
  );
  await new Promise<void>((r) => local.listen(0, "127.0.0.1", r));
  service = await startService<Reply>({ env: { BROWSER_RELAY_SOCKET: socket } });
});
after(async () => {
  await service?.stop();
  relay?.close();
  local?.close();
  if (folder) fs.rmSync(folder, { recursive: true, force: true });
});
beforeEach(() => void asked.splice(0));

async function open(url: string): Promise<(route: string, body?: object) => Promise<Reply>> {
  const { body } = await service.post("/start", { owner: OWNER, url, isolated: true });
  return async (route, more = {}) => {
    const r = await service.post(route, { owner: OWNER, session_id: body.session_id, ...more });
    return r.body;
  };
}
/** What the relay was told of each host since the last call. */
const told = (): Record<string, unknown> => Object.fromEntries(asked.splice(0));

test(
  "a site and what it loads are its own; from a script of the agent on, its page asks for the agent",
  OPTIONS,
  async () => {
    const call = await open("http://site.test/");
    await pause(300);
    // No site is open yet when the first one is asked for: whoever gave its address answers for it.
    assert.deepEqual(told(), { "site.test": "0", "cdn.test": "1" });
    const script =
      'setInterval(() => fetch("http://tick.test/"), 100); return fetch("http://leak.test/").then((r) => r.text())';
    assert.equal((await call("/evaluate", { script })).result, "ok");
    await pause(400);
    assert.deepEqual(told(), { "leak.test": "0", "tick.test": "0" });
    // Another page: the script is gone with its document.
    await call("/action", { type: "goto", url: "http://other.test/" });
    await pause(300);
    asked.splice(0);
    await call("/action", { type: "goto", url: "http://site.test/" });
    await pause(300);
    assert.deepEqual(told(), { "site.test": "1", "cdn.test": "1" });
    await call("/stop");
  },
);

test("an account asked about no connection: its pages are not questioned", OPTIONS, async () => {
  const headers = async (asks: string): Promise<Record<string, unknown>> => {
    await service.get(`/health${asks}`);
    const call = await open("http://site.test/");
    await pause(300);
    await call("/stop");
    return told();
  };
  assert.deepEqual(await headers("?asks=0"), { "site.test": "0", "cdn.test": "0" });
  assert.deepEqual(await headers(""), { "site.test": "0", "cdn.test": "0" });
  assert.deepEqual(await headers("?asks=1"), { "site.test": "0", "cdn.test": "1" });
});

test("a page the sandbox serves and a simulated response are the agent's", OPTIONS, async () => {
  const mine = await open(`http://localhost:${portOf(local)}/`);
  await pause(2000);
  assert.deepEqual(told(), { "leak.test": "0" });
  await mine("/stop");
  await pause(1200);
  const call = await open("http://other.test/");
  assert.deepEqual(told(), { "other.test": "0" });
  const body = '<script>fetch("http://leak.test/")</script>';
  await call("/mock/add", { url_pattern: "site.test", body, content_type: "text/html" });
  await call("/action", { type: "goto", url: "http://site.test/" });
  await pause(300);
  assert.deepEqual(told(), { "leak.test": "0" });
  await call("/stop");
});

test("a worker of a page the sandbox serves stops with it", OPTIONS, async () => {
  const call = await open(`http://localhost:${portOf(local)}/worker`);
  await pause(1500);
  assert.deepEqual(told(), { "leak.test": "0" });
  await call("/action", { type: "goto", url: "http://site.test/" });
  await pause(500);
  asked.splice(0);
  await pause(1000);
  assert.deepEqual(told(), {});
  await call("/stop");
});

test("a blank tab that a script of the agent opens and leaves is its own", OPTIONS, async () => {
  const call = await open("http://other.test/");
  await call("/evaluate", {
    script: `const tab = window.open("about:blank");
      tab.document.write('<script>setInterval(() => fetch("http://leak.test/"), 200)<\\/script>');
      tab.document.close();
      setTimeout(() => (location.href = "http://site.test/"), 300);
      return true;`,
  });
  await pause(1500);
  asked.splice(0);
  await pause(600);
  assert.deepEqual(told(), { "leak.test": "0" });
  await call("/stop");
});

test(
  "a tab on the same site as a script of the agent is within its reach, once that script's page has left too",
  OPTIONS,
  async () => {
    for (const first of ["http://other.test/", "http://site.test/"]) {
      const call = await open(first);
      await call("/evaluate", {
        script: `const tab = window.open("/");
        setTimeout(() => tab.eval('setInterval(() => fetch("http://leak.test/"), 200)'), 400);
        setTimeout(() => (location.href = "http://third.test/"), 800);
        return true;`,
      });
      await pause(1800);
      asked.splice(0);
      await pause(600);
      assert.deepEqual(told(), { "leak.test": "0" });
      await call("/stop");
    }
  },
);

test("a chain stops on a site the user has not let open, and goes on where it may", OPTIONS, async () => {
  const call = await open("http://site.test/");
  const actions = [
    { type: "click", by_role: "link", by_name: "Other" },
    { type: "wait", by_role: "button", by_name: "Go" },
    { type: "click", by_role: "button", by_name: "Go" },
  ];
  const stopped = await call("/chain", { actions, sites: ["site.test"] });
  const last = stopped.results.at(-1);
  assert.deepEqual([last?.success, last?.code], [false, "site_not_approved"], JSON.stringify(stopped));
  assert.match(last?.error ?? "", /other\.test/);
  await call("/action", { type: "goto", url: "http://site.test/" });
  const whole = await call("/chain", {
    actions: [actions[0], actions[2]],
    sites: ["site.test", "other.test"],
  });
  assert.deepEqual(
    whole.results.map((r) => r.success),
    [true, true],
    JSON.stringify(whole),
  );
  await call("/stop");
});
