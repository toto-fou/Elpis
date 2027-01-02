// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/common/approval-mode.ts — approval modes of a chat (name, one-line description and icon), shared by the composer's chip and menu, the /mode command, the approval card and Settings. */
import { approvalChatModeSchema } from "@elpis/contracts";
import type { ApprovalChatMode } from "@elpis/contracts";

import type { TextKey } from "../../platform/i18n";

export const APPROVAL_MODE_LABELS = {
  standard: "common:approval_mode.standard.label",
  auto: "common:approval_mode.auto.label",
  step: "common:approval_mode.step.label",
} as const satisfies Record<ApprovalChatMode, TextKey>;

export const APPROVAL_MODE_HINTS = {
  standard: "common:approval_mode.standard.hint",
  auto: "common:approval_mode.auto.hint",
  step: "common:approval_mode.step.hint",
} as const satisfies Record<ApprovalChatMode, TextKey>;

export const APPROVAL_MODE_ICONS = {
  standard: "ph-shield-check",
  auto: "ph-lightning",
  step: "ph-footprints",
} as const satisfies Record<ApprovalChatMode, string>;

/** The mode a value names, or null (an absent or unknown value). */
export function parseApprovalMode(value: unknown): ApprovalChatMode | null {
  const r = approvalChatModeSchema.safeParse(value);
  return r.success ? r.data : null;
}
