// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/agents-config.test.ts — console › Sandbox › Sous-agents : lecture seule (défaut, imposition) et réflexion par type, budget de réflexion et plafonds par tour lus, modifiés, enregistrés par `/api/admin/agents`, page du registre, champs indexés pour la palette, rendu des interrupteurs. */
import {
  BORNES_BUDGET_REFLEXION_AGENTS,
  BORNES_JETONS_ENFANTS_AGENTS,
  BORNES_DELAI_FOND_AGENTS,
  BORNES_TACHES_PAR_TOUR_AGENTS,
  DEFAUTS_REGLAGES_AGENTS,
  TYPES_AGENTS_REGLABLES,
} from "@elpis/contracts";
import type { ReglagesAgents } from "@elpis/contracts";
import * as Vue from "vue";
import { createApp, h, nextTick, reactive, ref } from "vue";
import type { App } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import SubagentsPage from "../../src/components/admin/SubagentsPage.vue";
import { SessionManager } from "../../src/features/auth/session";
import { ADMIN_FIELDS } from "virtual:admin-fields";
import { fieldControl, fieldLabel } from "../../src/features/admin/field-index";
import { setupAdmin } from "../../src/features/admin/console";
import { ADMIN_KEY } from "../../src/features/admin/domain";
import { NAV_ADMIN } from "../../src/features/admin/registry";
import type { CtxAdmin, RefsAdmin } from "../../src/features/admin/types";
import { HttpClient } from "../../src/platform/http/client";
import { json } from "../aides";

const copie = (r: ReglagesAgents): ReglagesAgents => JSON.parse(JSON.stringify(r)) as ReglagesAgents;

function mount(refusPost?: string) {
  const corps: unknown[] = [];
  const toasts: string[] = [];
  let stored = copie(DEFAUTS_REGLAGES_AGENTS);
  const route = (url: string, init?: RequestInit): Response => {
    if (url === "/api/admin/agents" && init?.method === "POST") {
      corps.push(JSON.parse(String(init.body)));
      if (refusPost) return json({ detail: refusPost }, 400);
      stored = (corps.at(-1) as { agents: ReglagesAgents }).agents;
      return json({ ok: true, config: stored });
    }
    if (url === "/api/admin/agents")
      return json({
        config: stored,
        types: [...TYPES_AGENTS_REGLABLES],
        bounds: {
          thinking_budget_tokens: [512, 131072],
          max_tasks_per_turn: [1, 100],
          max_child_tokens_per_turn: [10000, 50000000],
          background_timeout_s: [300, 21600],
        },
      });
    return json({});
  };
  const fetchFaux = (url: string, init?: RequestInit): Promise<Response> => Promise.resolve(route(url, init));
  const refs: RefsAdmin = {
    user: ref({ username: "root", role: "admin", is_admin: 1 }),
    isAdminView: ref(true),
  };
  const ctx: CtxAdmin = {
    showToast: (m) => toasts.push(m),
    openConfirm: () => Promise.resolve(true),
    openTypedConfirm: () => Promise.resolve(true),
    openChoice: () => Promise.resolve("save"),
    nextTick: () => Vue.nextTick(),
    loadPublicConfig: () => undefined,
    systemAlert: ref(""),
  };
  const A = setupAdmin(Vue, refs, ctx, new HttpClient(new SessionManager(), fetchFaux));
  return { A, corps, toasts };
}

let app: App | null = null;
afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

