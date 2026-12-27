// SPDX-License-Identifier: MIT
/** apps/frontend/test/agents/agents-page.test.ts — rendered Agents page: grid (groups, cards, strip, switches, creation assistant), opening of an agent, tabs, enforced rights, header actions, way back. */
import { DEFAUTS_REGLAGES_AGENTS } from "@elpis/contracts";
import { createApp, h, nextTick, proxyRefs, ref } from "vue";
import type { App } from "vue";
import * as Vue from "vue";
import { afterEach, describe, expect, it } from "vitest";

import AgentsPage from "../../src/components/agents/AgentsPage.vue";
import { SessionManager } from "../../src/features/auth/session";
import { SETTINGS_DOMAIN_KEY } from "../../src/features/settings/domain";
import type { SettingsDomain } from "../../src/features/settings/domain";
import { setupSettings } from "../../src/features/settings/settings";
import type {
  PersonalAgent,
  SettingsContext,
  SettingsRefs,
  AppSettings,
} from "../../src/features/settings/types";
import { HttpClient } from "../../src/platform/http/client";
import { json } from "../aides";

const CATS: Record<string, string[]> = {
  explore: ["fs", "git"],
  implement: ["fs", "shell", "git"],
  verify: ["shell", "fs", "git"],
  web: ["browser", "fs"],
  pr: ["git", "fs"],
};

let app: App | null = null;
afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

async function mountPage(
  agents: PersonalAgent[] = [],
  forced: Record<string, boolean> = {},
  enabled = true,
  agentsFeature = true,
  opts: { templatesFail?: boolean; confirm?: boolean } = {},
) {
  const toasts: string[] = [];
  const confirmations: string[] = [];
  const puts: Record<string, unknown>[] = [];
  const openedPages: number[] = [];
  const assistants: string[] = [];
  const policy = JSON.parse(
    JSON.stringify(DEFAUTS_REGLAGES_AGENTS.read_only),
  ) as typeof DEFAUTS_REGLAGES_AGENTS.read_only;
  Object.assign(policy.forced, forced);
  const route = (url: string, init?: RequestInit): Response => {
    if (url === "/api/settings/agent-templates" && opts.templatesFail) return json({}, 500);
    if (url === "/api/settings/agent-templates")
      return json({
        templates: Object.keys(CATS).map((name) => ({
          name,
          summary: "summary " + name,
          prompt: "persona " + name,
          tool_categories: CATS[name],
          max_iters: 20,
          read_only_default: policy.defaults[name as keyof typeof policy.defaults],
          read_only_forced: policy.forced[name as keyof typeof policy.forced],
        })),
        read_only_policy: policy,
        thinking_policy: DEFAUTS_REGLAGES_AGENTS.thinking,
      });
    if (url === "/api/settings" && init?.method === "PUT") {
      puts.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      return json({ ok: true });
    }
    return json({});
  };
  const fakeFetch = (url: string, init?: RequestInit): Promise<Response> => Promise.resolve(route(url, init));
  const settings = ref<AppSettings>({ custom_agents: agents, agents_enabled: enabled });
  const refs: SettingsRefs = {
    user: ref({ username: "alice" }),
    settings,
    config: ref({ active_mcp_ids: [] }),
    inputMessage: ref(""),
    inputRef: ref(null),
  };
  const http = new HttpClient(new SessionManager(), fakeFetch);
  const ctx: SettingsContext = {
    showToast: (message) => void toasts.push(message),
    http,
    openConfirm: (title) => {
      confirmations.push(title);
      return Promise.resolve(opts.confirm ?? true);
    },
    openPrompt: () => Promise.resolve(null),
    openAgentsPage: () => void openedPages.push(1),
  };
  const R = setupSettings(Vue, refs, ctx, http);
  await R.loadAgentTemplates(true);
  const currentView = ref("agents");
  const domain = proxyRefs({
    ...R,
    settings,
    currentView,
    closeAgentsPage: () => {
      currentView.value = "chat";
    },
    openAgentsPage: () => undefined,
    openAssistant: (id: string) => void assistants.push(id),
    features: { agents: agentsFeature },
    mcpUserCategories: [
      { name: "fs", label: "Fichiers", icon: "ph-folder", color: "", default_on: true },
      { name: "shell", label: "Terminal", icon: "ph-terminal", color: "", default_on: true },
      { name: "git", label: "Git", icon: "ph-git-branch", color: "", default_on: true },
    ],
    agentMcpChoices: [{ id: "wiki", name: "wiki" }],
    appLogo: "",
  }) as unknown as SettingsDomain;
  const host = document.createElement("div");
  document.body.appendChild(host);
  app = createApp({ render: () => h(AgentsPage) });
  app.provide(SETTINGS_DOMAIN_KEY, domain);
  app.mount(host);
  await nextTick();
  const q = <T extends Element = HTMLElement>(s: string): T => host.querySelector(s) as T;
  const card = (n: string): HTMLElement => q(`[data-agent-card="${n}"]`);
  const click = async (el: Element | null): Promise<void> => {
    (el as HTMLElement).click();
    await nextTick();
  };
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
    await nextTick();
  };
  const openAgent = async (n: string): Promise<void> => click(q(`[data-agent-open="${n}"]`));
  return {
    toasts,
    confirmations,
    host,
    R,
    puts,
    openedPages,
    assistants,
    q,
    card,
    click,
    settle,
    openAgent,
    currentView,
  };
}

