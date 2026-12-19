// SPDX-License-Identifier: MIT
/** apps/toolhost/test/git-tools-rule.test.ts — Git rule of the network profile as seen by the git tools: clone, action, push and PR refused outside the rule without SSRF advice, Git account scopes requested from the core, PR opened on the push URL. */
import { networkInterfaces } from "node:os";
import path from "node:path";

import { configBacDepuis, profilParId } from "@elpis/sandbox";
import type { ProfilReseau } from "@elpis/sandbox";
import { executorsSection } from "@elpis/sandbox/test";
import type { Dict } from "@elpis/common";
import { AgentClient, arreterRelais } from "../src/files";
import { ouvrirEnMemoire, ServeurOutils } from "@elpis/mcp-tools";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BacTest, dossierTemporaire, PYTHON } from "./files/aides";
import { demarrerAmont, git, JETON } from "./files/amont-git";
import type { Amont } from "./files/amont-git";
import { brancherRappelProfil, Espace, installerFabriqueEspace } from "../src/mcp/espace";
import { familleGit } from "../src/mcp/git/famille";
import type { RappelGit } from "../src/mcp/git/famille";

/** First non-loopback IPv4 (the relay guard refuses loopback). */
const LAN =
  Object.values(networkInterfaces())
    .flat()
    .find((i) => i?.family === "IPv4" && !i.internal)?.address ?? null;
const META = { username: "alice", user_id: "7" };

let root = "";
let cleanup: () => void = () => undefined;
let sandbox: BacTest;
let upstream: Amont | null = null;

beforeEach(() => {
  [root, cleanup] = dossierTemporaire("elpis-git-regle-");
  sandbox = new BacTest(root, "alice");
  vi.stubEnv("APP_FILE_HISTORY_DIR", path.join(root, "fh"));
  vi.stubEnv("FSTOOLS_FLOCK", "0");
  installerFabriqueEspace(async () => new Espace(sandbox.sandboxPath, 7, new AgentClient(sandbox)));
});

afterEach(async () => {
  installerFabriqueEspace(null);
  brancherRappelProfil(null);
  vi.unstubAllEnvs();
  await upstream?.fermer();
  upstream = null;
  await sandbox.arreter();
  await arreterRelais();
  cleanup();
});

const profile = (git_access: string, git_servers: string[] = []): ProfilReseau =>
  profilParId(
    configBacDepuis(
      executorsSection({
        network_profiles: [{ id: "p", name: "P", mode: "bridge", git_access, git_servers }],
      }),
    ),
    "p",
  );

interface Fake {
  readonly callback: RappelGit;
  readonly prs: [Dict, Dict][];
  readonly scopeLists: { host: string; path: string; exact?: boolean }[];
  scopes: { host: string; path: string; exact?: boolean }[];
  scopeCalls: number;
}

