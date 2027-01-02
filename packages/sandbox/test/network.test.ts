// SPDX-License-Identifier: MIT
/** packages/sandbox/test/network.test.ts — network of the containers of a host: profile read from the core and how long it holds, relay opened and route set for as long as the forwarder runs, changes applied without the container, journal of the destinations. */
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { connect, createServer } from "node:net";
import type { AddressInfo, Socket } from "node:net";
import { networkInterfaces } from "node:os";
import path from "node:path";

import { bestEffort, brancherJournal, journalStderr } from "@elpis/common";
import { overrideConfig } from "@elpis/config";
import {
  avecIdentite,
  configureAudit,
  creerIdentite,
  current,
  forgetAll,
  forgetAuditConfiguration,
  remember,
} from "@elpis/security";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { connectNetwork } from "../src/egress";
import type { ProfileSource } from "../src/egress";
import { proxySettings } from "../src/egress-proxy";
import {
  closeNetwork,
  liveProfile,
  networkInPlace,
  networkSettings,
  reviewNetwork,
  setProfileSource,
  sweepNetwork,
} from "../src/index";
import { dossierTemporaire } from "./aides";
import { egressProgram, proxyWithoutContainer } from "./egress-program";

const UID = 7;
/** An address of this machine that is not loopback: a sandbox reaches it under an open profile without protection. */
const OWN = Object.values(networkInterfaces())
  .flat()
  .find((i) => i?.family === "IPv4" && !i.internal)?.address;
const PROFILES = [
  { id: "open", name: "Open", mode: "bridge", block_metadata: false, block_lan: false, block_host: false },
  { id: "list", name: "List", mode: "allowlist_ip", domains: ["a.example"] },
];

let tmp = "";
let clean: () => void = () => undefined;
let restore: () => void = () => undefined;
let socket = "";
let given: string | null | undefined = "open";
let asked = 0;
let setUps = 0;
/** Forwarder of the container, and times the host tried to put it back on the network. */
let forwarder: Socket | undefined;
let again = 0;
/** What Docker says of the container: it runs, it is stopped, or nothing. */
let running: boolean | undefined = true;
const { ...DURATIONS } = networkSettings;

const source: ProfileSource = async () => {
  asked += 1;
  return given;
};
/** Route set, then a forwarder that holds its connection to the relay. */
async function serve(): Promise<void> {
  setUps += 1;
  const s = (forwarder = connect(socket, () => s.write("S\n")));
  expect(String((await once(s, "data"))[0])).toBe("+");
}
const join = (setUp = serve): Promise<void> =>
  connectNetwork(UID, socket, "image", setUp, async () => {
    again += 1;
    if (running === undefined) throw new Error("docker call timeout");
    if (running) await bestEffort("[test] network of the container", () => join(setUp));
    return running;
  });
/** Container stopped or started again, forwarder killed: the relay sees its connection end. */
async function lose(): Promise<void> {
  forwarder?.destroy();
  await expect.poll(() => networkInPlace(UID)).toBe(false);
}
const configure = (profiles: unknown): void =>
  writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ executors: { network_profiles: profiles } }));
const mode = async (userId = UID): Promise<string> => (await liveProfile(userId)).mode;
const settle = (ms: number): Promise<void> => new Promise((ok) => setTimeout(ok, ms));

/** Reply of the relay to a request. */
const ask = (line: string): Promise<string> =>
  new Promise((ok, ko) => {
    const s = connect(socket, () => s.write(line));
    s.on("data", (d) => ok(d.toString()));
    s.on("close", () => ok(""));
    s.on("error", ko);
  });

let forget: () => void = () => undefined;
beforeAll(async () => {
  forget = await proxyWithoutContainer();
});
afterAll(() => forget());
beforeEach(() => {
  [tmp, clean] = dossierTemporaire("network-");
  socket = path.join(tmp, String(UID), "egress.sock");
  mkdirSync(path.dirname(socket));
  configure(PROFILES);
  restore = overrideConfig({ CONFIG_JSON_PATH: path.join(tmp, "config.json") });
  given = "open";
  asked = 0;
  setUps = 0;
  again = 0;
  running = true;
  setProfileSource(source);
});
afterEach(() => {
  closeNetwork();
  setProfileSource(async () => null);
  Object.assign(networkSettings, DURATIONS);
  forgetAll();
  forgetAuditConfiguration();
  brancherJournal(null);
  restore();
  clean();
});

