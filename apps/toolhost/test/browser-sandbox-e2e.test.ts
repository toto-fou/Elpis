// SPDX-License-Identifier: MIT
/** apps/toolhost/test/browser-sandbox-e2e.test.ts — end to end of the browser in the sandbox: real container elpis/sandbox:1.8.1, service launched inside, host's secret relay, real core (vault); site served in the sandbox driven by pw_*, download in /work, outside URL refused by the no-network profile, web-login over http and https (strict TLS, instance authority), Basic and Digest; the user's answer about a site; the value reaches neither the model nor the sandbox. Opt-in: ELPIS_TEST_SANDBOX_BROWSER=1 (Docker, image 1.8.0, headless shell). */
import { execFile, execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { createServer as createServerHttps } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { creerGardes, dependancesParDefaut, installerAuth } from "@elpis/auth";
import {
  browserMountSources,
  definirFabriqueAgent,
  networkApproval,
  setNetworkApproval,
} from "@elpis/sandbox";
import { networkProfile } from "@elpis/sandbox/test";
import type { Dict } from "@elpis/common";
import { overrideConfig } from "@elpis/config";
import { initDb } from "@elpis/db";
import { AgentClient } from "../src/files";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import {
  browserJudge,
  sandboxBrowserPaths,
  loadAuthority,
  authChallenges,
  extractPwScreenshotUrl,
  LeafCertificates,
  digestResponse,
} from "@elpis/browser";
import { ouvrirEnMemoire, ServeurOutils } from "@elpis/mcp-tools";
import type { ConnexionEnMemoire } from "@elpis/mcp-tools";
import { configurerCoffre, configureAudit, forgetAuditConfiguration } from "@elpis/security";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { creerApp, Journal } from "@elpis/core";
import { creerFamilleSecrets, creerSecret, mergeMetaJson, upsertChat } from "@elpis/core/test";
import { ClientBrut } from "@elpis/mcp-tools/test";
import { browserFamily } from "../src/mcp/browser";
import {
  closeBrowserRelays,
  sweepIdleRelays,
  browserOverrides,
  relayOf,
} from "../src/mcp/browser/sandbox-service";
import { toolAccountSandbox } from "../src/mcp/space";
import { CallbackClient } from "../src/callback";
import { journalMuet } from "./aides";

const ACCOUNT = "e2enav";
const CONTAINER = `elpis-sb-${ACCOUNT}`;
const IMAGE = "elpis/sandbox:1.8.1";
const SVC = "jeton-de-service-bac-e2e";
const SECRET = `Bac-${randomBytes(6).toString("hex")}-mdp!`;
const LOGIN_NAME = "alice.bac";

function dockerReady(): boolean {
  if (process.env["ELPIS_TEST_SANDBOX_BROWSER"] !== "1") return false;
  try {
    execFileSync("docker", ["image", "inspect", IMAGE], { stdio: "ignore" });
    return true;
  } catch (e) {
    if ((e as { status?: number }).status === 1) return false;
    throw e;
  }
}
const ENABLED = dockerReady();

const loginForm = `<title>Connexion</title><form method="post" action="/session">
<label>Identifiant <input name="u" autocomplete="username"></label>
<label>Mot de passe <input name="p" type="password" autocomplete="current-password"></label>
<button>Connexion</button></form>`;

let tmpDir = "";
let http: Server;
let https: Server;
const received: string[] = [];
let t: BaseDeTest;
let core: FastifyInstance;
let connection: ConnexionEnMemoire | null = null;
let b: ClientBrut;
let uid = 0;
const chat = "conv-bac-e2e";
const results: string[] = [];
let restore: () => void = () => undefined;

/** Host test site (login.test, secure.test, basic.test, digest.test: all resolved by the injected judge to 127.0.0.1). */
function site(req: IncomingMessage, res: ServerResponse): void {
  const m: Buffer[] = [];
  req.on("data", (d: Buffer) => m.push(d));
  req.on("end", () => {
    const url = req.url ?? "/";
    const auth = String(req.headers["authorization"] ?? "");
    if (url === "/basic") {
      if (auth !== "Basic " + Buffer.from(`${LOGIN_NAME}:${SECRET}`).toString("base64"))
        return void res.writeHead(401, { "www-authenticate": 'Basic realm="bac"' }).end("refused");
      return void res.writeHead(200, { "content-type": "text/html" }).end("<h1>Basic area</h1>");
    }
    if (url === "/digest") {
      const p = authChallenges(["www-authenticate", auth])[0]?.params ?? {};
      const expected = digestResponse(
        { realm: "bac", nonce: "n-bac", opaque: "o", qop: "auth", algorithme: "MD5" },
        { username: LOGIN_NAME, secret: SECRET },
        req.method ?? "GET",
        url,
        Number.parseInt(p["nc"] ?? "0", 16),
        p["cnonce"] ?? "",
      );
      if (!auth.startsWith("Digest") || !expected.includes(`response="${p["response"]}"`))
        return void res
          .writeHead(401, { "www-authenticate": 'Digest realm="bac", qop="auth", nonce="n-bac", opaque="o"' })
          .end("refused");
      return void res.writeHead(200, { "content-type": "text/html" }).end("<h1>Digest area</h1>");
    }
    if (req.method === "POST" && url === "/session") {
      const q = new URLSearchParams(Buffer.concat(m).toString());
      received.push(q.get("p") ?? "");
      if (q.get("u") === LOGIN_NAME && q.get("p") === SECRET)
        return void res.writeHead(303, { location: "/tableau", "set-cookie": "sid=ok; Path=/" }).end();
      return void res
        .writeHead(200, { "content-type": "text/html" })
        .end(`${loginForm}<p role="alert">Refused</p>`);
    }
    if (url === "/linked")
      return void res
        .writeHead(200, { "content-type": "text/html" })
        .end(
          `<title>Linked</title><img src="http://cdn.test:${port(http)}/a.png"><a href="http://no.test:${port(http)}/">Next</a>`,
        );
    if (url === "/tableau" && String(req.headers["cookie"] ?? "").includes("sid=ok"))
      return void res
        .writeHead(200, { "content-type": "text/html" })
        .end("<title>Tableau</title><h1>Tableau de bord</h1>");
    res.writeHead(200, { "content-type": "text/html" }).end(loginForm);
  });
}

const port = (s: Server): number => (s.address() as AddressInfo).port;

function docker(...args: string[]): string {
  return execFileSync("docker", args, { encoding: "utf8", timeout: 60_000 });
}

/** Output of a script in the account's container, under the agent's account by default. */
const shell = (script: string, user = "10001:10001"): string =>
  docker("exec", "-u", user, CONTAINER, "sh", "-c", script).trim();

/** `docker` without blocking the loop: the host relay runs in this process. */
const dockerAsync = promisify(execFile);

beforeAll(async () => {
  if (!ENABLED) return;
  tmpDir = mkdtempSync(path.join(tmpdir(), "bac-nav-e2e-"));
  configureAudit({ service: "main", auditDir: path.join(tmpDir, "journal"), hmacKeyPath: "/nonexistent" });
  configurerCoffre({
    cleEnv: randomBytes(32).toString("base64"),
    systeme: path.join(tmpDir, "absente.key"),
    repli: path.join(tmpDir, ".vault.key"),
  });
  const upstreamAuthority = loadAuthority(path.join(tmpDir, "ca-amont"));
  const leafCerts = new LeafCertificates(upstreamAuthority);
  http = createServer(site);
  https = createServerHttps({ SNICallback: (h, cb) => cb(null, leafCerts.contexte(h)) }, site);
  for (const s of [http, https]) await new Promise<void>((ok) => s.listen(0, "127.0.0.1", () => ok()));
  mkdirSync(path.join(tmpDir, "sb"), { recursive: true });
  writeFileSync(path.join(tmpDir, "config.json"), "{}");
  restore = overrideConfig({
    LOCAL_MCP_TOKEN: SVC,
    CONFIG_JSON_PATH: path.join(tmpDir, "config.json"),
    SANDBOX_DIR: path.join(tmpDir, "sb"),
  });
  vi.stubEnv("ELPIS_BROWSER_CA_DIR", path.join(tmpDir, "ca"));
  vi.stubEnv("RUNTIME_DIRECTORY", path.join(tmpDir, "run"));
  vi.stubEnv("PW_OWNERS_DIR", path.join(tmpDir, "owners"));
  browserMountSources.service = process.env["ELPIS_TEST_BROWSER_SERVICE_DIR"] || null;
  definirFabriqueAgent((sandbox) => new AgentClient(sandbox));
  // Relay judge: the test sites (*.test) are the host's; the rest follows the sandbox's real profile (isolated: nothing).
  const isolatedJudge = browserJudge(() => networkProfile({ mode: "none" }));
  browserOverrides.judge = () => async (h, p) =>
    h.endsWith(".test") ? { ok: true, addresses: ["127.0.0.1"], local: false } : isolatedJudge(h, p);
  browserOverrides.upstreamCa = [upstreamAuthority.certPem];
  t = ouvrirBaseDeTest("sqlite");
  await initDb(t.base);
  uid = await t.base.insertId(
    `INSERT INTO users(username, pass_salt, pass_hash, created_at) VALUES ('${ACCOUNT}', '', '', 0)`,
  );
  await upsertChat(t.base, uid, chat, "T", [], 1);
  const actor = { userId: uid, username: ACCOUNT };
  const ids: unknown[] = [];
  for (const [name, kind, origin] of [
    ["intranet", "web-login", `http://login.test:${port(http)}`],
    ["secure", "web-login", `https://secure.test:${port(https)}`],
    ["basic", "http-auth", `http://basic.test:${port(http)}`],
    ["digest", "http-auth", `http://digest.test:${port(http)}`],
  ] as const)
    ids.push(
      (
        await creerSecret(
          t.base,
          uid,
          { name, kind, scope: { origins: [origin] }, username: LOGIN_NAME, value: SECRET },
          actor,
        )
      ).id,
    );
  await mergeMetaJson(t.base, uid, chat, (meta) => {
    meta["secrets"] = ids;
  });
  const auth = { ...dependancesParDefaut(t.base, () => SVC) };
  core = await creerApp({
    mode: "main",
    journal: new Journal({ niveau: "error", sortie: () => undefined }),
    familles: [creerFamilleSecrets({ base: t.base, auth })],
    gardes: creerGardes(auth),
    extensions: [(a) => installerAuth(a, auth)],
  });
  await core.listen({ host: "127.0.0.1", port: 0 });
  const callback = new CallbackClient({
    appUrl: `http://127.0.0.1:${(core.server.address() as AddressInfo).port}`,
    jeton: SVC,
    journal: journalMuet,
  });
  const toolServer = new ServeurOutils({ limiteDebit: null, limiteConcurrence: null });
  toolServer.enregistrerFamille("browser", browserFamily({ journal: journalMuet, rappel: callback }).outils);
  connection = await ouvrirEnMemoire(toolServer, {
    jeton: {
      token: "",
      client_id: "elpis-app",
      scopes: [],
      expires_at: null,
      claims: { trusted_meta: true },
    },
  });
  b = new ClientBrut(connection.transport);
  await b.demarrer();
  await b.initialiser();
  await b.requete("tools/list");
}, 180_000);

afterAll(async () => {
  if (!ENABLED) return;
  await connection?.fermer();
  await closeBrowserRelays();
  try {
    docker("rm", "-fv", CONTAINER);
    docker(
      "run",
      "--rm",
      "--network",
      "none",
      "--entrypoint",
      "rm",
      "-v",
      `${tmpDir}:/d`,
      IMAGE,
      "-rf",
      "/d/sb",
    );
    // eslint-disable-next-line elpis/no-silent-failure -- container already removed
  } catch {
    /* container already removed */
  }
  await core?.close();
  await t?.fermer();
  for (const s of [http, https]) s?.close();
  restore();
  browserOverrides.judge = null;
  browserOverrides.upstreamCa = null;
  browserMountSources.service = null;
  definirFabriqueAgent(null);
  vi.unstubAllEnvs();
  forgetAuditConfiguration();
  rmSync(tmpDir, { recursive: true, force: true });
}, 120_000);

async function callTool(name: string, args: Dict, meta: Dict = {}): Promise<Dict> {
  const r = await b.appeler(name, args, { username: ACCOUNT, user_id: String(uid), chat_id: chat, ...meta });
  results.push(JSON.stringify(r));
  return (
    ((r["structuredContent"] as Dict | undefined)?.["result"] as Dict | undefined) ??
    (JSON.parse(((r["content"] as Dict[])[0] as Dict)["text"] as string) as Dict)
  );
}

/** Destinations in the security journal: action, account, host, port. */
const exits = (): unknown[] =>
  readdirSync(path.join(tmpDir, "journal"))
    .flatMap((f) => readFileSync(path.join(tmpDir, "journal", f), "utf8").split("\n"))
    .filter((l) => l.includes('"sandbox.egress'))
    .map((l) => JSON.parse(l) as { action: string; username: string; details: Dict })
    .map((l) => [l.action, l.username, l.details["host"], l.details["port"]]);

describe.skipIf(!ENABLED)("browser in the sandbox, end to end (Docker, relay, core)", () => {
  it("site served in the sandbox driven by pw_*, download in /work/downloads", async () => {
    expect(await callTool("pw_session", { action: "health" })).toMatchObject({ ok: true });
    shell(
      'mkdir -p /work/site && printf \'<title>Sandbox site</title><h1>Sandbox site</h1><a href="file.txt" download>Get file</a><input type="file" id="f">\' > /work/site/index.html && printf "contenu" > /work/site/file.txt',
    );
    docker(
      "exec",
      "-d",
      "-u",
      "10001:10001",
      CONTAINER,
      "python3",
      "-m",
      "http.server",
      "8080",
      "--bind",
      "127.0.0.1",
      "--directory",
      "/work/site",
    );
    await new Promise((ok) => setTimeout(ok, 1500));
    const s = await callTool("pw_session", { action: "start", url: "http://localhost:8080/" });
    expect(s).toMatchObject({ status: "started", title: "Sandbox site" });
    const sid = String(s["session_id"]);
    expect(JSON.stringify(await callTool("pw_page", { session_id: sid, action: "text" }))).toContain(
      "Sandbox site",
    );
    expect(
      await callTool("pw_act", { session_id: sid, action: "click", target: "text=Get file" }),
    ).not.toMatchObject({ ok: false });
    await new Promise((ok) => setTimeout(ok, 1500));
    expect(docker("exec", CONTAINER, "sh", "-c", "cat /work/downloads/*/file.txt")).toBe("contenu");
    const capture = await callTool("pw_page", { session_id: sid, action: "screenshot" });
    expect(String(capture["screenshot_url"])).toMatch(/^\/api\/playwright\/screenshot\//u);
    // Upload of a sandbox file (read by the agent), recorder written in /work/recordings.
    await callTool("pw_recorder", { session_id: sid, action: "start" });
    expect(
      await callTool("pw_act", {
        session_id: sid,
        action: "upload",
        target: "css=#f",
        files: ["/work/site/file.txt"],
      }),
    ).not.toMatchObject({ ok: false });
    const fileName = await callTool("pw_page", {
      session_id: sid,
      action: "eval",
      value: "document.getElementById('f').files[0].name",
    });
    expect(JSON.stringify(fileName)).toContain("file.txt");
    const dump = await callTool("pw_recorder", { session_id: sid, action: "dump" });
    expect(String(dump["file"])).toMatch(/^\/work\/recordings\/recording-.*\.spec\.js$/u);
    expect(docker("exec", CONTAINER, "cat", String(dump["file"]))).toBe(String(dump["script"]));
    await callTool("pw_session", { action: "stop", session_id: sid });
    // Trace exported in /work/downloads.
    const tr = await callTool("pw_session", {
      action: "start",
      url: "http://localhost:8080/",
      trace: true,
      isolated: true,
    });
    const trace = await callTool("pw_session", { action: "trace_export", session_id: tr["session_id"] });
    expect(String(trace["file"])).toMatch(/^\/work\/downloads\/e2enav\/trace_.*\.zip$/u);
    expect(docker("exec", CONTAINER, "sh", "-c", `test -s ${String(trace["file"])} && echo ok`).trim()).toBe(
      "ok",
    );
    await callTool("pw_session", { action: "stop", session_id: tr["session_id"] });
  }, 120_000);

  it("the agent's shell reaches neither the tokens, nor the data, nor the service of the browser", async () => {
    expect(await callTool("pw_session", { action: "health" })).toMatchObject({ ok: true });
    // Only yes or no comes out: no value is printed.
    const pid = shell("pgrep -f '/opt/elpis/browser-servic[e]/dist/main.mjs' | head -n 1");
    expect(pid).toMatch(/^[0-9]+$/u);
    expect(shell(`tr '\\0' '\\n' < /proc/${pid}/environ 2>/dev/null | grep -c _TOKEN= || true`)).toBe("0");
    for (const folder of [`/proc/${pid}/cwd/`, "/var/lib/elpis-browser"])
      expect(shell(`ls ${folder} >/dev/null 2>&1 && echo read || echo refused`), folder).toBe("refused");
    expect(shell("ls -A /work | grep -c elpis-browser || true")).toBe("0");
    const call =
      "curl -s -o /dev/null -w '%{http_code}' --unix-socket /run/elpis/browser.sock http://b/health";
    expect(shell(call)).toBe("401");
    expect(
      shell("rm -f /run/elpis/browser.sock 2>/dev/null; test -S /run/elpis/browser.sock && echo kept"),
    ).toBe("kept");
  }, 60_000);

  it("the agent's shell cannot go out through the local relay of the browser", async () => {
    let received = 0;
    const count = (): void => void received++;
    http.on("request", count);
    const ports = shell(`awk '$4 == "0A" && $8 == 10002 { split($2, a, ":"); print a[2] }' /proc/net/tcp`)
      .split("\n")
      .filter(Boolean)
      .map((p) => Number.parseInt(p, 16));
    expect(ports.length).toBeGreaterThan(0);
    for (const p of ports) {
      const curl = `curl -s -m 5 -o /dev/null -w '%{http_code}' -x http://127.0.0.1:${p} http://login.test:${port(http)}/ || true`;
      const { stdout } = await dockerAsync("docker", [
        ...["exec", "-u", "10001:10001", CONTAINER, "sh", "-c", curl],
      ]);
      expect(stdout).toBe("000");
    }
    http.off("request", count);
    expect(received).toBe(0);
  }, 60_000);

  it("the user's answer decides: a refused site is never joined, an accepted one comes with what it loads, a script of the agent is asked again", async () => {
    const before = networkApproval();
    const asked: string[] = [];
    setNetworkApproval({
      asks: () => true,
      approved: async (_uid, d) => {
        if (d.covered !== true) asked.push(d.host);
        return d.covered === true || d.host !== "no.test";
      },
    });
    const received: string[] = [];
    const note = (req: IncomingMessage): void => void received.push(String(req.headers.host).split(":")[0]!);
    http.on("request", note);
    const at = (host: string, p = ""): string => `http://${host}.test:${port(http)}/${p}`;
    try {
      const refusal = { ok: false, error: "site_not_approved" };
      expect(await callTool("pw_session", { action: "start", url: at("no") })).toMatchObject(refusal);
      const s = await callTool("pw_session", { action: "start", url: at("page", "linked"), isolated: true });
      expect(s).toMatchObject({ status: "started", title: "Linked" });
      const session_id = String(s["session_id"]);
      await vi.waitFor(() => expect(received).toContain("cdn.test"));
      expect(asked).toEqual(["no.test", "page.test"]);
      const script = `fetch("${at("fresh")}", { mode: "no-cors" }).then(() => "sent")`;
      const sent = await callTool("pw_page", { session_id, action: "eval", value: script });
      expect(JSON.stringify(sent)).toContain("sent");
      expect(asked).toEqual(["no.test", "page.test", "fresh.test"]);
      const click = { session_id, action: "click", target: "text=Next" };
      expect(await callTool("pw_act", click)).toMatchObject(refusal);
      expect(await callTool("pw_page", { session_id, action: "text" })).toMatchObject(refusal);
      expect(await callTool("pw_act", { session_id, action: "back" })).not.toMatchObject({ ok: false });
      await callTool("pw_session", { action: "stop", session_id });
      expect([...new Set(received)].sort()).toEqual(["cdn.test", "fresh.test", "page.test"]);
      // Chromium goes nowhere by itself.
      expect([...new Set(asked)].sort()).toEqual(["fresh.test", "no.test", "page.test"]);
    } finally {
      http.off("request", note);
      setNetworkApproval(before);
    }
  }, 120_000);

  it("while the host is down, the agent's shell cannot take the place of its relay, and the browser sends nothing", async () => {
    const s = await callTool("pw_session", {
      action: "start",
      url: "http://localhost:8080/",
      isolated: true,
    });
    const session_id = String(s["session_id"]);
    let beats = 0;
    const count = (req: IncomingMessage): void => void (req.url === "/beat" && beats++);
    http.on("request", count);
    await callTool("pw_page", {
      session_id,
      action: "eval",
      value: `setInterval(() => fetch("http://login.test:${port(http)}/beat", { mode: "no-cors" }).catch(() => 0), 200)`,
    });
    // The page does go through the relay of the host before it goes down.
    await vi.waitFor(() => expect(beats).toBeGreaterThan(1), { timeout: 10_000 });
    relayOf(ACCOUNT)?.close();
    const before = beats;
    const { stdout } = await dockerAsync("docker", [
      ...["exec", "-u", "10001:10001", CONTAINER, "python3", "-c"],
      `import errno, socket, time
try:
    socket.socket(socket.AF_UNIX).bind("/run/elpis-net/browser-relay.sock")
    print("bound")
except OSError as e:
    print(errno.errorcode[e.errno])
time.sleep(4)`,
    ]);
    http.off("request", count);
    expect([stdout.trim(), beats]).toEqual(["EROFS", before]);
    await callTool("pw_session", { action: "stop", session_id });
  }, 60_000);

  it("a saved state stays on the host: the model gets its name alone, the sandbox no file", async () => {
    const s = await callTool("pw_session", {
      action: "start",
      url: "http://localhost:8080/",
      isolated: true,
    });
    const session_id = String(s["session_id"]);
    await callTool("pw_page", { session_id, action: "eval", value: "document.cookie = 'kept=E2E-STATE'" });
    const saved = await callTool("pw_session", { action: "save_state", session_id });
    expect(saved).toEqual({ status: "saved", state_id: session_id });
    await callTool("pw_session", { action: "stop", session_id });
    expect(shell("grep -rl E2E-STATE /work /run/elpis || true", "0:0")).toBe("");
    const again = await callTool("pw_session", {
      action: "start",
      url: "http://localhost:8080/",
      isolated: true,
      load_state_id: saved["state_id"],
    });
    const cookie = await callTool("pw_page", {
      session_id: again["session_id"],
      action: "eval",
      value: "document.cookie",
    });
    expect(JSON.stringify(cookie)).toContain("E2E-STATE");
    await callTool("pw_session", { action: "stop", session_id: again["session_id"] });
  }, 90_000);

  it("captures on demand: none by default, one JPEG step per call when asked, 1024 px vision at inspect, explicit capture always", async () => {
    const blocks = Array.from(
      { length: 120 },
      (_, i) =>
        `<p style="padding:8px;background:linear-gradient(90deg,hsl(${i * 7},70%,60%),hsl(${i * 13},60%,40%))">Paragraphe ${i} ${"texte ".repeat(30)}</p>`,
    ).join("");
    shell(
      `cat > /work/site/lourd.html <<'FIN'\n<title>Lourd</title><button id="b">Bouton</button>${blocks}\nFIN`,
    );
    const s = await callTool("pw_session", {
      action: "start",
      url: "http://localhost:8080/lourd.html",
      isolated: true,
    });
    const sid = String(s["session_id"]);
    const capturesFolder = "/var/lib/elpis-browser/screenshots";
    const captures = (): string[] =>
      docker("exec", CONTAINER, "sh", "-c", `ls ${capturesFolder} 2>/dev/null | grep '${sid}' ; true`)
        .split("\n")
        .filter(Boolean)
        .sort();
    const cpu = (): number =>
      Number(/usage_usec (\d+)/u.exec(docker("exec", CONTAINER, "cat", "/sys/fs/cgroup/cpu.stat"))?.[1] ?? 0);
    const series = async (meta: Dict): Promise<{ ms: number; cpuMs: number; steps: unknown[] }> => {
      const c0 = cpu();
      const t0 = performance.now();
      const steps: unknown[] = [];
      for (let i = 0; i < 10; i++)
        steps.push(
          (await callTool("pw_act", { session_id: sid, action: "click", target: "css=#b" }, meta))[
            "screenshot_step"
          ],
        );
      const ms = (performance.now() - t0) / 10;
      await new Promise((ok) => setTimeout(ok, 1500));
      return { ms, cpuMs: (cpu() - c0) / 1000 / 10, steps };
    };
    const withoutCaptures = await series({});
    expect(withoutCaptures.steps.every((p) => p === undefined)).toBe(true);
    expect(captures()).toEqual([]);
    const withCaptures = await series({ web_captures: "1" });
    expect(withCaptures.steps.every((p) => Number.isInteger(p))).toBe(true);
    expect(captures()).toEqual(withCaptures.steps.map((p) => `step_${sid}_${String(p)}.jpg`).sort());
    console.log(
      `[captures] pw_act ×10 (page lourde, 1920×1080) — sans capture : ${withoutCaptures.ms.toFixed(0)} ms/appel, ` +
        `${withoutCaptures.cpuMs.toFixed(0)} ms CPU du bac/appel ; avec capture : ${withCaptures.ms.toFixed(0)} ms/appel, ` +
        `${withCaptures.cpuMs.toFixed(0)} ms CPU du bac/appel`,
    );
    const t0 = performance.now();
    const inspect = await callTool("pw_page", { session_id: sid, action: "inspect" }, { vision: "1" });
    const msInspect = performance.now() - t0;
    expect(String(inspect["vision_screenshot"])).toMatch(new RegExp(`^vision_${sid}_[0-9]+\\.jpg$`, "u"));
    const jpeg = execFileSync("docker", [
      "exec",
      CONTAINER,
      "cat",
      `${capturesFolder}/${String(inspect["vision_screenshot"])}`,
    ]);
    expect(jpeg.readUInt16BE(0)).toBe(0xffd8);
    let sof = 2;
    while (sof < jpeg.length - 9 && !(jpeg[sof + 1]! >= 0xc0 && jpeg[sof + 1]! <= 0xc2))
      sof += 2 + jpeg.readUInt16BE(sof + 2);
    expect(jpeg.readUInt16BE(sof + 7)).toBe(1024);
    const t1 = performance.now();
    await callTool("pw_page", { session_id: sid, action: "inspect" });
    console.log(
      `[captures] pw_page inspect avec vision : ${msInspect.toFixed(0)} ms (sans : ${(performance.now() - t1).toFixed(0)} ms), ` +
        `${Math.round(jpeg.length / 1024)} Ko`,
    );
    // Explicit capture: taken and shown with or without step captures, never doubled by a step.
    for (const meta of [{}, { web_captures: "1" }]) {
      const before = captures();
      const args = { session_id: sid, action: "screenshot" };
      const shot = await callTool("pw_page", args, meta);
      const shotName = String(shot["screenshot"]);
      expect(shotName).toMatch(new RegExp(`^shot_${sid}_[0-9]+\\.png$`, "u"));
      expect(shot["screenshot_step"]).toBeUndefined();
      expect(extractPwScreenshotUrl("pw_page", args, JSON.stringify(shot))?.["url"]).toMatch(
        new RegExp(`^/api/playwright/screenshot/${shotName}\\?t=[0-9]+$`, "u"),
      );
      await new Promise((ok) => setTimeout(ok, 1000));
      expect(captures()).toEqual([...before, shotName].sort());
    }
    await callTool("pw_session", { action: "stop", session_id: sid });
  }, 180_000);

  it("outside URL: clear refusal by the no-network profile", async () => {
    const r = await callTool("pw_session", { action: "start", url: "https://example.org/" });
    expect(r).toMatchObject({ ok: false, error: "url_blocked" });
    expect(String(r["message"])).toContain("the sandbox network is none");
    expect(exits()).toContainEqual(["sandbox.egress.denied", ACCOUNT, "example.org", 443]);
  }, 60_000);

  it("web-login on an http origin, then https with strict TLS: login succeeds through the relay", async () => {
    for (const origin of [`http://login.test:${port(http)}`, `https://secure.test:${port(https)}`]) {
      const s = await callTool("pw_session", { action: "start", url: `${origin}/login` });
      expect(s).toMatchObject({ status: "started", tls: "strict" });
      const sid = String(s["session_id"]);
      const l = await callTool("pw_login", {
        session_id: sid,
        wait_for: "role=heading|name=Tableau de bord",
      });
      expect(l).toMatchObject({ ok: true, status: "submitted" });
      expect(received.at(-1)).toBe(SECRET);
      await callTool("pw_session", { action: "stop", session_id: sid });
      const { hostname, port } = new URL(origin);
      expect(exits()).toContainEqual(["sandbox.egress", ACCOUNT, hostname, Number(port)]);
    }
  }, 180_000);

  it("http-auth Basic and Digest: challenges resolved by the relay", async () => {
    for (const [host, title] of [
      ["basic", "Basic area"],
      ["digest", "Digest area"],
    ] as const) {
      const s = await callTool("pw_session", {
        action: "start",
        url: `http://${host}.test:${port(http)}/${host}`,
      });
      expect(s).toMatchObject({ status: "started", secret: host });
      const sid = String(s["session_id"]);
      expect(JSON.stringify(await callTool("pw_page", { session_id: sid, action: "text" }))).toContain(title);
      // Another sandbox process, with the relay token, does not get the session's Authorization.
      const relayToken = readFileSync(sandboxBrowserPaths(ACCOUNT).relayToken, "utf8").trim();
      const target = `http://${host}.test:${port(http)}/${host}`;
      const { stdout: raw } = await dockerAsync("docker", [
        "exec",
        "-u",
        "10001:10001",
        CONTAINER,
        "python3",
        "-c",
        "import socket,sys;s=socket.socket(socket.AF_UNIX);s.connect('/run/elpis-net/browser-relay.sock');" +
          "s.sendall(('GET '+sys.argv[1]+' HTTP/1.1\\r\\nHost: x\\r\\nProxy-Authorization: Bearer '+sys.argv[2]+'\\r\\nConnection: close\\r\\n\\r\\n').encode());" +
          "print(s.recv(64).decode().split('\\r\\n')[0])",
        target,
        relayToken,
      ]);
      expect(raw.trim()).toBe("HTTP/1.1 401 Unauthorized");
      await callTool("pw_session", { action: "stop", session_id: sid });
    }
  }, 120_000);

  it("account relay released after its service stops for inactivity", async () => {
    expect(relayOf(ACCOUNT)).not.toBeNull();
    expect(await sweepIdleRelays(Date.now() + 24 * 3600_000)).toEqual([ACCOUNT]);
    expect(relayOf(ACCOUNT)).toBeNull();
  });

  it("a container stopped, then started again: the browser comes back, its folder still its own", async () => {
    await (await toolAccountSandbox(ACCOUNT)).stop();
    expect(await callTool("pw_session", { action: "health" })).toMatchObject({ ok: true });
    expect(docker("exec", CONTAINER, "stat", "-c", "%u %a", "/var/lib/elpis-browser").trim()).toBe(
      "10002 700",
    );
  }, 120_000);

  it("the value reaches neither the model nor the sandbox", () => {
    expect(results.join("\n")).not.toContain(SECRET);
    expect(shell(`grep -rlF '${SECRET}' /work /tmp /run/elpis 2>/dev/null; true`, "0:0")).toBe("");
  });
});
