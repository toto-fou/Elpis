// SPDX-License-Identifier: MIT
/** apps/core/test/web-preview/relay.test.ts — relay of the web previews against a fake tool host and a real server: who may ask, what goes through, limits, WebSocket, end of session. */
import { createServer } from "node:http";
import type { IncomingMessage, Server } from "node:http";
import { connect, createServer as createTcpServer, Socket } from "node:net";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";

import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { WebSocket, WebSocketServer } from "ws";

import { createRelay, readViewPath } from "../../src/web-preview/relay";
import type { ViewRequest } from "../../src/web-preview/relay";
import { Turns } from "../../src/web-preview/tunnel";
import { Views } from "../../src/web-preview/views";

const listen = async (s: Server): Promise<number> => {
  await new Promise<void>((done) => s.listen(0, "127.0.0.1", done));
  return (s.address() as AddressInfo).port;
};
const views = new Views();
const seen: string[] = [];
const asked: IncomingMessage[] = [];
const site = createServer((req, res) => {
  asked.push(req);
  const { url = "" } = req;
  if (url === "/echo") {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    return void req.on("end", () => res.end(`${req.method} ${Buffer.concat(chunks).toString()}`));
  }
  if (url === "/login") res.setHeader("set-cookie", ["sid=1; Path=/; HttpOnly", "theme=dark; Path=/"]);
  if (url === "/moved") return void res.writeHead(303, { location: "/next" }).end();
  if (url.startsWith("/page")) {
    res.setHeader("content-type", "text/html");
    if (url === "/page?file") res.setHeader("content-disposition", "attachment; filename=a.html");
    if (url === "/page?part") res.statusCode = 206;
    if (url === "/page?packed") res.setHeader("content-encoding", "gzip");
    return void res.end(url === "/page?packed" ? gzipSync("<h1>é</h1>") : "<h1>é</h1>");
  }
  if (url === "/w.js") return void res.setHeader("content-type", "text/javascript").end('import "/x.js"');
  if (url === "/a.css") return void res.setHeader("content-type", "text/css").end("a{b:url(/c.png)}");
  res.end(JSON.stringify({ url, host: req.headers.host, cookie: req.headers.cookie ?? "" }));
});
new WebSocketServer({ server: site }).on("connection", (ws) =>
  ws.on("message", (m) => ws.send(`re:${String(m)}`)),
);
// Tool host: a tunnel to the port asked for, 502 when nothing listens.
const host = createServer().on("connect", (req, socket) => {
  seen.push(`${req.url} ${req.headers.authorization}`);
  const up = connect(Number(req.url?.split(":")[1]), "127.0.0.1", () => {
    socket.write("HTTP/1.1 200 OK\r\n\r\n");
    socket.pipe(up).pipe(socket);
  });
  up.on("error", () => socket.end("HTTP/1.1 502 Refused\r\nContent-Length: 0\r\n\r\n"));
  socket.on("error", () => up.destroy());
  socket.on("close", () => up.destroy());
});
let hostUrl = "";
const relay = createRelay({
  views,
  host: () => Promise.resolve({ url: hostUrl, headers: { authorization: "Bearer svc" } }),
  network: () => Promise.resolve({ mode: "bridge", ips: [], domains: [], ports: [] }),
  script: () => "SCRIPT()",
});
const ALICE = { uid: 1, session: "s1" };
const PEOPLE: Readonly<Record<string, ViewRequest["asker"]>> = {
  "elpis=alice": ALICE,
  "elpis=alice2": { uid: 1, session: "s2" },
  "elpis=bob": { uid: 2, session: "s3" },
};
const about = (req: IncomingMessage): ViewRequest => ({
  ...readViewPath(req.url ?? "")!,
  host: "elpis.lan",
  asker: PEOPLE[req.headers.cookie ?? ""] ?? null,
});
const gate = createServer((req, res) => void relay.answer(req, res, about(req)));
gate.on("upgrade", (req: IncomingMessage) => void relay.upgrade(req, about(req)));
let origin = "";
let sitePort = 0;
let live = true;

