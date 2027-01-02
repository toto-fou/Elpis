// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/approvals.ts — Settings › Approvals: mode of each rule and default mode of the chats (saved by the panel's auto-save), own rules, sensitive files, and what the account keeps allowed. */
import { APPROVAL_SENSITIVE_DEFAULTS } from "@elpis/contracts";
import type {
  ApprovalChatMode,
  ApprovalCustomRule,
  ApprovalMode,
  ApprovalRuleAction,
} from "@elpis/contracts";
import type { Ref } from "vue";

import { revokeApproval } from "../common/approval-label";
import type { RuleRow } from "./approval-rules";
import type { Persistence } from "./persistence";
import type { SettingsContext, AppSettings } from "./types";

export function createApprovals(settings: Ref<AppSettings>, ctx: SettingsContext, persistence: Persistence) {
  /** The account's choice, else the configuration's default. */
  function ruleMode(r: RuleRow): ApprovalMode {
    const s = settings.value;
    if (r === "sensitive") return s.approval_sensitive_mode ?? "ask";
    return s.tool_approvals?.[r] ?? s.tool_approvals_defaults?.[r] ?? "ask";
  }

  function chooseRuleMode(r: RuleRow, mode: ApprovalMode): void {
    if (r === "sensitive") settings.value.approval_sensitive_mode = mode;
    else settings.value.tool_approvals = { ...settings.value.tool_approvals, [r]: mode };
  }

  /** Approval mode of the chats that have not chosen one. */
  const approvalModeOfNewChats = (): ApprovalChatMode => settings.value.approval_mode_default ?? "standard";

  function chooseApprovalModeOfNewChats(mode: ApprovalChatMode): void {
    settings.value.approval_mode_default = mode;
  }

  const customRules = (): readonly ApprovalCustomRule[] => settings.value.approval_custom_rules ?? [];
  function writeRules(rules: readonly ApprovalCustomRule[]): void {
    settings.value.approval_custom_rules = [...rules];
  }
  const sensitivePaths = (): readonly string[] =>
    settings.value.approval_sensitive_paths ?? APPROVAL_SENSITIVE_DEFAULTS;
  function writePaths(paths: readonly string[]): void {
    settings.value.approval_sensitive_paths = [...paths];
  }

  const lastingApprovals = (): readonly string[] => settings.value.approval_always ?? [];
  /** The server holds these, outside the auto-save: the document and its snapshot follow. */
  async function revokeLasting(key: string): Promise<void> {
    if (!(await revokeApproval(ctx, key))) return;
    const approval_always = lastingApprovals().filter((k) => k !== key);
    persistence.updateSnapshot((s) => Object.assign(s, { approval_always }));
    settings.value.approval_always = approval_always;
  }

  return {
    ruleMode,
    chooseRuleMode,
    approvalModeOfNewChats,
    chooseApprovalModeOfNewChats,
    customRules,
    addRule: (r: ApprovalCustomRule) => writeRules([...customRules(), r]),
    setRuleAction: (i: number, action: ApprovalRuleAction) =>
      writeRules(customRules().map((r, k) => (k === i ? { ...r, action } : r))),
    removeRule: (i: number) => writeRules(customRules().filter((_, k) => k !== i)),
    sensitivePaths,
    sensitivePathsAreDefault: () => sensitivePaths().join("\n") === APPROVAL_SENSITIVE_DEFAULTS.join("\n"),
    addSensitivePath: (p: string) => writePaths([...new Set([...sensitivePaths(), p])]),
    removeSensitivePath: (p: string) => writePaths(sensitivePaths().filter((x) => x !== p)),
    restoreSensitivePaths: () => writePaths(APPROVAL_SENSITIVE_DEFAULTS),
    lastingApprovals,
    revokeLasting,
  };
}
