// SPDX-License-Identifier: MIT
/** packages/sandbox/src/egress-relay.ts — way out of the shell of one sandbox, in the proxy's container: relay on a unix socket of the host that joins the addresses the tool host gives for a destination, and cuts its connections once it withdraws them. */
import { createServer } from "node:net";
import type { Socket } from "node:net";

import { errorMessage, journalDe, warnThrottled } from "@elpis/common";
import { carry, connectAddresses, sandboxRelay } from "@elpis/security/relay-socket";

/** What the tool host says of a destination: the addresses to join, or the rule that refuses it. */
export type EgressAnswer =
  | { readonly ok: true; readonly addresses: readonly string[] }
  | { readonly ok: false; readonly rule: string };
/** Asks the tool host; `port` null: name looked up; `joined`: address of a connection already open. */
export type EgressAsk = (
  host: string,
  port: number | null,
  joined?: readonly string[],
) => Promise<EgressAnswer>;

/** Request of the forwarder (`services/sandbox-agent/egress.py`), a whole line at once: connection to a host and port, or name to look up. */
const REQUEST = /^(?:C ([a-z0-9_.-]{1,253}) ([1-9][0-9]{0,4})|R ([a-z0-9_.-]{1,253}))\n$/u;
/** Its first one: a connection it holds for as long as it runs. */
const SERVES = "S\n";
/** Errors a forwarder may tell in a minute, in bytes: any program can open such a connection. */
const SAID_MAX = 65_536;

export type EgressRelay = ReturnType<typeof egressRelay>;

/** Relay of a sandbox on the socket `file`: what `ask` does not expressly allow ends its connection; `onServed` hears when its forwarder comes and goes. */
export function egressRelay(file: string, ask: EgressAsk, onServed: (on: boolean) => void = () => undefined) {
  /** Open connections, each with its judgement on the address it joined, without a name lookup. */
  const joined = new Map<Socket, () => Promise<void>>();
  const forwarders = new Set<Socket>();

  function hold(forwarder: Socket): void {
    forwarders.add(forwarder);
    onServed(true);
    forwarder.once("close", () => {
      forwarders.delete(forwarder);
      // Nobody reads them any more: one whose destination is silent would keep its place.
      if (forwarders.size > 0) return;
      for (const client of joined.keys()) client.destroy();
      onServed(false);
    });
    forwarder.once("end", () => forwarder.destroy());
    let minute = { start: performance.now(), read: 0 };
    forwarder.on("data", (said) => {
      if (performance.now() - minute.start > 60_000) minute = { start: performance.now(), read: 0 };
      minute.read += said.length;
      warnThrottled(`[egress] forwarder of ${file}`, new Error(said.toString("utf8", 0, 300)));
      if (minute.read > SAID_MAX) forwarder.destroy();
    });
    forwarder.resume();
    forwarder.write("+");
  }

  /** Reply to a name: `+` known, `-` unknown or refused, none when the DNS server is silent. Reply to a connection: `+` then the raw stream, or none. */
  async function serve(client: Socket, line: string): Promise<void> {
    if (line === SERVES) return hold(client);
    const [, host, port, name] = REQUEST.exec(line) ?? [];
    if (name !== undefined) {
      const v = await ask(name, null);
      if (v.ok || v.rule !== "dns") client.write(v.ok ? "+" : "-");
      return client.destroySoon();
    }
    if (host === undefined || Number(port) > 65_535) return void client.destroy();
    const v = await ask(host, Number(port));
    if (!v.ok) return void client.destroy();
    const upstream = await connectAddresses(v.addresses, Number(port), { allowHalfOpen: true });
    const { remoteAddress = "" } = upstream;
    const review = async (): Promise<void> => {
      if (!(await ask(host, Number(port), [remoteAddress])).ok) client.destroy();
    };
    if (client.destroyed) return void upstream.destroy();
    joined.set(client, review);
    client.once("close", () => joined.delete(client));
    await review(); // the profile may have changed while it was being opened
    if (client.destroyed) return void upstream.destroy();
    client.write("+");
    carry(client, upstream, `${host}:${port}`);
  }

  const server = createServer({ allowHalfOpen: true }, (client) => {
    client.once("data", (line) => {
      client.pause();
      serve(client, line.toString("latin1")).catch((e: unknown) => {
        journalDe("sandbox").debug(`[egress] ${line.toString("latin1").trim()}: ${errorMessage(e)}`);
        client.destroy();
      });
    });
  });
  return {
    ...sandboxRelay(server, file),
    /** Open connections judged again under the profile as it is now. */
    async review(): Promise<void> {
      await Promise.all([...joined.values()].map((again) => again()));
    },
  };
}
