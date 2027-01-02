// SPDX-License-Identifier: MIT
/** packages/sandbox/src/egress-proxy.ts — the proxy of this host as the tool host drives it: one container under an account of its own, which carries the traffic of the sandboxes and sees neither Docker, nor a secret, nor a file of Elpis; the tool host decides of every destination. */
import { spawn } from "node:child_process";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, realpathSync, rmSync } from "node:fs";
import { totalmem } from "node:os";
import path from "node:path";

import { errorMessage, safeSlice, warnThrottled } from "@elpis/common";
import { racineDepot } from "@elpis/config";
import { relaySettings } from "@elpis/security";
import { z } from "zod";

import { dockerBinary } from "./docker";
import type { EgressAsk } from "./egress-relay";
import { eachLine, PROXY_NET } from "./egress-wire";
import type { ToProxy } from "./egress-wire";

/** Account of the proxy, in its container and on this host: none other is to have this number. */
const PROXY_USER = "10005:10005";

/** Name of the container: one per folder of sandboxes, hence per instance, and per tool host of its own. */
const proxyName = (folder: string): string =>
  `elpis-egress-${createHash("sha256")
    .update(folder + proxySettings.host)
    .digest("hex")
    .slice(0, 8)}`;

/** Runs `docker` (`$0`) with these arguments once the container `$1` left by another start is gone. */
const REPLACE = [
  'n=$1; shift; for i in 1 2 3 4 5 6 7 8 9 10; do "$0" rm -f "$n" >/dev/null 2>&1',
  '"$0" container inspect "$n" >/dev/null 2>&1 || break; sleep 0.2; done; exec "$0" "$@"',
].join("\n");

/** `docker run` of the proxy: the network of this host, whose addresses and routes it takes, and nothing else of it but the folder of the sockets and the program to run. */
export const proxyArgs = (folder: string, image: string): string[] => [
  "run",
  "--interactive",
  "--rm",
  "--pull=never",
  `--name=${proxyName(folder)}`,
  "--label=elpis.role=egress",
  "--network=host",
  "--userns=host",
  "--cap-drop=ALL",
  "--security-opt=no-new-privileges:true",
  "--read-only",
  // Full buffers of a few accounts: as much as the tool host, which used to carry them, may take.
  `--memory=${Math.floor(totalmem() / 2)}`,
  "--pids-limit=64",
  "--ulimit=nofile=262144:262144",
  "--ulimit=core=0:0",
  "--no-healthcheck",
  "--log-driver=none",
  `--user=${PROXY_USER}`,
  `--volume=${folder}:${PROXY_NET}`,
  `--volume=${realpathSync(process.execPath)}:/opt/elpis/node:ro`,
  // Missing, it is an error: `--volume` would make a folder of this name.
  `--mount=type=bind,source=${path.join(racineDepot(), "apps/toolhost/dist/egress.mjs")},target=/opt/elpis/egress.mjs,readonly`,
  "--workdir=/",
  "--entrypoint=/opt/elpis/node",
  image,
  "/opt/elpis/egress.mjs",
];

/** The command of the proxy and the time left to an order (ms), the start of the container included: tests tune them; `host`: what tells a second tool host on the same folder (`--stdio`), which must not remove the proxy of the first. */
export const proxySettings = {
  host: "",
  command: (folder: string, image: string): readonly [string, readonly string[]] => [
    "sh",
    ["-c", REPLACE, dockerBinary(), proxyName(folder), ...proxyArgs(folder, image)],
  ],
  orderMs: 30_000,
};

const userId = z.int().positive();
/** What the proxy may say, read as coming from outside: it handles what the sandboxes send. */
const Said = z.union([
  z.strictObject({
    ask: z.int(),
    userId,
    host: z.string().regex(/^[a-z0-9_.-]{1,253}$/u),
    port: z.int().min(1).max(65_535).nullable(),
    joined: z.array(z.string().max(64)).max(1).optional(),
  }),
  z.strictObject({ served: z.boolean(), userId }),
  z.strictObject({ done: z.int(), error: z.string().optional() }),
]);

interface Served {
  readonly ask: EgressAsk;
  served: boolean;
  /** Questions under way: each connection of a relay is asked about once, or judged again by one review at a time. */
  asking: number;
}
/** Answers the proxy leaves unread, in bytes. */
const UNREAD_MAX = 4 * 1024 * 1024;
interface Proxy {
  readonly relays: Map<number, Served>;
  /** False once its container has ended: everything it held is lost. */
  alive: boolean;
  readonly order: (order: "open" | "review", userId: number) => Promise<void>;
  readonly stop: () => void;
}
let current: Proxy | null = null;

