// SPDX-License-Identifier: MIT
/** apps/toolhost/test/files/git.test.ts — git through the agent and the authenticating relay end to end: real Python agent, TS relay, real `git http-backend` upstream; token sent to the exact host only. */
import { spawnSync } from "node:child_process";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { X509Certificate } from "node:crypto";
import { createServer as httpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { connect } from "node:net";
import path from "node:path";

import { adresseIpOuNul, parseNetwork } from "@elpis/common";
import type { AdresseIp, Reseau } from "@elpis/common";
import type { HoteMachine } from "@elpis/security";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AgentClient } from "../../src/files/agent";
import {
  credential,
  findRepos,
  repoGuard,
  importLegacyCredentials,
  IMPORT_KEPT,
  installLegacyImport,
  forgetLegacySeen,
  pull,
  run,
  runNetwork,
} from "../../src/files/git";
import type { GitCredential } from "../../src/files/git-credential-schema";
import type { GitSource } from "../../src/files/git";
import {
  activesDuTicket,
  arreterRelais,
  autoritesGit,
  avecTicket,
  reglagesRelais,
  UPLOAD,
} from "../../src/files/relais-git";
import { parseRepoUrl as upstreamOf, RelayRefused } from "@elpis/sandbox/shared";

import { BacTest, dossierTemporaire, PYTHON } from "./aides";
import { BASIC, demarrerAmont, git, JETON } from "./amont-git";
import type { Amont } from "./amont-git";

const openGuard = async (): Promise<{ motif: null; adresses: null }> => ({ motif: null, adresses: null });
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
const settings = { ...reglagesRelais };

beforeEach(async () => {
  [root, cleanup] = dossierTemporaire("elpis-git-");
  sandbox = new BacTest(root);
  agent = new AgentClient(sandbox);
  upstream = await demarrerAmont(root);
  forgetLegacySeen();
});

afterEach(async () => {
  Object.assign(reglagesRelais, settings);
  installLegacyImport(null);
  vi.unstubAllEnvs();
  await upstream.fermer();
  await sandbox.arreter();
  await arreterRelais();
  cleanup();
});

/** Credentials entered for the server of `url`. */
const entered = (url: string) => ({ user: "u", token: JETON, origin: new URL(url).origin });

