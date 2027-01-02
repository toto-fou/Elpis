// SPDX-License-Identifier: MIT
/** packages/sandbox/test/egress-relay.test.ts — relay of a sandbox's shell on a real unix socket: requests and replies, what is written to the journal, connections cut once the profile withdraws them or once nobody can judge them again, forwarder of the container. */
import { existsSync, rmSync } from "node:fs";
import { connect, createServer } from "node:net";
import type { AddressInfo, Server, Socket } from "node:net";
import { networkInterfaces } from "node:os";
import path from "node:path";

import { bareIp, brancherJournal, journalStderr } from "@elpis/common";
import type { AdresseIp } from "@elpis/common";
import { relaySettings } from "@elpis/security";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { egressRelay } from "../src/egress-relay";
import type { EgressRelay } from "../src/egress-relay";
import { egressAsk, egressJudge } from "../src/egress-rule";
import type { ProfilReseau } from "../src/profils";
import { dossierTemporaire, networkProfile } from "./index";

/** Address of this machine that is not its loopback, which no profile joins. */
const HERE =
  Object.values(networkInterfaces())
    .flatMap((l) => l ?? [])
    .find((a) => a.family === "IPv4" && !a.internal)?.address ?? "";
const OPEN = networkProfile();
const NONE = networkProfile({ mode: "none" });

let echo: Server;
let port = 0;
let tmp = "";
let clean: () => void = () => undefined;
let file = "";
let relay: EgressRelay;
let profile: ProfilReseau | Error = OPEN;
let resolutions = 0;
const reported: string[] = [];
const asked: string[] = [];
/** The forwarder is there, as the tool host hears it. */
let served = false;
let approve: () => Promise<boolean> = async () => true;
const opened = new Set<Socket>();

beforeAll(async () => {
  // Echo that says goodbye once the other side has nothing more to send.
  echo = createServer({ allowHalfOpen: true }, (s) => {
    s.on("error", () => undefined);
    s.on("data", (d) => s.write(d));
    s.on("end", () => s.end("bye"));
  });
  await new Promise<void>((ok) => echo.listen(0, "0.0.0.0", () => ok()));
  port = (echo.address() as AddressInfo).port;
});
afterAll(() => new Promise<void>((ok) => echo.close(() => ok())));

beforeEach(async () => {
  [tmp, clean] = dossierTemporaire("egress-relay-");
  file = path.join(tmp, "egress.sock");
  profile = OPEN;
  resolutions = 0;
  reported.length = 0;
  asked.length = 0;
  approve = async () => true;
  const machine = { addresses: [bareIp("192.0.2.1") as AdresseIp], containerNetworks: [], networks: [] };
  const now = async (): Promise<ProfilReseau> => {
    if (profile instanceof Error) throw profile;
    return profile;
  };
  const judge = egressJudge(now, {
    machine: async () => machine,
    resolve: async (name) => {
      resolutions += 1;
      if (name === "here.test") return [HERE];
      if (name === "slow.test") return ["198.51.100.1", HERE]; // the first one never answers
      if (name === "silent.test") throw new Error("timeout");
      return [];
    },
  });
  relay = egressRelay(
    file,
    egressAsk(
      judge,
      (host, p, v) => void reported.push(`${host} ${p} ${v.ok ? "joined" : v.reason}`),
      (host, p, local) => {
        asked.push(`${host} ${p} ${local ? "local" : "internet"}`);
        return approve();
      },
    ),
    (on) => (served = on),
  );
  await relay.open();
});
afterEach(() => {
  relay.close();
  for (const s of opened) s.destroy();
  opened.clear();
  clean();
});

/** Connection to the relay that has sent `line`; `read(n)`: n bytes, or all of them until the end without `n`. */
function ask(line: string): { socket: Socket; read: (n?: number) => Promise<string>; closed: Promise<void> } {
  const socket = connect({ path: file, allowHalfOpen: true });
  opened.add(socket);
  let got = "";
  let ended = false;
  let wake: () => void = () => undefined;
  socket.on("error", () => undefined);
  socket.on("data", (d: Buffer) => {
    got += d.toString("latin1");
    wake();
  });
  const stop = (): void => {
    ended = true;
    wake();
  };
  socket.on("end", stop);
  const closed = new Promise<void>((ok) =>
    socket.on("close", () => {
      stop();
      ok();
    }),
  );
  socket.write(line);
  const read = async (n = Number.POSITIVE_INFINITY): Promise<string> => {
    while (got.length < n && !ended) await new Promise<void>((ok) => (wake = ok));
    const part = got.slice(0, n);
    got = got.slice(part.length);
    return part;
  };
  return { socket, read, closed };
}

/** Connection cut both ways by the relay: nothing more to read, and what is sent is refused. */
async function cut(c: ReturnType<typeof ask>): Promise<void> {
  expect(await c.read()).toBe("");
  c.socket.write("x");
  await c.closed;
}

