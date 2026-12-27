// SPDX-License-Identifier: MIT
/** apps/frontend/test/i18n/pseudo-console-config.test.ts — console configuration pages in the en-XA pseudo-language: every visible text, title and label comes from a catalogue. */
import {
  BORNES_BUDGET_REFLEXION_AGENTS,
  BORNES_DELAI_FOND_AGENTS,
  BORNES_JETONS_ENFANTS_AGENTS,
  BORNES_TACHES_PAR_TOUR_AGENTS,
  DEFAUTS_REGLAGES_AGENTS,
} from "@elpis/contracts";
import type { RapportMoteur } from "@elpis/contracts";
import * as Vue from "vue";
import { createApp, h, nextTick, proxyRefs, reactive, ref } from "vue";
import type { App, Component } from "vue";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import AppearancePage from "../../src/components/admin/AppearancePage.vue";
import EngineCapabilities from "../../src/components/admin/EngineCapabilities.vue";
import GeneralPage from "../../src/components/admin/GeneralPage.vue";
import ModelsPage from "../../src/components/admin/ModelsPage.vue";
import PromptsPage from "../../src/components/admin/PromptsPage.vue";
import SecurityPage from "../../src/components/admin/SecurityPage.vue";
import SubagentsPage from "../../src/components/admin/SubagentsPage.vue";
import { setupAdmin } from "../../src/features/admin/console";
import { ADMIN_KEY } from "../../src/features/admin/domain";
import { setupAdminSkins } from "../../src/features/admin/skins";
import type { AdminDomain } from "../../src/features/admin/domain";
import type { CtxAdmin, RefsAdmin } from "../../src/features/admin/types";
import { SessionManager } from "../../src/features/auth/session";
import { HttpClient } from "../../src/platform/http/client";
import { changeLanguage, installI18n, t } from "../../src/platform/i18n";
import { json } from "../aides";
import { stubCanvas } from "./fake-root";
import { LANGUAGE_NAMES, unmarked } from "./pseudo";

let app: App | null = null;
beforeEach(async () => {
  stubCanvas();
  await changeLanguage("en-XA");
});
afterEach(async () => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  await changeLanguage("fr");
});

async function monter(
  page: Component,
  domaine: object,
  props: Record<string, unknown> = {},
): Promise<HTMLElement> {
  const hote = document.createElement("div");
  document.body.appendChild(hote);
  app = createApp({ render: () => h(page, props) });
  installI18n(app);
  app.provide(ADMIN_KEY, domaine as AdminDomain);
  app.mount(hote);
  await nextTick();
  await nextTick();
  return hote;
}

function domaineReel(): ReturnType<typeof setupAdmin> {
  const refs: RefsAdmin = {
    user: ref({ id: 1, username: "root", role: "admin", is_admin: 1 }),
    isAdminView: ref(true),
  };
  const ctx: CtxAdmin = {
    showToast: () => undefined,
    openConfirm: () => Promise.resolve(false),
    openChoice: () => Promise.resolve("save"),
    nextTick: () => Vue.nextTick(),
    loadPublicConfig: () => undefined,
    systemAlert: ref(""),
  };
  return setupAdmin(
    Vue,
    refs,
    ctx,
    new HttpClient(new SessionManager(), () => Promise.resolve(json({ ok: true }))),
  );
}