function netOptions(extra: Partial<Parameters<typeof runNetwork>[3]> = {}) {
  return {
    uid: 1,
    username: "bob",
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
      uid: 1,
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
      [["push", "origin", "HEAD:refs/heads/main"], "hors de l'opération"],
      [["push", "origin", ":refs/heads/agent/x"], "suppression"],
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
      username: "",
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
        uid: 1,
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

  it("default guard: loopback refused even for a registered connector host (stricter deviation)", async () => {
    expect((await repoGuard(upstream.url)).motif).toBe("blocked_ip (127.0.0.1)");
    const resolve = async (): Promise<string[]> => ["10.1.2.3"];
    expect(await repoGuard("http://git.lan:3000/o/r.git", resolve)).toEqual({
      motif: null,
      adresses: ["10.1.2.3"],
    });
    expect((await repoGuard("http://git.lan:3000/o/r.git", async () => ["127.0.0.2"])).motif).toBe(
      "resolves_to_blocked (127.0.0.2)",
    );
    expect((await repoGuard("https://h.example/x.git", async () => ["169.254.169.254"])).motif).toBe(
      "resolves_to_blocked (169.254.169.254)",
    );
  });

  it("guard: container networks of the machine refused, encapsulated IPv4 included; its other addresses allowed", async () => {
    const parseIp = (t: string): AdresseIp => adresseIpOuNul(t) as AdresseIp;
    const net = (t: string): Reseau => parseNetwork(t) as Reseau;
    const machine = async (): Promise<HoteMachine> => ({
      adresses: [parseIp("10.20.0.5"), parseIp("172.18.0.1")],
      reseaux: [net("172.18.0.0/16"), net("172.17.0.0/16")],
    });
    const blockReason = async (url: string, adresses: string[] = []): Promise<string | null> =>
      (await repoGuard(url, async () => adresses, machine)).motif;
    expect(await blockReason("http://172.18.0.3:8080/x.git")).toMatch(/^blocked_ip /);
    expect(await blockReason("http://[::ffff:172.18.0.3]:8080/x.git")).toMatch(/^blocked_ip /);
    expect(await blockReason("http://[::ffff:ac12:3]:8080/x.git")).toMatch(/^blocked_ip /);
    expect(await blockReason("http://172.18.0.1:3000/o/r.git")).toMatch(/^blocked_ip /);
    expect(await blockReason("http://git.lan/o/r.git", ["::ffff:172.17.0.5"])).toMatch(
      /^resolves_to_blocked /,
    );
    expect(await blockReason("http://10.20.0.5:3000/o/r.git")).toBeNull();
    expect(await blockReason("http://git.lan/o/r.git", ["10.20.0.5"])).toBeNull();
    expect(await blockReason("http://git.lan/o/r.git", ["192.168.1.50"])).toBeNull();
    expect(await blockReason("http://192.168.1.50/o/r.git")).toBeNull();
  });

  it("the relay is tied to the ticket; revoked at the end of the operation; socket 0666", async () => {
    let name = "";
    let token = "";
    await avecTicket(
      sandbox.relais,
      { uid: 1, url: upstream.url, service: UPLOAD, auth: BASIC },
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
    await avecTicket(
      sandbox.relais,
      { uid: 1, url: upstream.url, service: UPLOAD, auth: BASIC },
      async (relay) => {
        const active = (): number | null => activesDuTicket(relay.ticket);
        const silent = Array.from({ length: reglagesRelais.connexionsMax }, () => {
          const s = connect(path.join(sandbox.relais, relay.socket));
          s.on("error", () => undefined);
          s.write(`ELPIS-RELAY/1 ${relay.ticket}\r\n`);
          return s;
        });
        await waitFor(() => active() === reglagesRelais.connexionsMax);
        expect(await rawRequest(relay.socket, relay.ticket, line)).toBe("");
        for (const s of silent) s.destroy();
        await waitFor(() => active() === 0);
        expect(await rawRequest(relay.socket, relay.ticket, line)).toMatch(/^HTTP\/1\.1 200/u);

        reglagesRelais.preambuleS = 0.3;
        const start = performance.now();
        const silentSocket = connect(path.join(sandbox.relais, relay.socket));
        await new Promise((done) => silentSocket.on("close", done));
        expect(performance.now() - start).toBeLessThan(3_000);
        reglagesRelais.preambuleS = 5;
        reglagesRelais.connexionsServeur = 3;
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
        reglagesRelais.connexionsServeur = 64;
        await new Promise((ok) => setTimeout(ok, 100));
        expect(await rawRequest(relay.socket, relay.ticket, line)).toMatch(/^HTTP\/1\.1 200/u);
      },
    );
  }, 30_000);

  it("one request per connection: chained requests do not reach the upstream", async () => {
    const line = "GET /depot.git/info/refs?service=git-upload-pack HTTP/1.1\r\nHost: x\r\n\r\n";
    await avecTicket(
      sandbox.relais,
      { uid: 1, url: upstream.url, service: UPLOAD, auth: BASIC },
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

  it("git gone mid-reply: the upstream request is closed, no refusal recorded", async () => {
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
      await avecTicket(sandbox.relais, { uid: 1, url, service: UPLOAD }, async (relay, refusals) => {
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
        s.destroy();
        await waitFor(() => closed, 10_000);
        await waitFor(() => activesDuTicket(relay.ticket) === 0);
        expect(refusals).toEqual([]);
        expect(written).toBeLessThan(512 << 20);
      });
    } finally {
      big.closeAllConnections();
      await new Promise((ok) => big.close(ok));
    }
  }, 30_000);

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
    expect(autoritesGit().some((p) => new X509Certificate(p).fingerprint256 === fingerprint)).toBe(true);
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
        r.refusals.some((m) => m.includes("redirige (301 vers https://ailleurs.lan/depot.git)")),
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
      "Relais Git : autorité de certification illisible (GIT_SSL_CAINFO / GIT_SSL_CAPATH : FileNotFoundError)",
    );
    expect(upstream.vus).toEqual([]);
  }, 30_000);

  it("unreachable upstream: relay reason in stderr", async () => {
    const url = "http://127.0.0.1:1/depot.git";
    const r = await runNetwork(agent, "", ["ls-remote", url], netOptions({ url }));
    expect(r.ok).toBe(false);
    expect(r.stderr).toContain("Relais Git : amont injoignable (ConnectError)");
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
    const r = await pull(agent, "p", ".", "", "--ff-only", { uid: 1, source: noConnector });
    expect(r.ok, r.stderr).toBe(true);
    expect(upstream.vus).toEqual([]);
    expect((await run(agent, "p", ["rev-parse", "HEAD"])).stdout).toBe(
      (await run(agent, "p", ["rev-parse", "main"])).stdout,
    );
    await expect(pull(agent, "p", ".", "", "--squash", { uid: 1, source: noConnector })).rejects.toThrow(
      "unsupported mode",
    );
  });

  it("legacy .git-credentials.json: nothing touched without an account name, kept when no import is possible, otherwise imported then deleted; .imported trace removed", async () => {
    writeFileSync(path.join(sandbox.sandboxPath, ".git-credentials.json"), '{"github": {"token": "t"}}');
    writeFileSync(path.join(sandbox.sandboxPath, ".git-credentials.json.imported"), "ancien");
    await importLegacyCredentials(agent, 3);
    expect(statSync(path.join(sandbox.sandboxPath, ".git-credentials.json.imported")).isFile()).toBe(true);
    await importLegacyCredentials(agent, 3, "carol");
    expect(statSync(path.join(sandbox.sandboxPath, ".git-credentials.json")).isFile()).toBe(true);
    expect(() => statSync(path.join(sandbox.sandboxPath, ".git-credentials.json.imported"))).toThrow();
    const received: [unknown, string][] = [];
    installLegacyImport(async (account, d: Buffer) => {
      received.push([account, d.toString()]);
      return 1;
    });
    await importLegacyCredentials(agent, 3, "carol");
    expect(received).toEqual([[{ user_id: 3, username: "carol" }, '{"github": {"token": "t"}}']]);
    expect(() => statSync(path.join(sandbox.sandboxPath, ".git-credentials.json"))).toThrow();
    await importLegacyCredentials(agent, 3);
    expect(received).toHaveLength(1);
    writeFileSync(
      path.join(sandbox.sandboxPath, ".git-credentials.json"),
      '{"gitea": {"token": "t", "url": "https://x.lan"}}',
    );
    installLegacyImport(async (account, d: Buffer) => {
      received.push([account, d.toString()]);
      return IMPORT_KEPT;
    });
    for (let i = 0; i < 2; i++) await importLegacyCredentials(agent, 4, "dave");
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
    expect((await repoGuard("http://10.0.0.1/x.git")).motif).toBeNull();
  });
});
