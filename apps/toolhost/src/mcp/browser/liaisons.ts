// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/browser/liaisons.ts — sessions opened for a secret, bound by the tool host to it (name, kind, origins, TLS, policy of the sub-agents), by owner and session; forgotten at the stop, the cleaning, the expiry or on a trigger, bounded in memory. */

import { forgetAtRelay } from "./sandbox-service";

/** Secret that a session was opened for. */
export interface LiaisonSession {
  readonly secret: string;
  readonly kind: "web-login" | "http-auth";
  readonly origines: readonly string[];
  readonly tls: "strict" | "insecure";
  readonly sousAgents: boolean;
  /** Account and bindings of the secret relay of the session (forgotten with it). */
  readonly relais: { readonly compte: string; readonly ids: string[] };
}

/** A binding taken out takes its bindings at the sandbox relay with it. */
function retirer(k: string): void {
  const l = liaisons.get(k);
  liaisons.delete(k);
  if (l) forgetAtRelay(l.relais.compte, l.relais.ids);
}

/** Bindings kept at most: the oldest goes first (a forgotten session refuses pw_login, never the other way round). */
const LIAISONS_MAX = 512;
const liaisons = new Map<string, LiaisonSession>();

const cle = (owner: string, sid: string): string => `${owner}\u0000${sid}`;

/** Binds the session `sid` of `owner` to the secret that opened it. */
export function lier(owner: string, sid: string, l: LiaisonSession): void {
  const k = cle(owner, sid);
  retirer(k);
  liaisons.set(k, l);
  while (liaisons.size > LIAISONS_MAX) {
    const premiere = liaisons.keys().next();
    if (premiere.done) break;
    retirer(premiere.value);
  }
}

/** Binding of the session, `undefined` when this host did not open it for a secret. */
export function liaison(owner: string, sid: string): LiaisonSession | undefined {
  return liaisons.get(cle(owner, sid));
}

/** Forgets the binding of a session (stop, expiry, trigger). */
export function oublier(owner: string, sid: string): void {
  retirer(cle(owner, sid));
}

/** Forgets every binding of an owner (cleaning of its sessions). */
export function oublierProprietaire(owner: string): void {
  const prefixe = `${owner}\u0000`;
  for (const k of [...liaisons.keys()]) if (k.startsWith(prefixe)) retirer(k);
}

/** Session that `owner` already opened for the secret `nom` on `origine`, with the same TLS: to use again rather than open another one. */
export function sessionDuSecret(
  owner: string,
  nom: string,
  origine: string,
  tls: "strict" | "insecure",
): string | null {
  const prefixe = `${owner}\u0000`;
  for (const [k, l] of [...liaisons.entries()].reverse())
    if (k.startsWith(prefixe) && l.secret === nom && l.tls === tls && l.origines.includes(origine))
      return k.slice(prefixe.length);
  return null;
}

/** For the tests: no binding. */
export function oublierTout(): void {
  liaisons.clear();
}
