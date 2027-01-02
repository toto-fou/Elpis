// SPDX-License-Identifier: MIT
/** apps/toolhost/src/terminal/quota.ts — database of the sessions (the host's), port of the sandbox usage gauge and quota cap of the account. */
import { warnThrottled } from "@elpis/common";
import type { Base } from "@elpis/db";

import { baseHote } from "../base-hote";
import { quotaMb } from "../files";
import type { QuotaSource } from "../files";
import { redactedCause } from "../redacted-cause";

const QUOTA_DEFAUT_MO = 5120;
const MIO = 1024 * 1024;

/** Usage of the work folder, recomputed exactly when close to the cap. */
export type MesureUsage = (uid: number, racine: string, quotaOctets: number) => Promise<number>;

let mesure: MesureUsage | null = null;

/** The measurement is wired (otherwise a warning at startup). */
export function usageBranchee(): boolean {
  return mesure !== null;
}

/** Host database opened at start (`baseHote()`); absent (init_db failed): error, route 500 and WebSocket closed with 1011 as for an unreachable database. */
export function baseDuTerminal(): Promise<Base> {
  const b = baseHote();
  return b === null
    ? Promise.reject(new Error("the host's database is unavailable (init_db failed)"))
    : Promise.resolve(b);
}

/** Quota gauge port (file routes, B2-03b); absent, the probe measures nothing (read failure = shell left open). */
export function installerUsageTerminal(f: MesureUsage | null): void {
  mesure = f;
}

/** Usage of the sandbox; throws if the measurement is not wired or fails (the caller then leaves the shell open). */
export async function usageBac(uid: number, racine: string, quotaOctets: number): Promise<number> {
  if (mesure === null) throw new Error("usage reading not wired");
  return mesure(uid, racine, quotaOctets);
}

/** Quota of the account in bytes, 0 without limit; unknown: 5,120 MiB. */
export async function quotaOctets(rappel: QuotaSource, uid: number): Promise<number> {
  try {
    return (await quotaMb(rappel, uid)) * MIO;
  } catch (e) {
    warnThrottled("terminal: reading the quota", redactedCause(e));
    return QUOTA_DEFAUT_MO * MIO;
  }
}
