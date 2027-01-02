// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/composer/slash-mode.test.ts — "/mode": offered while the approvals beta is on, lists the three modes with the current one and the account's default, sets one from its row or typed in full, and opens the page of the rules. */
import { afterEach, describe, expect, it, vi } from "vitest";

import { mountSlash } from "./slash-fixture";

afterEach(() => {
  document.body.replaceChildren();
});

describe("/mode", () => {
  it("is offered with the current mode while the beta is on, absent otherwise", () => {
    const on = mountSlash({ approvalsOn: true, chatApprovalMode: "auto" });
    on.type("/mode");
    expect(on.row("/mode")?.note).toBe("Auto");
    const off = mountSlash();
    off.type("/mode");
    expect(off.rows() ?? []).not.toContain("/mode");
  });

  it("/mo still finds /model first, /mode finds itself", () => {
    const b = mountSlash({ approvalsOn: true });
    b.type("/mo");
    expect(b.rows()?.slice(0, 2)).toEqual(["/model", "/mode"]);
    b.type("/mode");
    expect(b.rows()?.[0]).toBe("/mode");
  });

  it("lists the modes: the current one, the account's default, then the page of the rules", async () => {
    const b = mountSlash({ approvalsOn: true, chatApprovalMode: "auto", chatApprovalModeDefault: "step" });
    b.type("/mode ");
    expect(b.rows()).toEqual(["Manuel", "Standard", "Auto", "Paramètres"]);
    expect(["Manuel", "Standard", "Auto"].map((r) => b.row(r)?.current)).toEqual([false, false, true]);
    expect(b.row("Manuel")?.note).toBe("par défaut");
    await b.row("Paramètres")?.run?.();
    expect(b.context.openSettingsTab).toHaveBeenCalledWith("approvals");
  });

  it("typed in full, sets the mode and says so; a failed change adds no message of its own", async () => {
    const b = mountSlash({ approvalsOn: true });
    b.type("/mode auto");
    await b.press("Enter");
    expect(b.context.setApprovalMode).toHaveBeenCalledWith("auto");
    expect(b.toasts).toEqual([["Mode d'autorisation : Auto", "success"]]);
    const failing = mountSlash({ approvalsOn: true, setApprovalMode: vi.fn(() => Promise.resolve(false)) });
    failing.type("/mode step");
    await failing.press("Enter");
    expect(failing.toasts).toEqual([]);
  });
});
