// SPDX-License-Identifier: MIT
/** packages/security/src/relay-socket.ts — unix socket a relay of the host listens on, in a folder the sandbox only reads, and the connection of a relay to the addresses the host has judged. */
import { once } from "node:events";
import { closeSync, lstatSync, openSync, rmSync } from "node:fs";
import { connect, isIP } from "node:net";
import type { Server, Socket, TcpNetConnectOpts } from "node:net";
import path from "node:path";
import { pipeline, Transform } from "node:stream";

import { errorMessage, journalDe, warnThrottled, within } from "@elpis/common";

/** Bounds of a relay; tests tune them. */
export const relaySettings = {
  /** Connections open at a time from one sandbox; beyond, dropped. */
  maxConnections: 256,
  /** Connections taken from one sandbox in a minute; beyond, dropped: each can hold a port of this machine for a minute after its end (TIME_WAIT). */
  maxPerMinute: 6_000,
  /** Connection to a destination: total time, every address tried (ms). */
  connectMs: 10_000,
  /** Time left to an address before the next one is tried (ms). */
  nextAttemptMs: 1_000,
  /** Silence of a connection whose program sends nothing more before it is let go (ms). */
  abandonedMs: 120_000,
};

export type SandboxRelay = ReturnType<typeof sandboxRelay>;

/** `server` behind the socket `file`, which only this host can remove or replace: open to all, as the accounts of the sandbox have not its UID, and its connections bounded. */
export function sandboxRelay(server: Server, file: string) {
  const clients = new Set<Socket>();
  /** Connections taken in the current minute, and its start. */
  let taken = 0;
  let minute = 0;
  let ino: number | undefined;
  /** Its folder, held as long as the server listens: Node names the socket through it, and a unix socket takes no long path. */
  let folder: number | undefined;
  const leave = (): void => {
    server.close();
    if (folder !== undefined) closeSync(folder);
    folder = undefined;
  };
  server.on("error", (e) => warnThrottled(`[relay] ${file}`, e));
  server.prependListener("connection", (client) => {
    client.on("error", (e) => journalDe("relay").debug(`[relay] ${file}: ${errorMessage(e)}`));
    const now = performance.now();
    if (now - minute >= 60_000) [minute, taken] = [now, 0];
    if (clients.size >= relaySettings.maxConnections || taken >= relaySettings.maxPerMinute) {
      const held = new Error(`${clients.size} open, ${taken} in a minute`);
      warnThrottled(`[relay] connections dropped at ${file}`, held);
      return void client.destroy();
    }
    taken += 1;
    clients.add(client);
    client.once("close", () => clients.delete(client));
    // One that sends nothing more may have left: it then lasts as long as the destination speaks, or as it is slow to read.
    client.once("end", () => client.setTimeout(relaySettings.abandonedMs));
    client.on("timeout", () => client.writableNeedDrain || client.destroy());
  });
  /** Every connection cut; the server goes on listening. */
  const cut = (): void => clients.forEach((client) => client.destroy());
  return {
    /** Listens on the socket, in place of whatever is there: the open connections go on. */
    open: async (): Promise<void> => {
      leave();
      rmSync(file, { force: true });
      folder = openSync(path.dirname(file), "r");
      const short = `/proc/self/fd/${folder}/${path.basename(file)}`;
      server.listen({ path: short, readableAll: true, writableAll: true });
      await once(server, "listening");
      ino = lstatSync(file).ino;
    },
    /** False once another process of this host has put its own socket in its place. */
    listening: () => ino !== undefined && lstatSync(file, { throwIfNoEntry: false })?.ino === ino,
    cut,
    close: () => {
      leave();
      cut();
    },
  };
}

/** Joins a client and `to`, its destination, both half-open: each way ends on its own, one cut cuts the other. */
export function carry(client: Socket, upstream: Socket, to: string): void {
  // One turn of the loop before each write: a write that fails loses what the destination has said, as its reply to a refused upload.
  const readsFirst = new Transform({
    transform: (data, _encoding, ok) => void setImmediate(() => setImmediate(ok, null, data)),
  });
  pipeline(client, readsFirst, upstream, client, (e) => {
    if (e) journalDe("relay").debug(`[relay] ${to} cut: ${errorMessage(e)}`);
  });
}

/** TCP connection, each write sent at once, to the first judged address that answers, the whole held to `connectMs`; Node tries them in turn, families alternated. */
export async function connectAddresses(
  addresses: readonly string[],
  port: number,
  options: Pick<TcpNetConnectOpts, "allowHalfOpen"> = {},
): Promise<Socket> {
  const judged = addresses.map((address) => ({ address, family: isIP(address) }));
  const s = connect({
    noDelay: true,
    ...options,
    host: "judged",
    port,
    lookup: (_host, _options, done) => done(null, judged),
    autoSelectFamily: true,
    autoSelectFamilyAttemptTimeout: relaySettings.nextAttemptMs,
  });
  s.on("error", () => undefined); // told below, then to who uses the connection
  try {
    await within(once(s, "connect"), { ms: relaySettings.connectMs });
  } catch (e) {
    s.destroy();
    throw e instanceof AggregateError ? e.errors[0] : e;
  }
  // Probed after a minute of silence, cut two minutes later: the keep-alive of a program stops at the relay.
  return s.setKeepAlive(true, 60_000, 15_000, 8);
}