describe("requests", () => {
  it("connection to a name or an address: `+`, then the raw stream; each way ends on its own", async () => {
    for (const host of ["here.test", HERE]) {
      const c = ask(`C ${host} ${port}\n`);
      expect(await c.read(1)).toBe("+");
      c.socket.write("ping");
      expect(await c.read(4)).toBe("ping");
      c.socket.end();
      expect(await c.read()).toBe("bye");
    }
    expect(reported).toEqual([`here.test ${port} joined`, `${HERE} ${port} joined`]);
  });

  it("refused destination, unknown name, port that does not answer: the end, without a reply", async () => {
    expect(await ask("C 127.0.0.1 80\n").read()).toBe("");
    expect(await ask("C nowhere.test 80\n").read()).toBe("");
    expect(await ask(`C ${HERE} 1\n`).read()).toBe("");
    expect(reported).toEqual([
      "127.0.0.1 80 address reserved to the host or its local network (127.0.0.1)",
      "nowhere.test 80 name not found (nowhere.test)",
      `${HERE} 1 joined`,
    ]);
  });

  it("a destination the rules allow is joined only once approved; refused, the end without a reply", async () => {
    let answer: (v: boolean) => void = () => undefined;
    approve = () => new Promise((ok) => (answer = ok));
    const c = ask(`C here.test ${port}\n`);
    await vi.waitFor(() => expect(asked).toEqual([`here.test ${port} local`]));
    expect(reported).toEqual([]);
    answer(true);
    expect(await c.read(1)).toBe("+");
    approve = async () => false;
    expect(await ask(`C here.test ${port}\n`).read()).toBe("");
    approve = () => Promise.reject(new Error("core silent"));
    expect(await ask(`C here.test ${port}\n`).read()).toBe("");
    // What the rules refuse is never asked.
    expect(await ask("C 127.0.0.1 80\n").read()).toBe("");
    expect(asked).toHaveLength(3);
  });

  it("connections nobody answers for take half the places at most: the others still go out", async () => {
    const { maxConnections } = relaySettings;
    try {
      relaySettings.maxConnections = 8;
      approve = () => new Promise(() => undefined);
      const held = Array.from({ length: 4 }, () => ask(`C here.test ${port}\n`));
      await vi.waitFor(() => expect(asked).toHaveLength(4));
      expect(await ask(`C here.test ${port}\n`).read()).toBe("");
      expect(await ask("R here.test\n").read()).toBe("+");
      expect([asked.length, held.every((c) => !c.socket.destroyed)]).toEqual([4, true]);
    } finally {
      relaySettings.maxConnections = maxConnections;
    }
  });

  it("a refused client that goes on sending and never leaves is closed all the same", async () => {
    for (const line of ["C 127.0.0.1 80\n", "R here.test\n"]) {
      const c = ask(line);
      const more = setInterval(() => c.socket.write("x".repeat(1000)), 1);
      await c.closed;
      clearInterval(more);
    }
  });

  it("name looked up: known `+`, unknown `-`, no reply when the DNS server is silent; a name found is not written to the journal", async () => {
    expect(await ask("R here.test\n").read()).toBe("+");
    expect(await ask("R nowhere.test\n").read()).toBe("-");
    expect(await ask("R silent.test\n").read()).toBe("");
    expect(reported).toEqual([
      "nowhere.test null name not found (nowhere.test)",
      "silent.test null name not resolved, the DNS server does not answer (silent.test)",
    ]);
  });

  it("an address given to a name inside the sandbox leads nowhere outside", async () => {
    expect(await ask("C 198.18.1.7 443\n").read()).toBe("");
    expect(reported).toEqual(["198.18.1.7 443 address without a name (198.18.1.7)"]);
  });

  it.each([
    "GET / HTTP/1.1\r\n\r\n",
    "C here.test\n",
    "C here.test 0\n",
    "C here.test 65536\n",
    "C here.test 0443\n",
    "C here.test 443",
    "C a b 443\n",
    "C HERE.test 443\n",
    "R here.test\nR here.test\n",
    "R \n",
    "\n",
  ])("anything else (%j): closed without a reply, nothing judged", async (line) => {
    expect(await ask(line).read()).toBe("");
    expect([reported, resolutions]).toEqual([[], 0]);
  });
});

describe("program that sends nothing more", () => {
  const { abandonedMs } = relaySettings;
  afterEach(() => void (relaySettings.abandonedMs = abandonedMs));

  it("leaves its place to another once the destination is silent; a slow reply is given to its end", async () => {
    relaySettings.abandonedMs = 100;
    const server = createServer({ allowHalfOpen: true }, (s) => {
      opened.add(s.on("error", () => undefined));
      s.once("data", (d) => {
        if (String(d) === "slow") for (let i = 1; i <= 5; i++) setTimeout(() => s.write("."), 50 * i);
        if (String(d) === "slow") setTimeout(() => s.end(), 300);
      });
    });
    await new Promise<void>((ok) => server.listen(0, "0.0.0.0", () => ok()));
    const [slow, silent] = ["slow", "silent"].map((said) => {
      const c = ask(`C ${HERE} ${(server.address() as AddressInfo).port}\n`);
      return { ...c, reply: c.read(1).then(() => (c.socket.end(said), c.read())) };
    });
    expect([await silent?.reply, await slow?.reply]).toEqual(["", "....."]);
    await Promise.all([silent?.closed, slow?.closed]);
    server.close();
  });
});

