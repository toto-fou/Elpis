// SPDX-License-Identifier: MIT
/** apps/toolhost/test/files/git-rule.test.ts — Git rule of a network profile: scopes, coverage of a URL, relay protections (local network, machine), refusal before any transfer and allowed clone end to end. */
import { readFileSync } from "node:fs";
import path from "node:path";

import { configBacDepuis, profilParId } from "@elpis/sandbox";
import type { ProfilReseau } from "@elpis/sandbox";
import { executorsSection } from "@elpis/sandbox/test";
import { adresseIpOuNul, parseNetwork } from "@elpis/common";
import type { AdresseIp, Reseau } from "@elpis/common";
import type { HoteMachine } from "@elpis/security";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AgentClient } from "../../src/files/agent";
import { repoGuard, profileProtections, runNetwork } from "../../src/files/git";
import type { GitSource } from "../../src/files/git";
import { arreterRelais } from "../../src/files/relais-git";
import { ruleCovers, profileGitRule, RelayRefused } from "@elpis/sandbox/shared";
import type { GitScope, GitRule } from "@elpis/sandbox/shared";
import { BacTest, dossierTemporaire, PYTHON } from "./aides";
import { demarrerAmont, JETON } from "./amont-git";
import type { Amont } from "./amont-git";

const source = (scopes: GitScope[] | Error = []): GitSource => ({
  gitCredential: async () => null,
  connectorScopes: async () => {
    if (scopes instanceof Error) throw scopes;
    return scopes;
  },
});
const gitProfile = (git_access: string, git_servers: string[] = []): ProfilReseau =>
  profilParId(
    configBacDepuis(
      executorsSection({
        network_profiles: [{ id: "p", name: "P", mode: "bridge", git_access, git_servers }],
      }),
    ),
    "p",
  );
const servers = (...hosts: string[]): GitRule => ({
  access: "servers",
  scopes: hosts.map((h) =>
    h.includes("/")
      ? { host: h.split("/")[0] as string, path: h.slice(h.indexOf("/") + 1) }
      : { host: h, path: "" },
  ),
});
const accounts = (...scopes: GitScope[]): GitRule => ({ access: "accounts", scopes: scopes });

describe("rule of a profile", () => {
  it("all repos: accounts are not read; absent or null too", async () => {
    const read = vi.fn(async () => [] as GitScope[]);
    expect(await profileGitRule(gitProfile("all"), read)).toEqual({ access: "all" });
    expect(await profileGitRule({ git_access: "all", git_servers: ["x.lan"] }, read)).toEqual({
      access: "all",
    });
    expect(read).not.toHaveBeenCalled();
  });

  it("chosen servers: host alone or host and organization, accounts are not read", async () => {
    const read = vi.fn(async () => [] as GitScope[]);
    expect(
      await profileGitRule(gitProfile("servers", ["git.lan:3000", "github.com/acme/api"]), read),
    ).toEqual({
      access: "servers",
      scopes: [
        { host: "git.lan:3000", path: "", exact: true },
        { host: "github.com", path: "acme/api", exact: false },
      ],
    });
    expect(await profileGitRule(gitProfile("servers"), read)).toEqual({ access: "servers", scopes: [] });
    expect(read).not.toHaveBeenCalled();
  });

  it("Git accounts: scopes read once; read failure: no scope", async () => {
    const p: GitScope = { host: "github.com", path: "acme", exact: false };
    const read = vi.fn(async () => [p]);
    expect(await profileGitRule(gitProfile("accounts"), read)).toEqual({ access: "accounts", scopes: [p] });
    expect(read).toHaveBeenCalledTimes(1);
    // Unreadable accounts are a failure, not an account without scope.
    await expect(
      profileGitRule(gitProfile("accounts"), () => Promise.reject(new Error("core injoignable"))),
    ).rejects.toThrow("core injoignable");
  });
});

