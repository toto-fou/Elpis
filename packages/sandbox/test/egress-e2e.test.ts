// SPDX-License-Identifier: MIT
/** packages/sandbox/test/egress-e2e.test.ts — network of a real sandbox (throwaway container, image elpis/sandbox): names and connections go through the host under the live profile, root of the container cannot do without it. Opt-in: ELPIS_TEST_SANDBOX_NETWORK=1 (Docker, image loaded). */
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { createServer as createRaw } from "node:net";
import type { AddressInfo } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { overrideConfig } from "@elpis/config";
import type { relaySettings } from "@elpis/security";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { dnsSettings } from "../src/dns-query";
import { nameSettings } from "../src/egress-names";
import {
  closeNetwork,
  DEFAULT_IMAGE,
  getUserSandbox,
  networkInPlace,
  networkSettings,
  racineTravail,
  resetUserSandboxCache,
  reviewNetwork,
  setProfileSource,
  sweepNetwork,
} from "../src/index";
import type { UserSandbox } from "../src/index";
import { dnsServer } from "./dns-server";
import { egressProgram } from "./egress-program";
import { proxyArgs, proxySettings } from "../src/egress-proxy";

const ACCOUNT = "e2enet";
const CONTAINER = `elpis-sb-${ACCOUNT}`;
const UID = 990_001;
const run = promisify(execFile);

const ENABLED = process.env["ELPIS_TEST_SANDBOX_NETWORK"] === "1";
const LAN =
  Object.values(networkInterfaces())
    .flatMap((l) => l ?? [])
    .find((a) => a.family === "IPv4" && !a.internal)?.address ?? "";

let tmp = "";
let restore: () => void = () => undefined;
let site: Server;
let dns: Awaited<ReturnType<typeof dnsServer>>;
let sb: UserSandbox;
let port = 0;
let profile: string | null | undefined = "open";
/** Names the DNS server of the host was asked for. */
const asked: string[] = [];
const names: Record<string, string> = {};

/** Program of the proxy, and the bounds its relays take when it starts. */
let program = "";
let bounds: Partial<typeof relaySettings> = {};
/** Name of the proxy of this test: another instance may have its own on this host. */
let ours = "";
const proxies = async (): Promise<string[]> =>
  (
    await run("docker", ["ps", "-q", "--filter", "label=elpis.role=egress", "--filter", `name=^${ours}$`])
  ).stdout
    .split("\n")
    .filter(Boolean);

/** Command in the container as the agent's account: exit code and output, the error stream included. */
async function sh(script: string, user = "10001:10001"): Promise<{ code: number; out: string }> {
  try {
    const r = await run("docker", ["exec", "-u", user, CONTAINER, "sh", "-c", script], { timeout: 60_000 });
    return { code: 0, out: r.stdout + r.stderr };
  } catch (e) {
    const x = e as { code?: number; stdout?: string; stderr?: string };
    return { code: x.code ?? -1, out: `${x.stdout ?? ""}${x.stderr ?? ""}` };
  }
}
const curl = (url: string, more = ""): ReturnType<typeof sh> => sh(`curl -sS -m 8 ${more} '${url}'`);

/** Profile of the account changed, as the core announces it. */
async function use(id: string | null | undefined): Promise<void> {
  profile = id;
  await reviewNetwork(UID);
  await sb.resumeNetwork();
}

/** Profiles of config.json; `later` is the mode of the one that opens while a program runs. */
function configure(later: string): void {
  const list = { mode: "allowlist_ip", ips: [], ports: [], dns: [] };
  const unprotected = { block_metadata: false, block_lan: false, block_host: false };
  const network_profiles = [
    { ...unprotected, id: "open", name: "Open", mode: "bridge" },
    { id: "guarded", name: "Guarded", mode: "bridge", block_lan: false },
    { ...list, id: "list", name: "List", ips: [LAN], domains: ["site.test", "meta.test", "loop.test"] },
    { ...list, id: "ports", name: "Ports", ips: [LAN], ports: [1] },
    { ...unprotected, id: "later", name: "Later", mode: later },
  ];
  writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ executors: { network_profiles } }));
}