beforeAll(async () => {
  sitePort = await listen(site);
  hostUrl = `http://127.0.0.1:${await listen(host)}`;
  origin = `http://127.0.0.1:${await listen(gate)}`;
});
afterAll(() => {
  relay.close();
  for (const s of [gate, host, site]) {
    s.close();
    s.closeAllConnections();
  }
});

const openView = (port = sitePort): string => {
  const isLive = () => Promise.resolve(live);
  return `${origin}/webview/${views.open({ ...ALICE, port, language: "en", frontEnd: new Set(), isLive })}`;
};
/** What the browser sends for the isolated page. */
const PAGE = { origin: "null", "sec-fetch-site": "cross-site", "sec-fetch-dest": "empty" };
const FRAME = { "sec-fetch-site": "same-origin", "sec-fetch-dest": "iframe" };
const get = (url: string, headers: Record<string, string> = PAGE, init: RequestInit = {}) =>
  fetch(url, { redirect: "manual", ...init, headers });
const statusOf = async (url: string, headers?: Record<string, string>, init?: RequestInit) => {
  const r = await get(url, headers, init);
  await r.arrayBuffer();
  return r.status;
};

/** A raw server that answers `reply` to every connection, then keeps it open. */
async function rawServer(reply: string): Promise<{ port: number; open: () => number; close: () => void }> {
  const sockets = new Set<Socket>();
  const s = createTcpServer((c) => {
    sockets.add(c);
    c.on("close", () => sockets.delete(c)).on("error", () => undefined);
    c.once("data", () => c.write(reply, "latin1"));
  });
  await new Promise<void>((done) => s.listen(0, "127.0.0.1", done));
  return {
    port: (s.address() as AddressInfo).port,
    open: () => sockets.size,
    close: () => {
      for (const c of sockets) c.destroy();
      s.close();
    },
  };
}
async function closedPort(): Promise<number> {
  const free = createServer();
  const port = await listen(free);
  await new Promise((done) => free.close(done));
  return port;
}

it.each([
  ["/webview/ID", { path: "", page: "" }],
  ["/webview/ID?/a/b", { path: "", page: "/a/b" }],
  ["/webview/ID/", { path: "/", page: "" }],
  ["/webview/ID/a?b=/c", { path: "/a?b=/c", page: "" }],
  ["/webview?port=1", null],
  ["/webview/short/", null],
  ["/webview/IDx/", null],
  ["/api/webview/ID/", null],
])("address %s", (url, expected) => {
  const id = "a-_".repeat(14) + "z";
  expect(readViewPath(url.replace("ID", id))).toEqual(expected && { id, ...expected });
});

it("the isolated page and the frame that shows it are served, with or without the session", async () => {
  const view = openView();
  const alice = { cookie: "elpis=alice" };
  const accepted: Record<string, string>[] = [
    PAGE,
    { ...PAGE, ...alice },
    { ...FRAME, ...alice },
    // Safari does not send the session here, Firefox says `none` after a form.
    FRAME,
    { ...FRAME, "sec-fetch-site": "none" },
    // Plain HTTP on a network: the browser says nothing of itself.
    { origin: "null" },
    {},
  ];
  for (const headers of accepted) expect(await statusOf(`${view}/x`, headers)).toBe(200);
});

it("anybody else gets the answer of a view that does not exist", async () => {
  const view = openView();
  asked.length = 0;
  const refused: Record<string, string>[] = [
    { ...FRAME, cookie: "elpis=bob" },
    { ...PAGE, cookie: "elpis=bob" },
    { cookie: "elpis=alice2" },
    { "sec-fetch-site": "none", "sec-fetch-dest": "document" },
    { "sec-fetch-site": "none", "sec-fetch-dest": "document", cookie: "elpis=bob" },
    // Another site, a page of Elpis, a neighbour of the same domain.
    { ...PAGE, origin: "https://elsewhere.test" },
    { "sec-fetch-site": "same-origin", "sec-fetch-dest": "script", cookie: "elpis=alice" },
    { "sec-fetch-site": "same-site", "sec-fetch-dest": "iframe" },
    { origin: "http://elpis.lan", cookie: "elpis=alice" },
    { referer: "http://elpis.lan/", cookie: "elpis=alice" },
    { ...PAGE, "service-worker": "script" },
  ];
  const unknown = await get(`${origin}/webview/${"x".repeat(43)}/x`);
  const expected = [unknown.status, await unknown.text()];
  expect(expected[0]).toBe(404);
  for (const headers of refused) {
    const r = await get(`${view}/x`, headers);
    const body = await r.text();
    expect([r.status, body.replace(/^<.*<b>(.*)<\/b>.*$/u, "$1")], JSON.stringify(headers)).toEqual(expected);
  }
  expect(asked).toEqual([]);
});

