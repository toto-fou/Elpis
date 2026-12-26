// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/page/plus-catalog.test.ts — "+" as a catalogue: entries and "/" shortcuts, submenus of the skills, prompts and templates (prepared at the opening, skeleton rows before the first read), attached secrets under the chat, plan mode, compaction, all the commands; the context alert offers to compact first. */
import { nextTick } from "vue";
import type { InjectionKey } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import ContextAlert from "../../../src/components/chat/page/ContextAlert.vue";
import PlusCatalog from "../../../src/components/chat/page/PlusCatalog.vue";
import { createCommands } from "../../../src/features/chat/composer/slash-commands";
import type { SlashContext } from "../../../src/features/chat/composer/slash-commands";
import { COMPOSER_DOMAIN_KEY, PAGE_DOMAIN_KEY } from "../../../src/features/chat/page/domains";
import { secret } from "../../secrets/helpers";
import { appelsDe, demonter, etat, monter, noms } from "./montage";

afterEach(demonter);

const key = (k: InjectionKey<unknown>): InjectionKey<object> => k as InjectionKey<object>;

/** State of the composer the test reads or changes. */
interface Composer {
  showComposerPlus: boolean;
  secretsMenu: unknown;
  catalogueSkills: unknown;
  isStreaming: boolean;
}

const composer = (extra: Record<string, unknown> = {}): Composer => {
  const comp = etat<Composer>({
    showComposerPlus: true,
    showSharedPrompts: false,
    inboxCount: 2,
    isStreaming: false,
    currentChatId: "c1",
    planMode: false,
    pinnedSkills: [{ name: "code-review" }],
    catalogueSkills: [{ name: "code-review", description: "Review" }, { name: "sql-migration" }],
    cataloguePrompts: [
      { id: "1", title: "Summary", content: "Sum up this thread.", shared: false },
      { id: "s2", title: "Received", content: "Shared.", shared: true },
    ],
    templatesAll: [{ name: "bug", title: "Bug report", content: "{{x}}" }],
    sharedPromptsList: [],
    sharedSelected: [],
    sharedSelectMode: false,
    secretsAttaches: [],
    slashCommand: (name: string) => table.find((c) => c.name === name),
    ...extra,
  });
  const table = createCommands(comp as unknown as SlashContext, () => undefined);
  return comp;
};

const text = (el: Element | null | undefined): string => (el?.textContent ?? "").replace(/\s+/g, " ").trim();

function mount(comp = composer()) {
  const page = etat<{ inputMessage: string }>({ inputMessage: "Hello", inputRef: null });
  const host = monter(PlusCatalog, [
    [key(COMPOSER_DOMAIN_KEY), comp],
    [key(PAGE_DOMAIN_KEY), page],
  ]);
  const get = (selector: string): HTMLElement => host.querySelector(selector) as HTMLElement;
  const sub = (id: string): HTMLElement => get(`[data-sous-menu="${id}"]`);
  const open = async (id: string): Promise<HTMLElement> => {
    get(`[data-sous="${id}"]`).click();
    await nextTick();
    return sub(id);
  };
  const items = (menu: HTMLElement, role = "menuitem"): HTMLElement[] => [
    ...menu.querySelectorAll<HTMLElement>(`[role="${role}"]`),
  ];
  const settle = async (): Promise<void> => {
    await nextTick();
    await nextTick();
  };
  return { host, comp, page, get, sub, open, items, settle };
}

