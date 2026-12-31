// SPDX-License-Identifier: MIT
/** packages/sandbox/src/egress-relay.ts — way out of the shell of one sandbox: relay on a unix socket of the host that joins the destinations its network profile allows, and cuts its connections once the profile withdraws them. */
import { createServer } from "node:net";
import type { Socket } from "node:net";

import { bestEffort, errorMessage, journalDe, warnThrottled } from "@elpis/common";
import { carry, connectAddresses, sandboxRelay } from "@elpis/security";

import type { EgressJudge, EgressVerdict } from "./egress-rule";

/** Request of the forwarder (`services/sandbox-agent/egress.py`), a whole line at once: connection to a host and port, or name to look up. */
const REQUEST = /^(?:C ([a-z0-9_.-]{1,253}) ([1-9][0-9]{0,4})|R ([a-z0-9_.-]{1,253}))\n$/u;
/** Its first one: a connection it holds for as long as it runs. */
const SERVES = "S\n";
/** Errors a forwarder may tell, in bytes: any program can open such a connection. */
const SAID_MAX = 65_536;

export type EgressRelay = ReturnType<typeof egressRelay>;

/** Relay of a sandbox on the socket `file`: what `judge` does not expressly allow ends its connection; `report` gets each destination asked for and its verdict, for the audit journal (`port` null: name looked up). */
export function egressRelay(
  file: string,
  judge: EgressJudge,
  report: (host: string, port: number | null, verdict: EgressVerdict) => void,
) {
  /** Open connections, each with its judgement on the address it joined, without a name lookup. */
  const joined = new Map<Socket, () => Promise<void>>();
  const forwarders = new Set<Socket>();

  function hold(forwarder: Socket): void {
    forwarders.add(forwarder);
    forwarder.once("close", () => {
      forwarders.delete(forwarder);
      // Nobody reads them any more: one whose destination is silent would keep its place.
      if (forwarders.size === 0) for (const client of joined.keys()) client.destroy();
    });
    forwarder.once("end", () => forwarder.destroy());
    forwarder.on("data", (said) => {
      warnThrottled(`[egress] forwarder of ${file}`, new Error(said.toString("utf8", 0, 300)));
      if (forwarder.bytesRead > SAID_MAX) forwarder.destroy();
    });
    forwarder.resume();
    forwarder.write("+");
  }

  /** Reply to a name: `+` known, `-` unknown or refused, none when the DNS server is silent. Reply to a connection: `+` then the raw stream, or none. */
  async function serve(client: Socket, line: string): Promise<void> {
    if (line === SERVES) return hold(client);
    const [, host, port, name] = REQUEST.exec(line) ?? [];
    if (name !== undefined) {
      const v = await judge(name, null);
      if (!v.ok) report(name, null, v);
      if (v.ok || v.rule !== "dns") client.write(v.ok ? "+" : "-");
      return client.destroySoon();
    }
    if (host === undefined || Number(port) > 65_535) return void client.destroy();
    const v = await judge(host, Number(port));
    report(host, Number(port), v);
    if (!v.ok) return void client.destroy();
    const upstream = await connectAddresses(v.addresses, Number(port), {
      allowHalfOpen: true,
      noDelay: true,
    });
    const { remoteAddress = "" } = upstream;
    const review = async (): Promise<void> => {
      const again = (): Promise<EgressVerdict> => judge(host, Number(port), [remoteAddress]);
      const now = await bestEffort("[sandbox] open connection not judged again, cut", again);
      if (now?.ok) return;
      client.destroy();
      if (now) report(host, Number(port), now);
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
    /** True while the forwarder of the container runs. */
    served: () => forwarders.size > 0,
    /** Open connections judged again under the profile as it is now. */
    async review(): Promise<void> {
      for (const again of joined.values()) await again();
    },
  };
}