describe("ruleCovers", () => {
  it("all repos: any URL, even an unreadable one", () => {
    for (const u of ["https://x.example/a/b.git", "n'importe quoi", ""])
      expect(ruleCovers({ access: "all" }, u)).toBe(true);
  });

  it("whole server: the host, case-insensitive, with its port as written", () => {
    const r = servers("git.lan", "git.lan:3000");
    for (const u of [
      "https://git.lan/o/r.git",
      "https://GIT.LAN/o/r",
      "http://git.lan:3000/o/r.git",
      "https://git.lan/a/b/c/d",
    ])
      expect(ruleCovers(r, u), u).toBe(true);
    expect(ruleCovers(servers("git.lan"), "https://git.lan:443/o/r"), "443 écrit").toBe(true);
    expect(ruleCovers(servers("git.lan"), "http://git.lan:80/o/r"), "80 écrit").toBe(true);
    expect(ruleCovers(servers("git.lan:443"), "https://git.lan/o/r"), "443 choisi").toBe(true);
    expect(ruleCovers(servers("git.lan:80"), "http://GIT.lan/o/r"), "80 choisi").toBe(true);
    expect(ruleCovers(servers("git.lan:443"), "http://git.lan/o/r"), "443 choisi, HTTP").toBe(false);
    expect(ruleCovers(servers("git.lan"), "http://git.lan:443/o/r"), "HTTP sur 443").toBe(false);
    expect(ruleCovers(servers("git.lan:80"), "https://git.lan/o/r"), "80 choisi, HTTPS").toBe(false);
    for (const u of [
      "https://autre.lan/o/r.git",
      "https://git.lan:3001/o/r.git",
      "https://sous.git.lan/o/r.git",
      "https://git.lan.evil.example/o/r.git",
      "https://evilgit.lan/o/r.git",
    ])
      expect(ruleCovers(r, u), u).toBe(false);
  });

  it("path scope: equal or below, segment boundary, case-insensitive", () => {
    const r = servers("github.com/acme");
    for (const u of [
      "https://github.com/acme/api.git",
      "https://github.com/Acme/API",
      "https://GITHUB.com/ACME/api/sous/dossier",
      "https://github.com/acme",
      "https://github.com/acme.git",
    ])
      expect(ruleCovers(r, u), u).toBe(true);
    for (const u of [
      "https://github.com/acme2/api.git",
      "https://github.com/acm/api.git",
      "https://github.com/autre/acme/api.git",
      "https://github.com/",
      "https://gitlab.com/acme/api.git",
    ])
      expect(ruleCovers(r, u), u).toBe(false);
  });

  it("deeper path scope: the repo itself or its subpaths", () => {
    const r = servers("github.com/acme/api");
    expect(ruleCovers(r, "https://github.com/acme/api.git")).toBe(true);
    expect(ruleCovers(r, "https://github.com/acme/api/sous")).toBe(true);
    expect(ruleCovers(r, "https://github.com/acme/api2.git")).toBe(false);
    expect(ruleCovers(r, "https://github.com/acme")).toBe(false);
  });

  it("non-plain segments under a path scope: never covered", () => {
    const r = servers("github.com/acme");
    for (const u of [
      "https://github.com/acme/..%2fevil",
      "https://github.com/acme/%2e%2e/x",
      "https://github.com/acme/..;/x",
      "https://github.com/acme/..%5cx",
      "https://github.com/acme/a%2fb",
      "https://github.com/acme/a%20b",
      "https://github.com/acme/a;b",
      "https://github.com/acme/é",
      "https://github.com/acme/../x",
      "https://github.com/acme/./x",
    ])
      expect(ruleCovers(r, u), u).toBe(false);
  });

  it("whole server: segments are not required to be plain", () => {
    expect(ruleCovers(servers("git.lan"), "https://git.lan/a/..%2fb")).toBe(true);
  });

  it("exact case for an `exact` scope (Git account of a generic service), not for the others", () => {
    const exact = accounts({ host: "git.lan", path: "Acme", exact: true });
    expect(ruleCovers(exact, "https://git.lan/Acme/Api.git")).toBe(true);
    expect(ruleCovers(exact, "https://GIT.lan/Acme/api")).toBe(true);
    expect(ruleCovers(exact, "https://git.lan/acme/Api.git")).toBe(false);
    expect(ruleCovers(exact, "https://git.lan/ACME/api.git")).toBe(false);
    const loose = accounts({ host: "git.lan", path: "Acme", exact: false });
    expect(ruleCovers(loose, "https://git.lan/acme/api.git")).toBe(true);
    expect(ruleCovers(accounts({ host: "git.lan", path: "Acme" }), "https://git.lan/ACME/x")).toBe(true);
  });

  it("a whole-host scope is bounded neither by case nor by the form of the path", () => {
    expect(ruleCovers(accounts({ host: "git.lan", path: "", exact: true }), "https://git.lan/Z/Y.git")).toBe(
      true,
    );
  });

  it("several scopes: one is enough; no scope: nothing is covered", () => {
    const r = accounts({ host: "a.lan", path: "x" }, { host: "b.lan", path: "" });
    expect(ruleCovers(r, "https://b.lan/n'importe/quoi")).toBe(true);
    expect(ruleCovers(r, "https://a.lan/x/r")).toBe(true);
    expect(ruleCovers(r, "https://a.lan/y/r")).toBe(false);
    expect(ruleCovers(accounts(), "https://a.lan/x/r")).toBe(false);
    expect(ruleCovers(servers(), "https://a.lan/x/r")).toBe(false);
  });

  it("unreadable URL, with credentials, query, other scheme: never covered", () => {
    const r = servers("git.lan");
    for (const u of [
      "",
      "pas une url",
      "git://git.lan/o/r.git",
      "ssh://git@git.lan/o/r.git",
      "https://u:p@git.lan/o/r.git",
      "https://git.lan/o/r.git?x=1",
      "https://git.lan/o/r.git#f",
      "https://git.lan",
      "https://git.lan/",
    ])
      expect(ruleCovers(r, u), u).toBe(false);
  });
});

