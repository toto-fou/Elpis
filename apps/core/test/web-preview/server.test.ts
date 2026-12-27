// SPDX-License-Identifier: MIT
/** apps/core/test/web-preview/server.test.ts — web preview listener against a fake tool host and a real server: opening, relay, refusals, WebSocket, end of session. */
import { createServer } from "node:http";
import type { Server } from "node:http";
import { connect, createServer as createTcpServer } from "node:net";
import type { AddressInfo, Socket } from "node:net";

import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { WebSocket, WebSocketServer } from "ws";

import { Grants } from "../../src/web-preview/grants";
import { createPreviewServer } from "../../src/web-preview/server";

const listen = async (s: Server): Promise<number> => {
  await new Promise<void>((done) => s.listen(0, "127.0.0.1", done));
  return (s.address() as AddressInfo).port;
};
const grants = new Grants();
const seen: string[] = [];
let tunnels = 0;
let peak = 0;
const site = createServer((req, res) => {
  if (req.url === "/echo") {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    return void req.on("end", () => res.end(`${req.method} ${Buffer.concat(chunks).toString()}`));
  }
  res.setHeader("set-cookie", ["session=stolen", "sid=1"]);
  res.end(JSON.stringify({ url: req.url, host: req.headers.host, cookie: req.headers.cookie ?? "" }));
});
new WebSocketServer({ server: site }).on("connection", (ws) =>
  ws.on("message", (m) => ws.send(`re:${String(m)}`)),
);
// Tool host: a tunnel to the port asked for, 502 when nothing listens.
const host = createServer().on("connect", (req, socket) => {
  seen.push(`${req.url} ${req.headers.authorization}`);
  peak = Math.max(peak, ++tunnels);
  socket.once("close", () => tunnels--);
  const up = connect(Number(req.url?.split(":")[1]), "127.0.0.1", () => {
    socket.write("HTTP/1.1 200 OK\r\n\r\n");
    socket.pipe(up).pipe(socket);
  });
  up.on("error", () => socket.end("HTTP/1.1 502 Refused\r\nContent-Length: 0\r\n\r\n"));
  socket.on("error", () => up.destroy());
  socket.on("close", () => up.destroy());
});
let hostUrl = "";
const preview = createPreviewServer({
  grants,
  host: () => Promise.resolve({ url: hostUrl, headers: { authorization: "Bearer svc" } }),
  network: () => Promise.resolve({ mode: "bridge", ips: [], domains: [], ports: [] }),
  isReserved: (c) => c === "session",
});
let origin = "";
let sitePort = 0;
let live = true;

beforeAll(async () => {
  sitePort = await listen(site);
  hostUrl = `http://127.0.0.1:${await listen(host)}`;
  origin = `http://127.0.0.1:${await listen(preview)}`;
});
afterAll(() => {
  grants.close();
  for (const s of [preview, host, site]) {
    s.close();
    s.closeAllConnections();
  }
});

const PAGE = "http://elpis";
const claim = (ticket: string, headers: Record<string, string>) =>
  fetch(`${origin}/__elpis/claim`, { method: "POST", body: ticket, headers });

async function openPreview(port = sitePort, held = ""): Promise<{ cookie: string; id: string }> {
  const target = { uid: 1, port, origin, embedder: PAGE, isLive: () => Promise.resolve(live) };
  const r = await claim(grants.ticket(target), { origin: PAGE, cookie: held });
  expect([r.status, r.headers.get("access-control-allow-origin")]).toEqual([204, PAGE]);
  const set = r.headers.get("set-cookie") ?? "";
  expect(set).toMatch(/^elpis_preview=[\w-]{43}\.1; Path=\/; Max-Age=\d+; HttpOnly; SameSite=Lax$/u);
  const cookie = set.split(";")[0]!;
  return { cookie, id: cookie.split("=")[1]! };
}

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

