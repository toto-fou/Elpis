// SPDX-License-Identifier: MIT
/** packages/sandbox/test/dns-server.ts — DNS server of the tests, over UDP and TCP on one port of the loopback; each query is answered by a function of the test. */
import { createSocket } from "node:dgram";
import { createServer } from "node:net";
import type { Socket } from "node:net";

export interface DnsAnswer {
  /** Addresses of the name, in as many records; aliases put before them. */
  readonly ips?: readonly string[];
  readonly aliases?: number;
  readonly code?: number;
  readonly truncated?: boolean;
  /** Bytes sent over TCP, the rest never coming. */
  readonly sent?: number;
}

/** What the test answers to a name and a type of record; `null` for no answer. */
type Answers = (name: string, type: number, tcp: boolean) => DnsAnswer | null;

const HOST = "127.0.53.1";
/** Record of the name asked for, kept 5 s. */
function recordOf(type: number, data: Buffer): Buffer {
  const head = Buffer.from("c00c0000000100000005", "hex");
  head.writeUInt16BE(type, 2);
  return Buffer.concat([head, Buffer.from([0, data.length]), data]);
}
const addressRecord = (ip: string): Buffer =>
  ip.includes(":")
    ? recordOf(28, Buffer.from(ip.replace(/[^:]+/gu, (g) => g.padStart(4, "0")).replaceAll(":", ""), "hex"))
    : recordOf(1, Buffer.from(ip.split(".").map(Number)));
const ALIAS = recordOf(5, Buffer.from("\x05alias\xc0\x0c", "latin1"));

function replyTo(query: Buffer, tcp: boolean, answers: Answers): { reply: Buffer; sent: number } | null {
  const labels: string[] = [];
  let i = 12;
  for (let n = query[i] ?? 0; n > 0; n = query[i] ?? 0) {
    labels.push(query.toString("latin1", i + 1, i + 1 + n));
    i += n + 1;
  }
  const a = answers(labels.join("."), query.readUInt16BE(i + 1), tcp);
  if (a === null) return null;
  const { ips = [], aliases = 0, code = 0, truncated = false, sent = Infinity } = a;
  const records = [...Array.from({ length: aliases }, () => ALIAS), ...ips.map(addressRecord)];
  const header = Buffer.concat([query.subarray(0, 2), Buffer.from("81800001000000000000", "hex")]);
  header.writeUInt16BE(0x8180 | code | (truncated ? 0x0200 : 0), 2);
  header.writeUInt16BE(records.length, 6);
  return { reply: Buffer.concat([header, query.subarray(12, i + 5), ...records]), sent };
}

export async function dnsServer(
  answers: Answers,
): Promise<{ address: string; port: number; close: () => void }> {
  const clients = new Set<Socket>();
  const tcp = createServer((client) => {
    clients.add(client);
    client.on("error", () => undefined);
    client.once("data", (d) => {
      const r = replyTo(d.subarray(2), true, answers);
      if (r === null) return;
      const size = Buffer.from([r.reply.length >> 8, r.reply.length & 255]);
      client.write(Buffer.concat([size, r.reply]).subarray(0, r.sent));
    });
  });
  await new Promise<void>((ok) => tcp.listen(0, HOST, ok));
  const { port } = tcp.address() as { port: number };
  const udp = createSocket("udp4");
  udp.on("message", (query, from) => {
    const r = replyTo(query, false, answers);
    if (r !== null) udp.send(r.reply, from.port, from.address);
  });
  await new Promise<void>((ok) => udp.bind(port, HOST, ok));
  const close = (): void => {
    udp.close();
    tcp.close();
    for (const client of clients) client.destroy();
  };
  return { address: HOST, port, close };
}
