// SPDX-License-Identifier: MIT
/** apps/core/test/admin-network-view.test.ts — the console's network view (apps/frontend/src/features/admin/network-view.ts) follows @elpis/sandbox and the start script: constants, refused ranges, hardened sandbox, rules equal line for line to those services/sandbox-agent/demarrage.sh passes to fake iptables, resolvers (`--dns`) and pinned names (`--add-host`) of the real `buildRunArgs`, for edited profiles, saved ones (`profilsAssainis`) and read back as the server does. */
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

import { adresseIpOuNul } from "@elpis/common";
import type { AdresseIp } from "@elpis/common";
import type { HoteMachine } from "@elpis/security";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { profilsAssainis } from "../src/admin/executeurs";
import { DNS_DE_GARDE, dossierTemporaire, executorsSection, FauxCli } from "@elpis/sandbox/test";
import {
  appliedRules,
  containerResolvers,
  FALLBACK_DNS,
  isHardenedProfile,
  LOCAL_RANGES,
  METADATA_RANGES,
  pinnedHosts,
  refusedRanges,
  SANDBOX_NETWORK,
  viewProtections,
} from "@elpis/web/test";
import type { ProfileView, ViewContext } from "@elpis/web/test";
import {
  PLAGES_LOCALES,
  PLAGES_METADONNEES,
  plagesRefusees,
  protectionsDe,
  releveHote,
  RESEAU_BACS,
  sandboxAdminConfigDepuis,
  UserSandbox,
} from "@elpis/sandbox";

const SCRIPT = new URL("../../../services/sandbox-agent/demarrage.sh", import.meta.url);

const ip = (text: string): AdresseIp => {
  const a = adresseIpOuNul(text);
  if (a === null) throw new Error(text);
  return a;
};
/** Test machine: loopback, documentation addresses (one twice), IPv6, and the loopback broadcast the kernel reports. */
const MACHINE: HoteMachine = {
  adresses: ["127.0.0.1", "192.0.2.10", "198.51.100.7", "192.0.2.10", "::1", "2001:db8::10"].map(ip),
  reseaux: [],
  diffusions: ["127.255.255.255", "192.0.2.255", "198.51.100.255"].map(ip),
};
const MACHINE_VIEW = (() => {
  const { adresses, diffusions } = releveHote(MACHINE);
  return { addresses: adresses, broadcasts: diffusions };
})();
/** Current addresses of the domains, as the console serves them: resolved, unresolvable, no answer. */
const DOMAINS: Record<string, string[] | null> = {
  "api.example.com": ["192.0.2.20", "192.0.2.21"],
  "cdn.example.org": ["198.51.100.5"],
  "absent.example.net": [],
  "lent.example.net": null,
};
const viewContext = (sudo = true): ViewContext => ({
  sudo,
  machine: MACHINE_VIEW,
  domains: DOMAINS,
  state: "loaded",
});
const COMBINATIONS = [0, 1, 2, 3, 4, 5, 6, 7].map((n) => ({
  block_metadata: (n & 1) === 1,
  block_lan: (n & 2) === 2,
  block_host: (n & 4) === 4,
}));

let tmp: string;
let cleanup: () => void;
let scriptCopy: string;
let callLog: string;
let ruleset: string;

beforeAll(() => {
  [tmp, cleanup] = dossierTemporaire("elpis-network-view-");
  const bin = path.join(tmp, "bin");
  mkdirSync(bin);
  callLog = path.join(tmp, "calls.log");
  ruleset = path.join(tmp, "restore.in");
  const inet6 = path.join(tmp, "if_inet6");
  writeFileSync(inet6, "");
  for (const tool of ["iptables", "ip6tables", "iptables-restore", "setpriv"]) {
    writeFileSync(
      path.join(bin, tool),
      `#!/bin/sh
{ printf '%s' "${tool}"; for a; do printf ' %s' "$a"; done; printf '\\n'; } >> "${callLog}"
[ "${tool}" = iptables-restore ] && cat > "${ruleset}"
exit 0
`,
    );
    chmodSync(path.join(bin, tool), 0o755);
  }
  for (const tool of ["env", "tr", "cat"])
    symlinkSync(
      spawnSync("sh", ["-c", `command -v ${tool}`], { encoding: "utf8" }).stdout.trim(),
      path.join(bin, tool),
    );
  const lines = readFileSync(SCRIPT, "utf8").split("\n");
  const i = lines.findIndex((l) => l.startsWith("PATH=/usr/local/sbin"));
  expect(i).toBeGreaterThan(-1);
  lines[i] = `PATH=${bin}`;
  scriptCopy = path.join(tmp, "demarrage.sh");
  writeFileSync(scriptCopy, lines.join("\n").replaceAll("/proc/net/if_inet6", inet6));
});