describe("profile of an account", () => {
  it("read from the core, once per period whatever the calls", async () => {
    expect(await Promise.all([mode(), mode(), mode()])).toEqual(["bridge", "bridge", "bridge"]);
    given = "list";
    expect([await mode(), asked]).toEqual(["bridge", 1]);
    networkSettings.liveMs = 0;
    expect([await mode(), asked]).toEqual(["allowlist_ip", 2]);
  });

  it("no network: account refused, unknown profile, call without an account (the core is not asked)", async () => {
    given = null;
    expect(await mode()).toBe("none");
    setProfileSource(async () => "gone");
    expect(await mode()).toBe("none");
    setProfileSource(source);
    asked = 0;
    expect([await mode(0), await mode(-1), asked]).toEqual(["none", "none", 0]);
  });

  it("core silent or failing: the last answer holds for a time, then no network", async () => {
    const warned: string[] = [];
    brancherJournal((d) => ({ ...journalStderr(d), warn: (...a: unknown[]) => warned.push(a.join(" ")) }));
    networkSettings.liveMs = 0;
    expect(await mode()).toBe("bridge");
    given = undefined;
    expect([await mode(), await mode()]).toEqual(["bridge", "bridge"]);
    closeNetwork(); // nothing left of its last answer
    expect(await mode()).toBe("none");
    given = "open";
    expect(await mode()).toBe("bridge");
    given = undefined;
    networkSettings.silentMs = 20;
    await settle(30);
    expect(await mode()).toBe("none");
    setProfileSource(() => Promise.reject(new Error("core unreachable")));
    expect(await mode()).toBe("none");
    expect(warned.join("\n")).toContain("core unreachable");
  });

  it("changed, then the core falls silent: the new one holds, although nothing had asked for it yet", async () => {
    await join();
    given = "list";
    await reviewNetwork(UID);
    given = undefined;
    networkSettings.liveMs = 0;
    expect(await mode()).toBe("allowlist_ip");
  });

  it("without a core: no network, whatever profile the call announces", async () => {
    setProfileSource(async () => null);
    const announced = creerIdentite({ user_id: UID, username: "alice", network_profile_id: "open" });
    expect(await avecIdentite(announced, () => mode())).toBe("none");
  });
});

describe("container put on the network", () => {
  it("relay listening, then the route, once for as long as the forwarder runs", async () => {
    await Promise.all([join(), join()]);
    expect([setUps, await networkInPlace(UID)]).toEqual([1, true]);
    await lose();
    await join();
    expect([setUps, await networkInPlace(UID)]).toEqual([2, true]);
    expect(await ask("C 127.0.0.1 1\n")).toBe("");
  });

  it("route not set: refused, tried again less and less often, and at each use", async () => {
    await expect(join(() => Promise.reject(new Error("no route")))).rejects.toThrow("no route");
    expect(await networkInPlace(UID)).toBe(false);
    for (let pass = 1; pass <= 9; pass++) await sweepNetwork();
    expect(again).toBe(4); // passes 1, 2, 4 and 8
    await join();
    expect([setUps, await networkInPlace(UID)]).toEqual([1, true]);
    await sweepNetwork();
    await lose();
    await sweepNetwork();
    expect([again, setUps, await networkInPlace(UID)]).toEqual([5, 2, true]);
  });

  it("without network: neither relay nor route, nothing more to do", async () => {
    given = null;
    await join();
    expect([setUps, existsSync(socket), await networkInPlace(UID)]).toEqual([0, false, true]);
  });

  it("the relay does not carry the identity of the call that opened it", async () => {
    const seen: unknown[] = [];
    networkSettings.liveMs = 0;
    const alice = creerIdentite({ user_id: UID, username: "alice" });
    await avecIdentite(alice, () => join());
    setProfileSource(async () => {
      seen.push(current());
      return "list";
    });
    await ask("C 10.0.0.1 80\n");
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((x) => x === null)).toBe(true);
  });
});

