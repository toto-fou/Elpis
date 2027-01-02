// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/page/approval-mode-chip.test.ts — chip of the composer row: only with the approvals beta on, current mode, menu of the three modes with their line, what the chat keeps allowed and its revocation, choice, Escape, link to Settings. */
import { afterEach, describe, expect, it } from "vitest";
import { nextTick } from "vue";
import type { InjectionKey } from "vue";

import ComposerChips from "../../../src/components/chat/page/ComposerChips.vue";
import ApprovalModeChip from "../../../src/components/chat/page/ApprovalModeChip.vue";
import { MODELS_DOMAIN_KEY, PAGE_DOMAIN_KEY } from "../../../src/features/chat/page/domains";
import { appelsDe, demonter, etat, monter } from "./montage";

afterEach(demonter);

const pageKey = PAGE_DOMAIN_KEY as InjectionKey<object>;
const text = (el: Element | null | undefined): string => el?.textContent?.replace(/\s+/g, " ").trim() ?? "";

function page(o: Record<string, unknown> = {}) {
  return etat<Record<string, unknown>>({
    approvalsOn: true,
    chatApprovalMode: "standard",
    approvalGrants: [],
    showApprovalMenu: false,
    ...o,
  });
}
const chipOf = (h: HTMLElement): HTMLButtonElement =>
  h.querySelector<HTMLButtonElement>("[data-approval-chip]")!;
const items = (h: HTMLElement): HTMLButtonElement[] => [
  ...h.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'),
];

