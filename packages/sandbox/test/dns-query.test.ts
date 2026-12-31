// SPDX-License-Identifier: MIT
/** packages/sandbox/test/dns-query.test.ts — addresses asked to real DNS servers of the test: the first ones only, whatever the size of the reply; a server that fails gives way to the next one. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { dnsSettings, queryDns } from "../src/dns-query";
import { dnsServer } from "./dns-server";
import type { DnsAnswer } from "./dns-server";

const zone: Record<string, (tcp: boolean) => DnsAnswer | null> = {};
const asked: string[] = [];
const initial = { ...dnsSettings };
let dns: Awaited<ReturnType<typeof dnsServer>>;

beforeAll(async () => {
  dns = await dnsServer((name, type, tcp) => {
    asked.push(`${name} ${type}${tcp ? " tcp" : ""}`);
    return zone[name]?.(tcp) ?? null;
  });
  Object.assign(dnsSettings, { port: dns.port, timeoutMs: 150, tries: 1, maxAddresses: 4 });
});
afterAll(() => {
  dns.close();
  Object.assign(dnsSettings, initial);
});
beforeEach(() => void (asked.length = 0));

const query = (name: string, kind: "A" | "AAAA" = "A", servers = [dns.address]): Promise<string[]> =>
  queryDns(name, kind, servers);
const many = Array.from({ length: 4000 }, (_, i) => `198.51.${i >> 8}.${i & 255}`);

describe("DNS query", () => {
  it("the addresses of the kind asked for, behind the aliases of the name", async () => {
    zone["site.example"] = () => ({
      aliases: 2,
      ips: ["203.0.113.9", "2001:db8:0:0:0:0:0:9", "203.0.113.10"],
    });
    expect(await query("Site.example")).toEqual(["203.0.113.9", "203.0.113.10"]);
    expect(await query("site.example", "AAAA")).toEqual(["2001:0db8:0000:0000:0000:0000:0000:0009"]);
    expect(asked).toEqual(["site.example 1", "site.example 28"]);
  });

  it("a name without address, and one that DNS cannot write", async () => {
    zone["missing.example"] = () => ({ code: 3 });
    zone["empty.example"] = () => ({ aliases: 1 });
    expect(await query("missing.example")).toEqual([]);
    expect(await query("empty.example")).toEqual([]);
    asked.length = 0;
    for (const name of ["a..example", `${"a".repeat(64)}.example`, `${"a.".repeat(130)}example`])
      expect(await query(name)).toEqual([]);
    expect(asked).toEqual([]);
  });

  it("a truncated reply is enough as soon as it holds an address", async () => {
    zone["cut.example"] = () => ({ truncated: true, ips: many.slice(0, 20) });
    expect(await query("cut.example")).toEqual(many.slice(0, 4));
    expect(asked).toEqual(["cut.example 1"]);
  });

  it("a long reply is not read beyond its first addresses", async () => {
    zone["many.example"] = (tcp) => (tcp ? { aliases: 3, ips: many, sent: 5000 } : { truncated: true });
    expect(await query("many.example")).toEqual(many.slice(0, 4));
    expect(asked).toEqual(["many.example 1", "many.example 1 tcp"]);
  });

  it("a server in error or silent gives way to the next one; the last failure is told", async () => {
    let turn = 0;
    zone["second.example"] = () => (turn++ === 0 ? { code: 2 } : { ips: ["203.0.113.9"] });
    expect(await query("second.example", "A", [dns.address, dns.address])).toEqual(["203.0.113.9"]);
    zone["broken.example"] = () => ({ code: 5 });
    await expect(query("broken.example")).rejects.toThrow(`DNS server ${dns.address}: reply code 5`);
    await expect(query("silent.example")).rejects.toThrow(`DNS server ${dns.address}: timed out`);
    await expect(query("site.example", "A", ["127.0.53.2"])).rejects.toThrow("DNS server 127.0.53.2: ");
  });
});