afterAll(() => cleanup());

/** The real script, run with the given environment: calls noted and iptables-restore input. */
function runScript(env: Record<string, string>): { rc: number | null; calls: string[]; rules: string[] } {
  writeFileSync(callLog, "");
  writeFileSync(ruleset, "");
  const r = spawnSync("/bin/sh", [scriptCopy, "sleep", "infinity"], {
    env: { ...env, HOME: tmp },
    encoding: "utf8",
  });
  const read = (f: string): string[] => readFileSync(f, "utf8").split("\n").filter(Boolean);
  return { rc: r.status, calls: read(callLog), rules: read(ruleset) };
}

/** What the console sends for an edited profile: interface fields removed, ports emptied under "All". */
function sentProfile(p: ProfileView & { name: string }): Record<string, unknown> {
  const sent: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(p)) if (!k.startsWith("_")) sent[k] = v;
  sent["ports"] = p._portsMode === "all" ? [] : (p.ports ?? []);
  return sent;
}

/** Profile read back by the container (saved first by the console with `saved`), and `docker run` argv of its sandbox created now. */
async function createSandbox(p: ProfileView & { name: string }, sudo = true, saved = false) {
  const warned: string[] = [];
  const profiles = saved ? profilsAssainis({ network_profiles: [sentProfile(p)] }, warned) : [sentProfile(p)];
  const cfg = sandboxAdminConfigDepuis(
    executorsSection({ network_profiles: profiles, allow_sudo: sudo }),
    () => undefined,
  );
  const sb = new UserSandbox(1, "alice", path.join(tmp, "sb", "alice", "work"), cfg, p.id, {
    cli: new FauxCli(),
  });
  const profile = sb.networkProfile;
  const refused = await plagesRefusees(protectionsDe(profile), () => Promise.resolve(MACHINE));
  const resolved = Object.fromEntries(
    profile.domains.flatMap((d) => (DOMAINS[d]?.length ? [[d, DOMAINS[d] ?? []]] : [])),
  ) as Record<string, string[]>;
  return { sb, profile, argv: sb.buildRunArgs(profile, resolved, refused) };
}

/** Filter variables (`-e ELPIS_…`) of a `docker run` argv. */
function filterVariables(argv: readonly string[]): Record<string, string> {
  const env: Record<string, string> = {};
  argv.forEach((a, i) => {
    const v = argv[i + 1] ?? "";
    if (a === "-e" && v.startsWith("ELPIS_")) env[v.slice(0, v.indexOf("="))] = v.slice(v.indexOf("=") + 1);
  });
  return env;
}

/** Values of a repeated option of a `docker run` argv (`--dns`, `--add-host`). */
function optionValues(argv: readonly string[], option: string): string[] {
  return argv.flatMap((a, i) => (a === option ? [argv[i + 1] ?? ""] : []));
}

/** Rules of the view and rules of the real script, for the same edited profile (saved first with `saved`). */
async function compare(p: ProfileView & { name: string }, saved = false) {
  const { argv } = await createSandbox(p, true, saved);
  const output = runScript(filterVariables(argv));
  return { view: appliedRules(p, viewContext()), output, argv };
}

const allowlist = (fields: Partial<ProfileView>): ProfileView & { name: string } => ({
  id: "allowlist",
  name: "Allowlist",
  mode: "allowlist_ip",
  ips: [],
  domains: [],
  ports: [],
  dns: [],
  _portsMode: "list",
  ...fields,
});

