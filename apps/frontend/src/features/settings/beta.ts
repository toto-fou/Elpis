// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/beta.ts — beta features of the account: available (admin), turned on or off here (saved by the panel's auto-save). */
import { BETA_FEATURES, isBetaChosen } from "@elpis/contracts";
import type { BetaChoices, BetaFeature, BetaRegistry, BetaState, BetaStatus } from "@elpis/contracts";
import type { Ref } from "vue";

import type { AppSettings } from "./types";

interface BetaSettings {
  readonly beta?: BetaState | undefined;
  readonly beta_features?: BetaChoices | undefined;
}

/** Made available by the admin; until the settings are read: yes. */
function betaAvailable(s: BetaSettings, id: BetaFeature): boolean {
  const state: Readonly<Record<string, BetaStatus>> | undefined = s.beta;
  return state?.[id]?.available ?? true;
}

/** Available, and on for the account (its own choice, else the feature's default). */
export const betaOn = (s: BetaSettings, id: BetaFeature, registry: BetaRegistry = BETA_FEATURES): boolean =>
  betaAvailable(s, id) && isBetaChosen(s.beta_features, id, registry);

export function createBeta(settings: Ref<AppSettings>, registry: BetaRegistry = BETA_FEATURES) {
  const isBetaAvailable = (id: BetaFeature): boolean => betaAvailable(settings.value, id);
  const isBetaOn = (id: BetaFeature): boolean => betaOn(settings.value, id, registry);
  function setBeta(id: BetaFeature, on: boolean): void {
    settings.value.beta_features = { ...settings.value.beta_features, [id]: on };
  }
  return { isBetaAvailable, isBetaOn, setBeta };
}
