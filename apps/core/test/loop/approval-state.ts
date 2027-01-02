// SPDX-License-Identifier: MIT
/** apps/core/test/loop/approval-state.ts — what the approvals read of an account, for the tests of the loop: its choices over the defaults. */
import { config } from "@elpis/config";
import { APPROVAL_SENSITIVE_DEFAULTS } from "@elpis/contracts";

import { installApprovals } from "../../src/loop/ports";
import type { ApprovalState } from "../../src/loop/ports";

export type ApprovalChoices = Partial<Omit<ApprovalState, "rules">> & {
  readonly rules?: Partial<ApprovalState["rules"]>;
};

export const approvalState = (o: ApprovalChoices = {}): ApprovalState => ({
  enabled: true,
  mode: "standard",
  custom: [],
  sensitive: APPROVAL_SENSITIVE_DEFAULTS,
  sensitiveMode: "ask",
  grants: [],
  ...o,
  rules: { ...config.TOOL_CONFIRM_DEFAULTS, ...o.rules },
});

/** Approvals of an account that chose nothing and keeps nothing. */
export function installDefaultApprovals(): void {
  const unused = (): Promise<never> => Promise.reject(new Error("unused"));
  installApprovals({
    state: async () => approvalState(),
    keep: unused,
    revoke: unused,
    networkRules: unused,
  });
}
