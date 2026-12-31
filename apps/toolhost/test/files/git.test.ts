// SPDX-License-Identifier: MIT
/** apps/toolhost/test/files/git.test.ts — git through the agent and the authenticating relay end to end: real Python agent, TS relay, real `git http-backend` upstream; token sent to the exact host only. */
import { spawnSync } from "node:child_process";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { X509Certificate } from "node:crypto";
import { createServer as httpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { connect } from "node:net";
import type { Socket } from "node:net";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AgentClient } from "../../src/files/agent";
import {
  credential,
  findRepos,
  importLegacyCredentials,
  IMPORT_KEPT,
  forgetLegacySeen,
  pull,
  run,
  runNetwork,
} from "../../src/files/git";
import type { GitCredential } from "../../src/files/git-credential-schema";
import type { GitSource } from "../../src/files/git";
import {
  activeRequests,
  stopRelays,
  gitAuthorities,
  reviewTickets,
  withTicket,
  relaySettings,
  RECEIVE,
  UPLOAD,
} from "../../src/files/git-relay";
import { parseRepoUrl as upstreamOf, RelayRefused } from "@elpis/sandbox/shared";

import { BacTest, dossierTemporaire, PYTHON } from "./aides";
import { BASIC, demarrerAmont, git, JETON } from "./amont-git";
import type { Amont } from "./amont-git";

const openGuard = async () => ({ ok: true, addresses: ["127.0.0.1"] }) as const;
const noConnector: GitSource = {
  gitCredential: async () => null,
  connectorScopes: async () => [],
};
/** Account of the callbacks signed to the core (git credential). */
const BOB = { user_id: 1, username: "bob" };

let root: string;
let cleanup: () => void;
let sandbox: BacTest;
let agent: AgentClient;
let upstream: Amont;
const settings = { ...relaySettings };

beforeEach(async () => {
  [root, cleanup] = dossierTemporaire("elpis-git-");
  sandbox = new BacTest(root);
  agent = new AgentClient(sandbox);
  upstream = await demarrerAmont(root);
  forgetLegacySeen();
});

afterEach(async () => {
  Object.assign(relaySettings, settings);
  vi.unstubAllEnvs();
  await upstream.fermer();
  await sandbox.arreter();
  await stopRelays();
  cleanup();
});

/** Credentials entered for the server of `url`. */
const entered = (url: string) => ({ user: "u", token: JETON, origin: new URL(url).origin });

function netOptions(extra: Partial<Parameters<typeof runNetwork>[3]> = {}) {
  return {
    account: BOB,
    url: upstream.url,
    source: noConnector,
    auth: entered(extra.url ?? upstream.url),
    guard: openGuard,
    ...extra,
  };
}

/** Raw request to the relay socket: preamble, request line, `Host`. */
function rawRequest(name: string, token: string, line: string): Promise<string> {
  return new Promise((done) => {
    const s = connect(path.join(sandbox.relais, name));
    let r = "";
    s.on("data", (b) => (r += b.toString("latin1")));
    s.on("error", () => done(r));
    s.on("close", () => done(r));
    s.write(`ELPIS-RELAY/1 ${token}\r\n${line}\r\nHost: x\r\n\r\n`);
  });
}

async function waitFor(cond: () => boolean, delayMs = 5_000): Promise<void> {
  const deadline = performance.now() + delayMs;
  while (!cond()) {
    if (performance.now() > deadline) throw new Error("condition non atteinte");
    await new Promise((ok) => setTimeout(ok, 10));
  }
}

/** Repository of the ticket under way allowed, else what its judge says. */
let allowed = true;
const withdrawn = { ok: false, rule: "none", reason: "withdrawn" } as const;