it("alone in a tab, the page goes back into its frame", async () => {
  const r = await get(`${openView()}/a?b=1`, {
    "sec-fetch-site": "none",
    "sec-fetch-dest": "document",
    cookie: "elpis=alice",
  });
  expect([r.status, r.headers.get("location")]).toEqual([302, `/webview?port=${sitePort}&path=%2Fa%3Fb%3D1`]);
});

it("relays as localhost; the cookies stay in Elpis, the page reads those it may", async () => {
  const view = openView();
  const login = await get(`${view}/login`);
  expect([login.headers.getSetCookie(), login.headers.get("content-security-policy")]).toEqual([
    [],
    "sandbox allow-scripts allow-forms allow-modals allow-downloads",
  ]);
  const r = await get(`${view}/a?b=1`, { ...PAGE, cookie: "elpis=alice" });
  expect(await r.json()).toEqual({
    url: "/a?b=1",
    host: `localhost:${sitePort}`,
    cookie: "sid=1; theme=dark",
  });
  expect(r.headers.get("access-control-allow-origin")).toBe("null");
  expect(seen[0]).toBe(`localhost:${sitePort} Bearer svc`);
  expect(await (await get(`${view}?/`)).text()).toBe("theme=dark");
  expect(await statusOf(`${view}?/`, PAGE, { method: "POST", body: "seen=1" })).toBe(204);
  expect(await (await get(`${view}?/`)).text()).toBe("theme=dark; seen=1");
  expect(await statusOf(`${view}?/`, PAGE, { method: "POST", body: "a=".padEnd(9000, "x") })).toBe(413);
  // Read by a page of Elpis, they would say what the person does elsewhere.
  expect(await statusOf(`${view}?/`, { "sec-fetch-site": "same-origin", "sec-fetch-dest": "empty" })).toBe(
    404,
  );
  expect(await statusOf(view, { "sec-fetch-site": "same-origin" }, { method: "HEAD" })).toBe(204);
  const put = await get(`${view}/echo`, PAGE, { method: "PUT", body: "hello" });
  expect(await put.text()).toBe("PUT hello");
  expect((await get(`${view}/moved`)).headers.get("location")).toBe(`${new URL(view).pathname}/next`);
});

it("only what the browser shows as a page starts with the script; style sheets keep their addresses", async () => {
  const view = openView();
  const page = await get(`${view}/page`, FRAME);
  expect(await page.text()).toMatch(/^<!doctype html><script>.*SCRIPT\(\).*<plaintext hidden><h1>é<\/h1>$/su);
  expect(await (await get(`${view}/page`)).text()).toBe("<h1>é</h1>");
  const path = new URL(view).pathname;
  expect(await (await get(`${view}/a.css`)).text()).toBe(`a{b:url(${path}/c.png)}`);
  // A page finds its modules by an import map, which a worker does not have.
  expect(await (await get(`${view}/w.js`)).text()).toBe('import "/x.js"');
  expect(await (await get(`${view}/@elpis-worker/w.js`)).text()).toBe(`import "${path}/@elpis-worker/x.js"`);
  expect(asked.at(-1)?.url).toBe("/w.js");
  // The server is told of the page its requests come from, as on its own address.
  await statusOf(`${view}/x`);
  expect(asked.at(-1)?.headers).toMatchObject({
    referer: `http://localhost:${sitePort}/page`,
    origin: `http://localhost:${sitePort}`,
    "sec-fetch-site": "same-origin",
  });
});

it.each(["file", "part", "packed"])("a page that comes as a %s goes through untouched", async (kind) => {
  const r = await get(`${openView()}/page?${kind}`, FRAME);
  expect(await r.text()).toBe("<h1>é</h1>");
});