describe("catalogue of the +", () => {
  it("attaches, opens the shares, inserts, acts on the chat, and leads to all the commands", () => {
    const m = mount();
    const menu = m.get('[role="menu"]');
    const entries = [...menu.querySelectorAll("[role^='menuitem']")].map((e) =>
      [...e.children].map(text).filter(Boolean).join(" "),
    );
    expect(entries).toEqual([
      "Joindre un fichier",
      "Partages reçus 2",
      "Skills /skills",
      "Prompts /prompt",
      "Templates /template",
      "Secrets /secret",
      "Mode plan /plan",
      "Compacter /compact",
      "Toutes les commandes /",
    ]);
    m.get("[data-catalogue-commandes]").click();
    expect(m.comp.showComposerPlus).toBe(false);
    expect(noms()).toEqual(["slashOpen"]);
  });

  it("does not lead to the commands in an answer to the assistant's questions", async () => {
    const m = mount();
    Object.assign(m.comp, { askUserPanel: { open: true } });
    await m.settle();
    expect(m.host.querySelector("[data-catalogue-commandes]")).toBeNull();
  });

  it("lists the secrets under the chat: attached ones checked, a box attaches or detaches", async () => {
    const a = secret(1, { name: "intranet-admin" });
    const b = secret(2, { name: "proxy-basic", kind: "http-auth" });
    const m = mount(composer({ secretsMenu: [a, b], secretsAttaches: [a] }));
    const titles = [...m.host.querySelectorAll('[role="menu"] > [aria-hidden="true"]')].map(text);
    expect(titles).toEqual(["Insérer", "Conversation"]);
    const boxes = m.items(await m.open("secret"), "menuitemcheckbox");
    expect(noms()).toEqual(["openSecretsMenu"]);
    expect(boxes.map(text)).toEqual(["intranet-admin", "proxy-basic"]);
    expect(boxes.map((c) => c.getAttribute("aria-checked"))).toEqual(["true", "false"]);
    expect(boxes[1]?.title).toBe("http-auth · https://intranet.example.lan:8443 · user=admin");
    boxes[1]?.click();
    boxes[0]?.click();
    expect(appelsDe("toggleSecret").map(([s]) => (s as { id: number }).id)).toEqual([2, 1]);
  });

  it("shows skeleton rows before the first read of the secrets, then that there is none", async () => {
    const m = mount(composer({ secretsMenu: null, secretsAttaches: [] }));
    expect(text(await m.open("secret"))).toBe("Chargement…");
    m.comp.secretsMenu = [];
    await nextTick();
    expect(text(m.sub("secret"))).toBe("Aucun secret attachable");
  });

  it("pins and unpins skills from their submenu, and comes back with the left arrow", async () => {
    const m = mount();
    const skills = m.get('[data-sous="skills"]');
    skills.focus();
    skills.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await m.settle();
    expect(noms()).toContain("preloadCatalogue");
    const boxes = m.items(m.sub("skills"), "menuitemcheckbox");
    expect(boxes.map(text)).toEqual(["code-review", "sql-migration"]);
    expect(boxes.map((c) => c.getAttribute("aria-checked"))).toEqual(["true", "false"]);
    expect(document.activeElement).toBe(boxes[0]);
    boxes[1]?.click();
    boxes[0]?.click();
    expect(appelsDe("toggleSkill").map(([s]) => (s as { name: string }).name)).toEqual([
      "sql-migration",
      "code-review",
    ]);
    expect(m.comp.showComposerPlus).toBe(true);
    m.sub("skills").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    await m.settle();
    expect(m.host.querySelector('[data-sous-menu="skills"]:not([inert])')).toBeNull();
    expect(document.activeElement).toBe(skills);
  });

  it("adds a prompt to the draft without erasing it; opens a template or its form; the menu closes", async () => {
    const m = mount();
    const prompts = m.items(await m.open("prompt"));
    expect(prompts.map(text)).toEqual(["Summary"]);
    prompts[0]?.click();
    expect(m.page.inputMessage).toBe("Hello\n\nSum up this thread.");
    expect(m.comp.showComposerPlus).toBe(false);
    m.comp.showComposerPlus = true;
    await nextTick();
    m.items(await m.open("template"))[0]?.click();
    expect(appelsDe("openTemplate")[0]?.[0]).toMatchObject({ name: "bug" });
    m.comp.showComposerPlus = true;
    await nextTick();
    const last = m.items(await m.open("template")).at(-1);
    expect(text(last)).toBe("Nouveau template");
    last?.click();
    expect(appelsDe("newTemplate")).toHaveLength(1);
  });

  it("prepares the catalogue at the opening; a list never read shows skeleton rows, never that it is empty", async () => {
    const m = mount(composer({ showComposerPlus: false, catalogueSkills: null, cataloguePrompts: [] }));
    m.get("[data-catalogue-plus]").click();
    await nextTick();
    expect(appelsDe("preloadCatalogue")).toEqual([[true]]);
    const skills = await m.open("skills");
    expect(text(skills)).toBe("Chargement…");
    expect(skills.querySelectorAll("[aria-hidden='true'] .rounded")).toHaveLength(3);
    m.comp.catalogueSkills = [{ name: "code-review" }];
    await nextTick();
    expect(text(m.sub("skills"))).toBe("code-review");
    expect(text(await m.open("prompt"))).toBe("Aucun prompt");
  });

  it("checks plan mode and starts the compaction, outside a generation only", () => {
    const m = mount();
    const plan = m.get("[data-catalogue-plan]");
    expect(plan.getAttribute("aria-checked")).toBe("false");
    plan.click();
    m.get("[data-catalogue-compacter]").click();
    expect(appelsDe("setPlanMode")).toEqual([[true]]);
    expect(noms()).toContain("manualCompress");
    demonter();
    const busy = mount(composer({ isStreaming: true }));
    busy.get("[data-catalogue-plan]").click();
    busy.get("[data-catalogue-compacter]").click();
    expect(noms()).toEqual([]);
  });

  it("gives the focus back to the + when closed by Escape or a click elsewhere, not by a choice", async () => {
    const m = mount();
    m.get('[role="menuitem"]').focus();
    m.comp.showComposerPlus = false;
    await m.settle();
    expect(document.activeElement).toBe(m.get("[data-catalogue-plus]"));
    m.comp.showComposerPlus = true;
    await nextTick();
    const attach = m.get('[role="menuitem"]');
    attach.focus();
    attach.click();
    await m.settle();
    expect(noms()).toContain("triggerFileUpload");
    expect(document.activeElement).not.toBe(m.get("[data-catalogue-plus]"));
  });
});

describe("context alert", () => {
  it("offers to compact first, then a new chat; no compaction during a generation", async () => {
    const comp = composer({ conversationTooLong: true, ctxRealPct: 92 });
    const host = monter(ContextAlert, [[key(COMPOSER_DOMAIN_KEY), comp]]);
    const buttons = [...host.querySelectorAll("button")];
    expect(buttons.map(text)).toEqual(["Compacter", "Nouveau chat"]);
    expect(text(host)).toContain("92 %");
    buttons[0]?.click();
    expect(noms()).toEqual(["manualCompress"]);
    comp.isStreaming = true;
    await nextTick();
    expect((host.querySelector("[data-alerte-compacter]") as HTMLButtonElement).disabled).toBe(true);
  });
});
