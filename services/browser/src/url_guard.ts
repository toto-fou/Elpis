// SPDX-License-Identifier: MIT
/** services/browser/src/url_guard.ts — shape of the addresses of the browser in the sandbox: http(s)/ws(s) and the blank page; the sandbox loopback is reached directly, everything else is judged by the host's relay. */
import net from "node:net";

import type { Verifier } from "./proxy_guard.ts";

// `check` also reads an IPv4 address written in IPv6 (::ffff:7f00:1).
const LOOPBACK = new net.BlockList();
LOOPBACK.addSubnet("127.0.0.0", 8, "ipv4");
LOOPBACK.addSubnet("::1", 128, "ipv6");

/** Why an address cannot be opened, `null` when it can: its shape only, the relay judges the destination. */
export function urlRefusal(url: unknown): string | null {
  const s = String(url || "").trim();
  if (!s) return "empty address";
  if (/^about:blank$/i.test(s)) return null;
  const protocol = URL.parse(s)?.protocol;
  if (!protocol) return "malformed address";
  return /^(https?|wss?):$/.test(protocol)
    ? null
    : `scheme not allowed (${protocol}): only http and https are`;
}

/** Message of a refused address, for the model, the user and the page shown in its place. */
export const refusalMessage = (url: unknown, reason: string): string =>
  `Address refused by the browser policy: ${reason}. ` +
  `URL: ${String(url || "").slice(0, 200)}. ` +
  "The browser reaches only http(s) sites allowed by the sandbox network profile and sites served inside the sandbox (localhost).";

/** Judge of the local relay: the sandbox loopback is reached directly, without DNS; everything else goes to the host relay (`upstream`), which resolves, judges and injects the secrets. */
export const checkSandbox: Verifier = async (host) => {
  const type = net.isIP(host);
  if (type ? !LOOPBACK.check(host, type === 4 ? "ipv4" : "ipv6") : !/(^|\.)localhost$/i.test(host))
    return { ok: true, upstream: true };
  return { ok: true, adresse: type ? host : "127.0.0.1" };
};