describe("console network view: same constants and ranges as @elpis/sandbox", () => {
  it("protection ranges and sandbox network", () => {
    expect(METADATA_RANGES).toEqual(PLAGES_METADONNEES);
    expect(LOCAL_RANGES).toEqual(PLAGES_LOCALES);
    expect(SANDBOX_NETWORK).toBe(RESEAU_BACS);
    expect(FALLBACK_DNS).toBe(DNS_DE_GARDE);
  });

  it.each(COMBINATIONS)("refused ranges %j: those of plagesRefusees, machine reading included", async (c) => {
    const p = { id: "o", mode: "bridge" as const, ...c };
    const actual = await plagesRefusees(protectionsDe({ ...p }), () => Promise.resolve(MACHINE));
    expect(refusedRanges(viewProtections(p), MACHINE_VIEW)).toEqual(actual);
  });

  // The server message is French: it is matched as the server writes it.
  it('"host" protection without a non-loopback machine address: the container refuses to start, the view says so', async () => {
    const loopback: HoteMachine = {
      adresses: [ip("127.0.0.1")],
      reseaux: [],
      diffusions: [ip("127.255.255.255")],
    };
    await expect(plagesRefusees(["host"], () => Promise.resolve(loopback))).rejects.toThrow(
      /aucune adresse/u,
    );
    const { adresses, diffusions } = releveHote(loopback);
    expect(refusedRanges(["host"], { addresses: adresses, broadcasts: diffusions })).toBeNull();
    expect(
      appliedRules({ id: "o", mode: "bridge", block_host: true }, { ...viewContext(), machine: null }),
    ).toEqual({
      kind: "unknown-machine",
    });
  });

  it.each([true, false])("hardened sandbox (sudo allowed: %s): as UserSandbox.durci", async (sudo) => {
    const profiles: (ProfileView & { name: string })[] = [
      { id: "isolated", name: "Isolated", mode: "none" },
      { id: "o", name: "Open", mode: "bridge" },
      { id: "p", name: "Protected", mode: "bridge", block_lan: true },
      allowlist({ ips: ["203.0.113.10"] }),
    ];
    for (const p of profiles) {
      const { sb, profile } = await createSandbox(p, sudo);
      expect(isHardenedProfile(p, sudo), p.id).toBe(sb.durci(profile));
    }
  });
});

