// SPDX-License-Identifier: MIT
/** apps/core/src/settings/approval-port.ts — what the approvals of the loop read and write: the rules of the account and what it keeps allowed (settings), the mode of each chat and what it keeps allowed (chat meta), the network of its sandbox. */
import { mergeUserSettings, parseStoredSettings, readUserSettings } from "@elpis/auth";
import { browserJudge } from "@elpis/browser/shared";
import { config } from "@elpis/config";
import type { Base } from "@elpis/db";
import { chargerConfigBac, egressJudge, profilParId } from "@elpis/sandbox/shared";

import { isBetaActive } from "../accounts/beta";
import { editChatApprovals, getChatApprovalState } from "../chat/stockage";
import type { ApprovalPort } from "../loop/ports";
import { conversationRacine } from "../secrets";

/** Approvals kept by one chat or by the account; the oldest give way. */
const KEPT_MAX = 500;

/** `accountOf`: the network profile of an account, as the relays apply it. */
export function approvalPortOf(
  base: Base,
  accountOf: (uid: number) => Promise<{ readonly network_profile_id: string }>,
): ApprovalPort {
  /** What a chat (`chatId`) or the account (null) keeps allowed, changed by `change`. */
  const edit = async (
    uid: number,
    chatId: string | null,
    change: (keys: readonly string[]) => string[],
  ): Promise<boolean> => {
    if (chatId !== null) return editChatApprovals(base, uid, chatId, change);
    await mergeUserSettings(base, uid, (s) => {
      s["approval_always"] = change(parseStoredSettings(s).settings.approval_always);
    });
    return true;
  };
  return {
    state: async (uid, chatId) => {
      const s = uid === null ? parseStoredSettings({}).settings : await readUserSettings(base, uid);
      const enabled = isBetaActive(s.beta_features, uid, "approvals");
      // A sub-agent (`root#task-…`) follows the mode and the approvals of its chat.
      const root = enabled ? conversationRacine(chatId) : "";
      const chat = uid === null || root === "" ? null : await getChatApprovalState(base, uid, root);
      return {
        enabled,
        rules: { ...config.TOOL_CONFIRM_DEFAULTS, ...s.tool_approvals },
        mode: chat?.mode ?? s.approval_mode_default,
        custom: s.approval_custom_rules,
        sensitive: s.approval_sensitive_paths,
        sensitiveMode: s.approval_sensitive_mode,
        grants: [...(chat?.grants ?? []), ...s.approval_always],
      };
    },
    keep: (uid, chatId, keys) =>
      edit(uid, chatId, (kept) => [...new Set([...kept, ...keys])].slice(-KEPT_MAX)),
    revoke: (uid, chatId, key) => edit(uid, chatId, (kept) => kept.filter((k) => k !== key)),
    networkRules: async (uid, hosts, browser) => {
      const profile = profilParId(chargerConfigBac(), (await accountOf(uid)).network_profile_id);
      const judge = (browser ? browserJudge : egressJudge)(() => profile);
      return Promise.all(
        hosts.map(async ({ host, port }) => {
          const v = await judge(host, port);
          return v.ok ? (v.local === false ? "network_internet" : "network_lan") : null;
        }),
      );
    },
  };
}