beforeAll(async () => {
  if (!ENABLED) return;
  tmp = mkdtempSync(path.join(tmpdir(), "egress-e2e-"));
  mkdirSync(path.join(tmp, "sb"));
  site = createServer((req, res) => {
    if (req.url !== "/slow") return void res.end(`hello ${req.headers.host ?? ""}`);
    res.useChunkedEncodingByDefault = false; // no announced length: only the connection tells the end
    const drip = setInterval(() => res.write("x".repeat(1000)), 100);
    res.on("close", () => clearInterval(drip));
  });
  await new Promise<void>((ok) => site.listen(0, "0.0.0.0", () => ok()));
  port = (site.address() as AddressInfo).port;
  dns = await dnsServer((name, type) => {
    asked.push(name);
    const ip = type === 1 ? names[name] : undefined;
    return ip === undefined ? { code: 3 } : { ips: [ip] };
  });
  nameSettings.servers = [dns.address];
  dnsSettings.port = dns.port;
  Object.assign(names, {
    "site.test": LAN,
    "other.test": LAN,
    "loop.test": "127.0.0.1",
    "meta.test": "169.254.169.254",
  });
  configure("none");
  restore = overrideConfig({
    CONFIG_JSON_PATH: path.join(tmp, "config.json"),
    SANDBOX_DIR: path.join(tmp, "sb"),
  });
  program = await egressProgram(tmp);
  const { command } = proxySettings;
  proxySettings.command = (folder, image) => {
    const args = proxyArgs(folder, image).map((a) =>
      a.replace(/,source=.*?egress\.mjs,/u, `,source=${program},`),
    );
    const [sh, [flag, script, docker, name]] = command(folder, image) as [string, string[]];
    ours = name!;
    return [
      sh,
      [
        flag!,
        script!,
        docker!,
        name!,
        "run",
        `--env=RELAY_SETTINGS=${JSON.stringify(bounds)}`,
        ...args.slice(1),
      ],
    ];
  };
  setProfileSource(async () => profile);
  sb = getUserSandbox(UID, ACCOUNT, await racineTravail(ACCOUNT));
}, 60_000);

afterAll(async () => {
  if (!ENABLED) return;
  await sb.destroy();
  closeNetwork();
  setProfileSource(async () => null);
  resetUserSandboxCache();
  // Files of the container's accounts: only its root removes them.
  await run("docker", [
    "run",
    "--rm",
    "--network=none",
    "--user=0:0",
    "--entrypoint=rm",
    "-v",
    `${tmp}:/d`,
    DEFAULT_IMAGE,
    "-rf",
    "/d/sb",
  ]);
  nameSettings.servers = [];
  dnsSettings.port = 53;
  dns.close();
  site.closeAllConnections();
  site.close();
  restore();
  rmSync(tmp, { recursive: true, force: true });
}, 60_000);

