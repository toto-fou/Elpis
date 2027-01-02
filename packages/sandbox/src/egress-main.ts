// SPDX-License-Identifier: MIT
/** packages/sandbox/src/egress-main.ts — program of the proxy's container (`dist/egress.mjs` of the tool host): one relay per account, which asks the tool host about every destination; it ends with the tool host, whose end closes its standard input. */
import path from "node:path";

import { errorMessage } from "@elpis/common";

import { egressRelay } from "./egress-relay";
import type { EgressAnswer, EgressRelay } from "./egress-relay";
import { eachLine, EGRESS_SOCKET, PROXY_NET } from "./egress-wire";
import type { ToProxy } from "./egress-wire";

const folder = process.argv[2] ?? PROXY_NET;
const relays = new Map<number, EgressRelay>();
/** Questions the tool host has not answered yet: a card may hold one for long. */
const questions = new Map<number, (said: EgressAnswer) => void>();
let last = 0;

const say = (message: object): void => void process.stdout.write(`${JSON.stringify(message)}\n`);

function relayOf(userId: number): EgressRelay {
  const known = relays.get(userId);
  if (known !== undefined) return known;
  const relay = egressRelay(
    path.join(folder, String(userId), EGRESS_SOCKET),
    (host, port, joined) =>
      new Promise((ok) => {
        questions.set((last += 1), ok);
        say({ ask: last, userId, host, port, ...(joined ? { joined } : {}) });
      }),
    (on) => say({ served: on, userId }),
  );
  relays.set(userId, relay);
  return relay;
}

async function obey({ order, userId }: Extract<ToProxy, { order: string }>): Promise<void> {
  await relayOf(userId)[order]();
}

/** Its sockets stay: another proxy may already have put its own in their place. */
const leave = (): never => process.exit(0);
eachLine(
  process.stdin,
  (line) => {
    const m = JSON.parse(line) as ToProxy;
    if ("answer" in m) {
      questions.get(m.answer)?.(m.said);
      questions.delete(m.answer);
      return;
    }
    obey(m).then(
      () => say({ done: m.n }),
      (e: unknown) => say({ done: m.n, error: errorMessage(e) }),
    );
  },
  leave,
);
process.stdin.on("end", leave);
process.stdout.on("error", leave);