it("asks for its rights are answered by Elpis, the server never sees them", async () => {
  const view = openView();
  asked.length = 0;
  const r = await get(
    `${view}/x`,
    { ...PAGE, "access-control-request-method": "PUT", "access-control-request-headers": "x-a" },
    { method: "OPTIONS" },
  );
  expect([r.status, r.headers.get("access-control-allow-methods"), asked.length]).toEqual([204, "PUT", 0]);
  expect(await statusOf(`${view}/x`, PAGE, { method: "OPTIONS" })).toBe(200);
});

it.each([
  ["control character in the text of the status", "HTTP/1.1 200 a\x01\r\nContent-Length: 2\r\n\r\nok", 200],
  ["status out of range", "HTTP/1.1 099 x\r\nContent-Length: 0\r\n\r\n", 502],
  ["upgrade nobody asked for", "HTTP/1.1 101 x\r\nUpgrade: y\r\nConnection: Upgrade\r\n\r\n", 502],
  ["not HTTP", "hello\r\n\r\n", 502],
])("hostile reply, %s: answered, the process stays", async (_name, reply, status) => {
  const raw = await rawServer(reply);
  expect(await statusOf(`${openView(raw.port)}/`)).toBe(status);
  raw.close();
});

it("32 requests at once per account, whatever its servers; the next one starts when one ends", async () => {
  const silent = await rawServer("");
  const [busy, other] = [openView(silent.port), openView()];
  const stop = new AbortController();
  const held = Array.from({ length: 32 }, () => get(`${busy}/`, PAGE, { signal: stop.signal }));
  const given = Promise.allSettled(held);
  await vi.waitFor(() => expect(silent.open()).toBe(32));
  const next = statusOf(`${other}/`);
  expect(await Promise.race([next, new Promise((done) => setTimeout(done, 200, "waits"))])).toBe("waits");
  stop.abort();
  expect(await next).toBe(200);
  await given;
  silent.close();
});

it("a stream that says nothing, maybe left by the browser, gives its place to a request that waits", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const quiet = await rawServer("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\n\r\n: hello\n\n");
  const view = openView(quiet.port);
  const streams = await Promise.all(Array.from({ length: 32 }, () => get(`${view}/`)));
  // Nobody waits: they stay open as long as the server wants.
  await vi.advanceTimersByTimeAsync(120_000);
  expect(quiet.open()).toBe(32);
  const next = statusOf(`${openView()}/`);
  await new Promise((done) => setTimeout(done, 100));
  await vi.advanceTimersByTimeAsync(15_000);
  expect(await next).toBe(200);
  expect(quiet.open()).toBe(31);
  vi.useRealTimers();
  await Promise.allSettled(streams.map(async (r) => r.body?.cancel()));
  quiet.close();
});

it("requests given up do not keep their turn: a silent server never blocks another one", async () => {
  const silent = await rawServer("");
  const view = openView(silent.port);
  const stop = new AbortController();
  const left = Array.from({ length: 40 }, () => get(`${view}/`, PAGE, { signal: stop.signal }));
  await vi.waitFor(() => expect(silent.open()).toBe(32));
  stop.abort();
  expect((await Promise.allSettled(left)).every((r) => r.status === "rejected")).toBe(true);
  // A connection that opened just as it was given up may be kept a moment, like any free one.
  await vi.waitFor(() => expect(silent.open()).toBeLessThanOrEqual(16), 5000);
  expect(await statusOf(`${openView()}/`)).toBe(200);
  silent.close();
});

it("a wait given up is forgotten, however many there are", () => {
  const turns = new Turns(1);
  const ran: string[] = [];
  const end = turns.take(1, () => ran.push("first"));
  const given = Array.from({ length: 10_000 }, () => turns.take(1, () => ran.push("given up")));
  for (const giveUp of given) giveUp();
  expect(turns.isWaited(1)).toBe(false);
  turns.take(1, () => ran.push("next"));
  end();
  expect(ran).toEqual(["first", "next"]);
});

it("a server that stops is said to be stopped, whatever the connections it leaves", async () => {
  const stopped = createServer((_req, res) => setTimeout(() => res.end("ok"), 20));
  const view = openView(await listen(stopped));
  const ask = () =>
    Promise.all(Array.from({ length: 10 }, async () => (await get(`${view}/`, FRAME)).text()));
  expect(new Set(await ask())).toEqual(new Set(["ok"]));
  stopped.close();
  stopped.closeAllConnections();
  for (const page of await ask()) expect(page).toContain("http-equiv='refresh'");
});

