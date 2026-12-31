// SPDX-License-Identifier: MIT
/** packages/sandbox/src/dns-query.ts — first addresses of a name, asked to DNS servers. The resolver of Node reads every address of a reply: the thousands a sandbox can put behind names of its own hold the tool host for tens of milliseconds each time. */
import { randomInt } from "node:crypto";
import { createSocket } from "node:dgram";
import { once } from "node:events";
import { connect, isIPv6 } from "node:net";

import { errorMessage, within } from "@elpis/common";

/** Port of the servers, time left to each (ms), times each is asked, addresses kept of a name (each is judged at each connection); tests tune them. */
export const dnsSettings = { port: 53, timeoutMs: 3_000, tries: 2, maxAddresses: 16 };

/** Address records, and the bytes of their address. */
const TYPES = { A: 1, AAAA: 28 };
const SIZES = { A: 4, AAAA: 16 };
type Kind = keyof typeof TYPES;

const TRUNCATED = 0x0200;
const NXDOMAIN = 3;
/** Bytes read of a reply over TCP: the aliases of the name and its first addresses. */
const MAX_REPLY = 4096;

/** First addresses among the records of a reply, that start at `at`; one cut short gives those it holds. */
function addressesIn(reply: Buffer, at: number, kind: Kind): string[] {
  const code = reply.readUInt16BE(2) & 15;
  if (code !== 0 && code !== NXDOMAIN) throw new Error(`reply code ${code}`);
  const found = new Set<string>();
  for (let left = reply.readUInt16BE(6); left > 0 && found.size < dnsSettings.maxAddresses; left--) {
    // Name of the record: labels, then an empty one or a pointer.
    for (let n = reply[at] ?? 0; n > 0 && n < 0xc0; n = reply[at] ?? 0) at += n + 1;
    at += reply[at] === 0 ? 1 : 2;
    if (at + 10 > reply.length) break;
    const data = reply.subarray(at + 10, at + 10 + reply.readUInt16BE(at + 8));
    if (reply.readUInt16BE(at) === TYPES[kind] && data.length === SIZES[kind])
      found.add(kind === "A" ? data.join(".") : data.toString("hex").replace(/.{4}(?=.)/gu, "$&:"));
    at += 10 + data.length;
  }
  return [...found];
}

function overUdp(query: Buffer, server: string): Promise<Buffer> {
  const s = createSocket(isIPv6(server) ? "udp6" : "udp4");
  const reply = async (): Promise<Buffer> => {
    s.once("connect", () => s.send(query));
    s.connect(dnsSettings.port, server);
    for (;;) {
      const [r] = (await once(s, "message")) as [Buffer];
      if (r.subarray(0, 2).equals(query.subarray(0, 2))) return r; // another number: not the reply to this query
    }
  };
  return within(reply(), { ms: dnsSettings.timeoutMs }).finally(() => s.close());
}

function overTcp(query: Buffer, server: string): Promise<Buffer> {
  const s = connect(dnsSettings.port, server);
  const reply = async (): Promise<Buffer> => {
    s.write(Buffer.concat([Buffer.from([query.length >> 8, query.length & 255]), query]));
    let got = Buffer.alloc(0);
    for await (const part of s) {
      got = Buffer.concat([got, part as Buffer]);
      if (got.length > 2 && got.length >= 2 + Math.min(MAX_REPLY, got.readUInt16BE(0)))
        return got.subarray(2);
    }
    throw new Error("connection closed");
  };
  return within(reply(), { ms: dnsSettings.timeoutMs }).finally(() => s.destroy());
}

/** First addresses of a name, none when it has none; `servers` asked in turn, throws when none knows. */
export async function queryDns(name: string, kind: Kind, servers: readonly string[]): Promise<string[]> {
  const labels = name.toLowerCase().split(".");
  if (name.length > 253 || labels.some((l) => l.length === 0 || l.length > 63)) return [];
  const asked = labels.map((l) => String.fromCharCode(l.length) + l).join("");
  // Number, recursion wanted, one question; without EDNS, so that a reply over UDP holds in 512 bytes.
  const head = [randomInt(256), randomInt(256), 1, 0, 0, 1, 0, 0, 0, 0, 0, 0];
  const query = Buffer.from([...head, ...Buffer.from(asked, "latin1"), 0, 0, TYPES[kind], 0, 1]);
  let failure = new Error("no DNS server");
  for (const server of Array.from({ length: dnsSettings.tries }, () => servers).flat())
    try {
      const reply = await overUdp(query, server);
      const found = addressesIn(reply, query.length, kind);
      if (found.length > 0 || (reply.readUInt16BE(2) & TRUNCATED) === 0) return found;
      return addressesIn(await overTcp(query, server), query.length, kind);
    } catch (e) {
      failure = new Error(`DNS server ${server}: ${errorMessage(e)}`);
    }
  throw failure;
}
