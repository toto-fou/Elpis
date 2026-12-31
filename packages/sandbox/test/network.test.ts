// SPDX-License-Identifier: MIT
/** packages/sandbox/test/network.test.ts — network of the containers of a host: profile read from the core and how long it holds, relay opened and route set for as long as the forwarder runs, changes applied without the container, journal of the destinations. */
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
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { connectNetwork } from "../src/egress";
import type { ProfileSource } from "../src/egress";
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
  connectNetwork(UID, socket, setUp, async () => {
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

beforeEach(() => {
  [tmp, clean] = dossierTemporaire("network-");
  socket = path.join(tmp, "egress.sock");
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
    const folder = path.join(tmp, "loop");
    mkdirSync(folder);
    const nothing = async (): Promise<void> => undefined;
    await connectNetwork(UID + 1, path.join(folder, "egress.sock"), nothing, async () => true);
    await join();
    rmSync(folder, { recursive: true });
    symlinkSync("loop", folder);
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

  it("host stopped: every relay closed", async () => {
    await join();
    closeNetwork();
    expect(existsSync(socket)).toBe(false);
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