it("forms sent to a server that is down do not use up the turns", async () => {
  const view = openView(await closedPort());
  const post = () => statusOf(`${view}/`, PAGE, { method: "POST", body: "x" });
  for (let i = 0; i < 2; i++)
    expect(new Set(await Promise.all(Array.from({ length: 20 }, post)))).toEqual(new Set([502]));
  expect(await statusOf(`${openView()}/`, PAGE, { signal: AbortSignal.timeout(3000) })).toBe(200);
});

it("a server not started gives a page that asks again, and a short text to everything else", async () => {
  const view = openView(await closedPort());
  const isRetried = async (headers: Record<string, string>) =>
    (await (await get(`${view}/`, headers)).text()).includes("http-equiv='refresh'");
  expect(await isRetried(FRAME)).toBe(true);
  expect(await isRetried({ "upgrade-insecure-requests": "1" })).toBe(true);
  expect(await isRetried(PAGE)).toBe(false);
});

it("WebSocket: a server that never answers does not keep the place", async () => {
  const silent = await rawServer("");
  const { setTimeout: real } = Socket.prototype;
  const faster = vi.spyOn(Socket.prototype, "setTimeout").mockImplementation(function (
    this: Socket,
    ms,
    done,
  ) {
    return real.call(this, ms / 100, done);
  });
  const ws = new WebSocket(`${openView(silent.port).replace("http", "ws")}/`, { origin: "null" });
  const status = await new Promise((done) => {
    ws.on("unexpected-response", (_q, r) => done(r.statusCode));
    ws.on("error", () => undefined);
  });
  faster.mockRestore();
  expect(status).toBe(502);
  await vi.waitFor(() => expect(silent.open()).toBe(0));
  silent.close();
});

it("WebSocket: 32 at once per account; a place comes back when one closes", async () => {
  const urls = [openView(), openView()].map((view) => `${view.replace("http", "ws")}/hmr`);
  const opened: WebSocket[] = [];
  const open = (i = 0) =>
    new Promise<number>((done) => {
      const ws = new WebSocket(urls[i % 2] ?? "", { origin: "null" });
      ws.on("open", () => done(opened.push(ws))).on("error", () => undefined);
      ws.on("unexpected-response", (_q, r) => done(r.statusCode ?? 0));
    });
  await Promise.all(Array.from({ length: 32 }, (_, i) => open(i)));
  expect(opened).toHaveLength(32);
  expect(await open()).toBe(503);
  opened[0]?.terminate();
  await vi.waitFor(async () => expect(await open()).toBe(33));
  await Promise.all(opened.slice(1).map((ws) => new Promise((done) => ws.once("close", done).terminate())));
});

it("WebSocket: only for the isolated page, closed with the session", async () => {
  const view = openView();
  const url = `${view.replace("http", "ws")}/hmr`;
  const refusal = (o: { origin?: string; headers?: Record<string, string> }) =>
    new Promise((done) => {
      const ws = new WebSocket(url, o);
      ws.on("unexpected-response", (_q, r) => done(r.statusCode));
      ws.on("open", () => done("open"));
      ws.on("error", () => undefined);
    });
  for (const o of [{ origin: "http://elsewhere" }, { origin }, {}]) expect(await refusal(o)).toBe(404);
  expect(await refusal({ origin: "null", headers: { cookie: "elpis=bob" } })).toBe(404);
  const ws = new WebSocket(url, { origin: "null" });
  const reply = new Promise((done) => ws.once("message", (m) => done(String(m))));
  ws.on("open", () => ws.send("x"));
  expect(await reply).toBe("re:x");
  // The same server opened in another tab leaves it open.
  openView();
  expect(ws.readyState).toBe(WebSocket.OPEN);
  const closed = new Promise((done) => ws.once("close", done));
  live = false;
  await views.sweep(Date.now() + 20_000);
  await closed;
  expect(await statusOf(`${view}/`)).toBe(404);
  live = true;
});