it("access is traded by the Elpis page alone; everything else is refused", async () => {
  const target = { uid: 1, port: sitePort, origin, embedder: PAGE, isLive: () => Promise.resolve(true) };
  const ticket = grants.ticket(target);
  for (const headers of [{}, { origin }, { origin: "null" }] as Record<string, string>[]) {
    const r = await claim(ticket, headers);
    expect([r.status, r.headers.get("set-cookie")]).toEqual([403, null]);
  }
  expect((await fetch(`${origin}/__elpis/claim?ticket=${ticket}`)).headers.get("set-cookie")).toBeNull();
  expect((await fetch(origin)).status).toBe(403);
});

it("relays as localhost, keeps the cookies of Elpis out both ways", async () => {
  const { cookie } = await openPreview();
  const r = await fetch(`${origin}/a?b=1`, { headers: { cookie: `session=s; ${cookie}; sid=9` } });
  expect(await r.json()).toEqual({ url: "/a?b=1", host: `localhost:${sitePort}`, cookie: "sid=9" });
  expect(r.headers.getSetCookie()).toEqual(["sid=1"]);
  expect(r.headers.get("content-security-policy")).toBe("frame-ancestors http://elpis");
  expect(seen[0]).toBe(`localhost:${sitePort} Bearer svc`);
  const put = await fetch(`${origin}/echo`, { method: "PUT", body: "hello", headers: { cookie } });
  expect(await put.text()).toBe("PUT hello");
});

it.each([
  ["control character in the text of the status", "HTTP/1.1 200 a\x01\r\nContent-Length: 2\r\n\r\nok", 200],
  ["status out of range", "HTTP/1.1 099 x\r\nContent-Length: 0\r\n\r\n", 502],
  ["upgrade nobody asked for", "HTTP/1.1 101 x\r\nUpgrade: y\r\nConnection: Upgrade\r\n\r\n", 502],
  ["not HTTP", "hello\r\n\r\n", 502],
])("hostile reply, %s: answered, the process stays", async (_name, reply, status) => {
  const raw = await rawServer(reply);
  const { cookie } = await openPreview(raw.port);
  const r = await fetch(origin, { headers: { cookie } });
  await r.arrayBuffer();
  expect(r.status).toBe(status);
  raw.close();
});

it("100 requests at once: all served, 32 tunnels at most, few kept for the next server", async () => {
  const { cookie } = await openPreview();
  seen.length = 0;
  const all = await Promise.all(
    Array.from({ length: 100 }, async (_, i) => {
      const r = await fetch(`${origin}/f${i}`, { headers: { cookie } });
      await r.arrayBuffer();
      return r.status;
    }),
  );
  expect(all.every((x) => x === 200)).toBe(true);
  expect(seen.length).toBeLessThanOrEqual(100);
  expect(peak).toBeLessThanOrEqual(32);
  await vi.waitFor(() => expect(tunnels).toBeLessThanOrEqual(6));
});

it("requests given up do not keep their turn: a silent server never blocks another one", async () => {
  const silent = await rawServer("");
  const { cookie } = await openPreview(silent.port);
  const stop = new AbortController();
  const left = Array.from({ length: 40 }, () => fetch(origin, { headers: { cookie }, signal: stop.signal }));
  await vi.waitFor(() => expect(silent.open()).toBe(32));
  stop.abort();
  expect((await Promise.allSettled(left)).every((r) => r.status === "rejected")).toBe(true);
  // A connection that opened just as it was given up may be kept a moment, like any free one.
  await vi.waitFor(() => expect(silent.open()).toBeLessThanOrEqual(6), 5000);
  const next = await openPreview();
  expect((await fetch(origin, { headers: { cookie: next.cookie } })).status).toBe(200);
  silent.close();
});

