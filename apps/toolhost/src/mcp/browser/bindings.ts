// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/browser/bindings.ts — sessions opened for a secret, bound by the tool host to it (name, kind, origins, TLS, policy of the sub-agents), by owner and session; forgotten at the stop, the cleaning, the expiry or on a trigger, bounded in memory. */

import { forgetAtRelay } from "./sandbox-service";

/** Secret that a session was opened for. */
export interface SessionBinding {
  readonly secret: string;
  readonly kind: "web-login" | "http-auth";
  readonly origins: readonly string[];
  readonly tls: "strict" | "insecure";
  readonly subAgents: boolean;
  /** Account and bindings of the secret relay of the session (forgotten with it). */
  readonly relay: { readonly account: string; readonly ids: string[] };
}

/** A binding taken out takes its bindings at the sandbox relay with it. */
function remove(k: string): void {
  const l = bindings.get(k);
  bindings.delete(k);
  if (l) forgetAtRelay(l.relay.account, l.relay.ids);
}

/** Bindings kept at most: the oldest goes first (a forgotten session refuses pw_login, never the other way round). */
const MAX_BINDINGS = 512;
const bindings = new Map<string, SessionBinding>();

const key = (owner: string, sid: string): string => `${owner}\u0000${sid}`;

/** Binds the session `sid` of `owner` to the secret that opened it. */
export function bind(owner: string, sid: string, l: SessionBinding): void {
  const k = key(owner, sid);
  remove(k);
  bindings.set(k, l);
  while (bindings.size > MAX_BINDINGS) {
    const first = bindings.keys().next();
    if (first.done) break;
    remove(first.value);
  }
}

/** Binding of the session, `undefined` when this host did not open it for a secret. */
export function binding(owner: string, sid: string): SessionBinding | undefined {
  return bindings.get(key(owner, sid));
}

/** Forgets the binding of a session (stop, expiry, trigger). */
export function forget(owner: string, sid: string): void {
  remove(key(owner, sid));
}

/** Forgets every binding of an owner (cleaning of its sessions). */
export function forgetOwner(owner: string): void {
  const prefix = `${owner}\u0000`;
  for (const k of [...bindings.keys()]) if (k.startsWith(prefix)) remove(k);
}

/** Session that `owner` already opened for the secret `name` on `origin`, with the same TLS: to use again rather than open another one. */
export function secretSession(
  owner: string,
  name: string,
  origin: string,
  tls: "strict" | "insecure",
): string | null {
  const prefix = `${owner}\u0000`;
  for (const [k, l] of [...bindings.entries()].reverse())
    if (k.startsWith(prefix) && l.secret === name && l.tls === tls && l.origins.includes(origin))
      return k.slice(prefix.length);
  return null;
}

/** For the tests: no binding. */
export function forgetAll(): void {
  bindings.clear();
}
