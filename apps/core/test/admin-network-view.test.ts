// SPDX-License-Identifier: MIT
/** apps/core/test/admin-network-view.test.ts — the console's network view (apps/frontend/src/features/admin/network-view.ts) says what the host does: same protection ranges as @elpis/sandbox and, row by row, the verdict of the real judge of the connections on the same profile, saved by the console (`profilsAssainis`) and read back by the tool host. */
import { adresseIpOuNul } from "@elpis/common";
import type { AdresseIp } from "@elpis/common";
import { LOCAL_RANGES, METADATA_RANGES } from "@elpis/common/network-ranges";
import { configBacDepuis, profilParId } from "@elpis/sandbox";
import { egressJudge } from "@elpis/sandbox/shared";
import { executorsSection, resolverOf } from "@elpis/sandbox/test";
import * as view from "@elpis/web/test";
import type { ProfileView, ViewContext, ViewRow } from "@elpis/web/test";
import { describe, expect, it } from "vitest";

import { profilsAssainis } from "../src/admin/executeurs";

type Edited = ProfileView & { name: string };

/** Addresses of the machine: one in a private range, a public one. */
const MACHINE = ["192.168.1.20", "198.51.100.7"];
const CTX: ViewContext = { sudo: true, machine: { addresses: MACHINE }, state: "loaded" };
/** Destinations tried for each row of the view that is not an entry of the list. */
const TRIED: Readonly<Record<string, readonly string[]>> = {
  internet: ["1.1.1.1", "9.9.9.9"],
  metadata: ["169.254.169.254", "100.100.100.200", "168.63.129.16"],
  lan: [
    "10.1.2.3",
    "10.20.5.6",
    "172.16.5.4",
    "192.168.9.9",
    "192.168.1.20",
    "100.64.0.9",
    "100.100.100.200",
    "169.254.1.1",
    "169.254.169.254",
  ],
  host: MACHINE,
};
const ZONE = { "api.example.com": ["203.0.113.80"], "other.example.org": ["10.20.5.6"] };

const ip = (text: string): AdresseIp => {
  const a = adresseIpOuNul(text);
  if (a === null) throw new Error(text);
  return a;
};

/** Judge of the host for an edited profile, once saved and read back; `reaches` tells if a destination is joined. */
function host(p: Edited): (destination: string, port: number) => Promise<boolean> {
  const sent = Object.fromEntries(Object.entries(p).filter(([k]) => !k.startsWith("_")));
  const saved = profilsAssainis(
    { network_profiles: [{ ...sent, ports: p._portsMode === "all" ? [] : (p.ports ?? []) }] },
    [],
  );
  const profile = profilParId(configBacDepuis(executorsSection({ network_profiles: saved })), p.id);
  const judge = egressJudge(() => profile, {
    resolve: resolverOf(ZONE),
    machine: () =>
      Promise.resolve({
        addresses: ["127.0.0.1", ...MACHINE, "2001:db8::10"].map(ip),
        containerNetworks: [],
        networks: [],
      }),
  });
  return async (destination, port) => (await judge(destination, port)).ok;
}

/** What the host does with a row's destinations, in the words of the view. */
async function done(r: ViewRow, reaches: ReturnType<typeof host>, port: number): Promise<string> {
  const [kind, entry] = r.key.split(/:(.*)/su, 2) as [string, string?];
  const whole = entry === undefined || entry === "0.0.0.0/0";
  const tried = whole ? (TRIED[entry === undefined ? kind : "internet"] ?? []) : [entry.split("/")[0]!];
  const reached = await Promise.all(tried.map((d) => reaches(d, port)));
  return reached.every(Boolean) ? "ok" : reached.some(Boolean) ? "partiel" : "refus";
}

const PROTECTIONS = [0, 1, 2, 3, 4, 5, 6, 7].map((n): Edited => ({
  id: "open",
  name: "Open",
  mode: "bridge",
  block_metadata: (n & 1) === 1,
  block_lan: (n & 2) === 2,
  block_host: (n & 4) === 4,
}));
const list = (fields: Partial<ProfileView>): Edited => ({
  id: "list",
  name: "List",
  mode: "allowlist_ip",
  ips: [],
  domains: [],
  ports: [],
  dns: [],
  _portsMode: "list",
  ...fields,
});

describe("console network view: what the host does", () => {
  it("same protection ranges as @elpis/sandbox", () => {
    expect(view.METADATA_RANGES).toEqual(METADATA_RANGES);
    expect(view.LOCAL_RANGES).toEqual(LOCAL_RANGES);
  });

  it.each<[string, Edited]>([
    ["isolated", { id: "isolated", name: "Isolated", mode: "none" }],
    ...PROTECTIONS.map((p): [string, Edited] => [
      `open, metadata ${p.block_metadata}, local network ${p.block_lan}, host ${p.block_host}`,
      p,
    ]),
    [
      "addresses and networks, canonical forms, ports",
      list({ ips: [" 203.0.113.10 ", "10.20.30.40/16", "192.0.2.77/32"], ports: ["443", 80] }),
    ],
    ["the whole internet on a port", list({ ips: ["0.0.0.0/0"], ports: [443] })],
    [
      "addresses of the machine and metadata",
      list({ ips: ["198.51.100.7", "169.254.169.254"], ports: [443] }),
    ],
    [
      "domains, resolvers and an address: other names asked, joined if their address is listed",
      list({ ips: ["10.20.0.0/16"], domains: ["API.example.com."], dns: [" 198.51.100.53 "], ports: [443] }),
    ],
    ["domains and resolvers, no address", list({ domains: ["api.example.com"], dns: ["198.51.100.53"] })],
    ["no resolver", list({ ips: ["10.20.0.0/16"], domains: ["api.example.com"] })],
    ["entries never reached", list({ ips: ["127.0.0.1", "224.0.0.9", "203.0.113.10"] })],
    [
      '"All" with a port list left in memory',
      list({ ips: ["203.0.113.10"], ports: [22], _portsMode: "all" }),
    ],
  ])("%s", async (_name, p) => {
    const reaches = host(p);
    const rows = view.viewDestinations(p, CTX);
    const judged = rows.filter((r) => /^(?:ip:|dom:)/u.test(r.key) || r.key in TRIED);
    for (const r of judged) expect([r.key, await done(r, reaches, 443)]).toEqual([r.key, r.verdict]);
    expect(judged.length).toBeGreaterThanOrEqual(p.mode === "none" ? 0 : 4);
    if (p.mode === "none") expect(await reaches("203.0.113.9", 443)).toBe(false);
    for (const r of judged.filter((x) => x.verdict !== "refus"))
      expect([r.key, await done(r, reaches, 22)]).toEqual([
        r.key,
        typeof r.ports === "string" ? "refus" : r.verdict,
      ]);
    const names = rows.find((r) => r.key === "names");
    if (names !== undefined) expect(await reaches("other.example.org", 443)).toBe(names.verdict === "relais");
  });
});
