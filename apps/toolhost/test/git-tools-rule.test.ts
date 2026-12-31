// SPDX-License-Identifier: MIT
/** apps/toolhost/test/git-tools-rule.test.ts — Git rule of the network profile as seen by the git tools: clone, action, push and PR refused outside the rule without SSRF advice, Git account scopes requested from the core, PR opened on the push URL. */
import path from "node:path";

import { configBacDepuis, profilParId } from "@elpis/sandbox";
import type { ProfilReseau } from "@elpis/sandbox";
import { executorsSection } from "@elpis/sandbox/test";
import type { Dict } from "@elpis/common";
import { describe, expect, it } from "vitest";

import { PYTHON } from "./files/aides";
import { demarrerAmont, git, JETON } from "./files/amont-git";
import { LAN_ADDRESS } from "./git-real-host";
import { callTool, client, toolsHost } from "./git-tools-host";
import type { GitCallback } from "../src/mcp/git/family";

const h = toolsHost();

const profile = (git_access: string, git_servers: string[] = []): ProfilReseau =>
  profilParId(
    configBacDepuis(
      executorsSection({
        network_profiles: [
          {
            id: "p",
            name: "P",
            mode: "bridge",
            block_lan: false,
            block_host: false,
            git_access,
            git_servers,
          },
        ],
      }),
    ),
    "p",
  );

interface Fake {
  readonly callback: GitCallback;
  readonly prs: [Dict, Dict][];
  readonly scopeLists: { host: string; path: string; exact?: boolean }[];
  scopes: { host: string; path: string; exact?: boolean }[];
  scopeCalls: number;
}

