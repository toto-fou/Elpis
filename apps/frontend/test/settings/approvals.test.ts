// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/approvals.test.ts — Settings › Approvals state: the default mode of the chats (Standard until chosen, saved in the account's settings), the rule modes, what the account keeps allowed and its revocation. */
import * as Vue from "vue";
import { describe, expect, it } from "vitest";

import { createApprovals } from "../../src/features/settings/approvals";
import type { Persistence } from "../../src/features/settings/persistence";
import type { SettingsContext, AppSettings } from "../../src/features/settings/types";
import { clientSurFetch } from "../aides";

function approvals(settings: Partial<AppSettings> = {}, status = 200) {
  const ref = Vue.ref(settings as AppSettings);
  const calls: string[] = [];
  const toasts: string[] = [];
  let snapshot: Record<string, unknown> = { ...settings };
  const ctx = {
    http: clientSurFetch((url: string, init?: RequestInit) => {
      calls.push(`${init?.method} ${url}`);
      return new Response(JSON.stringify({ ok: true }), { status });
    }),
    showToast: (m: string) => void toasts.push(m),
  } as unknown as SettingsContext;
  const persistence = {
    updateSnapshot: (change: (s: Record<string, unknown>) => void) => {
      snapshot = { ...snapshot };
      change(snapshot);
    },
  } as unknown as Persistence;
  return { ref, calls, toasts, snapshot: () => snapshot, ...createApprovals(ref, ctx, persistence) };
}

describe("approvals settings", () => {
  it("the default mode of the chats is Standard until the account chooses one; the choice is a plain setting", () => {
    const a = approvals();
    expect(a.approvalModeOfNewChats()).toBe("standard");
    a.chooseApprovalModeOfNewChats("auto");
    expect(a.ref.value.approval_mode_default).toBe("auto");
    expect(a.approvalModeOfNewChats()).toBe("auto");
    a.chooseApprovalModeOfNewChats("step");
    expect(a.approvalModeOfNewChats()).toBe("step");
  });

  it("a rule takes the account's choice, else the configuration's default, else Ask", () => {
    const a = approvals({ tool_approvals_defaults: { git_push: "deny" } });
    expect([a.ruleMode("network_lan"), a.ruleMode("git_push")]).toEqual(["ask", "deny"]);
    a.chooseRuleMode("git_push", "allow");
    expect(a.ruleMode("git_push")).toBe("allow");
  });

  it("the sensitive files have a mode of their own", () => {
    const a = approvals();
    expect(a.ruleMode("sensitive")).toBe("ask");
    a.chooseRuleMode("sensitive", "deny");
    expect(a.ref.value).toEqual({ approval_sensitive_mode: "deny" });
  });

  it("a revoked approval leaves the document and its snapshot: nothing is left to save", async () => {
    const kept = (): Partial<AppSettings> => ({ approval_always: ["network_lan:10.0.0.5", "git_push:app"] });
    const a = approvals(kept());
    await a.revokeLasting("git_push:app");
    expect(a.calls).toEqual(["DELETE /api/chat/approval-grants?key=git_push%3Aapp&chat_id="]);
    expect(a.lastingApprovals()).toEqual(["network_lan:10.0.0.5"]);
    expect(a.snapshot()).toEqual(a.ref.value);
    const refused = approvals(kept(), 500);
    await refused.revokeLasting("git_push:app");
    expect(refused.lastingApprovals()).toHaveLength(2);
    expect(refused.toasts).toEqual(["Autorisation non révoquée : réessayez."]);
  });
});
