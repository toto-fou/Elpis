// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/secrets-sections.test.ts — Paramètres › Secrets : sections « Secrets web », « Comptes Git » et « Jetons MCP », anciens onglets « connexions » et « connectors » qui mènent à leur section, recherche fusionnée. */
import * as Vue from "vue";
import { createApp, h, nextTick, reactive } from "vue";
import type { App } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import SettingsModal from "../../src/components/settings/SettingsModal.vue";
import SettingsSubmenu from "../../src/components/settings/SettingsSubmenu.vue";
import { SETTINGS_DOMAIN_KEY } from "../../src/features/settings/domain";
import { createModal } from "../../src/features/settings/modal";
import { clientSurFetch } from "../aides";
import { RAIL_GROUPS, railEntry, filterRail } from "../../src/features/settings/rail";
import { t } from "../../src/platform/i18n";
import { currentSection, foundSection } from "../../src/features/settings/sections";
import type { SectionsContext } from "../../src/features/settings/sections";

vi.mock("../../src/components/skills/SkillsTab.vue", async () => {
  const { defineComponent, h: rendu } = await import("vue");
  return { default: defineComponent({ render: () => rendu("div") }) };
});
vi.mock("../../src/components/settings/tabs/SecretsTab.vue", async () => {
  const { defineComponent, h: rendu } = await import("vue");
  return { default: defineComponent({ render: () => rendu("div", { "data-page": "web" }) }) };
});
vi.mock("../../src/components/settings/tabs/ConnectorsTab.vue", async () => {
  const { defineComponent, h: rendu } = await import("vue");
  return { default: defineComponent({ render: () => rendu("div", { "data-page": "git" }) }) };
});
vi.mock("../../src/components/settings/tabs/ConnectionsTab.vue", async () => {
  const { defineComponent, h: rendu } = await import("vue");
  return { default: defineComponent({ render: () => rendu("div", { "data-page": "jetons" }) }) };
});

let app: App | null = null;
afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

const contexte = (sections: Record<string, string> = {}): SectionsContext => ({
  settingsSections: sections,
  settings: {},
  features: {},
  mascotsOffered: false,
});
const ids = (q: string): string[] => filterRail(q).flatMap((g) => g.entries.map((e) => e.id));

describe("Secrets : trois sections", () => {
  it("« Secrets web », « Comptes Git » puis « Jetons MCP », chacune avec son aide ; plus d'entrée « connexions » ni « connectors »", () => {
    const l = railEntry("secrets")?.sections ?? [];
    expect(l.map((s) => [s.id, t(s.label)])).toEqual([
      ["web", "Secrets web"],
      ["git", "Comptes Git"],
      ["jetons", "Jetons MCP"],
    ]);
    expect(t(l[0]!.help)).toContain("il n'en voit jamais la valeur");
    expect(t(l[1]!.help)).toContain("GitHub, GitLab, Bitbucket, Gitea");
    expect(t(l[2]!.help)).toContain("(MCP, OpenAPI)");
    expect(currentSection(contexte(), "secrets")?.id).toBe("web");
    expect(currentSection(contexte({ secrets: "jetons" }), "secrets")?.id).toBe("jetons");
    expect(RAIL_GROUPS.flatMap((g) => g.entries).some((e) => e.id === "connexions")).toBe(false);
    expect(RAIL_GROUPS.flatMap((g) => g.entries).some((e) => e.id === "connectors")).toBe(false);
    expect(currentSection(contexte({ secrets: "git" }), "secrets")?.id).toBe("git");
  });

  it("la recherche des anciennes entrées mène à Secrets, et à la bonne section", () => {
    for (const q of [
      "Jetons d'accès",
      "Connexions",
      "Connecteurs",
      "Comptes Git",
      "token",
      "mcp",
      "openapi",
      "coffre",
    ])
      expect(ids(q), q).toContain("secrets");
    expect(foundSection("secrets", "openapi")).toBe("jetons");
    expect(foundSection("secrets", "opencode")).toBe("jetons");
    expect(foundSection("secrets", "vllm")).toBeNull();
    expect(foundSection("secrets", "appairage")).toBeNull();
    expect(foundSection("secrets", "github")).toBe("git");
    expect(foundSection("secrets", "Comptes Git")).toBe("git");
    expect(foundSection("secrets", "Jetons d'accès")).toBeNull();
    expect(foundSection("secrets", "coffre")).toBe("web");
  });
});

function monterModale(settingsTab: string, sections: Record<string, string> = {}) {
  const rg = reactive({
    showSettingsModal: true,
    settingsTab,
    settingsSections: sections,
    settingsDirty: false,
    memoryDirty: false,
    settings: {},
    user: { username: "alice", is_admin: false },
    features: {},
    avatarToCrop: null,
    mascotsOffered: false,
    loadTab: vi.fn(async () => undefined),
  });
  const hote = document.createElement("div");
  document.body.appendChild(hote);
  app = createApp({ render: () => h(SettingsModal) });
  app.config.warnHandler = () => {};
  app.provide(SETTINGS_DOMAIN_KEY, rg as never);
  app.mount(hote);
  return { rg, hote };
}
const pages = (): string[] =>
  [...document.querySelectorAll<HTMLElement>("[data-page]")].map((e) => e.dataset["page"]!);