/** Simulated core: the upstream token, adjustable Git account scopes, PRs recorded. */
function fake(): Fake {
  const f = { prs: [], scopeLists: [], scopes: [], scopeCalls: 0 } as unknown as Fake;
  const host = (url: string): string => url.replace(/^https?:\/\//u, "").split("/")[0] ?? "";
  const callback: GitCallback = {
    identityForUsername: (u) => Promise.resolve(u === "alice" ? { user_id: 7 } : null),
    gitCredential: (_account, url) =>
      Promise.resolve(
        h.upstream && host(url) === host(h.upstream.url)
          ? { username: "u", token: JETON, host: host(h.upstream.url) }
          : null,
      ),
    connectorScopes: () => {
      f.scopeCalls += 1;
      return Promise.resolve(f.scopes);
    },
    openPr: (account, d) => {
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

const SERVERS_REFUSAL =
  "repository refused: this repository is not allowed for this sandbox; only the administrator can allow it.";
const ACCOUNTS_REFUSAL =
  "repository refused: none of the user's Git accounts covers it; the user can add one in Settings › Secrets › Git accounts, or ask the administrator.";

describe.skipIf(!PYTHON || !LAN_ADDRESS)("profile Git rule in the git tools", () => {
  const host = (): string =>
    (h.upstream?.url ?? "").slice("http://".length, (h.upstream?.url ?? "").indexOf("/", "http://".length));
  const noRequest = (): void => expect(h.upstream?.vus).toEqual([]);

  it("git_clone outside the chosen servers: git_rule_refused, English text without SSRF advice, no request", async () => {
    h.upstream = await demarrerAmont(h.root, true, LAN_ADDRESS ?? "");
    h.sandbox.profile = profile("servers", ["autre.lan"]);
    const { c, close } = await client(fake().callback);
    try {
      const r = await callTool(c, "git_clone", { url: h.upstream.url, into_path: "copie" });
      expect(r).toMatchObject({ ok: false, error: "git_rule_refused" });
      expect(String(r["message"])).toBe(`git_rule_refused: ${SERVERS_REFUSAL}`);
      expect(JSON.stringify(r)).not.toMatch(/SSRF|loopback|link-local|clone_url_blocked/iu);
      noRequest();
    } finally {
      await close();
    }
  }, 60_000);

  it("git_action clone: same refusal; init and local repos are not concerned", async () => {
    h.upstream = await demarrerAmont(h.root, true, LAN_ADDRESS ?? "");
    h.sandbox.profile = profile("servers", []);
    const { c, close } = await client(fake().callback);
    try {
      const r = await callTool(c, "git_action", { repo: "copie", action: "clone", target: h.upstream.url });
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
    h.upstream = await demarrerAmont(h.root, true, LAN_ADDRESS ?? "");
    h.sandbox.profile = profile("accounts");
    const f = fake();
    const { c, close } = await client(f.callback);
    try {
      const r = await callTool(c, "git_clone", { url: h.upstream.url, into_path: "copie" });
      expect(r).toMatchObject({ ok: false, error: "git_rule_refused" });
      expect(String(r["message"])).toBe(`git_rule_refused: ${ACCOUNTS_REFUSAL}`);
      expect(f.scopeCalls).toBe(1);
      noRequest();
    } finally {
      await close();
    }
  }, 60_000);

  it("Git accounts: an account covering the repo allows the clone", async () => {
    h.upstream = await demarrerAmont(h.root, true, LAN_ADDRESS ?? "");
    h.sandbox.profile = profile("accounts");
    const f = fake();
    f.scopes = [{ host: host(), path: "depot", exact: false }];
    const { c, close } = await client(f.callback);
    try {
      expect(await callTool(c, "git_clone", { url: h.upstream.url, into_path: "copie" })).toMatchObject({
        ok: true,
      });
    } finally {
      await close();
    }
  }, 60_000);

  it("chosen servers: the listed server allows the clone; pushing a cloned repo is refused when the rule changes, the PR is not requested", async () => {
    h.upstream = await demarrerAmont(h.root, true, LAN_ADDRESS ?? "");
    h.sandbox.profile = profile("servers", [host()]);
    const f = fake();
    const { c, close } = await client(f.callback);
    try {
      expect(await callTool(c, "git_clone", { url: h.upstream.url, into_path: "copie" })).toMatchObject({
        ok: true,
      });
      await callTool(c, "git_start_work", { repo: "copie", branch_intent: "fix-b" });
      await callTool(c, "git_write", { repo: "copie", action: "write", path: "b.txt", content: "b\n" });
      expect(await callTool(c, "git_commit", { repo: "copie", message: "fix: b" })).toMatchObject({
        ok: true,
      });
      h.sandbox.profile = profile("servers", ["autre.lan"]);
      const s = await callTool(c, "git_submit", { repo: "copie", title: "Corrige b" });
      expect(s).toMatchObject({ ok: false, error: "git_rule_refused" });
      expect(String(s["message"])).toContain(SERVERS_REFUSAL);
      expect(f.prs).toEqual([]);
    } finally {
      await close();
    }
  }, 60_000);

  it("git_submit: the PR is requested for the push URL, not the fetch one", async () => {
    h.upstream = await demarrerAmont(h.root, true, LAN_ADDRESS ?? "");
    const f = fake();
    const { c, close } = await client(f.callback);
    try {
      expect(await callTool(c, "git_clone", { url: h.upstream.url, into_path: "copie" })).toMatchObject({
        ok: true,
      });
      git(
        path.join(h.sandbox.sandboxPath, "copie"),
        "config",
        "remote.origin.url",
        `http://${host()}/ailleurs.git`,
      );
      git(path.join(h.sandbox.sandboxPath, "copie"), "config", "remote.origin.pushurl", h.upstream.url);
      const br = String(
        (await callTool(c, "git_start_work", { repo: "copie", branch_intent: "fix-b" }))["branch"],
      );
      await callTool(c, "git_write", { repo: "copie", action: "write", path: "b.txt", content: "b\n" });
      await callTool(c, "git_commit", { repo: "copie", message: "fix: b" });
      const s = await callTool(c, "git_submit", { repo: "copie", title: "Corrige b" });
      expect(s).toMatchObject({ ok: true, branch: br });
      expect(f.prs).toHaveLength(1);
      expect(f.prs[0]?.[1]["remote_url"]).toBe(h.upstream.url);
    } finally {
      await close();
    }
  }, 60_000);
});
