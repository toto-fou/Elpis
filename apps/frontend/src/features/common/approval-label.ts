// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/common/approval-label.ts — what an approval is about, in words, from the key it is kept as (`<rule>[.<variant>]:<target>`): shared by the card, the chat's menu and Settings; and its revocation. */
import { schemaOk } from "@elpis/contracts";
import type { ApprovalCustomRule, CommandType } from "@elpis/contracts";

import type { HttpClient } from "../../platform/http/client";
import { failureMessage } from "../../platform/http/result";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { APPROVAL_MODE_LABELS } from "./approval-mode";

export interface ApprovalLabel {
  /** Kind of action: "Network access". */
  readonly kind: string;
  /** What it is for: a host, a repository, a command type… */
  readonly name: string;
  /** The name says it all: the kind is left out of a title. */
  readonly whole: boolean;
}

/** Kinds whose target is named as it is. */
const KINDS: Readonly<Record<string, TextKey>> = {
  network_lan: "common:approval_kind.network",
  network_internet: "common:approval_kind.network",
  git_push: "common:approval_kind.git_push",
  desktop_control: "common:approval_kind.desktop",
  browser_login: "common:approval_kind.login",
  mcp_destructive: "common:approval_kind.mcp_tool",
  sensitive: "common:approval_kind.sensitive",
  command: "common:approval_kind.own",
  path: "common:approval_kind.own",
  tool: "common:approval_kind.own",
};
type Named = readonly [kind: TextKey, name: TextKey];
/** Keys that have a name of their own, by rule or by whole key. */
const NAMES: Readonly<Record<string, Named>> & Readonly<Record<`type:${CommandType}`, Named>> = {
  memory_skills: ["common:approval_kind.skill", "common:approval_action.skill_delete"],
  "memory_skills.update": ["common:approval_kind.skill", "common:approval_action.skill_update"],
  "memory_skills.restore": ["common:approval_kind.skill", "common:approval_action.skill_restore"],
  "memory_skills.remove": ["common:approval_kind.memory", "common:approval_action.memory_remove"],
  "memory_skills.replace": ["common:approval_kind.memory", "common:approval_action.memory_replace"],
  "memory_skills.rewrite": ["common:approval_kind.memory", "common:approval_action.memory_rewrite"],
  "type:delete": ["common:approval_kind.own", "common:command_type.delete"],
  "type:git_history": ["common:approval_kind.own", "common:command_type.git_history"],
  "type:network": ["common:approval_kind.own", "common:command_type.network"],
  "type:packages": ["common:approval_kind.own", "common:command_type.packages"],
  "type:tests": ["common:approval_kind.own", "common:command_type.tests"],
};
/** Tools named by what they do in Manual mode; the others by their id. */
const ACTIONS: Readonly<Record<string, TextKey>> = {
  execute_shell: "common:approval_action.shell",
  shell_job: "common:approval_action.job",
  write_file: "common:approval_action.write_file",
  edit_file: "common:approval_action.edit_file",
  manage_files: "common:approval_action.manage_files",
  skill_run_script: "common:approval_action.skill_script",
};

/** The rule (or kind) and the target of a key. */
export function splitKey(key: string): { readonly rule: string; readonly target: string } {
  const i = key.indexOf(":");
  return i < 0 ? { rule: key, target: key } : { rule: key.slice(0, i), target: key.slice(i + 1) };
}

export function approvalLabel(key: string): ApprovalLabel {
  const { rule, target } = splitKey(key);
  if (rule === "step") {
    const action = ACTIONS[target] ?? "common:approval_action.tool";
    const kind = t("common:approval_kind.mode", { mode: t(APPROVAL_MODE_LABELS.step) });
    return { kind, name: t(action, { tool: target }), whole: true };
  }
  const named = NAMES[key] ?? NAMES[rule];
  if (named) return { kind: t(named[0]), name: t(named[1], { name: target }), whole: true };
  const kind = KINDS[rule];
  return { kind: kind ? t(kind) : rule, name: target, whole: false };
}

/** An own rule by its pattern, or by its command type in words. */
export const ruleName = (r: ApprovalCustomRule): string =>
  r.kind === "type" ? t(NAMES[`type:${r.type}`][1]) : r.pattern;

/** Up to three names, then how many more. */
export function namesInShort(all: readonly string[]): string {
  const names = [...new Set(all)];
  return names.slice(0, 3).join(", ") + (names.length > 3 ? ` +${names.length - 3}` : "");
}

/** Takes back what a chat, or the account without `chatId`, keeps allowed as `key`; false, with a message, when it could not. */
export async function revokeApproval(
  ctx: { readonly http: HttpClient; showToast(message: string, type: "error"): unknown },
  key: string,
  chatId = "",
): Promise<boolean> {
  const query = new URLSearchParams({ key, chat_id: chatId });
  const r = await ctx.http.delete(`/api/chat/approval-grants?${query}`, schemaOk);
  if (r.type === "ok") return true;
  const message = failureMessage(r, t("common:approval_action.revoke_failed"));
  if (message !== null) ctx.showToast(message, "error");
  return false;
}
