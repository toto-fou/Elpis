// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/settings/beta.ts — settings of the Beta features page: one switch per feature of `BETA_FEATURES`, which makes it available to the accounts. */
import { BETA_FEATURE_IDS } from "@elpis/contracts";
import type { BetaFeature } from "@elpis/contracts";

import type { TextKey } from "../../../platform/i18n";
import type { Setting } from "./setting";

const TEXTS: Readonly<Record<BetaFeature, Readonly<Record<"label" | "hint", TextKey>>>> = {
  projects: { label: "common:beta.feature.projects", hint: "admin:beta.projects" },
  approvals: { label: "common:beta.feature.approvals", hint: "admin:beta.approvals" },
};
export const beta: readonly Setting[] = BETA_FEATURE_IDS.map((id) => ({
  field: `config:features.${id}`,
  ...TEXTS[id],
  kind: "switch",
}));
