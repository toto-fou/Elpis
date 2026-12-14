// SPDX-License-Identifier: MIT
/** apps/core/src/routines/policy.ts — routines policy set in the console (`routines` section of config.json): who may use routines, slots, wait, public webhooks, denied tool categories. */
import { getUserGroups, ligneUtilisateur } from "@elpis/auth";
import { configFile } from "@elpis/config";
import { ROUTINE_SLOTS_BOUNDS, ROUTINE_WAIT_MINUTES_BOUNDS } from "@elpis/contracts";
import type { Executeur } from "@elpis/db";

import { journal } from "../journal";

const log = journal("routines");

export interface RoutinesPolicy {
  /** Groups allowed; empty: every account. */
  readonly groups: readonly number[];
  readonly slotsPerAccount: number;
  /** Seconds a due run waits for a free slot; 0: skipped at once. */
  readonly waitMaxS: number;
  readonly publicWebhooks: boolean;
  readonly deniedToolCategories: readonly string[];
}

const clamp = (v: number, [min, max]: readonly [number, number]): number => Math.min(max, Math.max(min, v));

/** The policy as config.json holds it now (read on each call: a console change applies at once). */
export function routinesPolicy(): RoutinesPolicy {
  const c = configFile().routines;
  return {
    groups: c.groups,
    slotsPerAccount: clamp(c.slots_per_account, ROUTINE_SLOTS_BOUNDS),
    waitMaxS: clamp(c.wait_max_minutes, ROUTINE_WAIT_MINUTES_BOUNDS) * 60,
    publicWebhooks: c.public_webhooks,
    deniedToolCategories: c.denied_tool_categories,
  };
}

/** True when the account may use routines: open policy, administrator, or member of an allowed group; unreadable groups refuse. */
export async function routinesAllowed(
  x: Executeur,
  userId: number,
  policy = routinesPolicy(),
): Promise<boolean> {
  const allowed = new Set(policy.groups);
  if (allowed.size === 0) return true;
  try {
    const row = await ligneUtilisateur(x, Math.trunc(userId));
    if (row !== undefined && Number(row.is_admin) === 1) return true;
    const own = (await getUserGroups(x, Math.trunc(userId))).map((g) => Number(g.id));
    return own.some((g) => allowed.has(g));
  } catch (e) {
    log.warn({ err: e }, `[routines] groups of account ${userId} unreadable: routines refused`);
    return false;
  }
}

/** Stored reason and HTTP text when the account may not use routines. */
export const NOT_ALLOWED_REASON = "routines are not enabled for this account";
