// SPDX-License-Identifier: MIT
/** apps/core/src/web-preview/tunnel.ts — connections to the servers of a sandbox through the tunnel of the tool host, and how many an account may use at once. */
import { Agent, request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import type { Duplex } from "node:stream";

/** A little less than the 5 s after which a server of Node closes it. */
const IDLE_CONNECTION_MS = 4000;
const MAX_KEPT_PER_SERVER = 16;

/** The tool host an account's sandbox runs on, and the proofs it asks for. */
export interface TunnelHost {
  readonly url: string;
  readonly headers: Record<string, string>;
}

/** Nothing listens on the port. */
export class NoServer extends Error {}

/** Raw connection to `localhost:port` of the account's sandbox. */
export async function openTunnel(host: TunnelHost, port: number): Promise<Duplex> {
  return new Promise((resolve, reject) => {
    const req = (host.url.startsWith("https:") ? httpsRequest : httpRequest)(host.url, {
      method: "CONNECT",
      path: `localhost:${port}`,
      headers: host.headers,
      agent: false,
      timeout: 15_000,
    });
    req.once("connect", (res, socket, head) => {
      if (res.statusCode === 200) {
        socket.setTimeout(0);
        if (head.length > 0) socket.unshift(head);
        return resolve(socket);
      }
      socket.destroy();
      reject(res.statusCode === 502 ? new NoServer() : new Error(`tool host answered ${res.statusCode}`));
    });
    // A host without the tunnel (an older one) answers as to any request.
    req.once("response", (res) => {
      res.destroy();
      reject(new Error(`tool host answered ${res.statusCode}`));
    });
    req.once("timeout", () => req.destroy(new Error("tool host silent")));
    req.once("error", reject);
    req.end();
  });
}

/** Connections to the servers, kept between requests; the `host` of a request is the account. */
export class TunnelAgent extends Agent {
  private readonly connect: (uid: number, port: number) => Promise<Duplex>;

  constructor(connect: (uid: number, port: number) => Promise<Duplex>) {
    super({ keepAlive: true, maxFreeSockets: MAX_KEPT_PER_SERVER, timeout: IDLE_CONNECTION_MS });
    this.connect = connect;
  }

  override createConnection(
    o: { host?: string | null; port?: number | string | null },
    done?: (e: Error | null, s: Duplex) => void,
  ): undefined {
    this.connect(Number(o.host), Number(o.port)).then(
      (s) => done?.(null, s),
      (e: unknown) => done?.(e as Error, undefined as unknown as Duplex),
    );
  }
}

/** At most `max` at once per account, the next ones in turn. */
export class Turns {
  private readonly accounts = new Map<number, { running: number; waiting: Set<() => void> }>();
  private readonly max: number;

  constructor(max: number) {
    this.max = max;
  }

  isWaited(uid: number): boolean {
    return (this.accounts.get(uid)?.waiting.size ?? 0) > 0;
  }

  /** Runs now or in its turn; returns what gives up the wait, or the place. */
  take(uid: number, run: () => void): () => void {
    const a = this.accounts.get(uid) ?? { running: 0, waiting: new Set() };
    this.accounts.set(uid, a);
    if (a.running < this.max) {
      a.running++;
      run();
    } else a.waiting.add(run);
    return () => {
      if (a.waiting.delete(run)) return;
      const [next] = a.waiting;
      if (next !== undefined) {
        a.waiting.delete(next);
        next();
      } else if (--a.running === 0) this.accounts.delete(uid);
    };
  }
}
