// SPDX-License-Identifier: MIT
/** packages/security/test/url-ip-fixtures.ts — fixed resolver, machine, outcome text and golden corpus shared by the core and tool host url-ip suites. */
import { readFileSync } from "node:fs";

import { adresseIpOuNul, isErrno } from "@elpis/common";
import type { AdresseIp, Reseau } from "@elpis/common";

import type { MachineAddresses } from "../src/index";

const PUBLIC = "93.184.216.34";

/** Fixed resolver: numeric names as getaddrinfo reads them, a few named answers, the rest public. */
export async function resolve(host: string): Promise<string[]> {
  const h = host.toLowerCase();
  if (h.startsWith("nx") || h.includes("nxdomain"))
    throw Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" });
  if (/^[0-9a-fx.]+$/u.test(h) && URL.canParse(`http://${h}/`)) {
    const numeric = new URL(`http://${h}/`).hostname;
    if (/^[0-9.]+$/u.test(numeric)) return [numeric];
  }
  const named: readonly (readonly [string, string[]])[] = [
    ["meta", ["169.254.169.254"]],
    ["priv", ["10.1.2.3"]],
    ["v6loop", ["::1"]],
    ["mixed", [PUBLIC, "127.0.0.1"]],
    ["mapped", ["::ffff:127.0.0.1"]],
    ["nat64", ["64:ff9b::a00:1"]],
    ["corp.lan", ["10.0.0.5"]],
  ];
  for (const [part, addresses] of named) if (h.includes(part)) return addresses;
  return [PUBLIC, "2606:2800:220:1:248:1893:25c8:1946"];
}

/** Resolver of the sandboxes: `localhost` as the hosts file has it, no address for a name no DNS server knows, where the one of the system throws. */
export async function resolveForSandbox(name: string): Promise<string[]> {
  if (name === "localhost") return ["127.0.0.1"];
  if (/^(?:localhost\.localdomain|ip6-localhost|ip6-loopback)$/u.test(name)) return [];
  try {
    return await resolve(name);
  } catch (e) {
    if (isErrno(e, "ENOTFOUND")) return [];
    throw e;
  }
}

function address(s: string): AdresseIp {
  const a = adresseIpOuNul(s);
  if (a === null) throw new Error(`not an address: ${s}`);
  return a;
}

function network(s: string, prefix: number): Reseau {
  const a = address(s);
  const bits = a.version === 4 ? 32n : 128n;
  const mask = ((1n << bits) - 1n) ^ ((1n << (bits - BigInt(prefix))) - 1n);
  return { version: a.version, adresse: a.valeur & mask, masque: mask };
}

/** Machine hosting Elpis: a LAN address and its network, a container bridge, loopback and a ULA; three container networks. */
export const MACHINE: MachineAddresses = {
  addresses: ["192.168.1.10", "172.17.0.1", "::1", "fd00:dead::1"].map(address),
  containerNetworks: [network("172.17.0.0", 16), network("172.18.0.0", 16), network("fd00:dead::", 64)],
  networks: [network("192.168.1.0", 24)],
};

/** The input inside an outcome is written U+E000 (inputs of six characters or more), so that outcomes repeat across inputs. */
function encode(value: unknown, input: string): string {
  const s = typeof value === "string" ? value : (JSON.stringify(value) ?? "undefined");
  return input.length >= 6 ? s.replaceAll(input, "\uE000") : s;
}

/** Outcome text of `f(input)`: its value, or `!` with the error code or class and message. */
export async function outcome(input: string, f: (s: string) => unknown): Promise<string> {
  try {
    return encode(await f(input), input);
  } catch (e) {
    const code = e instanceof Error && "code" in e && typeof e.code === "string" ? e.code : null;
    return encode(e instanceof Error ? `!${code ?? e.name}: ${e.message}` : "!non-error", input);
  }
}

export interface Golden {
  urls: string[];
  hosts: string[];
  columns: Record<string, { index: number[]; values: string[] }>;
}

export const GOLDEN = JSON.parse(
  readFileSync(new URL("./url-verdicts.golden.json", import.meta.url), "utf-8"),
) as Golden;

/** Inputs whose outcome is not the recorded one, as `input: recorded -> computed` (first 20). */
export async function differences(
  name: string,
  inputs: readonly string[],
  f: (s: string) => unknown,
): Promise<string[]> {
  const column = GOLDEN.columns[name];
  if (column === undefined) return [`${name}: no recorded column`];
  const out: string[] = [];
  for (const [i, input] of inputs.entries()) {
    const recorded = column.values[column.index[i] ?? -1];
    const computed = await outcome(input, f);
    if (computed !== recorded && out.length < 20)
      out.push(`${JSON.stringify(input)}: ${JSON.stringify(recorded)} -> ${JSON.stringify(computed)}`);
  }
  return out;
}