describe("repoGuard: profile protections", () => {
  const parseIp = (t: string): AdresseIp => adresseIpOuNul(t) as AdresseIp;
  const net = (t: string): Reseau => parseNetwork(t) as Reseau;
  const machine = async (): Promise<HoteMachine> => ({
    adresses: [parseIp("192.0.2.7"), parseIp("172.18.0.1")],
    reseaux: [net("172.18.0.0/16")],
  });
  const guardReason = async (
    url: string,
    protections: { local?: boolean; machine?: boolean; metadata?: boolean; allowed?: string[] } | undefined,
    adresses: string[] = [],
  ): Promise<string | null> =>
    (
      await repoGuard(
        url,
        async () => adresses,
        machine,
        protections && {
          local: false,
          machine: false,
          metadata: false,
          ...protections,
          allowed: new Set(protections.allowed ?? []),
        },
      )
    ).motif;

  it("no protection: the machine address and the local network are allowed", async () => {
    expect(await guardReason("http://192.0.2.7:3000/o/r.git", undefined)).toBeNull();
    expect(await guardReason("http://10.1.2.3/o/r.git", undefined)).toBeNull();
    expect(
      await guardReason("http://git.lan/o/r.git", { local: false, machine: false }, ["10.1.2.3"]),
    ).toBeNull();
  });

  it("machine: the machine address is refused only when the protection is checked", async () => {
    expect(await guardReason("http://192.0.2.7:3000/o/r.git", { machine: true })).toMatch(/^blocked_ip /);
    expect(await guardReason("http://git.lan/o/r.git", { machine: true }, ["192.0.2.7"])).toMatch(
      /^resolves_to_blocked /,
    );
    expect(await guardReason("http://[::ffff:192.0.2.7]/o/r.git", { machine: true })).toMatch(/^blocked_ip /);
    expect(await guardReason("http://192.0.2.7:3000/o/r.git", { local: true })).toBeNull();
    expect(await guardReason("http://192.0.2.50/o/r.git", { machine: true })).toBeNull();
  });

  it("local network: private, shared and link-local refused only when the protection is checked", async () => {
    for (const ip of ["10.1.2.3", "172.16.5.5", "192.168.200.1", "100.64.0.9"]) {
      expect(await guardReason(`http://${ip}/o/r.git`, { local: true }), ip).toMatch(/^blocked_ip /);
      expect(await guardReason(`http://${ip}/o/r.git`, { machine: true }), ip).toBeNull();
      expect(await guardReason("http://git.lan/o/r.git", { local: true }, [ip]), ip).toMatch(
        /^resolves_to_blocked /,
      );
    }
    expect(await guardReason("http://[::ffff:10.1.2.3]/o/r.git", { local: true })).toMatch(/^blocked_ip /);
    expect(await guardReason("http://git.lan/o/r.git", { local: true }, ["::ffff:10.1.2.3"])).toMatch(
      /^resolves_to_blocked /,
    );
    expect(await guardReason("http://198.51.100.9/o/r.git", { local: true })).toBeNull();
  });

  it("host of `allowed`: escapes both protections, with its port as reached", async () => {
    const allowed = ["10.1.2.3:3000", "git.lan", "192.0.2.7:8080"];
    const both = { local: true, machine: true, allowed };
    expect(await guardReason("http://10.1.2.3:3000/o/r.git", both)).toBeNull();
    expect(await guardReason("http://10.1.2.3:3001/o/r.git", both)).toMatch(/^blocked_ip /);
    expect(await guardReason("http://10.1.2.3/o/r.git", both)).toMatch(/^blocked_ip /);
    expect(await guardReason("http://GIT.lan/o/r.git", both, ["10.9.9.9"])).toBeNull();
    expect(await guardReason("http://git.lan:3000/o/r.git", both, ["10.9.9.9"])).toMatch(
      /^resolves_to_blocked /,
    );
    expect(await guardReason("http://192.0.2.7:8080/o/r.git", both)).toBeNull();
    expect(await guardReason("http://192.0.2.7:8081/o/r.git", both)).toMatch(/^blocked_ip /);
    expect(await guardReason("http://autre.lan/o/r.git", both, ["10.9.9.9"])).toMatch(
      /^resolves_to_blocked /,
    );
    expect(await guardReason("http://git.lan:80/o/r.git", both, ["10.9.9.9"])).toBeNull();
    const https = { local: true, machine: true, allowed: ["git.lan:443"] };
    expect(await guardReason("https://git.lan/o/r.git", https, ["10.9.9.9"])).toBeNull();
    expect(await guardReason("http://git.lan/o/r.git", https, ["10.9.9.9"])).toMatch(/^resolves_to_blocked /);
  });

  it("cloud metadata: refused when the protection is checked, even for an allowed host", async () => {
    for (const ip of ["100.100.100.200", "168.63.129.16"]) {
      expect(await guardReason(`http://${ip}/o/r.git`, undefined), ip).toBeNull();
      expect(await guardReason(`http://${ip}/o/r.git`, { metadata: true, allowed: [ip] }), ip).toMatch(
        /^blocked_ip /,
      );
      expect(await guardReason("http://git.lan/o/r.git", { metadata: true }, [ip]), ip).toMatch(
        /^resolves_to_blocked /,
      );
    }
  });

  it("protected profile: IPv6 refused, a name with only IPv6 refused, only its IPv4 addresses kept", async () => {
    for (const p of [{ local: true }, { machine: true }, { metadata: true }]) {
      expect(await guardReason("http://[2001:db8::5]/o/r.git", p), JSON.stringify(p)).toMatch(/^blocked_ip /);
      expect(await guardReason("http://git.lan/o/r.git", p, ["2001:db8::5"])).toBe("ipv6_only");
    }
    const r = await repoGuard(
      "http://git.lan/o/r.git",
      async () => ["2001:db8::5", "198.51.100.9"],
      machine,
      { local: true, machine: false, metadata: false, allowed: new Set() },
    );
    expect(r).toEqual({ motif: null, adresses: ["198.51.100.9"] });
    expect(await guardReason("http://git.lan/o/r.git", undefined, ["2001:db8::5"])).toBeNull();
  });

  it("profileProtections: open profile only; only chosen servers escape, never Git accounts", () => {
    const openProfile = { mode: "bridge", block_metadata: true, block_lan: true, block_host: false } as const;
    expect(profileProtections({ ...openProfile, mode: "allowlist_ip" }, { access: "all" })).toEqual({
      local: false,
      machine: false,
      metadata: false,
      allowed: new Set(),
    });
    expect(
      profileProtections(openProfile, {
        access: "servers",
        scopes: [{ host: "git.lan:3000", path: "acme" }],
      }),
    ).toEqual({ local: true, machine: false, metadata: true, allowed: new Set(["git.lan:3000"]) });
    expect(
      profileProtections(openProfile, { access: "accounts", scopes: [{ host: "git.lan", path: "" }] }),
    ).toEqual({
      local: true,
      machine: false,
      metadata: true,
      allowed: new Set(),
    });
  });

  it("container networks of the machine and critical addresses: refused even for an allowed host", async () => {
    const both = {
      local: true,
      machine: true,
      allowed: ["172.18.0.5", "127.0.0.1", "169.254.169.254", "git.lan", "git.lan:3000"],
    };
    expect(await guardReason("http://172.18.0.5/o/r.git", both)).toMatch(/^blocked_ip /);
    expect(await guardReason("http://127.0.0.1/o/r.git", both)).toMatch(/^blocked_ip /);
    expect(await guardReason("http://169.254.169.254/o/r.git", both)).toMatch(/^blocked_ip /);
    expect(await guardReason("http://git.lan/o/r.git", both, ["172.18.0.7"])).toMatch(
      /^resolves_to_blocked /,
    );
    expect(await guardReason("http://git.lan/o/r.git", both, ["127.0.0.2"])).toMatch(/^resolves_to_blocked /);
    expect(await guardReason("http://git.lan/o/r.git", both, ["169.254.169.254"])).toMatch(
      /^resolves_to_blocked /,
    );
    expect(await guardReason("http://git.lan/o/r.git", {}, ["172.18.0.7"])).toMatch(/^resolves_to_blocked /);
  });
});

