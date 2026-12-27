// SPDX-License-Identifier: MIT
/** apps/toolhost/test/preview-tunnel.test.ts — tunnel of the web preview: the two proofs asked for, localhost only, through the real sandbox agent. */
import { createServer } from "node:http";
import { request } from "node:http";
import { createServer as createTcpServer } from "node:net";
import type { AddressInfo, Socket } from "node:net";
import type { Duplex } from "node:stream";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { creerAppToolhost } from "../src/app";
import { AgentClient } from "../src/files";
import { configTest, dossierTemporaire, entetes, journalMuet } from "./aides";
import { BacTest, PYTHON } from "./files/aides";

const [folder, cleanUp] = dossierTemporaire("elpis-preview-tunnel-");

describe.skipIf(!PYTHON)("web preview tunnel", () => {
  const site = createServer((req, res) => res.end(`site ${req.url} ${req.headers.host}`));
  let sandbox: BacTest;
  let agent: AgentClient;
  let app: Awaited<ReturnType<typeof creerAppToolhost>>;
  let hostPort = 0;
  let sitePort = 0;
  const uids: number[] = [];

  beforeAll(async () => {
    await new Promise<void>((done) => site.listen(0, "127.0.0.1", done));
    sitePort = (site.address() as AddressInfo).port;
    sandbox = new BacTest(folder, "alice");
    await sandbox.startAgent(false);
    agent = new AgentClient(sandbox);
    app = await creerAppToolhost({
      tc: configTest(),
      journal: journalMuet,
      familles: [],
      tunnel: (uid, port) => (uids.push(uid), agent.tunnel(port)),
    });
    await app.listen({ port: 0, host: "127.0.0.1" });
    hostPort = (app.server.address() as AddressInfo).port;
  }, 30_000);
  afterAll(async () => {
    await app?.close();
    await sandbox?.arreter();
    site.close();
    site.closeAllConnections();
    cleanUp();
  });

  function tunnel(
    path: string,
    headers: Record<string, string>,
  ): Promise<{ status: number; socket: Duplex }> {
    return new Promise((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port: hostPort, method: "CONNECT", path, headers });
      req.once("connect", (r, socket, head) => {
        if (head.length > 0) socket.unshift(head);
        resolve({ status: r.statusCode ?? 0, socket });
      });
      req.once("error", reject);
      req.end();
    });
  }

  it("reaches a server that listens on localhost only, in the sandbox of the signed account", async () => {
    const { status, socket } = await tunnel(`localhost:${sitePort}`, entetes(7));
    expect([status, uids]).toEqual([200, [7]]);
    socket.write("GET /a HTTP/1.1\r\nHost: h\r\nConnection: close\r\n\r\n");
    let text = "";
    for await (const c of socket) text += String(c);
    expect(text).toContain("site /a h");
  });

  it("a tunnel given up is closed to the end, though the server says nothing", async () => {
    const sockets = new Set<Socket>();
    const silent = createTcpServer({ allowHalfOpen: true }, (c) => {
      sockets.add(c);
      c.on("close", () => sockets.delete(c)).on("error", () => undefined);
    });
    await new Promise<void>((done) => silent.listen(0, "127.0.0.1", done));
    const { port } = silent.address() as AddressInfo;
    const open = await Promise.all(Array.from({ length: 30 }, () => tunnel(`localhost:${port}`, entetes(7))));
    await vi.waitFor(() => expect(sockets.size).toBe(30));
    for (const { socket } of open) socket.end();
    await Promise.all(open.map(({ socket }) => new Promise((done) => socket.resume().once("close", done))));
    const again = await Promise.all(
      Array.from({ length: 80 }, () => tunnel(`localhost:${sitePort}`, entetes(7))),
    );
    expect(again.every(({ status }) => status === 200)).toBe(true);
    for (const { socket } of again) socket.destroy();
    for (const c of sockets) c.destroy();
    silent.close();
  });

  it("a server that closes after its reply: a slow reader still gets everything", async () => {
    const size = 3_000_000;
    const closing = createTcpServer((c) => {
      c.on("error", () => undefined);
      c.end(Buffer.alloc(size));
    });
    await new Promise<void>((done) => closing.listen(0, "127.0.0.1", done));
    const { port } = closing.address() as AddressInfo;
    const received = await Promise.all(
      Array.from({ length: 20 }, async () => {
        const { socket } = await tunnel(`localhost:${port}`, entetes(7));
        await new Promise((done) => setTimeout(done, 300));
        let n = 0;
        for await (const c of socket) n += (c as Buffer).length;
        return n;
      }),
    );
    expect(new Set(received)).toEqual(new Set([size]));
    closing.close();
  });

  it("the host stops at once with a tunnel open", async () => {
    const other = await creerAppToolhost({
      tc: configTest(),
      journal: journalMuet,
      familles: [],
      tunnel: (_uid, port) => agent.tunnel(port),
    });
    await other.listen({ port: 0, host: "127.0.0.1" });
    const { port } = other.server.address() as AddressInfo;
    const req = request({
      host: "127.0.0.1",
      port,
      method: "CONNECT",
      path: `localhost:${sitePort}`,
      headers: entetes(7),
    });
    const closed = new Promise<void>((done, fail) => {
      req.once("error", fail);
      req.once("connect", (_r, socket) => {
        socket
          .on("error", () => undefined)
          .resume()
          .once("close", done);
        void other.close();
      });
    });
    req.end();
    await closed;
    await other.close();
  }, 5000);

  it("refuses a missing proof, any other machine, a bad port; 502 when nothing listens", async () => {
    const both = entetes(7);
    const refused = async (path: string, headers: Record<string, string>): Promise<number> => {
      const { status, socket } = await tunnel(path, headers);
      socket.destroy();
      return status;
    };
    for (const missing of Object.keys(both))
      expect(
        await refused(
          `localhost:${sitePort}`,
          Object.fromEntries(Object.entries(both).filter(([k]) => k !== missing)),
        ),
        missing,
      ).toBe(401);
    for (const path of ["example.org:80", "127.0.0.1:80", "localhost:0", "localhost:70000", "localhost:80/x"])
      expect(await refused(path, both), path).toBe(400);
    const free = createServer();
    await new Promise<void>((done) => free.listen(0, "127.0.0.1", done));
    const { port } = free.address() as AddressInfo;
    await new Promise((done) => free.close(done));
    expect(await refused(`localhost:${port}`, both)).toBe(502);
  });
});
