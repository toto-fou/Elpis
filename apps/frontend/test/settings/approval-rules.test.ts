// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/approval-rules.test.ts — Settings › Approvals, the account's own rules: added from the form, changed and removed in their row (second press), a command tried on them; the list of sensitive files. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick, reactive, ref } from "vue";
import type { Component, InjectionKey } from "vue";

import ApprovalRules from "../../src/components/settings/ApprovalRules.vue";
import SensitivePaths from "../../src/components/settings/SensitivePaths.vue";
import { tryCommand } from "../../src/features/settings/approval-rules";
import { createApprovals } from "../../src/features/settings/approvals";
import { SETTINGS_DOMAIN_KEY } from "../../src/features/settings/domain";
import type { Persistence } from "../../src/features/settings/persistence";
import type { AppSettings, SettingsContext } from "../../src/features/settings/types";
import { demonter, monter } from "../chat/page/montage";

beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }));
afterEach(() => {
  demonter();
  vi.useRealTimers();
});

function mount(settings: Partial<AppSettings> = {}, component: Component = ApprovalRules) {
  const s = ref(settings as AppSettings);
  const domain = reactive(createApprovals(s, {} as SettingsContext, {} as Persistence));
  const h = monter(component, [[SETTINGS_DOMAIN_KEY as InjectionKey<object>, domain]], {
    props: component === SensitivePaths ? { open: true } : {},
  });
  return { s, h };
}
const rows = (h: HTMLElement): HTMLElement[] =>
  [...h.querySelectorAll<HTMLElement>(".set-row")].filter((r) => r.querySelector('[role="radio"]'));

const text = (e: Element | null | undefined): string => e?.textContent?.replace(/\s+/g, " ").trim() ?? "";
async function fill(el: HTMLInputElement | HTMLSelectElement, value: string, event = "input"): Promise<void> {
  el.value = value;
  el.dispatchEvent(new Event(event, { bubbles: true }));
  await nextTick();
}
async function submit(form: HTMLFormElement): Promise<void> {
  form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  await nextTick();
}