describe("pseudo-language, console configuration", () => {
  it("Sub-agents page", async () => {
    const domaine = reactive({
      adminTab: "sandbox-agents",
      agentsConfig: JSON.parse(JSON.stringify(DEFAUTS_REGLAGES_AGENTS)) as unknown,
      agentsBoundsThinking: [...BORNES_BUDGET_REFLEXION_AGENTS],
      agentsBoundsTasks: [...BORNES_TACHES_PAR_TOUR_AGENTS],
      agentsBoundsTokens: [...BORNES_JETONS_ENFANTS_AGENTS],
      agentsBoundsBackgroundDelay: [...BORNES_DELAI_FOND_AGENTS],
    });
    const hote = await monter(SubagentsPage, domaine);
    expect(unmarked(hote, ["explore", "implement", "verify", "web", "pr"])).toEqual([]);
  });

  it("Security page, sessions", async () => {
    const A = domaineReel();
    A.adminTab.value = "sessions";
    A.configForm.value = {
      security: {
        password_policy: {},
        session: {
          max_age_sec: 3600,
          idle_timeout_sec: 90,
          cookie_name: "c",
          same_site: "lax",
          https_only: false,
        },
      },
    } as unknown as typeof A.configForm.value;
    A.securityOverview.value = {
      session_cfg: { max_age_sec: 3600, global_min_ts: 1_800_000_000 },
      revoked_users: [{ user_id: 7, username: "bob", session_min_ts: 1_800_000_000 }],
    } as unknown as typeof A.securityOverview.value;
    const hote = await monter(SecurityPage, proxyRefs({ ...A, user: { id: 1, username: "root" } }));
    expect(unmarked(hote, ["bob", "lax", "strict", "none", "mcpwebui_session", "1/1/2027"])).toEqual([]);
  });

  it("Models page, compression and rights", async () => {
    const domaine = reactive({
      adminTab: "compression",
      compressionCfg: { enabled: true, max_compressions: 3, threshold_pct: 70, threshold_tokens: 0 },
      configForm: { features: {} },
      admLlmConnectors: [],
    });
    const hote = await monter(ModelsPage, domaine);
    expect(unmarked(hote, ["/compact", "80000", "[Áţ ţĥé ĺáţéšţ", "šţáýš áṽáíĺáƀĺé ɱáñúáĺĺý"])).toEqual([]);
  });

  it("Prompts page", async () => {
    const domaine = reactive({
      adminTab: "prompts",
      promptsGrouped: [],
      promptsSelected: null,
      promptsEditorText: "",
      promptsEditorDirty: false,
      promptsPreview: null,
      promptsPreviewCats: [],
    });
    const hote = await monter(PromptsPage, domaine);
    expect(unmarked(hote, [])).toEqual([]);
  });

  it("Instance page", async () => {
    const domaine = reactive({
      adminTab: "instance",
      appIconPresets: ["ph-robot"],
      configForm: {
        app_info: {
          name: "Elpis",
          version: "1.0.0",
          team_name: "",
          engine: "",
          description: "",
          icon: "ph-robot",
        },
        i18n: { default_language: "fr", preview: false },
        welcome: { type: "icon", icon: "ph-robot", width: 96, height: 96, image_b64: "" },
        login_page: { title: "", subtitle: "", icon: "ph-robot" },
        app: { max_recent_chats: 50, sandbox_dir: "" },
        features: { office_preview: true },
      },
    });
    const hote = await monter(GeneralPage, domaine);
    expect(
      unmarked(hote, [
        "Elpis",
        ...LANGUAGE_NAMES,
        "ELPIS",
        "1.0.0",
        "px",
        "llama.cpp",
        "ph-robot",
        "user_sandboxes",
      ]),
    ).toEqual([]);
  });

  it("the skins and mascots shipped are named by the interface, not by the server", async () => {
    const skins = setupAdminSkins(
      null,
      new HttpClient(new SessionManager(), () => Promise.resolve(json({}))),
    );
    const A = { ...domaineReel(), ...skins };
    const scene = { motif: "none", word_scale: 1, mascot_scale: 1 };
    A.configForm.value = {
      welcome: { type: "icon", icon: "ph-robot", width: 96, height: 96, image_b64: "", scene },
      app_info: {},
      skins: {},
    } as unknown as typeof A.configForm.value;
    const nightLight = { id: "veilleuse", label: "Night light", desc: "x", builtin: true, source: "builtin" };
    A.skinAdm.value = {
      ...A.skinAdm.value,
      loaded: true,
      list: [{ ...nightLight, sw: ["#000", "#fff", "#00f"] }],
    } as unknown as typeof A.skinAdm.value;
    A.adminTab.value = "appearance";
    await A.skinNew();
    const appearance = await monter(AppearancePage, proxyRefs(A));
    expect(appearance.querySelector("#skn-base")?.textContent?.trim()).toBe(
      t("content:skins.night_light.label"),
    );
    app?.unmount();
    A.adminTab.value = "instance";
    const general = await monter(GeneralPage, proxyRefs(A));
    expect(general.textContent).toContain(t("content:mascots.chest"));
  });

  it("Engine capabilities", async () => {
    const rapport = {
      cle: "builtin",
      type: "sglang",
      libelle: "SGLang",
      base_url: "http://10.0.0.5:30000",
      joignable: true,
      version: "0.5.21",
      modeles: [],
      modele_declare: "Qwen/Qwen3-8B",
      modele_servi: "Qwen/Qwen3-8B",
      contexte: 32768,
      metriques: false,
      tokenisation: true,
      jetons_en_cache: null,
      parseurs_connus: true,
      parseur_reflexion: "qwen3",
      parseur_outils: null,
      concurrence: { max: 48 },
      chargement: false,
      cle_api: true,
      adresses: [{ role: "models", chemin: "/v1/models", ok: true, statut: 200 }],
      conseils: [],
    } as unknown as RapportMoteur;
    const hote = await monter(EngineCapabilities, {}, { rapport, testable: true });
    expect(
      unmarked(hote, [
        "SGLang 0.5.21",
        "http://10.0.0.5:30000",
        "Qwen/Qwen3-8B",
        "qwen3",
        "/v1/models",
        "models",
        "HTTP 200",
        "✓",
      ]),
    ).toEqual([]);
  });
});