describe("Agents page: grid", () => {
  it("header: way back, title, subtitle, global switch spelled out; creation by the dashed card only", async () => {
    const { host, q } = await mountPage();
    expect(host.querySelector("h2")?.textContent).toBe("Agents");
    expect(host.textContent).toContain("Sous-missions confiées par l'assistant");
    expect(q("[data-agents-global-etat]").textContent).toBe("Activés");
    expect(q("[data-agents-global]").getAttribute("role")).toBe("switch");
    expect(q("[data-agent-new-entete]")).toBeNull();
    expect(q("[data-agent-new]").textContent).toContain("Nouvel agent");
    expect(q("[data-agents-retour]").getAttribute("aria-label")).toBe("Retour au chat");
  });

  it("assistant: header button, card while there is no personal agent; both open the agent assistant", async () => {
    const empty = await mountPage();
    expect(empty.q("[data-agents-assistant]").textContent).toContain("Assistant");
    expect(empty.q("[data-agents-assistant-vide]").textContent).toContain("Créer avec l'assistant");
    await empty.click(empty.q("[data-agents-assistant]"));
    await empty.click(empty.q("[data-agents-assistant-vide]"));
    expect(empty.assistants).toEqual(["agent", "agent"]);
    app?.unmount();
    document.body.innerHTML = "";
    const filled = await mountPage([
      { name: "docs", description: "d", prompt: "p", tool_categories: ["fs"] },
    ]);
    expect(filled.q("[data-agents-assistant]")).not.toBeNull();
    expect(filled.q("[data-agents-assistant-vide]")).toBeNull();
  });

  it("global switch: the written state changes and goes out as a single-key PUT", async () => {
    const { q, click, puts, settle } = await mountPage();
    await click(q("[data-agents-global]"));
    await settle();
    expect(q("[data-agents-global-etat]").textContent).toBe("Désactivés");
    expect(puts.at(-1)).toEqual({ agents_enabled: false });
  });

  it("groups: built-in, then personal with n of MAX; dashed card for a new agent", async () => {
    const { host, q } = await mountPage([
      { name: "docs", description: "d", prompt: "p", tool_categories: ["fs"] },
    ]);
    const titles = [...host.querySelectorAll("h3")].map((h) => h.textContent?.trim());
    expect(titles).toEqual(["Livrés", "Personnels · 1 sur 30"]);
    expect(host.querySelectorAll('[data-agent-groupe="livres"] [data-agent-card]').length).toBe(5);
    expect(host.querySelectorAll('[data-agent-groupe="perso"] [data-agent-card]').length).toBe(1);
    expect(q("[data-agent-new]").className).toContain("border-dashed");
  });

  it("card: name, kind, written state, description, strip of five boxes, budget and thinking", async () => {
    const { card } = await mountPage([{ name: "implement", thinking: "on" }]);
    const c = card("implement");
    expect(c.querySelector("[data-agent-open]")?.textContent?.trim()).toBe("implement");
    expect(c.querySelector("[data-agent-genre]")?.textContent).toBe("Livré · personnalisé");
    expect(c.querySelector("[data-agent-etat]")?.textContent).toBe("Actif");
    expect(c.querySelector("[data-agent-desc]")?.textContent).toContain("summary implement");
    const keys = [...c.querySelectorAll("[data-capacite]")].map(
      (e) => (e as HTMLElement).dataset["capacite"],
    );
    expect(keys).toEqual(["lire", "modifier", "terminal", "git", "web"]);
    expect(c.querySelector("[data-agent-meta]")?.textContent).toBe("20 appels · réflexion");
  });

  it("strip: granted, dashed when missing, padlock on edit when read-only, text for screen readers", async () => {
    const { card } = await mountPage();
    const explore = card("explore");
    const state = (c: string): string | undefined =>
      (explore.querySelector(`[data-capacite="${c}"]`) as HTMLElement).dataset["etat"];
    expect([state("lire"), state("modifier"), state("terminal"), state("git"), state("web")]).toEqual([
      "oui",
      "verrou",
      "non",
      "oui",
      "non",
    ]);
    expect(explore.querySelector('[data-capacite="modifier"] i')?.className).toContain("ph-lock-simple");
    expect(explore.querySelector('[data-capacite="web"]')?.className).toContain("border-dashed");
    expect(explore.querySelector('[data-capacite="lire"]')?.className).toContain("bg-blue-50");
    expect(explore.querySelector('[data-capacite="lire"]')?.getAttribute("title")).toBe("Lire : oui");
    expect(explore.querySelector("[data-agent-capacites] .sr-only")?.textContent).toBe(
      "Peut : Lire, Git ; lecture seule",
    );
  });

  it("switch of a card: written state, role=switch, PUT of the override, the card does not open", async () => {
    const { card, click, puts, settle, q } = await mountPage();
    const sw = card("pr").querySelector("[data-agent-enabled]") as HTMLInputElement;
    expect(sw.getAttribute("role")).toBe("switch");
    expect(sw.getAttribute("aria-checked")).toBe("true");
    await click(sw);
    await settle();
    expect(puts.at(-1)).toEqual({ custom_agents: [{ name: "pr", enabled: false }] });
    expect(card("pr").querySelector("[data-agent-etat]")?.textContent).toBe("Inactif");
    expect(q("[data-agent-fiche]")).toBeNull();
  });

  it("warnings: no active agent", async () => {
    const all = Object.keys(CATS).map((name) => ({ name, enabled: false }));
    const { q } = await mountPage(all);
    expect(q("[data-agents-none-active]").textContent).toContain("Aucun agent actif");
  });

  it("global switch: disabled and marked as turned off by the administrator when features.agents is off", async () => {
    const { q } = await mountPage([], {}, true, false);
    expect(q<HTMLInputElement>("[data-agents-global]").disabled).toBe(true);
    expect(q<HTMLInputElement>("[data-agents-global]").checked).toBe(false);
    expect(q("[data-agents-global]").getAttribute("aria-checked")).toBe("false");
    expect(q("[data-agents-global-etat]").textContent).toBe("Désactivés par l'administrateur");
  });

  it("failure to load the built-in templates: a toast says so, the cards keep the fallback", async () => {
    const { toasts, card } = await mountPage([], {}, true, true, { templatesFail: true });
    expect(toasts.some((t) => t.includes("Modèles d'agents indisponibles"))).toBe(true);
    expect(card("explore")).not.toBeNull();
  });

  it("way back: returns to the chat", async () => {
    const { q, click, currentView } = await mountPage();
    await click(q("[data-agents-retour]"));
    expect(currentView.value).toBe("chat");
  });
});

