// SPDX-License-Identifier: MIT
/** packages/sandbox/test/egress-names.test.ts — addresses of the names of the sandboxes, asked to a real DNS server of the test: hosts file first, search domains of the short names, unknown name and silent server told apart, one query at a time per name, kept a few seconds. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { dnsSettings } from "../src/dns-query";
import { nameSettings, resolveName } from "../src/egress-names";
import { dnsServer } from "./dns-server";

const files = vi.hoisted((): Record<string, string> => ({}));
vi.mock("node:fs/promises", async (original) => {
  const real = await original<{ readFile: (file: string, encoding: string) => Promise<string> }>();
  return {
    ...real,
    readFile: async (file: string, encoding: string): Promise<string> => {
      const text = files[file];
      if (text !== undefined) return text;
      if (file === "/etc/hosts" || file === "/etc/resolv.conf")
        throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
      return real.readFile(file, encoding);
    },
  };
});

const initial = { ...nameSettings };
const query = { ...dnsSettings };
let dns: Awaited<ReturnType<typeof dnsServer>>;
let server = "";
/** Names asked, with the kind of address. */
const asked: string[] = [];
const zone: Record<string, string[]> = {
  "site.example": ["203.0.113.9", "203.0.113.10"],
  "nas.lan.example": ["10.0.0.7"],
};

beforeAll(async () => {
  dns = await dnsServer((name, type) => {
    asked.push(type === 1 ? name : `${name} (${type})`);
    if (name.startsWith("silent.")) return null;
    return { ips: type === 1 ? (zone[name] ?? []) : [], code: name in zone ? 0 : 3 };
  });
  server = dns.address;
  Object.assign(dnsSettings, { port: dns.port, timeoutMs: 100, tries: 1 });
});
afterAll(() => {
  dns.close();
  Object.assign(nameSettings, initial);
  Object.assign(dnsSettings, query);
});
beforeEach(() => {
  Object.assign(nameSettings, initial, { servers: [server], keptMs: 0 });
  for (const file of Object.keys(files)) delete files[file];
  asked.length = 0;
});

describe("names of the sandboxes", () => {
  it("every IPv4 address of the name; IPv6 asked for only when it is of use", async () => {
    expect(await resolveName("site.example", [], false)).toEqual(["203.0.113.9", "203.0.113.10"]);
    expect(asked).toEqual(["site.example"]);
    expect(await resolveName("site.example", [], true)).toHaveLength(2);
    expect(asked.slice(1).sort()).toEqual(["site.example", "site.example (28)"]);
  });

  it("a name with many addresses: the first ones, each once", async () => {
    const many = Array.from({ length: 60 }, (_, i) => `203.0.113.${1 + (i % 40)}`);
    zone["many.example"] = many;
    expect(await resolveName("many.example", [], false)).toEqual(many.slice(0, 16));
    zone["same.example"] = many.map(() => "203.0.113.1");
    expect(await resolveName("same.example", [], false)).toEqual(["203.0.113.1"]);
  });

  it("unknown name and silent server are told apart", async () => {
    expect(await resolveName("missing.example", [], false)).toEqual([]);
    await expect(resolveName("silent.example", [], false)).rejects.toThrow("timed out");
  });

  it("a name the hosts file leads back to this machine is asked to its DNS servers", async () => {
    files["/etc/hosts"] = "127.0.1.1 nas.lan.example nas\n::1 nas.lan.example\n";
    expect(await resolveName("nas.lan.example", [], false)).toEqual(["10.0.0.7"]);
  });

  it("the hosts file of this machine comes first, never for the resolvers of a profile", async () => {
    files["/etc/hosts"] = "127.0.0.1 localhost\n10.9.8.7\tsite.example intranet # site.old\n";
    expect(await resolveName("site.example", [], false)).toEqual(["10.9.8.7"]);
    expect(await resolveName("intranet", [], false)).toEqual(["10.9.8.7"]);
    expect(asked).toEqual([]);
    expect(await resolveName("site.example", [server], false)).toContain("203.0.113.9");
    expect(await resolveName("site.old", [], false)).toEqual([]);
  });

  it("a short name goes through the search domains of this machine, a full one does not", async () => {
    files["/etc/resolv.conf"] =
      "search old.example\nnameserver 192.0.2.53\nsearch corp.example lan.example\n";
    expect(await resolveName("nas", [], false)).toEqual(["10.0.0.7"]);
    expect(asked).toEqual(["nas.corp.example", "nas.lan.example"]);
    asked.length = 0;
    expect(await resolveName("missing.example", [], false)).toEqual([]);
    expect(asked).toEqual(["missing.example"]);
  });

  it("the DNS servers of this machine as its file writes them, this machine when it names none", async () => {
    nameSettings.servers = [];
    for (const [text, asks] of [
      ["nameserver fe80::1%lo # its interface\n", "fe80::1%lo"],
      ["search lan.example\n", "127.0.0.1"],
    ] as const) {
      files["/etc/resolv.conf"] = text;
      await expect(resolveName("site.example", [], false)).rejects.toThrow(`DNS server ${asks}: `);
    }
    files["/etc/resolv.conf"] = `nameserver ${server}\n`;
    expect(await resolveName("site.example", [], false)).toHaveLength(2);
  });

  it("one query for simultaneous calls; a name is kept a few seconds, found or not", async () => {
    nameSettings.keptMs = 60;
    zone["kept.example"] = ["203.0.113.20"];
    const names = ["kept.example", "gone.example"];
    const all = () => Promise.all([...names, ...names].map((name) => resolveName(name, [], false)));
    await all();
    await all();
    expect(asked).toEqual(names);
    await new Promise((ok) => setTimeout(ok, 80));
    await all();
    expect(asked).toEqual([...names, ...names]);
  });

  it("the names kept are bounded, the oldest one forgotten", async () => {
    Object.assign(nameSettings, { keptMs: 10_000, max: 2 });
    const names = Array.from({ length: 30 }, (_, i) => `n${i}.example`);
    for (const name of names) {
      zone[name] = ["203.0.113.30"];
      await resolveName(name, [], false);
    }
    expect(asked).toEqual(names);
    await resolveName("n29.example", [], false);
    await resolveName("n0.example", [], false);
    expect(asked).toEqual([...names, "n0.example"]);
  });
});