function start(folder: string, image: string): Proxy {
  const [binary, args] = proxySettings.command(folder, image);
  const proc: ChildProcessWithoutNullStreams = spawn(binary, [...args], { stdio: "pipe" });
  // Out of descriptors, Node gives no stream, and the error later.
  if ((proc.stdout as unknown) === undefined) {
    proc.once("error", (e) => warnThrottled("[sandbox] proxy not started", e));
    throw new Error("proxy: no descriptor left");
  }
  const orders = new Map<number, (error: string | undefined) => void>();
  let last = 0;
  let complaint = "";
  /** Ends it: what it held is lost, its container goes with its input; the next start removes one that stays. */
  const over = (reason: string): void => {
    if (!proxy.alive) return;
    proxy.alive = false;
    if (current === proxy) current = null;
    proxy.relays.clear();
    for (const done of orders.values()) done(reason);
    proc.stdin.end();
  };
  const failed = (e: Error): void => {
    if (proxy.alive && orders.size === 0) warnThrottled("[sandbox] proxy ended", e);
    over(e.message);
    proc.kill("SIGKILL");
  };
  const say = (m: ToProxy): void => {
    proc.stdin.write(`${JSON.stringify(m)}\n`);
    if (proc.stdin.writableLength > UNREAD_MAX) failed(new Error("it reads no answer"));
  };
  const proxy: Proxy = {
    relays: new Map(),
    alive: true,
    order: async (order, id) => {
      const n = (last += 1);
      const done = new Promise<void>((ok, ko) => {
        orders.set(n, (error) => (error === undefined ? ok() : ko(new Error(`proxy: ${error}`))));
      });
      say({ order, n, userId: id });
      // One that does not answer serves nobody: the next use starts another one.
      const late = setTimeout(() => failed(new Error("no answer")), proxySettings.orderMs);
      await done.finally(() => {
        clearTimeout(late);
        orders.delete(n);
      });
    },
    stop: () => over("stopped"),
  };
  const heard = async (line: string): Promise<void> => {
    if (!proxy.alive) return;
    const m = Said.parse(JSON.parse(line));
    if ("done" in m) return orders.get(m.done)?.(m.error);
    const relay = proxy.relays.get(m.userId);
    if ("served" in m) {
      if (relay) relay.served = m.served;
      return;
    }
    if (relay === undefined || relay.asking >= 4 * relaySettings.maxConnections)
      return say({ answer: m.ask, said: { ok: false, rule: "none" } });
    relay.asking += 1;
    const said = await relay
      .ask(m.host, m.port, m.joined)
      .catch(() => ({ ok: false, rule: "dns" }) as const)
      .finally(() => (relay.asking -= 1));
    if (!proxy.alive) return;
    // Nothing more than it needs: the reason of a refusal stays here.
    say({
      answer: m.ask,
      said: said.ok ? { ok: true, addresses: said.addresses } : { ok: false, rule: said.rule },
    });
  };
  eachLine(
    proc.stdout,
    (line) => void heard(line).catch((e: unknown) => failed(new Error(`unreadable: ${errorMessage(e)}`))),
    () => failed(new Error("line too long")),
  );
  proc.stderr.setEncoding("utf8").on("data", (text: string) => {
    complaint = safeSlice(complaint + text, -400);
    warnThrottled("[sandbox] proxy", new Error(safeSlice(text.trim(), -400)));
  });
  proc.stdin.on("error", failed);
  proc.once("error", failed);
  proc.once("close", () => failed(new Error(complaint.trim() || "ended")));
  return proxy;
}

export type ProxiedRelay = ReturnType<typeof proxiedRelay>;

/** Relay of an account on the socket `file` (`<folder>/<account id>/…`), held by the proxy, started if need be from `image`. */
export function proxiedRelay(userId: number, file: string, ask: EgressAsk) {
  let proxy: Proxy | null = null;
  let ino: number | undefined;
  /** The review under way, and the next one, which everyone who asks meanwhile shares. */
  let running: Promise<void> = Promise.resolve();
  let next: Promise<void> | null = null;
  const held = (): Served | undefined => (proxy?.alive ? proxy.relays.get(userId) : undefined);
  return {
    async open(image: string): Promise<void> {
      proxy = current ??= start(path.dirname(path.dirname(file)), image);
      if (held() === undefined) proxy.relays.set(userId, { ask, served: false, asking: 0 });
      rmSync(file, { force: true }); // the account of the proxy removes nothing of another one
      await proxy.order("open", userId);
      ino = lstatSync(file).ino;
    },
    /** False once the proxy has ended, or once something else is in the place of its socket. */
    listening: (): boolean =>
      held() !== undefined && ino !== undefined && lstatSync(file, { throwIfNoEntry: false })?.ino === ino,
    /** True while the forwarder of the container runs. */
    served: (): boolean => held()?.served === true,
    /** Open connections judged again under the profile as it is now. */
    review: (): Promise<void> =>
      (next ??= Promise.allSettled([running]).then(() => {
        next = null;
        running = (held() && proxy?.order("review", userId)) || Promise.resolve();
        return running;
      })),
  };
}

/** The proxy and every connection it carries ended (shutdown). */
export const stopProxy = (): void => current?.stop();