describe("profile changed while the container runs", () => {
  it("announced: read again at once, container untouched", async () => {
    await join();
    for (const [id, now] of [
      [null, "none"],
      ["open", "bridge"],
    ] as const) {
      given = id;
      await reviewNetwork(UID);
      await join();
      expect([await mode(), setUps]).toEqual([now, 1]);
    }
  });

  it("core silent when the sandbox was used: its programs get their network once it answers", async () => {
    given = undefined;
    await join();
    given = "open";
    networkSettings.liveMs = 0;
    await sweepNetwork();
    expect([again, setUps]).toEqual([1, 1]);
  });

  it.skipIf(OWN === undefined)(
    "not announced (config.json, account deleted): the sweep cuts what is open, and asks nothing for an account without a connection",
    async () => {
      networkSettings.liveMs = 0;
      await join();
      asked = 0;
      await sweepNetwork();
      expect(asked).toBe(0);
      const server = createServer((s) => s.on("error", () => undefined)).listen(0, OWN);
      await once(server, "listening");
      const request = `C ${OWN} ${(server.address() as AddressInfo).port}\n`;
      const client = connect(socket, () => client.write(request));
      expect(String(await once(client, "data"))).toBe("+");
      await sweepNetwork();
      expect(client.destroyed).toBe(false);
      const cut = once(client, "close");
      writeFileSync(path.join(tmp, "config.json"), "{}");
      await sweepNetwork();
      await cut;
      expect(await ask(request)).toBe("");
      server.close();
    },
  );

  it("programs already running: back on the network without another use of the sandbox", async () => {
    configure([{ ...PROFILES[0], mode: "none" }]);
    await join();
    asked = 0;
    await sweepNetwork();
    expect([again, asked]).toEqual([0, 0]);
    configure(PROFILES);
    await sweepNetwork();
    expect([again, setUps, await networkInPlace(UID)]).toEqual([1, 1, true]);
    await lose();
    await sweepNetwork();
    expect([again, setUps, await networkInPlace(UID)]).toEqual([2, 2, true]);
    rmSync(socket);
    await sweepNetwork();
    expect([again, setUps, await networkInPlace(UID)]).toEqual([3, 2, true]);
  });

  it("container stopped: looked at once, until the next use", async () => {
    await join();
    running = false;
    await lose();
    for (let i = 0; i < 3; i++) await sweepNetwork();
    expect(again).toBe(1);
    await join();
    expect([setUps, await networkInPlace(UID)]).toEqual([2, true]);
  });

  it("socket of an account that cannot be looked at: the others are put back all the same", async () => {
    const folder = path.join(tmp, String(UID + 1));
    mkdirSync(folder);
    const nothing = async (): Promise<void> => undefined;
    await connectNetwork(UID + 1, path.join(folder, "egress.sock"), "image", nothing, async () => true);
    await join();
    rmSync(folder, { recursive: true });
    symlinkSync(String(UID + 1), folder);
    await lose();
    await sweepNetwork();
    expect([again, setUps, await networkInPlace(UID)]).toEqual([1, 2, true]);
  });

  it("Docker silent: the container is looked at again", async () => {
    await join();
    running = undefined;
    await lose();
    await sweepNetwork();
    running = true;
    await sweepNetwork();
    expect([again, setUps, await networkInPlace(UID)]).toEqual([2, 2, true]);
  });

  it("proxy ended: nothing listens any more, the next use starts another one", async () => {
    await join();
    const ended = once(forwarder!, "close");
    execFileSync("pkill", ["-KILL", "-f", proxySettings.command("", "")[1][0] ?? ""]);
    await ended;
    await expect.poll(() => networkInPlace(UID)).toBe(false);
    await join();
    expect([setUps, await networkInPlace(UID)]).toEqual([2, true]);
    expect(await ask("C 127.0.0.1 1\n")).toBe("");
  });

  it("proxy that cannot start, or that says what it should not: no network, and the reason is given", async () => {
    const usual = proxySettings.command;
    const says = (script: string): void => {
      proxySettings.command = () => [process.execPath, ["-e", script]];
    };
    says('console.error("no such image"); process.exit(125)');
    await expect(join()).rejects.toThrow("proxy: no such image");
    for (const line of ["{}", "nonsense", '{"ask":1,"userId":7,"host":"a b","port":1}', "x".repeat(70_000)]) {
      says(`console.log(${JSON.stringify(line)}); setInterval(() => 0, 1000)`);
      await expect(join()).rejects.toThrow(/proxy: (?:unreadable|line too long)/u);
      expect(await networkInPlace(UID)).toBe(false);
    }
    const { orderMs } = proxySettings;
    proxySettings.orderMs = 200;
    says("setInterval(() => 0, 1000)");
    await expect(join()).rejects.toThrow("proxy: no answer");
    proxySettings.orderMs = orderMs;
    proxySettings.command = usual;
    await join();
    expect(await networkInPlace(UID)).toBe(true);
  });

  it("no descriptor left to start the proxy: refused, the tool host goes on", async () => {
    const [folder, remove] = dossierTemporaire("egress-full-");
    const program = await egressProgram(
      folder,
      `import { closeSync, openSync } from "node:fs";
       import { proxiedRelay, proxySettings } from "./egress-proxy";
       proxySettings.command = () => ["true", []];
       const relay = proxiedRelay(7, "/nowhere/7/egress.sock", async () => ({ ok: false, rule: "none" }));
       const held = [];
       try { for (;;) held.push(openSync("/dev/null", "r")); } catch {}
       const said = await relay.open("image").then(() => "open", (e) => e.message);
       held.forEach((fd) => closeSync(fd));
       setTimeout(() => console.log(said), 50);`,
    );
    const args = ["-c", 'ulimit -n 128; exec "$0" "$1" 2>/dev/null', process.execPath, program];
    expect(execFileSync("sh", args, { encoding: "utf8" })).toBe("proxy: no descriptor left\n");
    remove();
  });

  it("reviews asked for together are one after the one under way, whatever their number", async () => {
    await join();
    await ask("C 127.0.0.1 1\n");
    const before = asked;
    networkSettings.liveMs = 0;
    await Promise.all(Array.from({ length: 50 }, () => reviewNetwork(UID)));
    expect(asked - before).toBeLessThan(200);
    expect(await networkInPlace(UID)).toBe(true);
  });

  it("a proxy that asks without end is ended, the tool host keeps its memory", async () => {
    const usual = proxySettings.command;
    for (const reads of ["process.stdin.resume();", ""]) {
      const question = `{"ask":1,"userId":${UID},"host":"10.0.0.1","port":1}\n`.repeat(5000);
      const opens = `process.stdin.once("data", (d) => { console.log(JSON.stringify({ done: JSON.parse(d).n })); setInterval(() => process.stdout.write(q), 1); });`;
      proxySettings.command = () => [
        process.execPath,
        [
          "-e",
          `require("fs").writeFileSync(${JSON.stringify(socket)}, ""); const q = ${JSON.stringify(question)}; ${opens} ${reads}`,
        ],
      ];
      await Promise.allSettled([join()]);
      await expect.poll(() => networkInPlace(UID), { timeout: 10_000 }).toBe(false);
      closeNetwork();
    }
    proxySettings.command = usual;
  });

  it("host stopped: every relay closed", async () => {
    await join();
    const gone = once(forwarder!, "close");
    closeNetwork();
    await gone;
    await expect(ask("C 127.0.0.1 1\n")).rejects.toThrow("ECONNREFUSED");
    expect(await networkInPlace(UID)).toBe(true);
  });
});

describe("journal of the destinations", () => {
  it("each destination written once per window with its account and its verdict, repetitions counted", async () => {
    const dir = path.join(tmp, "audit");
    configureAudit({ service: "main", auditDir: dir, hmacKeyPath: "/nonexistent" });
    remember(creerIdentite({ user_id: UID, username: "alice" }));
    given = "list";
    await join();
    for (let i = 0; i < 3; i++) expect(await ask("C 10.0.0.1 22\n")).toBe("");
    expect(await ask("R secret.example\n")).toBe("-");
    const lines = readdirSync(dir)
      .flatMap((f) => readFileSync(path.join(dir, f), "utf-8").split("\n"))
      .filter((l) => l.includes("sandbox.egress"))
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({
      action: "sandbox.egress.denied",
      user_id: UID,
      username: "alice",
      details: {
        host: "10.0.0.1",
        port: 22,
        reason: "10.0.0.1 is not in the sandbox's allowed destinations",
      },
    });
    expect(lines[1]).toMatchObject({ details: { host: "secret.example" } });
  });
});
