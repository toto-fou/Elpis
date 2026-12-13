// SPDX-License-Identifier: MIT
/** apps/core/src/accounts/beta.ts — beta features of an account: made available by the admin (`features.<id>`), turned on by the account (`beta_features`). */
import { warnThrottled } from "@elpis/common";
import { featureEnabled } from "@elpis/config";
import { BETA_FEATURES, betaChoicesSchemaOf, isBetaChosen } from "@elpis/contracts";
import type { BetaChoices, BetaFeature, BetaRegistry, BetaState } from "@elpis/contracts";

/** The account's stored choices; unreadable: none (defaults apply), with one throttled warning. */
function choicesOf(raw: unknown, uid: number, registry: BetaRegistry): BetaChoices {
  if (raw === undefined || raw === null) return {};
  const r = betaChoicesSchemaOf(registry).safeParse(raw);
  if (r.success) return r.data;
  warnThrottled("[accounts] beta_features unreadable", new Error(`user=${uid}: defaults used`));
  return {};
}

export function betaState(raw: unknown, uid: number, registry: BetaRegistry = BETA_FEATURES): BetaState {
  const choices = choicesOf(raw, uid, registry);
  return Object.fromEntries(
    Object.keys(registry).map((id) => [
      id,
      { available: featureEnabled(id), enabled: isBetaChosen(choices, id as BetaFeature, registry) },
    ]),
  ) as BetaState;
}

/** The beta feature `id` is on for the account (`uid` null: the admin's switch alone). */
export function isBetaActive(
  raw: unknown,
  uid: number | null,
  id: BetaFeature,
  registry: BetaRegistry = BETA_FEATURES,
): boolean {
  return featureEnabled(id) && (uid === null || isBetaChosen(choicesOf(raw, uid, registry), id, registry));
}
