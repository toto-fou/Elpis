// SPDX-License-Identifier: MIT
/** packages/security/test/relay-socket.test.ts — socket of a relay: open to every account of the sandbox, in place of whatever was there, noticed once replaced, bounded connections; connection to the first judged address that answers; a client and its destination joined until both have ended. */
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { connect, createServer } from "node:net";
import type { AddressInfo, NetConnectOpts, Server, Socket } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { carry, connectAddresses, relaySettings, sandboxRelay } from "../src/relay-socket";
import type { SandboxRelay } from "../src/relay-socket";

const initial = { ...relaySettings };
let folder = "";
let file = "";
let server: Server;
let relay: SandboxRelay;

beforeEach(() => {
  folder = mkdtempSync(path.join(tmpdir(), "relay-socket-"));
  file = path.join(folder, "r.sock");
  server = createServer();
  relay = sandboxRelay(server, file);
});
afterEach(async () => {
  Object.assign(relaySettings, initial);
  relay.close();
  server.close();
  rmSync(folder, { recursive: true, force: true });
});

describe("sandboxRelay", () => {
  it("open to every account of the sandbox, in place as long as the file is the socket listened to", async () => {
    expect(relay.listening()).toBe(false);
    await relay.open();
    expect(statSync(file).mode & 0o777).toBe(0o666);
    expect(relay.listening()).toBe(true);
    renameSync(file, `${file}.away`);
    expect(relay.listening()).toBe(false);
    writeFileSync(file, "");
    expect(relay.listening()).toBe(false);
    await relay.open();
    expect(relay.listening()).toBe(true);
  });

  it("takes the place of a link, what it leads to is untouched", async () => {
    const target = path.join(folder, "key-of-the-host");
    writeFileSync(target, "x", { mode: 0o600 });
    symlinkSync(target, file);
    await relay.open();
    expect([relay.listening(), statSync(target).mode & 0o777]).toEqual([true, 0o600]);
  });

  /** Connection to the socket, open. */
  const open = async (): Promise<Socket> => {
    const s = connect(file);
    s.on("error", () => undefined);
    await new Promise((ok) => s.once("connect", ok));
    return s;
  };
  const dropped = async (s: Socket): Promise<unknown> =>
    new Promise((ok) => (s.once("close", ok), s.resume()));

  it("listens in a folder whose path is longer than a unix socket takes, and leaves nothing there", async () => {
    const deep = path.join(folder, "d".repeat(150));
    mkdirSync(deep);
    const far = sandboxRelay(createServer(), path.join(deep, "r.sock"));
    for (let i = 0; i < 2; i++) await far.open();
    symlinkSync(deep, path.join(folder, "short"));
    file = path.join(folder, "short", "r.sock");
    (await open()).destroy();
    expect(far.listening()).toBe(true);
    far.close();
    expect(existsSync(file)).toBe(false);
  });

  it("holds a bounded number of connections, those from before its socket was put back included", async () => {
    relaySettings.maxConnections = 2;
    await relay.open();
    const held = [await open()];
    rmSync(file);
    await relay.open();
    held.push(await open());
    await dropped(await open());
    expect(held.map((s) => s.destroyed)).toEqual([false, false]);
    held[0]!.destroy();
    await expect
      .poll(async () => {
        const s = await open();
        await new Promise((ok) => setTimeout(ok, 20));
        const kept = !s.destroyed;
        s.destroy();
        return kept;
      })
      .toBe(true);
    for (const s of held) s.destroy();
  });

  it("takes a bounded number of connections in a minute, even when each one ends at once", async () => {
    relaySettings.maxPerMinute = 3;
    let taken = 0;
    server.on("connection", (s) => {
      if (!s.destroyed) taken += 1;
      s.destroy();
    });
    await relay.open();
    for (let i = 0; i < 6; i++) await dropped(await open());
    expect(taken).toBe(3);
  });
});

