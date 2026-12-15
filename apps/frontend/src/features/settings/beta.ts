// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/beta.ts — beta features of the account: available (admin), turned on or off here (saved by the panel's auto-save). */
import { BETA_FEATURES, isBetaChosen } from "@elpis/contracts";
import type { BetaFeature, BetaRegistry, BetaStatus } from "@elpis/contracts";
import type { Ref } from "vue";

import type { AppSettings } from "./types";

export function createBeta(settings: Ref<AppSettings>, registry: BetaRegistry = BETA_FEATURES) {
  /** Made available by the admin; until the settings are read: yes. */
  const isBetaAvailable = (id: BetaFeature): boolean => {
    const state: Readonly<Record<string, BetaStatus>> | undefined = settings.value.beta;
    return state?.[id]?.available ?? true;
  };
  const isBetaOn = (id: BetaFeature): boolean =>
    isBetaAvailable(id) && isBetaChosen(settings.value.beta_features, id, registry);
  function setBeta(id: BetaFeature, on: boolean): void {
    settings.value.beta_features = { ...settings.value.beta_features, [id]: on };
  }
  return { isBetaAvailable, isBetaOn, setBeta };
}
