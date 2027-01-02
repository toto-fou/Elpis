// SPDX-License-Identifier: MIT
/** apps/core/src/routines/policy.ts — routines policy set in the console (`routines` section of config.json): slots, wait, public webhooks, denied tool categories; and who may use them. */
import { configFile } from "@elpis/config";
import { ROUTINE_SLOTS_BOUNDS, ROUTINE_WAIT_MINUTES_BOUNDS } from "@elpis/contracts";
import type { Executeur } from "@elpis/db";

import { rightOf } from "../accounts/rights";

const clamp = (v: number, [min, max]: readonly [number, number]): number => Math.min(max, Math.max(min, v));

/** The policy as config.json holds it now (read on each call: a console change applies at once). */
export function routinesPolicy() {
  const c = configFile().routines;
  return {
    slotsPerAccount: clamp(c.slots_per_account, ROUTINE_SLOTS_BOUNDS),
    /** Seconds a due run waits for a free slot; 0: skipped at once. */
    waitMaxS: clamp(c.wait_max_minutes, ROUTINE_WAIT_MINUTES_BOUNDS) * 60,
    publicWebhooks: c.public_webhooks,
    /** `UNREADABLE`: config.json holds a list that does not read, which denies every category. */
    deniedToolCategories: c.denied_tool_categories,
  } as const;
}

export const routinesAllowed = (x: Executeur, userId: number): Promise<boolean> =>
  rightOf(x, userId, "routines");

/** Refusal when the account may not use routines: HTTP answer, reason of the skipped run, error of the `routine_save` tool. */
export const NOT_ALLOWED = "Routines are not enabled for this account: ask your administrator.";
