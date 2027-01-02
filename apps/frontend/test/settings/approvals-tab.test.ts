// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/approvals-tab.test.ts — Settings › Approvals: the default mode of the chats, the rules with their choice, the sensitive files unfolded under theirs, what the account keeps allowed, and the off state. */
import { APPROVAL_RULES } from "@elpis/contracts";
import type { ApprovalChatMode, ApprovalMode } from "@elpis/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { nextTick, reactive } from "vue";
import type { InjectionKey } from "vue";

import ApprovalsTab from "../../src/components/settings/tabs/ApprovalsTab.vue";
import { RULE_ROWS } from "../../src/features/settings/approval-rules";
import { SETTINGS_DOMAIN_KEY } from "../../src/features/settings/domain";
import { appelsDe, demonter, etat, monter } from "../chat/page/montage";

afterEach(demonter);

function mount(o: { on?: boolean; available?: boolean; lasting?: string[] } = {}) {
  const state = reactive({
    mode: "standard" as ApprovalChatMode,
    rules: {} as Record<string, ApprovalMode>,
  });
  const rg = etat({
    isBetaOn: () => o.on !== false,
    isBetaAvailable: () => o.available !== false,
    ruleMode: (r: string) => state.rules[r] ?? "ask",
    chooseRuleMode: (r: string, m: ApprovalMode) => (state.rules[r] = m),
    approvalModeOfNewChats: () => state.mode,
    chooseApprovalModeOfNewChats: (m: ApprovalChatMode) => (state.mode = m),
    customRules: () => [],
    sensitivePaths: () => [".env"],
    sensitivePathsAreDefault: () => true,
    lastingApprovals: () => o.lasting ?? [],
  });
  return { state, h: monter(ApprovalsTab, [[SETTINGS_DOMAIN_KEY as InjectionKey<object>, rg]]) };
}

const text = (el: Element | null | undefined): string => el?.textContent?.replace(/\s+/g, " ").trim() ?? "";
const radios = (el: Element): [string, boolean][] =>
  [...el.querySelectorAll('[role="radio"]')].map((b) => [
    text(b.querySelector(".block") ?? b),
    b.getAttribute("aria-checked") === "true",
  ]);

describe("Settings › Approvals", () => {
  it("the default mode: one row per mode with its line, chosen by a click", async () => {
    const { h, state } = mount();
    const group = h.querySelector('[aria-labelledby="set-approval-default"]')!;
    expect(text(h.querySelector("#set-approval-default"))).toBe("Mode par défaut");
    expect(radios(group)).toEqual([
      ["Manuel", false],
      ["Standard", true],
      ["Auto", false],
    ]);
    expect(text(group)).toContain("Autorisation à chaque action, hors lecture");
    group.querySelector<HTMLButtonElement>('[data-approval-default="step"]')!.click();
    await nextTick();
    expect(state.mode).toBe("step");
    expect(radios(group)[0]).toEqual(["Manuel", true]);
  });

  it("the rules: every one of the contract and the sensitive files, name, scope and choice", async () => {
    const { h, state } = mount();
    expect(Object.keys(RULE_ROWS).sort()).toEqual([...APPROVAL_RULES, "sensitive"].sort());
    const rows = [...h.querySelectorAll("[data-approval-rule]")];
    const shown = [...h.querySelectorAll("[data-approval-rules]")].map((group) => [
      text(group.firstElementChild),
      ...[...group.querySelectorAll("[data-approval-rule]")].map((r) => [
        text(r.querySelector(".text-sm")),
        text(r.querySelector(".text-xs")),
      ]),
    ]);
    expect(shown).toEqual([
      [
        "Sorties de la sandbox",
        ["Réseau local", "Hôtes du réseau privé : shell, navigateur et Git"],
        ["Internet", "Hôtes publics : shell, navigateur et Git"],
        ["Push Git", "Branches et pull requests"],
        ["Connexion web", "Saisie d'identifiants du coffre"],
        ["Contrôle du poste", "Souris, clavier et commandes, hors sandbox"],
        ["Outils MCP destructifs", "Marqués comme tels par leur serveur"],
      ],
      [
        "Fichiers et mémoire",
        ["Fichiers sensibles", ".env, clés SSH, identifiants · Modifier"],
        ["Mémoire et skills", "Remplacement et suppression, réversibles"],
      ],
    ]);
    // Every rule is on the page, once.
    const onPage = rows.map((r) => r.getAttribute("data-approval-rule"));
    expect(onPage.sort()).toEqual(Object.keys(RULE_ROWS).sort());
    expect(radios(rows[0]!)).toEqual([
      ["Demander", true],
      ["Autoriser", false],
      ["Interdire", false],
    ]);
    rows[0]!.querySelectorAll<HTMLButtonElement>('[role="radio"]')[2]!.click();
    await nextTick();
    expect(state.rules).toEqual({ network_lan: "deny" });
    expect(radios(rows[0]!)[2]).toEqual(["Interdire", true]);
  });

  it("« Modifier » unfolds the list of sensitive files under its rule", async () => {
    const { h } = mount();
    const row = h.querySelector('[data-approval-rule="sensitive"]')!;
    const list = row.querySelector("[data-approval-sensitive]")!;
    expect(list.hasAttribute("inert")).toBe(true);
    const edit = row.querySelector<HTMLButtonElement>("[aria-expanded]")!;
    edit.click();
    await nextTick();
    expect(list.hasAttribute("inert")).toBe(false);
    expect(text(edit)).toBe("Fermer");
    expect(text(list)).toContain(".env");
  });

  it("what the account keeps allowed: name, kind, revocation; none says so", () => {
    const { h } = mount({ lasting: ["network_lan:10.0.0.5", "git_push:client-portail"] });
    const section = h.querySelector("[data-approval-lasting]")!;
    expect([...section.querySelectorAll(".set-row")].map((r) => [...r.children].map(text))).toEqual([
      ["10.0.0.5", "Accès réseau", "Révoquer"],
      ["client-portail", "Push Git", "Révoquer"],
    ]);
    section.querySelectorAll("button")[1]!.click();
    expect(appelsDe("revokeLasting")).toEqual([["git_push:client-portail"]]);
    demonter();
    expect(text(mount().h.querySelector("[data-approval-lasting]"))).toContain(
      "Aucune autorisation permanente.",
    );
  });

  it("off: the hint shows and the settings below are inert; unavailable: the administrator is named", () => {
    const off = mount({ on: false });
    expect(text(off.h.querySelector("p[role='status']"))).toBe(
      "Désactivée : les actions s'exécutent sans autorisation.",
    );
    expect(off.h.querySelector(".elpis-approvals > [inert]")).not.toBeNull();
    demonter();
    const unavailable = mount({ on: false, available: false });
    expect(text(unavailable.h.querySelector("p[role='status']"))).toContain(
      "Désactivée par l'administrateur",
    );
  });
});