describe.skipIf(!ENABLED)("network of a real sandbox", () => {
  beforeEach(async () => {
    await use("open");
    expect((await sb.ensureRunning()).running).toBe(true);
  });

  it("joins a name and an address; unknown names, loopback of the host, ping and UDP fail", async () => {
    expect(await curl(`http://site.test:${port}/`)).toEqual({ code: 0, out: `hello site.test:${port}` });
    expect(await curl(`http://${LAN}:${port}/`)).toEqual({ code: 0, out: `hello ${LAN}:${port}` });
    expect((await curl("http://missing.test/")).code).toBe(6);
    expect((await curl(`http://loop.test:${port}/`)).code).not.toBe(0);
    expect((await curl(`http://127.0.0.1:${port}/`)).code).toBe(7);
    expect((await sh(`ping -c1 -W2 ${LAN}`)).code).not.toBe(0);
    expect(
      (
        await sh(
          `python3 -c 'import socket; s=socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.connect(("${LAN}", 9)); s.send(b"x"); s.send(b"x")'`,
        )
      ).code,
    ).not.toBe(0);
  });

  it("gives root of the container nothing: no interface that leads out, no right on its rules, the same judge on the socket", async () => {
    expect((await sh("sudo -n id -u")).out.trim()).toBe("0");
    // `elpis0` leads nowhere; it is there for the programs that look for an interface.
    expect((await sh("ls /sys/class/net")).out.trim()).toBe("elpis0\nlo");
    expect((await sh("cat /sys/class/net/elpis0/statistics/tx_packets")).out.trim()).toBe("0");
    expect((await sh("grep -c elpis0 /proc/net/if_inet6")).out.trim()).toBe("0");
    expect((await sh("sudo -n iptables -t nat -F")).code).not.toBe(0);
    const direct = (line: string): ReturnType<typeof sh> =>
      sh(
        `sudo -n python3 -c 'import socket; s=socket.socket(socket.AF_UNIX); s.settimeout(5); s.connect("/run/elpis-net/egress.sock"); s.send(b"${line}\\n"); print(s.recv(9))'`,
      );
    expect((await direct(`C ${LAN} ${port}`)).out.trim()).toBe("b'+'");
    await use("guarded");
    for (const refused of [
      `C ${LAN} ${port}`,
      `C 127.0.0.1 ${port}`,
      "C meta.test 80",
      "C 198.18.0.9 80",
      "nonsense",
    ])
      expect((await direct(refused)).out.trim(), refused).toMatch(/b''|Reset/u);
  });

  it("applies another profile at once, in the same container, and cuts what it no longer allows", async () => {
    const { container_id: id } = await sb.status();
    const slow = curl(`http://site.test:${port}/slow`, "-m 30 -o /dev/null");
    await new Promise((ok) => setTimeout(ok, 800));
    const t = Date.now();
    await use("guarded");
    expect((await slow).code).not.toBe(0);
    expect(Date.now() - t).toBeLessThan(3000);
    expect((await curl(`http://site.test:${port}/`)).code).not.toBe(0);
    await use("open");
    expect((await curl(`http://site.test:${port}/`)).code).toBe(0);
    await use(null);
    expect((await curl(`http://site.test:${port}/`)).code).not.toBe(0);
    await use("open");
    expect((await curl(`http://site.test:${port}/`)).code).toBe(0);
    expect((await sb.status()).container_id).toBe(id);
  });

  it("gives a reply to its end, tells one that is cut short, and lets go of those nobody waits for", async () => {
    const raw = createRaw({ allowHalfOpen: true }, (s) => {
      s.on("error", () => undefined).unref();
      s.once("data", (d) => {
        const head = `HTTP/1.0 200 OK\r\n\r\n${"x".repeat(100_000)}`;
        if (String(d).startsWith("GET /whole")) s.end(head);
        if (String(d).startsWith("GET /later")) setTimeout(() => s.end(head), 1500);
        if (String(d).startsWith("GET /cut")) s.write(head, () => s.resetAndDestroy());
      });
    });
    await new Promise<void>((ok) => raw.listen(0, "0.0.0.0", () => ok()));
    const url = `http://${LAN}:${(raw.address() as AddressInfo).port}`;
    try {
      const whole = await sh(
        `for i in $(seq 20); do curl -sS -m 8 ${url}/whole | wc -c; done | sort | uniq -c`,
      );
      expect(whole.out.trim()).toBe("20 100000");
      expect((await curl(`${url}/cut`, "-o /dev/null")).code).toBe(56);
      // Programs that send nothing more and wait, while many others come: the forwarder must not forget them.
      const waited = await sh(`python3 -c 'import socket, time
def ask(path):
    s = socket.create_connection(("${LAN}", ${new URL(url).port}))
    s.sendall(path)
    s.shutdown(socket.SHUT_WR)
    return s
def reply(s):
    return len(b"".join(iter(lambda: s.recv(65536), b"")))
waiting = [ask(b"GET /later") for _ in range(5)]
time.sleep(0.2)
others = [ask(b"GET /whole") for _ in range(150)]
print({reply(s) for s in others}, [reply(s) for s in waiting])'`);
      expect(waited.out.trim()).toBe("{100019} [100019, 100019, 100019, 100019, 100019]");
      bounds = { abandonedMs: 1500, maxConnections: 8 };
      closeNetwork();
      await sb.resumeNetwork();
      await sh(`for i in $(seq 12); do curl -s -m 0.3 ${url}/silent & done; wait`);
      expect((await curl(`http://site.test:${port}/`)).code).not.toBe(0);
      await new Promise((ok) => setTimeout(ok, 1500));
      expect((await curl(`http://site.test:${port}/`)).code).toBe(0);
    } finally {
      bounds = {};
      closeNetwork();
      await sb.resumeNetwork();
      raw.close();
    }
  });

  it("keeps running commands when its forwarder cannot start, and comes back once it can", async () => {
    await sh(
      "sudo -n mv /usr/bin/python3.11 /usr/bin/python3.away; sudo -n pkill -KILL -f 'egress[.]py serve'",
    );
    expect((await sb.exec(["echo", "still here"])).stdout.toString()).toBe("still here\n");
    expect(await networkInPlace(UID)).toBe(false);
    await sh("sudo -n mv /usr/bin/python3.away /usr/bin/python3.11");
    for (let pass = 0; pass < 2; pass++) await sweepNetwork();
    expect(await networkInPlace(UID)).toBe(true);
    expect((await curl(`http://site.test:${port}/`)).code).toBe(0);
  });

  it("goes out through a container of its own account, without a right, a secret or a file of Elpis, back after its end", async () => {
    const [id = "", ...more] = await proxies();
    expect(more).toEqual([]);
    const { stdout } = await run("docker", ["inspect", id]);
    const [{ Config, HostConfig, Mounts }] = JSON.parse(stdout);
    expect([Config.User, HostConfig.ReadonlyRootfs, HostConfig.CapDrop, HostConfig.Privileged]).toEqual([
      "10005:10005",
      true,
      ["ALL"],
      false,
    ]);
    expect(Mounts.filter((m: { RW: boolean }) => m.RW).map((m: { Source: string }) => m.Source)).toEqual([
      path.join(tmp, "sb", ".elpis-net"),
    ]);
    expect(Mounts).toHaveLength(3);
    await run("docker", ["kill", id]);
    await expect.poll(() => networkInPlace(UID)).toBe(false);
    await sb.resumeNetwork();
    expect((await curl(`http://site.test:${port}/`)).code).toBe(0);
    expect(await proxies()).toHaveLength(1);
  });

  it("replaces a proxy that is frozen, or that outlived the host", async () => {
    const [frozen = ""] = await proxies();
    await run("docker", ["pause", frozen]);
    closeNetwork();
    expect(await proxies()).toEqual([frozen]);
    await sb.resumeNetwork();
    expect((await curl(`http://site.test:${port}/`)).code).toBe(0);
    const [now, ...more] = await proxies();
    expect([now === frozen, more]).toEqual([false, []]);
  });

  it("holds an allowlist to its names, and never asks a DNS server for the others", async () => {
    await use("list");
    asked.length = 0;
    expect((await curl(`http://site.test:${port}/`)).code).toBe(0);
    expect((await curl(`http://other.test:${port}/`)).code).toBe(6);
    expect((await sh("getent hosts c2VjcmV0.leak.test")).code).not.toBe(0);
    expect((await curl("http://meta.test/")).code).not.toBe(0);
    expect((await curl(`http://loop.test:${port}/`)).code).not.toBe(0);
    expect(asked.filter((n) => !["site.test", "meta.test", "loop.test"].includes(n))).toEqual([]);
    await use("ports");
    expect((await curl(`http://${LAN}:${port}/`)).code).not.toBe(0);
  });

  it("comes back after a restart of the host, of the container, of the forwarder", async () => {
    closeNetwork();
    expect((await curl(`http://site.test:${port}/`)).code).not.toBe(0);
    await sb.resumeNetwork();
    expect((await curl(`http://site.test:${port}/`)).code).toBe(0);
    await run("docker", ["restart", "-t", "0", CONTAINER]);
    expect((await curl(`http://site.test:${port}/`)).code).not.toBe(0);
    await new Promise((ok) => setTimeout(ok, 300));
    await sb.ensureRunning();
    expect((await curl(`http://site.test:${port}/`)).code).toBe(0);
    await sh("sudo -n pkill -KILL -f 'egress[.]py serve'");
    expect((await curl(`http://site.test:${port}/`)).code).not.toBe(0);
    await sweepNetwork();
    expect((await curl(`http://site.test:${port}/`)).code).toBe(0);
  });

  it("gives a program already running the network its profile opens, without another use of the sandbox", async () => {
    await use("later");
    await sh(
      `(setsid sh -c 'until curl -sS -m 5 http://site.test:${port}/ > /tmp/later; do sleep 0.3; done' >/dev/null 2>&1 &)`,
    );
    expect((await sh("cat /tmp/later")).out).toBe("");
    configure("bridge");
    await sweepNetwork();
    await expect.poll(async () => (await sh("cat /tmp/later")).out, { timeout: 5000 }).toContain("hello");
    configure("none");
  });

  it("the ports of the forwarder are not servers to open in the preview", async () => {
    const listed = await sh(
      `python3 -I -B -c 'import sys; sys.path.insert(0, "/opt/elpis/agent"); import server; print(server.listening_ports())'`,
    );
    expect(listed.out.trim()).toBe("[]");
  });

  it("nothing in the sandbox touches its socket, root included, and it survives a flood of connections", async () => {
    const touched = await sh(
      "cd /run/elpis-net && for c in 'rm egress.sock' 'mv egress.sock other' 'touch other' 'chmod 0 egress.sock' 'mount -o remount,rw .'; do sudo -n $c 2>/dev/null && echo $c; done; true",
    );
    expect(touched).toEqual({ code: 0, out: "" });
    expect((await curl(`http://site.test:${port}/`)).code).toBe(0);
    const flood = await sh(
      `python3 -c 'import socket
held=[]
for i in range(600):
    s=socket.socket(); s.settimeout(3)
    try: s.connect(("${LAN}", ${port})); held.append(s)
    except OSError: pass
print(len(held))'`,
    );
    expect(flood.code).toBe(0);
    await new Promise((ok) => setTimeout(ok, 500));
    expect((await curl(`http://site.test:${port}/`)).code).toBe(0);
  });

  it("without an answer of the core, keeps the last profile, then has no network once it is too old", async () => {
    const { liveMs, silentMs } = networkSettings;
    try {
      profile = undefined;
      networkSettings.liveMs = 0;
      await sweepNetwork();
      expect((await curl(`http://site.test:${port}/`)).code).toBe(0);
      networkSettings.silentMs = 0;
      await sweepNetwork();
      expect((await curl(`http://site.test:${port}/`)).code).not.toBe(0);
    } finally {
      Object.assign(networkSettings, { liveMs, silentMs });
    }
  });
});