describe.skipIf(!PYTHON)("network through the relay", () => {
  it("clone, pull, push: credentials typed after the 401, ticket refs only, never a deletion", async () => {
    let r = await runNetwork(agent, "", ["clone", "-q", "--", upstream.url, "copie"], netOptions());
    expect(r.ok, r.stderr).toBe(true);
    expect(readFileSync(path.join(sandbox.sandboxPath, "copie", "a.txt"), "utf-8")).toBe("a\n");
    const conf = readFileSync(path.join(sandbox.sandboxPath, "copie", ".git", "config"), "utf-8");
    expect(conf).toContain(upstream.url);
    expect(conf).not.toContain(JETON);
    expect(upstream.vus.filter(([, , a]) => a === undefined).map(([m, p]) => [m, p])).toEqual([
      ["GET", "/depot.git/info/refs?service=git-upload-pack"],
    ]);
    expect(upstream.vus.every(([, , a]) => a === undefined || a === BASIC)).toBe(true);

    writeFileSync(path.join(upstream.src, "b.txt"), "b\n");
    git(upstream.src, "add", "b.txt");
    git(upstream.src, "commit", "-q", "-m", "b");
    git(upstream.src, "push", "-q", path.join(upstream.racine, "depot.git"), "main");
    r = await pull(agent, "copie", "origin", "main", "--no-rebase", {
      account: BOB,
      source: noConnector,
      auth: entered(upstream.url),
      guard: openGuard,
    });
    expect(r.ok, r.stderr).toBe(true);
    const fetchHead = readFileSync(path.join(sandbox.sandboxPath, "copie", ".git", "FETCH_HEAD"), "utf-8");
    expect(fetchHead).toContain(`branch 'main' of ${upstream.url.slice(0, -".git".length)}\n`);
    expect(readFileSync(path.join(sandbox.sandboxPath, "copie", "b.txt"), "utf-8")).toBe("b\n");

    writeFileSync(path.join(sandbox.sandboxPath, "copie", "c.txt"), "c\n");
    expect((await run(agent, "copie", ["add", "c.txt"])).ok).toBe(true);
    expect((await run(agent, "copie", ["commit", "-q", "-m", "c"])).ok).toBe(true);
    const ok = await runNetwork(
      agent,
      "copie",
      ["push", "origin", "HEAD:refs/heads/agent/x"],
      netOptions({ pushRefs: ["refs/heads/agent/x"] }),
    );
    expect(ok.ok, ok.stderr).toBe(true);
    for (const [args, reason] of [
      [["push", "origin", "HEAD:refs/heads/main"], "outside the authorized operation"],
      [["push", "origin", ":refs/heads/agent/x"], "deletion of refs/heads/agent/x refused"],
    ] as const) {
      const refused = await runNetwork(
        agent,
        "copie",
        args,
        netOptions({ pushRefs: ["refs/heads/agent/x"] }),
      );
      expect(refused.ok).toBe(false);
      expect(refused.stderr).toContain(reason);
    }
    const refs = spawnSync("git", ["for-each-ref", "--format=%(refname)"], {
      cwd: path.join(upstream.racine, "depot.git"),
      encoding: "utf-8",
    }).stdout;
    expect(refs.split(/\s+/u).filter(Boolean)).toEqual(["refs/heads/agent/x", "refs/heads/main"]);
  }, 60_000);

  it("no credential: the upstream refuses, no authenticated request", async () => {
    const r = await runNetwork(
      agent,
      "",
      ["clone", "-q", "--", upstream.url, "copie"],
      netOptions({ auth: undefined }),
    );
    expect(r.ok).toBe(false);
    expect(upstream.vus.every(([, , a]) => a === undefined)).toBe(true);
  }, 30_000);

  it("credential of the connector for the EXACT host: sent straight away", async () => {
    const host = upstream.url.slice("http://".length, upstream.url.indexOf("/", "http://".length));
    const calls: [number, string, string][] = [];
    const source: GitSource = {
      gitCredential: async (account, url) => {
        calls.push([account.user_id, account.username, url]);
        return { username: "u", token: JETON, host: host };
      },
      connectorScopes: async () => [],
    };
    const r = await runNetwork(
      agent,
      "",
      ["clone", "-q", "--", upstream.url, "c2"],
      netOptions({ auth: undefined, source }),
    );
    expect(r.ok, r.stderr).toBe(true);
    expect(calls).toEqual([[1, "bob", upstream.url]]);
    expect(upstream.vus.length).toBeGreaterThan(0);
    expect(upstream.vus.every(([, , a]) => a === BASIC)).toBe(true);
    upstream.vus.length = 0;
    const withoutName = await runNetwork(agent, "", ["clone", "-q", "--", upstream.url, "c2b"], {
      ...netOptions({ auth: undefined, source }),
      account: { user_id: 1, username: "" },
    });
    expect(withoutName.ok).toBe(false);
    expect(calls).toHaveLength(1);
    expect(upstream.vus.every(([, , a]) => a === undefined)).toBe(true);
  }, 30_000);

  it("credential returned for ANOTHER host (or without host, or without port): never sent", async () => {
    const host = upstream.url.slice("http://".length, upstream.url.indexOf("/", "http://".length));
    for (const other of [
      "gitlab.example.com",
      "",
      "127.0.0.1",
      host + "0",
      "localhost:" + host.split(":")[1],
    ]) {
      const source: GitSource = {
        gitCredential: async () => ({ username: "u", token: JETON, host: other }),
        connectorScopes: async () => [],
      };
      expect(await credential(source, BOB, upstream.url), other).toEqual(["", ""]);
    }
    const source: GitSource = {
      gitCredential: async () => ({ username: "u", token: JETON, host: "ailleurs.lan" }),
      connectorScopes: async () => [],
    };
    const r = await runNetwork(
      agent,
      "",
      ["clone", "-q", "--", upstream.url, "c3"],
      netOptions({ auth: undefined, source }),
    );
    expect(r.ok).toBe(false);
    expect(upstream.vus.every(([, , a]) => a === undefined)).toBe(true);
  }, 30_000);

  it("connector host in capitals or with IPv6: compared to the reached host, normalized", async () => {
    const source = (host: string): GitSource => ({
      gitCredential: async () => ({ username: "", token: "t", host }),
      connectorScopes: async () => [],
    });
    expect(
      await credential(source("git.example.lan:8443"), BOB, "https://Git.Example.LAN:8443/o/r.git"),
    ).toEqual(["", "t"]);
    expect(await credential(source("[fd00::1]:3000"), BOB, "http://[FD00::1]:3000/r.git")).toEqual(["", "t"]);
    expect(await credential(source("git.example.lan"), BOB, "https://git.example.lan:8443/o/r.git")).toEqual([
      "",
      "",
    ]);
  });

  it("guard and schemes: refusal before any transfer", async () => {
    for (const [url, code, guard] of [
      ["git://h/x.git", "scheme_not_relayed", openGuard],
      ["https://u:p@h/x.git", "malformed_url", undefined],
      ["https://h/a/../b.git", "malformed_url", openGuard],
      ["http://127.0.0.1:1/x.git", "blocked_remote", undefined],
    ] as const) {
      const e = await runNetwork(agent, "", ["ls-remote", url], {
        account: BOB,
        url,
        source: noConnector,
        ...(guard ? { guard: guard } : {}),
      }).then(
        () => null,
        (x: unknown) => x,
      );
      expect(e, url).toBeInstanceOf(RelayRefused);
      expect((e as RelayRefused).code, url).toBe(code);
    }
  });

  it("the relay is tied to the ticket; revoked at the end of the operation; socket 0666", async () => {
    let name = "";
    let token = "";
    await withTicket(
      sandbox.relais,
      { url: upstream.url, service: UPLOAD, auth: BASIC, guard: openGuard },
      async (relay) => {
        name = relay.socket;
        token = relay.ticket;
        expect(JSON.stringify(relay)).not.toContain(JETON);
        expect(
          await rawRequest(name, token, "GET /depot.git/info/refs?service=git-upload-pack HTTP/1.1"),
        ).toMatch(/^HTTP\/1\.1 200/u);
        for (const line of [
          "GET /autre.git/info/refs?service=git-upload-pack HTTP/1.1",
          "GET /depot.git/info/refs?service=git-receive-pack HTTP/1.1",
          "GET /depot.git/HEAD HTTP/1.1",
          "POST /depot.git/git-upload-pack?x=1 HTTP/1.1",
        ])
          expect(await rawRequest(name, token, line), line).toMatch(/^HTTP\/1\.1 403/u);
        expect(await rawRequest(name, "x".repeat(43), "GET /depot.git/info/refs HTTP/1.1")).toBe("");
      },
    );
    expect(await rawRequest(name, token, "GET /depot.git/info/refs?service=git-upload-pack HTTP/1.1")).toBe(
      "",
    );
    expect(statSync(path.join(sandbox.relais, name)).mode & 0o777).toBe(0o666);
    expect(name).toBe(`${process.pid}.sock`);
  }, 30_000);

  it("connections bounded per ticket and for the whole relay; preamble bounded in time", async () => {
    const line = "GET /depot.git/info/refs?service=git-upload-pack HTTP/1.1";
    await withTicket(
      sandbox.relais,
      { url: upstream.url, service: UPLOAD, auth: BASIC, guard: openGuard },
      async (relay) => {
        const active = (): number | null => activeRequests(relay.ticket);
        const silent = Array.from({ length: relaySettings.maxTicketConnections }, () => {
          const s = connect(path.join(sandbox.relais, relay.socket));
          s.on("error", () => undefined);
          s.write(`ELPIS-RELAY/1 ${relay.ticket}\r\n`);
          return s;
        });
        await waitFor(() => active() === relaySettings.maxTicketConnections);
        expect(await rawRequest(relay.socket, relay.ticket, line)).toBe("");
        for (const s of silent) s.destroy();
        await waitFor(() => active() === 0);
        expect(await rawRequest(relay.socket, relay.ticket, line)).toMatch(/^HTTP\/1\.1 200/u);

        relaySettings.preambleS = 0.3;
        const start = performance.now();
        const silentSocket = connect(path.join(sandbox.relais, relay.socket));
        await new Promise((done) => silentSocket.on("close", done));
        expect(performance.now() - start).toBeLessThan(3_000);
        relaySettings.preambleS = 5;
        relaySettings.maxConnections = 3;
        const opened = Array.from({ length: 3 }, () => {
          const s = connect(path.join(sandbox.relais, relay.socket));
          s.on("error", () => undefined);
          return s;
        });
        await Promise.all(opened.map((s) => new Promise((ok) => s.once("connect", ok))));
        await new Promise((ok) => setTimeout(ok, 100));
        const overflow = connect(path.join(sandbox.relais, relay.socket));
        overflow.on("error", () => undefined);
        let received = "";
        overflow.on("data", (b) => (received += String(b)));
        await new Promise((done) => overflow.on("close", done));
        expect(received).toBe("");
        for (const s of opened) s.destroy();
        relaySettings.maxConnections = 64;
        await new Promise((ok) => setTimeout(ok, 100));
        expect(await rawRequest(relay.socket, relay.ticket, line)).toMatch(/^HTTP\/1\.1 200/u);
      },
    );
  }, 30_000);

  it("one request per connection: chained requests do not reach the upstream", async () => {
    const line = "GET /depot.git/info/refs?service=git-upload-pack HTTP/1.1\r\nHost: x\r\n\r\n";
    await withTicket(
      sandbox.relais,
      { url: upstream.url, service: UPLOAD, auth: BASIC, guard: openGuard },
      async (relay) => {
        const received = await new Promise<string>((done) => {
          const s = connect(path.join(sandbox.relais, relay.socket));
          let r = "";
          s.on("data", (b) => (r += b.toString("latin1")));
          s.on("error", () => done(r));
          s.on("close", () => done(r));
          s.write(`ELPIS-RELAY/1 ${relay.ticket}\r\n` + line.repeat(20));
        });
        expect(received).toMatch(/^HTTP\/1\.1 200/u);
        expect(upstream.vus).toHaveLength(1);
      },
    );
  }, 30_000);

  it.each([
    ["git gone", (s: Socket): unknown => s.destroy(), []],
    [
      "repository no longer allowed",
      (): unknown => ((allowed = false), reviewTickets()),
      ["Git relay: repository refused (withdrawn)"],
    ],
  ])(
    "%s mid-reply: the upstream request is closed",
    async (_what, end, told) => {
      allowed = true;
      let closed = false;
      let written = 0;
      const big = httpServer((_req, res) => {
        res.writeHead(200, { "Content-Type": "application/x-git-upload-pack-advertisement" });
        const block = Buffer.alloc(1 << 16, 0x61);
        const pump = (): void => {
          while (!closed && written < 512 << 20) {
            written += block.length;
            if (!res.write(block)) return void res.once("drain", pump);
          }
        };
        res.on("close", () => (closed = true));
        pump();
      });
      await new Promise<void>((ok) => big.listen(0, "127.0.0.1", ok));
      const url = `http://127.0.0.1:${(big.address() as AddressInfo).port}/depot.git`;
      try {
        let silent = false;
        const guard = async () => {
          if (silent) throw new Error("the core does not answer about the Git accounts");
          return allowed ? openGuard() : withdrawn;
        };
        await withTicket(sandbox.relais, { url, service: UPLOAD, guard }, async (relay, refusals) => {
          const s = connect(path.join(sandbox.relais, relay.socket));
          s.on("error", () => undefined);
          await new Promise<void>((ok) => {
            s.once("data", () => ok());
            s.write(
              `ELPIS-RELAY/1 ${relay.ticket}\r\nGET /depot.git/info/refs?service=git-upload-pack HTTP/1.1\r\nHost: x\r\n\r\n`,
            );
          });
          s.pause();
          await new Promise((ok) => setTimeout(ok, 200));
          for (silent of [true, false]) {
            await reviewTickets();
            expect(closed).toBe(false);
          }
          await end(s);
          await waitFor(() => closed, 10_000);
          s.resume();
          await waitFor(() => activeRequests(relay.ticket) === 0);
          expect(refusals).toEqual(told);
          expect(written).toBeLessThan(512 << 20);
        });
      } finally {
        big.closeAllConnections();
        await new Promise((ok) => big.close(ok));
      }
    },
    30_000,
  );

  it.each([
    ["its repository is no longer allowed", true, ["Git relay: repository refused (withdrawn)"]],
    ["its command is over", false, []],
  ])("push whose body comes once %s: it never leaves", async (_what, during, told) => {
    allowed = true;
    let asked = 0;
    const guard = async () => (asked++, allowed ? openGuard() : withdrawn);
    const command = `${"0".repeat(40)} ${"1".repeat(40)} refs/heads/main`;
    const body = `${(command.length + 4).toString(16).padStart(4, "0")}${command}0000`;
    let s!: Socket;
    let reply = "";
    const sendBody = async (): Promise<void> => {
      const closed = new Promise((ok) => s.once("close", ok));
      s.write(`${body.length.toString(16)}\r\n${body}\r\n0\r\n\r\n`);
      await closed;
    };
    const push = { url: upstream.url, service: RECEIVE, refs: ["refs/heads/main"], auth: BASIC, guard };
    const refusals = await withTicket(sandbox.relais, push, async (relay, said) => {
      s = connect(path.join(sandbox.relais, relay.socket)).on("error", () => undefined);
      s.on("data", (d) => (reply += d.toString()));
      s.write(
        `ELPIS-RELAY/1 ${relay.ticket}\r\nPOST /depot.git/${RECEIVE} HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\n\r\n`,
      );
      await waitFor(() => asked === 1);
      if (during) {
        allowed = false;
        await reviewTickets();
        await sendBody();
      }
      return [...said];
    });
    if (!during) await sendBody();
    expect(reply).toMatch(/^HTTP\/1\.1 403/u);
    expect([refusals, upstream.vus]).toEqual([told, []]);
  });

  it("host that WHATWG would read differently (disguised IP): refused before any transfer", () => {
    for (const url of ["http://127.0.0.%31/x.git", "http://0x7f.1/x.git", "http://h%2e/x.git"])
      expect(() => upstreamOf(url), url).toThrow(RelayRefused);
    expect(upstreamOf("https://Bücher.example/o/r.git")[0]).toBe("https://xn--bcher-kva.example");
    expect(upstreamOf("http://h:0/r")[0]).toBe("http://h:0");
  });

  it("GIT_SSL_CAINFO in TRUSTED CERTIFICATE format: the certificate is kept", () => {
    const key = path.join(root, "ca.key");
    const ca = path.join(root, "ca.pem");
    const trusted = path.join(root, "ca-trusted.pem");
    spawnSync("openssl", [
      "req",
      "-x509",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:P-256",
      "-nodes",
      "-keyout",
      key,
      "-out",
      ca,
      "-subj",
      "/CN=elpis-test-ca",
      "-days",
      "2",
    ]);
    spawnSync("openssl", ["x509", "-in", ca, "-addtrust", "serverAuth", "-out", trusted]);
    expect(readFileSync(trusted, "utf-8")).toContain("BEGIN TRUSTED CERTIFICATE");
    vi.stubEnv("GIT_SSL_CAINFO", trusted);
    const fingerprint = new X509Certificate(readFileSync(ca)).fingerprint256;
    expect(gitAuthorities().some((p) => new X509Certificate(p).fingerprint256 === fingerprint)).toBe(true);
  });

  it("upstream redirect refused, URL to fix", async () => {
    const srv = httpServer((_req, res) => {
      res.writeHead(301, { Location: "https://ailleurs.lan/depot.git/info/refs?x=1", "Content-Length": "0" });
      res.end();
    });
    await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
    try {
      const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/depot.git`;
      const r = await runNetwork(agent, "", ["clone", "-q", "--", url, "c4"], netOptions({ url }));
      expect(r.ok).toBe(false);
      expect(
        r.refusals.some((m) => m.includes("redirects (301 to https://ailleurs.lan/depot.git)")),
        r.refusals.join("|"),
      ).toBe(true);
    } finally {
      srv.closeAllConnections();
      await new Promise((ok) => srv.close(ok));
    }
  }, 30_000);

  it("unreadable GIT_SSL_CAINFO: relay message, upstream never reached", async () => {
    vi.stubEnv("GIT_SSL_CAINFO", "/nulle/part/ca.pem");
    const r = await runNetwork(agent, "", ["clone", "-q", "--", upstream.url, "c5"], netOptions());
    expect(r.ok).toBe(false);
    expect(r.refusals).toContain(
      "Git relay: unreadable certificate authority (GIT_SSL_CAINFO / GIT_SSL_CAPATH: FileNotFoundError)",
    );
    expect(upstream.vus).toEqual([]);
  }, 30_000);

  it("unreachable upstream: relay reason in stderr", async () => {
    const url = "http://127.0.0.1:1/depot.git";
    const r = await runNetwork(agent, "", ["ls-remote", url], netOptions({ url }));
    expect(r.ok).toBe(false);
    expect(r.stderr).toContain("Git relay: upstream unreachable (ConnectError)");
  }, 30_000);
});

describe.skipIf(!PYTHON)("repos, local pull, legacy credentials", () => {
  it("find_repos: repos under /work, a repo inside a repo dropped, sorted", async () => {
    for (const d of ["b", "a/x", "a/x/sous", "node_modules/m"]) {
      const p = path.join(sandbox.sandboxPath, d);
      spawnSync("git", ["init", "-q", p]);
    }
    expect(await findRepos(agent)).toEqual(["a/x", "b"]);
  });

  it("pull of a branch tracking a local branch (remote '.'): merge only, no network", async () => {
    const p = path.join(sandbox.sandboxPath, "p");
    spawnSync("git", ["init", "-q", "-b", "main", p]);
    expect((await run(agent, "p", ["commit", "-q", "--allow-empty", "-m", "1"])).ok).toBe(true);
    expect((await run(agent, "p", ["branch", "dev"])).ok).toBe(true);
    expect((await run(agent, "p", ["commit", "-q", "--allow-empty", "-m", "2"])).ok).toBe(true);
    expect((await run(agent, "p", ["checkout", "-q", "dev"])).ok).toBe(true);
    expect((await run(agent, "p", ["branch", "-q", "-u", "main"])).ok).toBe(true);
    const r = await pull(agent, "p", ".", "", "--ff-only", { account: BOB, source: noConnector });
    expect(r.ok, r.stderr).toBe(true);
    expect(upstream.vus).toEqual([]);
    expect((await run(agent, "p", ["rev-parse", "HEAD"])).stdout).toBe(
      (await run(agent, "p", ["rev-parse", "main"])).stdout,
    );
  });

  it("legacy .git-credentials.json: nothing touched without an account name, kept when no import is possible, otherwise imported then deleted; .imported trace removed", async () => {
    writeFileSync(path.join(sandbox.sandboxPath, ".git-credentials.json"), '{"github": {"token": "t"}}');
    writeFileSync(path.join(sandbox.sandboxPath, ".git-credentials.json.imported"), "ancien");
    const carol = { user_id: 3, username: "carol" };
    await importLegacyCredentials(agent, noConnector, { user_id: 3, username: "" });
    expect(statSync(path.join(sandbox.sandboxPath, ".git-credentials.json.imported")).isFile()).toBe(true);
    await importLegacyCredentials(agent, noConnector, carol);
    expect(statSync(path.join(sandbox.sandboxPath, ".git-credentials.json")).isFile()).toBe(true);
    expect(() => statSync(path.join(sandbox.sandboxPath, ".git-credentials.json.imported"))).toThrow();
    const received: [unknown, string][] = [];
    const importing = (created: number): GitSource => ({
      ...noConnector,
      importLegacy: async (account, d) => {
        received.push([account, d.toString()]);
        return created;
      },
    });
    await importLegacyCredentials(agent, importing(1), carol);
    expect(received).toEqual([[carol, '{"github": {"token": "t"}}']]);
    expect(() => statSync(path.join(sandbox.sandboxPath, ".git-credentials.json"))).toThrow();
    await importLegacyCredentials(agent, importing(1), carol);
    expect(received).toHaveLength(1);
    writeFileSync(
      path.join(sandbox.sandboxPath, ".git-credentials.json"),
      '{"gitea": {"token": "t", "url": "https://x.lan"}}',
    );
    for (let i = 0; i < 2; i++)
      await importLegacyCredentials(agent, importing(IMPORT_KEPT), { user_id: 4, username: "dave" });
    expect(received).toHaveLength(2);
    expect(statSync(path.join(sandbox.sandboxPath, ".git-credentials.json")).isFile()).toBe(true);
  });

  it("connector source down: no credential, no host allowed", async () => {
    const broken: GitSource = {
      gitCredential: async (): Promise<GitCredential | null> => {
        throw new Error("core injoignable");
      },
      connectorScopes: async () => {
        throw new Error("core injoignable");
      },
    };
    expect(await credential(broken, BOB, upstream.url)).toEqual(["", ""]);
  });
});