describe("connectAddresses", () => {
  it("a silent connection is probed every minute: the keep-alive of a program stops at the relay", async () => {
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", () => ok()));
    const s = await connectAddresses(["127.0.0.1"], (server.address() as AddressInfo).port);
    const port = (s.localPort ?? 0).toString(16).toUpperCase().padStart(4, "0");
    const line = readFileSync("/proc/net/tcp", "utf8")
      .split("\n")
      .find((l) => l.includes(`: 0100007F:${port} `));
    // Column `tr:tm->when`: 02 for the keep-alive timer, then the time left in hundredths of a second.
    const [, timer, left] =
      / ([0-9A-F]{2}):([0-9A-F]{8}) /u.exec(line?.split(/ [0-9A-F]{8}:[0-9A-F]{8}/u)[1] ?? "") ?? [];
    expect(timer).toBe("02");
    expect(Number.parseInt(left ?? "", 16)).toBeLessThanOrEqual(6000);
    s.destroy();
  });

  it("next address when one drags on or fails, the whole within a bounded time", async () => {
    server = createServer((s) => s.end());
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", () => ok()));
    const { port } = server.address() as AddressInfo;
    Object.assign(relaySettings, { nextAttemptMs: 100, connectMs: 1500 });
    // 192.0.2.1 (TEST-NET-1) never answers, ::1 refuses on this port: 127.0.0.1 is joined soon.
    const start = performance.now();
    const s = await connectAddresses(["192.0.2.1", "::1", "127.0.0.1"], port);
    expect(s.remoteAddress).toBe("127.0.0.1");
    expect(performance.now() - start).toBeLessThan(1000);
    s.destroy();
    relaySettings.connectMs = 300;
    await expect(connectAddresses(["192.0.2.1"], port)).rejects.toThrow();
  });
});

describe("carry", () => {
  /** Two ends of a connection to `on`, both half-open. */
  async function ends(on: Server, to: NetConnectOpts): Promise<[Socket, Socket]> {
    const near = connect({ ...to, allowHalfOpen: true });
    const [[far]] = await Promise.all([once(on, "connection") as Promise<[Socket]>, once(near, "connect")]);
    for (const s of [near, far]) s.on("error", () => undefined);
    return [near, far];
  }
  let outside: Server;
  let program: Socket, client: Socket, upstream: Socket, destination: Socket;
  /** Both ends of the relay closed, cut or not. */
  const over = (): Promise<unknown> =>
    Promise.all([client, upstream].map((s) => new Promise((ok) => s.once("close", ok))));

  beforeEach(async () => {
    server = createServer({ allowHalfOpen: true });
    relay = sandboxRelay(server, file);
    await relay.open();
    outside = createServer({ allowHalfOpen: true });
    await new Promise<void>((ok) => outside.listen(0, "127.0.0.1", () => ok()));
    const { port } = outside.address() as AddressInfo;
    [program, client] = await ends(server, { path: file });
    [upstream, destination] = await ends(outside, { port, host: "127.0.0.1" });
  });
  afterEach(() => {
    for (const s of [program, client, upstream, destination]) s.destroy();
    outside.close();
  });

  it("an upload refused before its end: its reply is read before the write that fails, and nothing stays open", async () => {
    carry(client, upstream, "test");
    let reply = "";
    program.on("data", (d) => (reply += String(d)));
    program.write("begun");
    await once(destination, "data");
    // In one turn: what follows of the upload, then the reply and the reset.
    program.write("more");
    destination.write("refused");
    destination.resetAndDestroy();
    await over();
    await expect.poll(() => reply).toBe("refused");
  });

  it("a program that has sent everything and reads slowly is given its reply to the end", async () => {
    relaySettings.abandonedMs = 20;
    carry(client, upstream, "test");
    const size = 16 << 20;
    let read = 0;
    program.pause().on("data", (d) => (read += d.length));
    program.pause().end();
    destination.end(Buffer.alloc(size));
    await expect.poll(() => client.writableNeedDrain).toBe(true);
    await new Promise((ok) => setTimeout(ok, 100));
    program.resume();
    await once(program, "end");
    expect(read).toBe(size);
  });

  it("a program that had sent everything before being joined is let go once its destination is silent", async () => {
    relaySettings.abandonedMs = 20;
    program.end();
    await once(client.resume(), "end");
    carry(client, upstream, "test");
    await over();
  });
});