describe("approval mode chip", () => {
  it("is absent while the approvals beta is off", () => {
    const h = monter(ApprovalModeChip, [[pageKey, page({ approvalsOn: false })]]);
    expect(h.querySelector("[data-approval-chip]")).toBeNull();
  });

  it("shows the mode of the chat with its icon", () => {
    const shown = (mode: string) => {
      const h = monter(ApprovalModeChip, [[pageKey, page({ chatApprovalMode: mode })]]);
      const chip = chipOf(h);
      const out = [text(chip), chip.querySelector(".ph")!.className, chip.getAttribute("aria-label")];
      demonter();
      return out;
    };
    expect(shown("step")).toEqual(["Manuel", "ph text-sm ph-footprints", "Mode d'autorisation : Manuel"]);
    expect(shown("standard")).toEqual([
      "Standard",
      "ph text-sm ph-shield-check",
      "Mode d'autorisation : Standard",
    ]);
    expect(shown("auto")).toEqual(["Auto", "ph text-sm ph-lightning", "Mode d'autorisation : Auto"]);
  });

  it("the narrow row keeps the icon and the accessible name, not the label", () => {
    const h = monter(ApprovalModeChip, [[pageKey, page({ chatApprovalMode: "auto" })]], {
      props: { narrow: true },
    });
    expect(text(chipOf(h))).toBe("");
    expect(chipOf(h).getAttribute("aria-label")).toBe("Mode d'autorisation : Auto");
  });

  it("a click opens the menu: three modes with their line, the chosen one checked and focused", async () => {
    const p = page({ chatApprovalMode: "auto" });
    const h = monter(ApprovalModeChip, [[pageKey, p]]);
    chipOf(h).click();
    await nextTick();
    await nextTick();
    expect(p.showApprovalMenu).toBe(true);
    expect(chipOf(h).getAttribute("aria-expanded")).toBe("true");
    expect(
      items(h).map((b) => {
        const [name, line] = b.querySelectorAll(".block");
        return [text(name), text(line), b.getAttribute("aria-checked")];
      }),
    ).toEqual([
      ["Manuel", "Autorisation à chaque action, hors lecture", "false"],
      ["Standard", "Autorisation selon les règles", "false"],
      ["Auto", "Sans autorisation, hors fichiers sensibles", "true"],
    ]);
    expect(h.querySelector('[role="menu"]')!.getAttribute("aria-label")).toBe("Mode d'autorisation");
    expect(h.querySelector("[data-approval-grants]")).toBeNull();
    expect(document.activeElement).toBe(items(h)[2]);
  });

  it("what the chat keeps allowed is listed by name and kind, each with its revocation; the menu stays open", () => {
    const p = page({ showApprovalMenu: true, approvalGrants: ["network_lan:10.0.0.5", "type:delete"] });
    const h = monter(ApprovalModeChip, [[pageKey, p]]);
    const rows = [...h.querySelectorAll(".elpis-approval-grant")];
    expect(rows.map((r) => [...r.querySelectorAll("span")].map(text))).toEqual([
      ["10.0.0.5", "Accès réseau"],
      ["Suppression de fichiers", "Règle personnelle"],
    ]);
    const revoke = rows[0]!.querySelector("button")!;
    expect(revoke.getAttribute("aria-label")).toBe("Révoquer : 10.0.0.5");
    revoke.click();
    expect(appelsDe("revokeChatApproval")).toEqual([["network_lan:10.0.0.5"]]);
    expect(p.showApprovalMenu).toBe(true);
  });

  it("choosing a mode sets it and closes the menu, the focus back on the chip", async () => {
    const p = page({ showApprovalMenu: true });
    const h = monter(ApprovalModeChip, [[pageKey, p]]);
    items(h)[0]!.click();
    await nextTick();
    expect(appelsDe("setApprovalMode")).toEqual([["step"]]);
    expect(p.showApprovalMenu).toBe(false);
    expect(document.activeElement).toBe(chipOf(h));
  });

  it("Escape closes the menu and gives the focus back; the arrows move between the modes", async () => {
    const p = page({ showApprovalMenu: true });
    const h = monter(ApprovalModeChip, [[pageKey, p]]);
    const menu = h.querySelector<HTMLElement>('[role="menu"]')!;
    items(h)[0]!.focus();
    menu.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(items(h)[1]);
    menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await nextTick();
    expect(p.showApprovalMenu).toBe(false);
    expect(document.activeElement).toBe(chipOf(h));
    expect(appelsDe("setApprovalMode")).toEqual([]);
  });

  it("the arrows reach the revocations and the link; a revocation keeps the focus in the menu", async () => {
    const p = page({ showApprovalMenu: true, approvalGrants: ["network_lan:10.0.0.5"] });
    const h = monter(ApprovalModeChip, [[pageKey, p]]);
    const menu = h.querySelector<HTMLElement>('[role="menu"]')!;
    const down = (): string | null => {
      menu.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
      return document.activeElement?.getAttribute("aria-label") ?? text(document.activeElement);
    };
    items(h)[2]!.focus();
    expect(down()).toBe("Révoquer : 10.0.0.5");
    (document.activeElement as HTMLElement).click();
    expect(document.activeElement).toBe(menu);
    p.approvalGrants = [];
    await nextTick();
    items(h)[2]!.focus();
    expect(down()).toBe("Gérer les autorisations");
  });

  it("the link of the footer opens Settings › Approvals and closes the menu", () => {
    const p = page({ showApprovalMenu: true });
    const h = monter(ApprovalModeChip, [[pageKey, p]]);
    [...h.querySelectorAll<HTMLButtonElement>("button")]
      .find((b) => text(b) === "Gérer les autorisations")!
      .click();
    expect(appelsDe("openSettingsTab")).toEqual([["approvals"]]);
    expect(p.showApprovalMenu).toBe(false);
  });

  it("the composer row shows it first, even with nothing else to show", () => {
    const h = monter(ComposerChips, [
      [pageKey, page({ planMode: false, imageMode: false, todoList: [], todoPanelOpen: false })],
      [MODELS_DOMAIN_KEY as InjectionKey<object>, etat({ imageMode: false, liveGen: null, ctxUsage: null })],
    ]);
    expect(h.querySelector("[data-puces-composeur] > :first-child [data-approval-chip]")).not.toBeNull();
  });
});