describe("console › Sandbox › Sous-agents", () => {
  it("page « Sous-agents » de l'entrée Sandbox : bloc `agents`, chargeur, chemins `agents.`", () => {
    const page = NAV_ADMIN.pages["sandbox-agents"];
    expect(page).toMatchObject({ label: "Sous-agents", entry: "sandbox", role: "admin", stores: ["agents"] });
    expect(page?.loaders).toEqual([["loadAgentsConfig"]]);
    expect(NAV_ADMIN.pageForPath("agents.read_only.forced.explore")).toBe("sandbox-agents");
  });

  it("lecture : défauts du contrat avant réponse, puis réglages servis par le core", async () => {
    const { A } = mount();
    expect(A.agentsConfig.value).toEqual(DEFAUTS_REGLAGES_AGENTS);
    await A.loadAgentsConfig();
    expect(A.agentsConfig.value.read_only.defaults.explore).toBe(true);
    expect(A.agentsBoundsTasks.value).toEqual([1, 100]);
    expect(A.agentsBoundsThinking.value).toEqual([512, 131072]);
  });

  it("imposer explore : une modification sur la page, section entière envoyée au POST", async () => {
    const { A, corps } = mount();
    A.adminTab.value = "sandbox-agents";
    await A.loadAgentsConfig();
    A.agentsConfig.value.read_only.forced.explore = true;
    A.agentsConfig.value.max_tasks_per_turn = 5;
    await nextTick();
    expect(A.adminPageChanges.value.map((c) => [c.store, c.path])).toEqual([
      ["agents", "read_only.forced.explore"],
      ["agents", "max_tasks_per_turn"],
    ]);
    expect(await A.saveAdminPage()).toBe(true);
    const sent = corps[0] as { agents: ReglagesAgents };
    expect(sent.agents.read_only.forced).toEqual({
      ...DEFAUTS_REGLAGES_AGENTS.read_only.forced,
      explore: true,
    });
    expect(sent.agents.max_tasks_per_turn).toBe(5);
    expect(A.adminDirtyCount.value).toBe(0);
  });

  it("retour arrière d'un champ et refus du core (400) : message affiché, page toujours modifiée", async () => {
    const { A, toasts } = mount("agents.max_tasks_per_turn doit être entre 1 et 100");
    A.adminTab.value = "sandbox-agents";
    await A.loadAgentsConfig();
    A.agentsConfig.value.read_only.defaults.pr = true;
    await nextTick();
    const [change] = A.adminPageChanges.value;
    if (change) A.revertAdminChange(change);
    expect(A.agentsConfig.value.read_only.defaults.pr).toBe(false);
    A.agentsConfig.value.max_tasks_per_turn = 101;
    expect(await A.saveAdminPage()).toBe(false);
    expect(toasts.some((t) => t.includes("entre 1 et 100"))).toBe(true);
    expect(A.adminDirtyCount.value).toBe(1);
  });

  it("palette : trois champs par type (défaut, imposition, réflexion), budget de réflexion et session web, sur la page Sous-agents", () => {
    const paths = ADMIN_FIELDS.filter((c) => c.store === "agents")
      .map((c) => c.path)
      .sort();
    const expected = TYPES_AGENTS_REGLABLES.flatMap((t) => [
      `read_only.defaults.${t}`,
      `read_only.forced.${t}`,
      `thinking.defaults.${t}`,
    ]).concat(
      "thinking_budget_tokens",
      "max_tasks_per_turn",
      "max_child_tokens_per_turn",
      "background_timeout_s",
      "user_browser_session_allowed",
    );
    expect(paths).toEqual(expected.sort());
    expect(ADMIN_FIELDS.filter((c) => c.store === "agents").every((c) => c.page === "sandbox-agents")).toBe(
      true,
    );
    const enforce = ADMIN_FIELDS.find((c) => c.path === "read_only.forced.explore");
    expect(enforce && fieldLabel(enforce)).toBe("explore");
    expect(enforce && fieldControl(enforce)).toBe("Imposer");
  });

  it("rendu : interrupteurs liés aux réglages, bornes du serveur, rappel hors bornes", async () => {
    const domaine = reactive({
      adminTab: "sandbox-agents",
      agentsConfig: copie(DEFAUTS_REGLAGES_AGENTS),
      agentsBoundsThinking: [...BORNES_BUDGET_REFLEXION_AGENTS],
      agentsBoundsTasks: [...BORNES_TACHES_PAR_TOUR_AGENTS],
      agentsBoundsTokens: [...BORNES_JETONS_ENFANTS_AGENTS],
      agentsBoundsBackgroundDelay: [...BORNES_DELAI_FOND_AGENTS],
    });
    const host = document.createElement("div");
    document.body.appendChild(host);
    app = createApp({ render: () => h(SubagentsPage) });
    app.provide(ADMIN_KEY, domaine as never);
    app.mount(host);
    await nextTick();
    const field = (id: string) => host.querySelector<HTMLInputElement>("#" + id);
    expect(field("ag-ro-defaut-explore")?.checked).toBe(true);
    expect(field("ag-ro-impose-explore")?.checked).toBe(false);
    expect(host.querySelectorAll("[data-agent-type]").length).toBe(2 * TYPES_AGENTS_REGLABLES.length);
    expect(host.querySelector<HTMLSelectElement>("#ag-reflexion-verify")?.value).toBe("on");
    expect(host.querySelector<HTMLSelectElement>("#ag-reflexion-custom")?.value).toBe("inherit");
    expect(field("ag-reflexion-budget")?.min).toBe("512");
    field("ag-ro-impose-explore")?.click();
    expect(domaine.agentsConfig.read_only.forced.explore).toBe(true);
    expect(field("ag-parallele")).toBeNull();
    expect(field("ag-fond-max")).toBeNull();
    expect(host.querySelector('[role="alert"]')).toBeNull();
    domaine.agentsConfig.thinking_budget_tokens = 100;
    await nextTick();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("de 512 à 131072");
  });

  it("noms accessibles : chaque interrupteur et liste porte le type d'agent qu'il règle", async () => {
    const domaine = reactive({
      adminTab: "sandbox-agents",
      agentsConfig: copie(DEFAUTS_REGLAGES_AGENTS),
      agentsBoundsThinking: [...BORNES_BUDGET_REFLEXION_AGENTS],
      agentsBoundsTasks: [...BORNES_TACHES_PAR_TOUR_AGENTS],
      agentsBoundsTokens: [...BORNES_JETONS_ENFANTS_AGENTS],
      agentsBoundsBackgroundDelay: [...BORNES_DELAI_FOND_AGENTS],
    });
    const host = document.createElement("div");
    document.body.appendChild(host);
    app = createApp({ render: () => h(SubagentsPage) });
    app.provide(ADMIN_KEY, domaine as never);
    app.mount(host);
    await nextTick();
    const names = [...host.querySelectorAll("[data-agent-type] [aria-label]")].map((e) =>
      e.getAttribute("aria-label"),
    );
    expect(names.length).toBe(3 * TYPES_AGENTS_REGLABLES.length);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toContain("Imposer : explore");
    expect(names).toContain("Réflexion : Agents personnalisés");
  });
});