/** Simulated core: the upstream token, adjustable Git account scopes, PRs recorded. */
function fake(): Fake {
  const f = { prs: [], scopeLists: [], scopes: [], scopeCalls: 0 } as unknown as Fake;
  const host = (url: string): string => url.replace(/^https?:\/\//u, "").split("/")[0] ?? "";
  const callback: RappelGit = {
    actif: true,
    identityForUsername: (u) =>
      Promise.resolve(u === "alice" ? { user_id: 7, network_profile_id: "isolated" } : null),
    gitCredential: (_account, url) =>
      Promise.resolve(
        upstream && host(url) === host(upstream.url)
          ? { username: "u", token: JETON, host: host(upstream.url) }
          : null,
      ),
    identifiantGitDisponible: (_account, url) =>
      Promise.resolve(Boolean(upstream && host(url) === host(upstream.url))),
    connectorScopes: () => {
      f.scopeCalls += 1;
      return Promise.resolve(f.scopes);
    },
    ouvrirPr: (account, d) => {
      f.prs.push([account as unknown as Dict, d as unknown as Dict]);
      return Promise.resolve({
        outcome: "opened",
        provider_type: "gitea",
        pr_url: "http://forge/o/r/pulls/1",
        pr_number: 1,
        already_open: false,
      });
    },
  };
  return Object.assign(f, { callback });
}

async function client(callback: RappelGit): Promise<{ c: Client; close: () => Promise<void> }> {
  const server = new ServeurOutils({ limiteDebit: null, limiteConcurrence: null });
  const family = familleGit({ rappel: callback });
  server.enregistrerFamille(family.famille, family.outils);
  const conn = await ouvrirEnMemoire(server, { famille: "git" });
  const c = new Client({ name: "test", version: "1" });
  await c.connect(conn.transport);
  return { c, close: () => conn.fermer() };
}

async function callTool(c: Client, tool: string, args: Dict): Promise<Dict> {
  const reply = (await c.callTool({ name: tool, arguments: args, _meta: META })) as Dict;
  const structured = reply["structuredContent"] as Dict | undefined;
  const text = ((reply["content"] as Dict[])[0]?.["text"] as string | undefined) ?? "{}";
  return (structured?.["result"] as Dict | undefined) ?? (JSON.parse(text) as Dict);
}

const SERVERS_REFUSAL =
  "repository refused: this repository is not allowed for this sandbox; only the administrator can allow it.";
const ACCOUNTS_REFUSAL =
  "repository refused: none of the user's Git accounts covers it; the user can add one in Settings › Secrets › Git accounts, or ask the administrator.";

describe.skipIf(!PYTHON || !LAN)("profile Git rule in the git tools", () => {
  const host = (): string =>
    (upstream?.url ?? "").slice("http://".length, (upstream?.url ?? "").indexOf("/", "http://".length));
  const noRequest = (): void => expect(upstream?.vus).toEqual([]);

  it("git_clone outside the chosen servers: git_rule_refused, English text without SSRF advice, no request", async () => {
    upstream = await demarrerAmont(root, true, LAN ?? "");
    sandbox.networkProfile = profile("servers", ["autre.lan"]);
    const { c, close } = await client(fake().callback);
    try {
      const r = await callTool(c, "git_clone", { url: upstream.url, into_path: "copie" });
      expect(r).toMatchObject({ ok: false, error: "git_rule_refused" });
      expect(String(r["message"])).toBe(`git_rule_refused: ${SERVERS_REFUSAL}`);
      expect(JSON.stringify(r)).not.toMatch(/SSRF|loopback|link-local|clone_url_blocked/iu);
      noRequest();
    } finally {
      await close();
    }
  }, 60_000);

  it("git_action clone: same refusal; init and local repos are not concerned", async () => {
    upstream = await demarrerAmont(root, true, LAN ?? "");
    sandbox.networkProfile = profile("servers", []);
    const { c, close } = await client(fake().callback);
    try {
      const r = await callTool(c, "git_action", { repo: "copie", action: "clone", target: upstream.url });
      expect(r).toMatchObject({ ok: false, error: "git_rule_refused" });
      expect(String(r["message"])).toContain(SERVERS_REFUSAL);
      expect(JSON.stringify(r)).not.toMatch(/SSRF/iu);
      expect(await callTool(c, "git_action", { repo: "local", action: "init" })).toMatchObject({ ok: true });
      noRequest();
    } finally {
      await close();
    }
  }, 60_000);

  it("Git accounts: with no covering account, refusal with the advice to add one; scopes requested from the core for the signed account", async () => {
    upstream = await demarrerAmont(root, true, LAN ?? "");
    sandbox.networkProfile = profile("accounts");
    const f = fake();
    const { c, close } = await client(f.callback);
    try {
      const r = await callTool(c, "git_clone", { url: upstream.url, into_path: "copie" });
      expect(r).toMatchObject({ ok: false, error: "git_rule_refused" });
      expect(String(r["message"])).toBe(`git_rule_refused: ${ACCOUNTS_REFUSAL}`);
      expect(f.scopeCalls).toBe(1);
      noRequest();
    } finally {
      await close();
    }
  }, 60_000);

  it("Git accounts: an account covering the repo allows the clone", async () => {
    upstream = await demarrerAmont(root, true, LAN ?? "");
    sandbox.networkProfile = profile("accounts");
    const f = fake();
    f.scopes = [{ host: host(), path: "depot", exact: false }];
    const { c, close } = await client(f.callback);
    try {
      expect(await callTool(c, "git_clone", { url: upstream.url, into_path: "copie" })).toMatchObject({
        ok: true,
      });
    } finally {
      await close();
    }
  }, 60_000);

  it("chosen servers: the listed server allows the clone; pushing a cloned repo is refused when the rule changes, the PR is not requested", async () => {
    upstream = await demarrerAmont(root, true, LAN ?? "");
    sandbox.networkProfile = profile("servers", [host()]);
    const f = fake();
    const { c, close } = await client(f.callback);
    try {
      expect(await callTool(c, "git_clone", { url: upstream.url, into_path: "copie" })).toMatchObject({
        ok: true,
      });
      await callTool(c, "git_start_work", { repo: "copie", branch_intent: "fix-b" });
      await callTool(c, "git_write", { repo: "copie", action: "write", path: "b.txt", content: "b\n" });
      expect(await callTool(c, "git_commit", { repo: "copie", message: "fix: b" })).toMatchObject({
        ok: true,
      });
      sandbox.networkProfile = profile("servers", ["autre.lan"]);
      const s = await callTool(c, "git_submit", { repo: "copie", title: "Corrige b" });
      expect(s).toMatchObject({ ok: false, error: "git_rule_refused" });
      expect(String(s["message"])).toContain(SERVERS_REFUSAL);
      expect(f.prs).toEqual([]);
    } finally {
      await close();
    }
  }, 60_000);

  it("git_submit: the PR is requested for the push URL, not the fetch one", async () => {
    upstream = await demarrerAmont(root, true, LAN ?? "");
    const f = fake();
    const { c, close } = await client(f.callback);
    try {
      expect(await callTool(c, "git_clone", { url: upstream.url, into_path: "copie" })).toMatchObject({
        ok: true,
      });
      git(
        path.join(sandbox.sandboxPath, "copie"),
        "config",
        "remote.origin.url",
        `http://${host()}/ailleurs.git`,
      );
      git(path.join(sandbox.sandboxPath, "copie"), "config", "remote.origin.pushurl", upstream.url);
      const br = String(
        (await callTool(c, "git_start_work", { repo: "copie", branch_intent: "fix-b" }))["branch"],
      );
      await callTool(c, "git_write", { repo: "copie", action: "write", path: "b.txt", content: "b\n" });
      await callTool(c, "git_commit", { repo: "copie", message: "fix: b" });
      const s = await callTool(c, "git_submit", { repo: "copie", title: "Corrige b" });
      expect(s).toMatchObject({ ok: true, branch: br });
      expect(f.prs).toHaveLength(1);
      expect(f.prs[0]?.[1]["remote_url"]).toBe(upstream.url);
    } finally {
      await close();
    }
  }, 60_000);
});