describe("Agents page: agent sheet", () => {
  it("opening a card: path, name, actions of an unchanged built-in agent, General tab", async () => {
    const { q, openAgent } = await mountPage();
    await openAgent("explore");
    expect(q("[data-agents-chemin]").textContent?.trim()).toBe("Agents › Livrés");
    expect(q("h2").textContent?.trim()).toBe("explore");
    expect(q("[data-agent-dup]")).not.toBeNull();
    expect(q("[data-agent-reset]")).toBeNull();
    expect(q("[data-agent-delete]")).toBeNull();
    expect(q("[data-agent-save]").textContent?.trim()).toBe("Enregistrer");
    expect(q("[data-agents-retour]").getAttribute("aria-label")).toBe("Retour aux agents");
    expect(q("[data-agent-panneau]").dataset["agentPanneau"]).toBe("general");
    expect(q<HTMLInputElement>("[data-agent-nom]").readOnly).toBe(true);
    expect(q("[data-agent-etat-bandeau]").textContent).toBe("Actif");
  });

  it("changed built-in agent: Reset; personal agent: Delete, no Reset", async () => {
    const { q, openAgent, click } = await mountPage([
      { name: "implement", description: "other" },
      { name: "docs", description: "d", prompt: "p", tool_categories: ["fs"] },
    ]);
    await openAgent("implement");
    expect(q("[data-agent-reset]")).not.toBeNull();
    await click(q("[data-agents-retour]"));
    await openAgent("docs");
    expect(q("[data-agents-chemin]").textContent?.trim()).toBe("Agents › Personnels");
    expect(q("[data-agent-delete]")).not.toBeNull();
    expect(q("[data-agent-reset]")).toBeNull();
    expect(q<HTMLInputElement>("[data-agent-nom]").readOnly).toBe(false);
  });

  it("tabs: four words with a tooltip, aria-selected, next panel, arrow keys", async () => {
    const { host, q, openAgent, click } = await mountPage();
    await openAgent("explore");
    const tabs = [...host.querySelectorAll('[role="tab"]')] as HTMLElement[];
    expect(tabs.map((o) => o.textContent?.trim())).toEqual(["Général", "Outils", "Droits", "Instructions"]);
    expect(tabs.every((o) => !!o.title)).toBe(true);
    expect(tabs[0]?.getAttribute("aria-selected")).toBe("true");
    await click(tabs[1] ?? null);
    expect(tabs[1]?.getAttribute("aria-selected")).toBe("true");
    expect(tabs[0]?.getAttribute("aria-selected")).toBe("false");
    expect(q("[data-agent-panneau]").dataset["agentPanneau"]).toBe("outils");
    q('[role="tablist"]').dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await nextTick();
    expect(q("[data-agent-fichiers]")).not.toBeNull();
    await click(tabs[3] ?? null);
    expect(q("[data-agent-prompt]")).not.toBeNull();
  });

  it("Rights: read-only and thinking are kept by Save; Default removes them", async () => {
    const { q, openAgent, click, puts, settle, card } = await mountPage();
    await openAgent("implement");
    await click(q('[data-agent-onglet="droits"]'));
    expect(q('[data-agent-refl="inherit"]').textContent).toContain("Comme la conversation");
    await click(q('[data-agent-ro="ro"]'));
    await click(q('[data-agent-refl="inherit"]'));
    expect(q('[data-agent-ro="ro"]').getAttribute("aria-pressed")).toBe("true");
    expect(q("[data-agent-ro-defaut]")).not.toBeNull();
    expect(puts).toEqual([]);
    await click(q("[data-agent-save]"));
    await settle();
    expect(puts.at(-1)).toEqual({
      custom_agents: [expect.objectContaining({ name: "implement", read_only: true, thinking: "inherit" })],
    });
    expect(q("[data-agent-fiche]")).toBeNull();
    expect(card("implement").querySelector('[data-capacite="modifier"]')?.getAttribute("data-etat")).toBe(
      "verrou",
    );
    await openAgent("implement");
    await click(q('[data-agent-onglet="droits"]'));
    await click(q("[data-agent-ro-defaut]"));
    await click(q("[data-agent-refl-defaut]"));
    expect(q('[data-agent-ro="rw"]').getAttribute("aria-pressed")).toBe("true");
    await click(q("[data-agent-save]"));
    await settle();
    expect(puts.at(-1)).toEqual({ custom_agents: [] });
  });

  it("Rights: effect of the choice written under each group, browser session for a web agent", async () => {
    const { q, openAgent, click, host } = await mountPage();
    await openAgent("web");
    await click(q('[data-agent-onglet="droits"]'));
    expect(q("[data-agent-ro-effet]").textContent).toContain("Terminal est retiré");
    expect(q("[data-agent-session-effet]").textContent).toContain("session vide");
    expect(host.querySelector("[data-agent-sans-web]")).toBeNull();
    await click(q('[data-agent-ro="rw"]'));
    expect(q("[data-agent-ro-effet]").textContent).toContain("Peut créer et modifier");
  });

  it("Rights: the browser does not apply to an agent without web tools", async () => {
    const { q, openAgent, click, host } = await mountPage();
    await openAgent("explore");
    await click(q('[data-agent-onglet="droits"]'));
    expect(host.querySelector("[data-agent-navigateur]")).toBeNull();
    expect(q("[data-agent-sans-web]").textContent).toContain("pas d'outil web");
  });

  it("Rights: read-only enforced by the administrator, buttons disabled and a mention", async () => {
    const { q, openAgent, click } = await mountPage([], { explore: true });
    await openAgent("explore");
    await click(q('[data-agent-onglet="droits"]'));
    expect(q<HTMLButtonElement>('[data-agent-ro="rw"]').disabled).toBe(true);
    expect(q('[data-agent-ro="ro"]').getAttribute("aria-pressed")).toBe("true");
    expect(q("[data-agent-ro-impose]").getAttribute("title")).toBe("Imposé par l'administrateur");
  });

  it("Tools: categories to tick and MCP servers; the strip of the banner follows", async () => {
    const { q, host, openAgent, click } = await mountPage();
    await openAgent("pr");
    expect(q('[data-capacite="terminal"][data-etat="non"]')).not.toBeNull();
    await click(q('[data-agent-onglet="outils"]'));
    const shell = q('[data-agent-cat="shell"]');
    const boxes = host.querySelectorAll("[data-agent-categories] input");
    expect(boxes.length).toBe(3);
    await click(shell.querySelector("input"));
    await click(shell.querySelector("input"));
    expect(q('[data-capacite="terminal"]').getAttribute("data-etat")).toBe("non");
    await click(q('[data-agent-cat="shell"] input'));
    expect(q('[data-agent-fiche] [data-capacite="terminal"]').getAttribute("data-etat")).toBe("oui");
    expect(q('[data-agent-mcp="wiki"]')).not.toBeNull();
  });

  it("Instructions: Template fills an empty text, Restore brings the built-in text back", async () => {
    const { q, openAgent, click } = await mountPage([{ name: "explore", prompt: "my text" }]);
    await openAgent("explore");
    await click(q('[data-agent-onglet="instructions"]'));
    expect(q<HTMLTextAreaElement>("[data-agent-prompt]").value).toBe("my text");
    expect(q("[data-agent-gabarit]")).toBeNull();
    await click(q("[data-agent-prompt-restore]"));
    expect(q<HTMLTextAreaElement>("[data-agent-prompt]").value).toBe("persona explore");
  });

  it("new agent: opens the empty sheet, Template available, Save adds it and returns to the grid", async () => {
    const { q, click, puts, settle, host } = await mountPage();
    await click(q("[data-agent-new]"));
    expect(q("h2").textContent?.trim()).toBe("Nouvel agent");
    expect(q("[data-agents-chemin]").textContent?.trim()).toBe("Agents › Personnels");
    expect(q("[data-agent-dup]")).toBeNull();
    expect(q("[data-agent-etat-bandeau]").textContent).toBe("Nouveau");
    const nameField = q<HTMLInputElement>("[data-agent-nom]");
    expect(nameField.value).toBe("");
    nameField.value = "docs-writer";
    nameField.dispatchEvent(new Event("input"));
    await click(q('[data-agent-onglet="instructions"]'));
    await click(q("[data-agent-gabarit]"));
    await click(q("[data-agent-save]"));
    await settle();
    expect(puts.at(-1)).toEqual({
      custom_agents: [
        expect.objectContaining({ name: "docs-writer", tool_categories: ["fs", "shell", "git"] }),
      ],
    });
    expect(host.querySelector('[data-agent-card="docs-writer"]')).not.toBeNull();
  });

  it("validation error shown in the sheet, whatever the tab", async () => {
    const { q, click } = await mountPage();
    await click(q("[data-agent-new]"));
    await click(q('[data-agent-onglet="outils"]'));
    await click(q("[data-agent-save]"));
    expect(q("[data-agent-erreur]").textContent).toContain("Nom invalide");
  });

  it("Duplicate opens a new personal agent already filled in; Delete asks for confirmation and returns to the grid", async () => {
    const { q, openAgent, click, settle, host, puts } = await mountPage([
      { name: "docs", description: "d", prompt: "p", tool_categories: ["fs"] },
    ]);
    await openAgent("explore");
    await click(q("[data-agent-dup]"));
    expect(q<HTMLInputElement>("[data-agent-nom]").value).toBe("explore-2");
    expect(q("[data-agents-chemin]").textContent?.trim()).toBe("Agents › Personnels");
    await click(q("[data-agents-retour]"));
    await openAgent("docs");
    await click(q("[data-agent-delete]"));
    await settle();
    expect(puts.at(-1)).toEqual({ custom_agents: [] });
    expect(q("[data-agent-fiche]")).toBeNull();
    expect(host.querySelector('[data-agent-card="docs"]')).toBeNull();
  });

  it("way back from the sheet: returns to the grid without saving", async () => {
    const { q, openAgent, click, puts } = await mountPage();
    await openAgent("web");
    await click(q("[data-agents-retour]"));
    expect(q("[data-agent-fiche]")).toBeNull();
    expect(q('[data-agent-card="web"]')).not.toBeNull();
    expect(puts).toEqual([]);
  });
});