it("thousands of requests given up while waiting never stop the process", async () => {
  const silent = await rawServer("");
  const { cookie } = await openPreview(silent.port);
  const { hostname, port } = new URL(origin);
  const send = (): Socket => {
    const c = connect(Number(port), hostname, () =>
      c.write(`GET / HTTP/1.1\r\nHost: x\r\nCookie: ${cookie}\r\n\r\n`),
    );
    return c.on("error", () => undefined);
  };
  const running = Array.from({ length: 32 }, send);
  await vi.waitFor(() => expect(silent.open()).toBe(32));
  for (let i = 0; i < 40; i++) {
    const given = Array.from({ length: 200 }, send);
    await Promise.all(given.map((c) => new Promise((done) => c.once("connect", done))));
    await new Promise((done) => setTimeout(done, 5));
    for (const c of given) c.destroy();
  }
  for (const c of running) c.destroy();
  // A connection that opened just as it was given up may be kept a moment, like any free one.
  await vi.waitFor(() => expect(silent.open()).toBeLessThanOrEqual(6), 5000);
  const next = await openPreview();
  expect((await fetch(origin, { headers: { cookie: next.cookie } })).status).toBe(200);
  silent.close();
}, 30_000);

it("forms sent to a server that is down do not use up the turns", async () => {
  const free = createServer();
  const port = await listen(free);
  await new Promise((done) => free.close(done));
  const down = await openPreview(port);
  const post = async (): Promise<number> =>
    (await fetch(origin, { method: "POST", body: "x", headers: { cookie: down.cookie } })).status;
  for (let i = 0; i < 2; i++)
    expect(new Set(await Promise.all(Array.from({ length: 20 }, post)))).toEqual(new Set([502]));
  const up = await openPreview();
  expect(
    (await fetch(origin, { headers: { cookie: up.cookie }, signal: AbortSignal.timeout(3000) })).status,
  ).toBe(200);
});

it("service workers refused; a server not started gives a page that asks again", async () => {
  const { cookie } = await openPreview();
  expect((await fetch(`${origin}/sw.js`, { headers: { cookie, "service-worker": "script" } })).status).toBe(
    403,
  );
  const free = createServer();
  const port = await listen(free);
  await new Promise((done) => free.close(done));
  const none = await openPreview(port);
  const page = await fetch(origin, { headers: { cookie: none.cookie, "sec-fetch-dest": "iframe" } });
  expect([page.status, (await page.text()).includes("http-equiv='refresh'")]).toEqual([502, true]);
  const plainHttp = await fetch(origin, { headers: { cookie: none.cookie, accept: "text/html,*/*" } });
  expect((await plainHttp.text()).includes("http-equiv='refresh'")).toBe(true);
  const file = await fetch(origin, { headers: { cookie: none.cookie } });
  expect([file.status, (await file.text()).includes("http-equiv='refresh'")]).toEqual([502, false]);
});

it("WebSocket: only from the previewed page, closed with the session", async () => {
  const { cookie, id } = await openPreview();
  const url = `${origin.replace("http", "ws")}/hmr`;
  const status = await new Promise((done) => {
    const ws = new WebSocket(url, { headers: { cookie }, origin: "http://elsewhere" });
    ws.on("unexpected-response", (_q, r) => done(r.statusCode));
    ws.on("error", () => undefined);
  });
  expect(status).toBe(403);
  const ws = new WebSocket(url, { headers: { cookie }, origin });
  const reply = new Promise((done) => ws.once("message", (m) => done(String(m))));
  ws.on("open", () => ws.send("x"));
  expect(await reply).toBe("re:x");
  // A second ticket for the same server (another tab) leaves it open.
  expect((await openPreview(sitePort, cookie)).id).toBe(id);
  expect(ws.readyState).toBe(WebSocket.OPEN);
  const closed = new Promise((done) => ws.once("close", done));
  live = false;
  await grants.sweep(Date.now() + 20_000);
  await closed;
  expect(grants.get(id)).toBeUndefined();
  expect((await fetch(origin, { headers: { cookie } })).status).toBe(403);
  live = true;
});
