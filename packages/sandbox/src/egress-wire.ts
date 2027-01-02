// SPDX-License-Identifier: MIT
/** packages/sandbox/src/egress-wire.ts — what the tool host and the proxy's container say to each other, one JSON object a line on the standard streams of the container. */
import type { Readable } from "node:stream";

import type { EgressAnswer } from "./egress-relay";

/** Folder of the sockets in the proxy's container: one folder per account id, `EGRESS_SOCKET` in it. */
export const PROXY_NET = "/run/elpis-net";
/** Name of the relay's socket in the folder of the account (`/run/elpis-net` of its container). */
export const EGRESS_SOCKET = "egress.sock";

/** Order of the tool host, acknowledged by its number, or its answer to a question. */
export type ToProxy =
  | { readonly order: "open" | "review"; readonly n: number; readonly userId: number }
  | { readonly answer: number; readonly said: EgressAnswer };

/** Longest line, in characters: none comes near it. */
const LINE_MAX = 65_536;

/** Each whole line of `from`; one past the limit ends the reading through `tooLong`. */
export function eachLine(from: Readable, line: (text: string) => void, tooLong: () => void): void {
  let rest = "";
  from.setEncoding("utf8");
  from.on("data", (text: string) => {
    const lines = (rest + text).split("\n");
    rest = lines.pop() ?? "";
    if (rest.length > LINE_MAX) return tooLong();
    lines.forEach(line);
  });
}
