// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/approval-rules.ts — texts of the Approvals page, loaded with it, and what the account's rules make of a command tried there. */
import {
  analyzeCommand,
  closedPaths,
  matchesRule,
  matchesSensitive,
  resolvedAgainst,
} from "@elpis/contracts";
import type { ApprovalCustomRule, ApprovalMode, ApprovalRule, ApprovalRuleAction } from "@elpis/contracts";

import type { TextKey } from "../../platform/i18n";
import { ruleName } from "../common/approval-label";

/** A row of the rules: the sensitive files have a list and a mode of their own. */
export type RuleRow = ApprovalRule | "sensitive";
/** Name, scope and icon of each rule. */
export const RULE_ROWS = {
  network_lan: {
    icon: "ph-tree-structure",
    name: "settings:approvals.rule.network_lan.label",
    scope: "settings:approvals.rule.network_lan.hint",
  },
  network_internet: {
    icon: "ph-globe",
    name: "settings:approvals.rule.network_internet.label",
    scope: "settings:approvals.rule.network_internet.hint",
  },
  git_push: {
    icon: "ph-git-pull-request",
    name: "common:approval_kind.git_push",
    scope: "settings:approvals.rule.git_push.hint",
  },
  sensitive: {
    icon: "ph-file-lock",
    name: "settings:approvals.rule.sensitive.label",
    scope: "settings:approvals.rule.sensitive.hint",
  },
  desktop_control: {
    icon: "ph-desktop",
    name: "common:approval_kind.desktop",
    scope: "settings:approvals.rule.desktop_control.hint",
  },
  browser_login: {
    icon: "ph-sign-in",
    name: "common:approval_kind.login",
    scope: "settings:approvals.rule.browser_login.hint",
  },
  mcp_destructive: {
    icon: "ph-plug",
    name: "settings:approvals.rule.mcp_destructive.label",
    scope: "settings:approvals.rule.mcp_destructive.hint",
  },
  memory_skills: {
    icon: "ph-brain",
    name: "settings:approvals.rule.memory_skills.label",
    scope: "settings:approvals.rule.memory_skills.hint",
  },
} as const satisfies Record<RuleRow, { icon: string; name: TextKey; scope: TextKey }>;

/** The rules in the order of the page: what leaves the sandbox, then what the assistant keeps to itself. */
export const RULE_GROUPS = {
  "settings:approvals.group.exits": [
    "network_lan",
    "network_internet",
    "git_push",
    "browser_login",
    "desktop_control",
    "mcp_destructive",
  ],
  "settings:approvals.group.inside": ["sensitive", "memory_skills"],
} as const satisfies Partial<Record<TextKey, readonly RuleRow[]>>;

/** Name of each choice. */
export const MODE_LABELS = {
  ask: "settings:approvals.mode.ask",
  allow: "settings:approvals.mode.allow",
  deny: "settings:approvals.mode.deny",
} as const satisfies Record<ApprovalMode, TextKey>;

/** What an own rule is about. */
export const RULE_KINDS = ["command", "type", "path", "tool"] as const;
export type RuleKind = (typeof RULE_KINDS)[number];
export const KIND_LABELS = {
  type: "settings:approvals.kind.type",
  command: "settings:approvals.kind.command",
  path: "settings:approvals.kind.path",
  tool: "settings:approvals.kind.tool",
} as const satisfies Record<RuleKind, TextKey>;
export const KIND_PLACEHOLDERS = {
  command: "settings:approvals.example.command",
  path: "settings:approvals.example.path",
  tool: "settings:approvals.example.tool",
} as const satisfies Record<Exclude<RuleKind, "type">, TextKey>;

/** Whether a rule closes its path to the assistant; the others only read what a call names. */
export const closes = (rule: ApprovalCustomRule): boolean => closedPaths([rule]).length > 0;

/** What the own rules and the sensitive files make of a command, as the server decides: Deny, a sensitive file, then Ask; null: nothing applies. */
export function tryCommand(
  command: string,
  rules: readonly ApprovalCustomRule[],
  sensitive: readonly string[],
  sensitiveMode: ApprovalMode,
): { readonly action: ApprovalRuleAction; readonly rule: string } | null {
  const a = resolvedAgainst(analyzeCommand(command));
  const hits = rules.filter((r) => matchesRule(r, "execute_shell", a));
  const file = sensitive.find((pattern) => matchesSensitive(pattern, a));
  const denied = hits.find((r) => r.action === "deny");
  if (denied) return { action: "deny", rule: ruleName(denied) };
  if (file !== undefined && sensitiveMode !== "allow") return { action: sensitiveMode, rule: file };
  return hits[0] ? { action: "ask", rule: ruleName(hits[0]) } : null;
}