describe("console network view: rules equal to those of the start script", () => {
  it.each<[string, ProfileView & { name: string }]>([
    [
      "allowlist of addresses and networks, canonical forms, all ports",
      allowlist({
        ips: ["203.0.113.10", "198.51.100.0/24", "192.0.2.77/32", "10.20.30.40/16"],
        _portsMode: "all",
      }),
    ],
    [
      "resolved, unresolvable and unanswered domains, a duplicate address, ports 443 and 80",
      allowlist({
        ips: ["192.0.2.20"],
        domains: ["api.example.com", "cdn.example.org", "absent.example.net", "lent.example.net"],
        ports: [443, 80],
      }),
    ],
    [
      "32 ports: packets of 15, 15 and 2 per destination",
      allowlist({
        ips: ["203.0.113.10", "203.0.113.11"],
        ports: Array.from({ length: 32 }, (_, i) => 8000 + i),
      }),
    ],
    [
      "resolvers: port 53 over UDP and TCP, before the destinations",
      allowlist({ ips: ["203.0.113.10"], dns: ["198.51.100.53", "203.0.113.53"], ports: [443] }),
    ],
    [
      '"All" under a port list left in memory',
      allowlist({ ips: ["203.0.113.10"], ports: [22], _portsMode: "all" }),
    ],
    [
      "domains only, without an address today",
      allowlist({ domains: ["absent.example.net", "lent.example.net"] }),
    ],
  ])("%s", async (_name, p) => {
    const { view: r, output, argv } = await compare(p);
    expect(output.rc).toBe(0);
    expect(optionValues(argv, "--dns")).toEqual(containerResolvers(p));
    expect(optionValues(argv, "--add-host")).toEqual(pinnedHosts(p, viewContext()));
    expect(r.kind).toBe("rules");
    if (r.kind !== "rules") return;
    expect(r.ipv4).toEqual(output.rules);
    expect(
      output.calls.filter((a) => a.startsWith("ip6tables ")).map((a) => a.slice("ip6tables ".length)),
    ).toEqual(r.ipv6);
    expect(output.calls.slice(0, 3)).toEqual([
      "iptables -P OUTPUT DROP",
      "ip6tables -P OUTPUT DROP",
      "iptables-restore",
    ]);
    expect(r.unread).toEqual([]);
  });

  it("profile saved by the console (profilsAssainis) then read back: same rules, resolvers and pinned names as the view of the edited profile", async () => {
    const p = allowlist({
      ips: [" 10.20.30.40/16 ", "192.0.2.77/32", "203.0.113.10"],
      domains: ["API.example.com.", "cdn.example.org", "absent.example.net"],
      ports: ["443", 80],
      dns: [" 198.51.100.53 "],
    });
    const { view: r, output, argv } = await compare(p, true);
    expect(output.rc).toBe(0);
    expect(r.kind === "rules" && r.ipv4).toEqual(output.rules);
    expect(optionValues(argv, "--dns")).toEqual(["198.51.100.53"]);
    expect(optionValues(argv, "--dns")).toEqual(containerResolvers(p));
    expect(optionValues(argv, "--add-host")).toEqual([
      "api.example.com:192.0.2.20",
      "cdn.example.org:198.51.100.5",
    ]);
    expect(optionValues(argv, "--add-host")).toEqual(pinnedHosts(p, viewContext()));
    const withoutResolver = allowlist({ ips: ["203.0.113.10"], domains: ["cdn.example.org"] });
    const { argv: fallback } = await createSandbox(withoutResolver, true, true);
    expect(optionValues(fallback, "--dns")).toEqual([DNS_DE_GARDE]);
    expect(containerResolvers(withoutResolver)).toEqual([DNS_DE_GARDE]);
  });

  it("the domains case does produce a deduplicated address and each port packet", async () => {
    const { view: r } = await compare(
      allowlist({ ips: ["192.0.2.20"], domains: ["api.example.com", "cdn.example.org"], ports: [443, 80] }),
    );
    expect(r.kind === "rules" && r.ipv4.filter((l) => l.includes("-d 192.0.2.20 "))).toEqual([
      "-A OUTPUT -d 192.0.2.20 -p tcp -m multiport --dports 443,80 -j ACCEPT",
    ]);
  });

  it.each(COMBINATIONS)("open profile %j", async (c) => {
    const p = { id: "open", name: "Open", mode: "bridge", ...c };
    const { view: r, output, argv } = await compare(p);
    expect(output.rc).toBe(0);
    expect(argv[argv.indexOf("--network") + 1]).toBe(RESEAU_BACS);
    expect([optionValues(argv, "--dns"), optionValues(argv, "--add-host")]).toEqual([
      containerResolvers(p),
      pinnedHosts(p, viewContext()),
    ]);
    if (!c.block_metadata && !c.block_lan && !c.block_host) {
      expect(r).toEqual({ kind: "no-filter" });
      expect(output.calls).toHaveLength(1);
      expect(output.calls[0]).toMatch(/^setpriv /u);
      return;
    }
    expect(r.kind).toBe("rules");
    if (r.kind !== "rules") return;
    expect(r.ipv4).toEqual(output.rules);
    expect(
      output.calls.filter((a) => a.startsWith("ip6tables ")).map((a) => a.slice("ip6tables ".length)),
    ).toEqual(r.ipv6);
  });

  it("isolated profile: no network interface, no filter to set", async () => {
    const p = { id: "isolated", name: "Isolated", mode: "none" };
    const { view: r, output, argv } = await compare(p);
    expect(argv[argv.indexOf("--network") + 1]).toBe("none");
    expect(r).toEqual({ kind: "no-network" });
    expect(output.calls.map((a) => a.split(" ")[0])).toEqual(["setpriv"]);
  });
});