describe("Settings: the former Agents tab", () => {
  it("openSettingsTab('agents') opens the Agents page without the settings window; the tab is no longer in the rail", async () => {
    const { R, openedPages } = await mountPage();
    await R.openSettingsTab("agents");
    expect(openedPages).toEqual([1]);
    expect(R.showSettingsModal.value).toBe(false);
    const { RAIL_GROUPS } = await import("../../src/features/settings/rail");
    expect(RAIL_GROUPS.flatMap((g) => g.entries).some((e) => e.id === "agents")).toBe(false);
  });

  it("way back from a changed sheet: confirmation; when refused, the sheet stays open", async () => {
    const { q, openAgent, click, confirmations, settle } = await mountPage([], {}, true, true, {
      confirm: false,
    });
    await openAgent("web");
    await click(q("[data-agents-retour]"));
    expect(confirmations).toEqual([]);
    await openAgent("web");
    const desc = q<HTMLTextAreaElement>("[data-agent-description]");
    desc.value = "changed";
    desc.dispatchEvent(new Event("input"));
    await settle();
    await click(q("[data-agents-retour]"));
    await settle();
    expect(confirmations).toEqual(["Abandonner les modifications ?"]);
    expect(q("[data-agent-fiche]")).not.toBeNull();
  });
});