describe("own rules", () => {
  it("a whole path under Deny is said to be closed, in its row and while it is typed; the others read what is named", async () => {
    const closed = (path: string): string => `Ferme ${path} à l'assistant, scripts compris.`;
    const { h } = mount({
      approval_custom_rules: [
        { kind: "path", pattern: "/work/client/", action: "deny" },
        { kind: "path", pattern: "/work/*.pem", action: "deny" },
        { kind: "path", pattern: "/work/notes", action: "ask" },
        { kind: "command", pattern: "rm *", action: "deny" },
      ],
    });
    expect(rows(h).map((r) => text(r).includes(closed("/work/client")))).toEqual([true, false, false, false]);
    const form = h.querySelector("form")!;
    const hint = (): string => text(form.nextElementSibling?.querySelector("p"));
    await fill(form.querySelectorAll("select")[0]!, "path", "change");
    await fill(form.querySelector("input")!, "/work/app");
    expect(hint()).toContain("Un script peut contourner un motif.");
    await fill(form.querySelectorAll("select")[1]!, "deny", "change");
    expect(hint()).toContain(closed("/work/app"));
    await fill(form.querySelector("input")!, "/work/app/*.ts");
    expect(hint()).not.toContain("scripts compris");
  });

  it("a command rule and a type rule are added from the form; an empty value adds nothing", async () => {
    const { s, h } = mount();
    expect(text(h)).toContain("Aucune règle personnelle.");
    const fold = h.querySelector(".elpis-approval-fold")!;
    expect(fold.hasAttribute("inert")).toBe(true);
    [...h.querySelectorAll("button")].find((b) => text(b) === "Ajouter une règle")!.click();
    await nextTick();
    expect(fold.hasAttribute("inert")).toBe(false);
    const form = h.querySelector("form")!;
    await submit(form);
    expect(s.value.approval_custom_rules ?? []).toEqual([]);
    await fill(form.querySelector("input")!, " npm publish* ");
    await submit(form);
    await fill(form.querySelectorAll("select")[0]!, "type", "change");
    await fill(form.querySelectorAll("select")[2]!, "deny", "change");
    await submit(form);
    expect(s.value.approval_custom_rules).toMatchObject([
      { kind: "command", pattern: "npm publish*", action: "ask" },
      { kind: "type", type: "delete", action: "deny" },
    ]);
    expect(rows(h).map((r) => [r.querySelector("i")!.title, text(r.querySelector(".truncate"))])).toEqual([
      ["Commande", "npm publish*"],
      ["Type", "Suppression de fichiers"],
    ]);
  });

  it("a row changes its action in place and leaves after a second press, not a double click", async () => {
    const { s, h } = mount({ approval_custom_rules: [{ kind: "tool", pattern: "pw_*", action: "ask" }] });
    const [row] = rows(h);
    const choices = [...row!.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
    expect(choices.map(text)).toEqual(["Demander", "Interdire"]);
    choices[1]!.click();
    await nextTick();
    expect(s.value.approval_custom_rules).toEqual([{ kind: "tool", pattern: "pw_*", action: "deny" }]);
    const remove = row!.querySelector<HTMLButtonElement>(":scope > button")!;
    expect(remove.getAttribute("aria-label")).toBe("Retirer pw_*");
    remove.click();
    remove.click();
    await nextTick();
    expect([text(remove), remove.getAttribute("aria-label")]).toEqual(["Confirmer", null]);
    expect(s.value.approval_custom_rules).toHaveLength(1);
    vi.advanceTimersByTime(1000);
    remove.click();
    expect(s.value.approval_custom_rules).toEqual([]);
  });

  it("the command tried shows what would happen and why", async () => {
    const { h } = mount({
      approval_custom_rules: [{ kind: "command", pattern: "npm publish*", action: "deny" }],
    });
    const field = h.querySelector<HTMLInputElement>("[data-approval-try]")!;
    await fill(field, "cd app && npm publish --tag x");
    expect(text(h.querySelector('[role="status"]'))).toBe("Interdire : npm publish*");
    await fill(field, "ls");
    expect(text(h.querySelector('[role="status"]'))).toBe("Aucune règle personnelle applicable.");
  });

  it("without a rule nothing holds; Deny wins over Ask, and a sensitive file comes between", () => {
    expect(tryCommand("ls -la", [], [], "ask")).toBeNull();
    const ask = { kind: "command", pattern: "rm *", action: "ask" } as const;
    const deny = { kind: "type", type: "delete", action: "deny" } as const;
    expect(tryCommand("rm .env", [ask, deny], [".env"], "ask")).toEqual({
      action: "deny",
      rule: "Suppression de fichiers",
    });
    expect(tryCommand("rm .env", [ask], [".env"], "ask")).toEqual({ action: "ask", rule: ".env" });
    expect(tryCommand("rm .env", [ask], [".env"], "allow")).toEqual({ action: "ask", rule: "rm *" });
  });
});

describe("sensitive files", () => {
  it("a path is added, removed after a second press, and the default list comes back", async () => {
    const { s, h } = mount({}, SensitivePaths);
    const paths = (): HTMLElement[] => [...h.querySelectorAll<HTMLElement>(".elpis-approval-path")];
    const before = paths().length;
    expect(before).toBeGreaterThan(0);
    await fill(h.querySelector("input")!, "*.kdbx");
    await submit(h.querySelector("form")!);
    expect(s.value.approval_sensitive_paths).toContain("*.kdbx");
    const row = paths().find((r) => text(r).includes("*.kdbx"))!;
    row.querySelector("button")!.click();
    vi.advanceTimersByTime(1000);
    row.querySelector("button")!.click();
    await nextTick();
    expect(paths()).toHaveLength(before);
    s.value.approval_sensitive_paths = [".env"];
    await nextTick();
    [...h.querySelectorAll("button")].find((b) => text(b) === "Liste par défaut")!.click();
    await nextTick();
    expect(paths()).toHaveLength(before);
  });
});
