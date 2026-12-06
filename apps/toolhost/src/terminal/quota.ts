// SPDX-License-Identifier: MIT
/** apps/toolhost/src/terminal/quota.ts — base des sessions (celle de l'hôte), port de la jauge d'occupation du bac et plafond de quota du compte (réglages, puis config.json). */
import { readUserSettings } from "@elpis/auth";
import { warnThrottled } from "@elpis/common";
import { configFile } from "@elpis/config";
import type { Base } from "@elpis/db";

import { baseHote } from "../base-hote";
import { redactedCause } from "../redacted-cause";

const QUOTA_DEFAUT_MO = 5120;
const MIO = 1024 * 1024;

/** `sandbox_usage_bytes(uid, racine, quota_bytes=…)` : occupation du dossier de travail, recalculée exactement près du plafond. */
export type MesureUsage = (uid: number, racine: string, quotaOctets: number) => Promise<number>;

let mesure: MesureUsage | null = null;

/** Mesure branchée (avertissement au démarrage sinon). */
export function usageBranchee(): boolean {
  return mesure !== null;
}

/** Host database opened at start (`baseHote()`); absent (init_db failed): error, route 500 and WebSocket closed with 1011 as for an unreachable database. */
export function baseDuTerminal(): Promise<Base> {
  const b = baseHote();
  return b === null
    ? Promise.reject(new Error("base de l'hôte indisponible (init_db en échec)"))
    : Promise.resolve(b);
}

/** Quota gauge port (file routes, B2-03b); absent, the probe measures nothing (read failure = shell left open). */
export function installerUsageTerminal(f: MesureUsage | null): void {
  mesure = f;
}

/** Occupation du bac ; lève si la mesure n'est pas branchée ou échoue (l'appelant laisse alors le shell ouvert). */
export async function usageBac(uid: number, racine: string, quotaOctets: number): Promise<number> {
  if (mesure === null) throw new Error("mesure d'occupation non branchée");
  return mesure(uid, racine, quotaOctets);
}

/** Plafond en octets : réglage du compte, sinon `app.sandbox_quota_mb` de config.json, sinon 5 120 Mio ; toute erreur : 5 120 Mio. */
export async function quotaOctets(base: () => Promise<Base>, uid: number): Promise<number> {
  try {
    const compte = (await readUserSettings(await base(), uid)).sandbox_quota_mb;
    return (compte ?? configFile().app.sandbox_quota_mb) * MIO;
  } catch (e) {
    warnThrottled("terminal: reading the quota", redactedCause(e));
    return QUOTA_DEFAUT_MO * MIO;
  }
}