describe.skipIf(!PYTHON)("runNetwork: profile Git rule", () => {
  let root: string;
  let cleanup: () => void;
  let sandbox: BacTest;
  let agent: AgentClient;
  let upstream: Amont;

  beforeEach(async () => {
    [root, cleanup] = dossierTemporaire("elpis-regle-git-");
    sandbox = new BacTest(root);
    agent = new AgentClient(sandbox);
    upstream = await demarrerAmont(root);
  });
  afterEach(async () => {
    await upstream.fermer();
    await sandbox.arreter();
    await arreterRelais();
    cleanup();
  });

  const host = (): string =>
    upstream.url.slice("http://".length, upstream.url.indexOf("/", "http://".length));
  const clone = (src: GitSource, extra: Record<string, unknown> = {}, url = upstream.url, dest = "copie") =>
    runNetwork(agent, "", ["clone", "-q", "--", url, dest], {
      account: { user_id: 1, username: "bob" },
      url,
      source: src,
      auth: { user: "u", token: JETON, origin: new URL(url).origin },
      guard: async () => ({ motif: null, adresses: null }),
      ...extra,
    });
  const refusal = async (p: Promise<unknown>): Promise<RelayRefused> => {
    const e = await p.then(
      () => null,
      (x: unknown) => x,
    );
    expect(e).toBeInstanceOf(RelayRefused);
    return e as RelayRefused;
  };

  it("all repos: the clone goes through, as without a rule", async () => {
    sandbox.networkProfile = gitProfile("all");
    const r = await clone(source());
    expect(r.ok, r.stderr).toBe(true);
    expect(readFileSync(path.join(sandbox.sandboxPath, "copie", "a.txt"), "utf-8")).toBe("a\n");
  }, 30_000);

  it("chosen servers: the repo of a listed server goes through; each relay request is judged by the guard", async () => {
    sandbox.networkProfile = gitProfile("servers", [host()]);
    const seen: string[] = [];
    const r = await clone(source(), {
      guard: async (u: string) => {
        seen.push(u);
        return { motif: null, adresses: null };
      },
    });
    expect(r.ok, r.stderr).toBe(true);
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(seen.every((u) => u.startsWith(upstream.url.slice(0, -"/depot.git".length)))).toBe(true);
  }, 30_000);

  it("chosen servers: another server is refused (git_rule) before the guard, without a request to the upstream", async () => {
    sandbox.networkProfile = gitProfile("servers", ["autre.lan"]);
    const guardSpy = vi.fn(async () => ({ motif: null, adresses: null }));
    const e = await refusal(clone(source(), { guard: guardSpy }));
    expect([e.code, e.message]).toEqual([
      "git_rule",
      "repository refused: this repository is not allowed for this sandbox; only the administrator can allow it.",
    ]);
    expect(guardSpy).not.toHaveBeenCalled();
    expect(upstream.vus).toEqual([]);
  });

  it("no server listed: everything is refused", async () => {
    sandbox.networkProfile = gitProfile("servers", []);
    expect((await refusal(clone(source()))).code).toBe("git_rule");
  });

  it("Git accounts: an account covering the repo allows it; otherwise refusal with the advice to add one", async () => {
    sandbox.networkProfile = gitProfile("accounts");
    const r = await clone(source([{ host: host(), path: "depot", exact: false }]));
    expect(r.ok, r.stderr).toBe(true);
    for (const scopes of [[], [{ host: host(), path: "autre" }], [{ host: "autre.lan", path: "" }]]) {
      const e = await refusal(clone(source(scopes), {}, upstream.url, "copie2"));
      expect([e.code, e.message]).toEqual([
        "git_rule",
        "repository refused: none of the user's Git accounts covers it; the user can add one in Settings › Secrets › Git accounts, or ask the administrator.",
      ]);
    }
  }, 30_000);

  it("Git accounts: the core being down lets nothing through, and says so", async () => {
    sandbox.networkProfile = gitProfile("accounts");
    const e = await refusal(clone(source(new Error("core injoignable"))));
    expect([e.code, e.message]).toEqual([
      "git_accounts_unavailable",
      "the user's Git accounts cannot be read: try again.",
    ]);
    expect(upstream.vus).toEqual([]);
  });

  it("malformed URL: refused as such before the rule", async () => {
    sandbox.networkProfile = gitProfile("servers", []);
    for (const url of [
      "https://u:p@h.lan/x.git",
      "https://h.lan/a/../b.git",
      "https://h.lan/x.git?a=1",
      "https:///x.git",
    ]) {
      const e = await refusal(clone(source(), {}, url));
      expect(e.code, url).toBe("malformed_url");
    }
    expect((await refusal(clone(source(), {}, "git://h.lan/x.git"))).code).toBe("scheme_not_relayed");
  });

  it("default guard: profile protections applied to the allowed repo", async () => {
    sandbox.networkProfile = profilParId(
      configBacDepuis(
        executorsSection({
          network_profiles: [
            {
              id: "p",
              name: "P",
              mode: "bridge",
              block_lan: true,
              git_access: "servers",
              git_servers: [host()],
            },
          ],
        }),
      ),
      "p",
    );
    const e = await refusal(clone(source(), { guard: undefined }));
    expect(e.code).toBe("blocked_remote");
    expect(e.message).toMatch(/^repository refused \(SSRF protection\): /u);
  });
});