describe("Secrets dans la modale", () => {
  it("affiche la page de la section choisie, le sous-menu bascule de l'une à l'autre", async () => {
    const { rg } = monterModale("secrets");
    await nextTick();
    expect(pages()).toEqual(["web"]);
    document.querySelector<HTMLButtonElement>('[data-sous-menu] [data-section="jetons"]')!.click();
    await nextTick();
    expect(rg.settingsSections["secrets"]).toBe("jetons");
    expect(pages()).toEqual(["jetons"]);
    document.querySelector<HTMLButtonElement>('[data-sous-menu] [data-section="git"]')!.click();
    await nextTick();
    expect(pages()).toEqual(["git"]);
    document.querySelector<HTMLButtonElement>('[data-sous-menu] [data-section="web"]')!.click();
    await nextTick();
    expect(pages()).toEqual(["web"]);
  });

  it("un settingsTab « connectors » posé tel quel atterrit sur Secrets › Comptes Git", async () => {
    const { rg } = monterModale("connectors");
    await nextTick();
    await nextTick();
    expect(rg.settingsTab).toBe("secrets");
    expect(rg.settingsSections["secrets"]).toBe("git");
    expect(pages()).toEqual(["git"]);
    expect(rg.loadTab).toHaveBeenCalledWith("secrets");
  });

  it("un settingsTab « connexions » posé tel quel atterrit sur Secrets › Jetons MCP", async () => {
    const { rg } = monterModale("connexions");
    await nextTick();
    await nextTick();
    expect(rg.settingsTab).toBe("secrets");
    expect(rg.settingsSections["secrets"]).toBe("jetons");
    expect(pages()).toEqual(["jetons"]);
  });
});

describe("openSettingsTab", () => {
  async function ouvrir(tab: string) {
    const refs = { user: Vue.ref(null), settings: Vue.ref({}) };
    const dep = {
      loadAppSkins: vi.fn(async () => true),
      loadSharedMcpServers: vi.fn(async () => {}),
      resetPins: vi.fn(),
      loadSavedPrompts: vi.fn(async () => {}),
      loadPromptTemplates: vi.fn(async () => {}),
      loadArchives: vi.fn(async () => {}),
      loadLlmConnectors: vi.fn(async () => {}),
      loadUsageData: vi.fn(async () => {}),
      loadUserMemory: vi.fn(async () => {}),
      loadSandboxTab: vi.fn(async () => {}),
      loadGitConnectors: vi.fn(async () => {}),
      loadConnections: vi.fn(async () => {}),
      loadSecrets: vi.fn(async () => {}),
      cnxReset: vi.fn(),
      cancelMemoryEdit: vi.fn(),
      startNewTemplate: vi.fn(),
      stopSandboxPolling: vi.fn(),
      resets: [],
      dirtyStates: [],
    };
    const ctx = { showToast: vi.fn(), http: clientSurFetch(async () => null), openConfirm: vi.fn() };
    const persistance = {
      snapshot: Vue.ref(""),
      flushPending: vi.fn(async () => {}),
      passwordSaving: Vue.ref(false),
    };
    const m = createModal(
      Vue as never,
      refs as never,
      ctx as never,
      persistance as never,
      Vue.ref(false),
      dep as never,
    );
    await m.openSettingsTab(tab);
    return { m, dep };
  }

  it("« connexions » (ancien lien) ouvre Secrets › Jetons MCP et charge les deux listes", async () => {
    const { m, dep } = await ouvrir("connexions");
    expect(m.settingsTab.value).toBe("secrets");
    expect(m.settingsSections.value["secrets"]).toBe("jetons");
    expect(dep.loadConnections).toHaveBeenCalled();
    expect(dep.loadSecrets).toHaveBeenCalled();
  });

  it("« connectors » (ancien lien) et « secrets:git » ouvrent Secrets › Comptes Git et chargent les comptes", async () => {
    for (const tab of ["connectors", "secrets:git"]) {
      const { m, dep } = await ouvrir(tab);
      expect(m.settingsTab.value, tab).toBe("secrets");
      expect(m.settingsSections.value["secrets"], tab).toBe("git");
      expect(dep.loadGitConnectors, tab).toHaveBeenCalled();
    }
  });

  it("chargerOnglet d'un ancien identifiant charge les listes de son onglet", async () => {
    const { m, dep } = await ouvrir("profile");
    expect(dep.loadGitConnectors).not.toHaveBeenCalled();
    await m.loadTab("connectors");
    expect(dep.loadGitConnectors).toHaveBeenCalledTimes(1);
    expect(dep.loadSecrets).toHaveBeenCalledTimes(1);
  });

  it("« secrets:jetons » et « secrets:web » ciblent la section ; « secrets:remote » et « secrets:opencode » n'en ciblent plus", async () => {
    expect((await ouvrir("secrets:jetons")).m.settingsSections.value["secrets"]).toBe("jetons");
    expect((await ouvrir("secrets:opencode")).m.settingsSections.value["secrets"]).toBeUndefined();
    expect((await ouvrir("secrets:remote")).m.settingsSections.value["secrets"]).toBeUndefined();
    expect((await ouvrir("secrets:web")).m.settingsSections.value["secrets"]).toBe("web");
  });
});

describe("sous-menu", () => {
  it("Secrets a un bandeau à trois éléments", async () => {
    const rg = reactive({
      settingsTab: "secrets",
      settingsSections: {},
      settings: {},
      features: {},
      mascotsOffered: false,
    });
    const hote = document.createElement("div");
    document.body.appendChild(hote);
    app = createApp({ render: () => h(SettingsSubmenu) });
    app.provide(SETTINGS_DOMAIN_KEY, rg as never);
    app.mount(hote);
    expect(hote.querySelectorAll("[data-sous-menu] nav button")).toHaveLength(3);
  });
});
