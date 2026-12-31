// SPDX-License-Identifier: MIT
/** apps/core/src/accounts/etat.ts — suspension and reactivation of an account: state and session cut-off set in one write, then streams, terminals, executions and sandbox cut. */
import { getUsernameById } from "@elpis/auth";
import type { DependancesJetons } from "@elpis/auth";
import type { Base, Executeur } from "@elpis/db";
import { errorMessage } from "@elpis/common";

import type { SandboxPort } from "../sandbox";
import { exigerAdminLocal } from "../identity/etat";
import type { Journal } from "../journal";
import { revokeAccountAccess } from "./access-revocation";
import type { AccessCut } from "./access-revocation";

export interface DependancesEtat {
  readonly base: Base;
  /** API tokens and OAuth access of the account, revoked by any suspension. */
  readonly acces: DependancesJetons;
  readonly maintenant: () => number;
  /** Suspension propagated to the processes (streams, terminals, executions, main included); true if main received it. */
  readonly publierSuspension: (uid: number) => Promise<boolean>;
  readonly bac?: SandboxPort | undefined;
  readonly journal: Journal;
}

interface BilanSuspension {
  /** The state changed (the account was not already suspended). */
  readonly change: boolean;
  /** Main received the event (otherwise the only cut is the running executions re-reading the state). */
  readonly propage: boolean;
  /** The account's container is destroyed. */
  readonly bacArrete: boolean;
  /** API tokens and OAuth grants revoked, or why their revocation did not complete. */
  readonly access: AccessCut;
  /** `provider:*` or `stale:*` origin replaced by `admin`, `null` otherwise. */
  readonly remplace: string | null;
}

interface OptionsCoupure {
  /** False: API tokens and OAuth access kept (already refused while the account is suspended); true by default. */
  readonly revoquerAcces?: boolean;
}

const ORIGINE_FOURNISSEUR = /^(provider|stale):/u;
const NOTHING_REVOKED: AccessCut = { revoked: true, tokens: 0, grants: 0 };

/** Sets the suspension (see `poserSuspension`); `remplace` returns the origin set by a provider that an administrator's suspension has replaced. */
async function poserSuspensionDetaillee(
  x: Executeur,
  uid: number,
  par: string,
  t: number,
): Promise<{ change: boolean; remplace: string | null }> {
  await exigerAdminLocal(x, { sauf: uid });
  const pose = await x.run(
    "UPDATE users SET suspended_at=?, suspended_by=?, session_min_ts=CASE WHEN session_min_ts IS NULL OR session_min_ts<? THEN ? ELSE session_min_ts END WHERE id=? AND (suspended_at IS NULL OR suspended_at=0)",
    [t, par, t, t, uid],
  );
  if (pose.changes > 0) {
    await x.run("DELETE FROM auth_ext_sessions WHERE user_id=?", [uid]);
    return { change: true, remplace: null };
  }
  if (par !== "admin") return { change: false, remplace: null };
  const l = await x.get<{ suspended_by: string | null }>("SELECT suspended_by FROM users WHERE id=?", [uid]);
  const origine = String(l?.suspended_by ?? "");
  if (!ORIGINE_FOURNISSEUR.test(origine)) return { change: false, remplace: null };
  const remplace = await x.run(
    "UPDATE users SET suspended_by=? WHERE id=? AND suspended_by=? AND suspended_at IS NOT NULL AND suspended_at<>0",
    [par, uid, origine],
  );
  if (remplace.changes === 0) return { change: false, remplace: null };
  await x.run("DELETE FROM auth_ext_sessions WHERE user_id=?", [uid]);
  return { change: true, remplace: origine };
}

/** Sets the suspension and the session cut-off within the caller's write (refused if it removes the last active local administrator, without overwriting a suspension already set); true if the state changed. */
export async function poserSuspension(x: Executeur, uid: number, par: string, t: number): Promise<boolean> {
  return (await poserSuspensionDetaillee(x, uid, par, t)).change;
}

/** Sets the suspension in ONE write, then cuts access only if the state changed; an administrator's suspension replaces the origin set by a provider. */
export async function suspendre(
  dep: DependancesEtat,
  uid: number,
  par: string,
  options: OptionsCoupure = {},
): Promise<BilanSuspension> {
  const t = dep.maintenant();
  const r = await dep.base.ecriture((x) => poserSuspensionDetaillee(x, uid, par, t));
  if (!r.change)
    return { change: false, propage: false, bacArrete: false, access: NOTHING_REVOKED, remplace: null };
  return { change: true, remplace: r.remplace, ...(await couperAcces(dep, uid, options)) };
}

/** Revokes the account's API tokens and OAuth access (except with `revoquerAcces: false`), then cuts streams, executions and sandbox (network calls: never inside a transaction). */
export async function couperAcces(
  dep: DependancesEtat,
  uid: number,
  options: OptionsCoupure = {},
): Promise<Omit<BilanSuspension, "change" | "remplace">> {
  const access = options.revoquerAcces === false ? NOTHING_REVOKED : await revoquerAcces(dep, uid);
  let propage = false;
  try {
    propage = (await dep.publierSuspension(uid)) !== false;
  } catch (e) {
    dep.journal.error({ err: e }, "[admin] account_suspended publication failed");
  }
  const bacArrete = await detruireBac(dep, uid);
  return { propage, bacArrete, access };
}

/** API tokens and OAuth grants of the account revoked; any failure is returned for the caller to report, and the rest of the cut goes on. */
async function revoquerAcces(dep: DependancesEtat, uid: number): Promise<AccessCut> {
  try {
    return await revokeAccountAccess(dep.acces, uid);
  } catch (e) {
    return { revoked: false, failure: { userId: uid, tokens: null, cause: e } };
  }
}

/** The account's container destroyed (best effort): a suspended account has no process left running. */
async function detruireBac(dep: DependancesEtat, uid: number): Promise<boolean> {
  try {
    if (!dep.bac) throw new Error("no sandbox driver in this process");
    const username = (await getUsernameById(dep.base, uid)) || `user_${uid}`;
    await dep.bac.destroyContainer(uid, username);
    return true;
  } catch (e) {
    dep.journal.warn(`[admin] container destruction at suspension, user_id=${uid}: ${errorMessage(e)}`);
    return false;
  }
}

/** Resets the state within the caller's write and raises `session_min_ts` to `t` (a session dated during the suspension does not come back); true if the account was suspended. */
export async function poserReactivation(x: Executeur, uid: number, t: number): Promise<boolean> {
  return (
    (
      await x.run(
        "UPDATE users SET suspended_at=0, suspended_by=NULL, session_min_ts=CASE WHEN session_min_ts IS NULL OR session_min_ts<? THEN ? ELSE session_min_ts END WHERE id=? AND suspended_at IS NOT NULL AND suspended_at<>0",
        [t, t, uid],
      )
    ).changes > 0
  );
}

/** Reactivates the account; true if it was suspended. */
export async function reactiver(
  dep: Pick<DependancesEtat, "base"> & { readonly maintenant?: () => number },
  uid: number,
): Promise<boolean> {
  return poserReactivation(dep.base, uid, dep.maintenant?.() ?? Date.now() / 1000);
}