describe("profile withdrawn", () => {
  it("open connections are cut once their destination is refused, without another lookup; the others go on", async () => {
    const byName = ask(`C here.test ${port}\n`);
    const byAddress = ask(`C ${HERE} ${port}\n`);
    expect([await byName.read(1), await byAddress.read(1)]).toEqual(["+", "+"]);
    const before = resolutions;
    await relay.review();
    byName.socket.write("a");
    expect(await byName.read(1)).toBe("a");
    profile = networkProfile({ mode: "allowlist_ip", domains: ["here.test"] });
    await relay.review();
    await cut(byAddress);
    byName.socket.write("b");
    expect(await byName.read(1)).toBe("b");
    profile = NONE;
    await relay.review();
    await cut(byName);
    expect(resolutions).toBe(before);
    expect(reported.at(-1)).toContain("the sandbox network is none");
  });

  it("a connection still being opened is cut as well", async () => {
    const c = ask(`C slow.test ${port}\n`);
    await expect.poll(() => reported).toEqual([`slow.test ${port} joined`]);
    profile = NONE;
    await relay.review();
    expect(await c.read()).toBe("");
    expect(reported.at(-1)).toContain("the sandbox network is none");
  });

  it("cut as well when nothing can say whether it still allows them", async () => {
    const c = ask(`C ${HERE} ${port}\n`);
    expect(await c.read(1)).toBe("+");
    profile = new Error("settings unreadable");
    await relay.review();
    await cut(c);
    expect(await ask(`C ${HERE} ${port}\n`).read()).toBe("");
  });

  it("read at each request", async () => {
    profile = NONE;
    expect(await ask(`C here.test ${port}\n`).read()).toBe("");
    profile = OPEN;
    expect(await ask(`C here.test ${port}\n`).read(1)).toBe("+");
  });
});

describe("forwarder of the container", () => {
  it("runs for as long as it holds its connection, and is let go when the relay closes", async () => {
    expect(served).toBe(false);
    const first = ask("S\n");
    expect([await first.read(1), served]).toEqual(["+", true]);
    const second = ask("S\n");
    expect(await second.read(1)).toBe("+");
    first.socket.end();
    await first.closed;
    expect(served).toBe(true);
    await relay.review();
    relay.close();
    await cut(second);
    await expect.poll(() => served).toBe(false);
    expect(reported).toEqual([]);
  });
});

describe("forwarder in trouble", () => {
  afterEach(() => brancherJournal(null));

  it("gone: the connections it served are cut, their places given back", async () => {
    const [forwarder, c] = [ask("S\n"), ask(`C ${HERE} ${port}\n`)];
    expect([await forwarder.read(1), await c.read(1)]).toEqual(["+", "+"]);
    forwarder.socket.destroy();
    await cut(c);
  });

  it("one that never stops talking is let go", async () => {
    brancherJournal((d) => ({ ...journalStderr(d), warn: () => undefined }));
    const forwarder = ask("S\n");
    expect(await forwarder.read(1)).toBe("+");
    forwarder.socket.write("x".repeat(100_000));
    await expect.poll(() => served).toBe(false);
  });

  it("what it says goes into the log of the host, cut short", async () => {
    const warned: string[] = [];
    brancherJournal((d) => ({ ...journalStderr(d), warn: (...a: unknown[]) => warned.push(a.join(" ")) }));
    const forwarder = ask("S\n");
    expect(await forwarder.read(1)).toBe("+");
    forwarder.socket.write(`OSError(24, 'Too many open files')${"x".repeat(5000)}`);
    await expect.poll(() => warned.join("\n")).toContain("Too many open files");
    expect(warned.join("\n").length).toBeLessThan(500);
    expect(served).toBe(true);
  });
});

describe("socket", () => {
  it("open to the accounts of the sandbox, gone once closed, with its connections", async () => {
    expect(relay.listening()).toBe(true);
    const c = ask(`C ${HERE} ${port}\n`);
    expect(await c.read(1)).toBe("+");
    relay.close();
    await cut(c);
    expect(relay.listening()).toBe(false);
    expect(existsSync(file)).toBe(false);
  });

  it("put back in its place: listened to again, the open connections go on", async () => {
    const c = ask(`C ${HERE} ${port}\n`);
    expect(await c.read(1)).toBe("+");
    rmSync(file);
    expect(relay.listening()).toBe(false);
    await relay.open();
    expect(relay.listening()).toBe(true);
    expect(await ask(`C ${HERE} ${port}\n`).read(1)).toBe("+");
    c.socket.write("still");
    expect(await c.read(5)).toBe("still");
  });
});
