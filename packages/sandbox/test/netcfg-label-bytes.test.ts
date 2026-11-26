// SPDX-License-Identifier: MIT
/** packages/sandbox/test/netcfg-label-bytes.test.ts — pins the bytes of the `elpis.netcfg` hash and the `elpis.resolved` label (a changed hash recreates every running container). */
import { describe, expect, it } from "vitest";

import { etiquetteDomaines, etiquetteNetcfg, netcfgHash } from "../src/profils";
import type { ProfilReseau } from "../src/profils";

function profile(over: Partial<ProfilReseau>): ProfilReseau {
  return {
    id: "p",
    name: "P",
    mode: "bridge",
    ips: [],
    description: "",
    domains: [],
    ports: [],
    dns: [],
    block_metadata: false,
    block_lan: false,
    block_host: false,
    git_access: "none" as unknown as ProfilReseau["git_access"],
    git_servers: [],
    ...over,
  };
}

const OPEN = profile({
  domains: ["b.example.com", "a.example.org", "a-1.example.com"],
  ports: [443, 80, 8080],
  dns: ["9.9.9.9", "1.1.1.1"],
});
const PROTECTED = { ...OPEN, block_metadata: true, block_host: true };
const ALLOWLIST = profile({ mode: "allowlist_ip", ips: ["10.0.0.5", "10.0.0.10", "192.0.2.1"], ports: [22] });

describe("netcfg hash bytes", () => {
  it("pins the hash without protections", () => {
    expect(netcfgHash(OPEN)).toBe("9cfadf8048de");
    expect(netcfgHash(ALLOWLIST)).toBe("db9d33848cc2");
    expect(netcfgHash(profile({ mode: "none" }))).toBe("6907f24f152c");
  });
  it("pins the hash with protections", () => {
    expect(netcfgHash(PROTECTED)).toBe("41d2f1fba37a");
    expect(etiquetteNetcfg(PROTECTED, ["10.0.0.0/8", "169.254.0.0/16"])).toBe("41d2f1fba37a-876aee41147d");
  });
});

describe("resolved domains label bytes", () => {
  it("pins the text with several domains in sorted order", () => {
    expect(
      etiquetteDomaines({
        "b.example.com": ["93.184.216.34", "1.2.3.4"],
        "a.example.org": ["5.6.7.8"],
        "z.empty": [],
      }),
    ).toBe('{"a.example.org":["5.6.7.8"],"b.example.com":["1.2.3.4","93.184.216.34"]}');
    expect(etiquetteDomaines({})).toBe("{}");
  });
});
