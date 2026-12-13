// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/reglages.ts — composition des Paramètres du compte (`setupSettings`) : persistance, apparence, MCP, prompts, archives, aide, sandbox, préférences, agents, secrets et familles dédiées, sous la surface plate lue par la racine. */
import { reactive } from "vue";

import type { ClientHttp } from "../../platform/http/client";
import { creerApiSecrets } from "../secrets/api";
import { creerGestionSecrets } from "../secrets/gestion";
import { creerAgents } from "./agents";
import { creerAide } from "./aide";
import { creerApparence } from "./apparence";
import { creerArchives } from "./archives";
import { createBeta } from "./beta";
import { setupGitConnecteurs } from "./connecteurs-git";
import { setupLlmConnecteurs } from "./connecteurs-llm";
import { setupConnexions } from "./connexions";
import { creerMcp } from "./mcp";
import { setupMemoire } from "./memoire";
import { creerModale } from "./modale";
import { creerPersistance } from "./persistance";
import { creerPreferences } from "./preferences";
import { creerPrompts } from "./prompts";
import { creerSandbox } from "./sandbox";
import type { CtxReglages, RefsReglages, VueReglages } from "./types";
import { setupUtilisation } from "./utilisation";

export function setupReglages(vue: VueReglages, refs: RefsReglages, ctx: CtxReglages, http: ClientHttp) {
  const { settings, config } = refs;
  const showSettingsModal = vue.ref(false);
  const liens = { closeSettings: (_sauter?: boolean): Promise<void> | void => undefined };

  const persistance = creerPersistance(vue, settings, ctx);
  persistance.activerEnregistrementAuto(showSettingsModal);
  const apparence = creerApparence(vue, settings, ctx, persistance, refs.feuilleEditeur);
  const mcp = creerMcp(vue, settings, config, ctx, persistance);
  const { reinitialiserAFermeture: razPrompts, ...prompts } = creerPrompts(
    vue,
    refs,
    ctx,
    showSettingsModal,
    {
      closeSettings: async () => {
        await liens.closeSettings();
      },
    },
  );
  const { reinitialiserAFermeture: razArchives, ...archives } = creerArchives(vue, ctx);
  const aide = creerAide(vue, ctx);
  const { stopSandboxPolling, ...sandbox } = creerSandbox(vue, ctx);
  const { reinitialiserEpingles, ...preferences } = creerPreferences(vue, settings, ctx, persistance);
  const agents = creerAgents(vue, settings, ctx, persistance);
  const beta = createBeta(settings);

  const connexions = setupConnexions(ctx, http);
  // Un compte git porte un secret du coffre, et réciproquement : chaque liste suit les changements de l'autre.
  const git = setupGitConnecteurs(ctx, http, () => void secrets.charger());
  const llm = setupLlmConnecteurs(ctx, http);
  const utilisation = setupUtilisation(http);
  const secrets = creerGestionSecrets({
    api: creerApiSecrets(http),
    portee: "compte",
    toast: ctx.showToast,
    ouvrir: (cible) => ouvrirGestionnaireSecret(cible),
    notifier: () => {
      window.dispatchEvent(new CustomEvent("secrets:changed"));
      void git.loadGitConnectors();
    },
    demanderAbandon: () =>
      ctx.openConfirm("Abandonner la saisie ?", "La saisie de ce secret sera perdue.", true, "Abandonner"),
  });
  // Déconnexion ou autre compte : la liste du compte précédent disparaît.
  vue.watch(
    () => refs.user.value?.username ?? null,
    () => secrets.vider(),
  );
  const memoire = setupMemoire(
    ctx,
    {
      settings,
      snapshot: persistance.snapshot,
      showSettingsModal,
      closeSettings: () => liens.closeSettings(),
    },
    http,
  );

  const modale = creerModale(vue, refs, ctx, persistance, showSettingsModal, {
    loadAppSkins: apparence.loadAppSkins,
    loadSharedMcpServers: mcp.loadSharedMcpServers,
    reinitialiserEpingles: reinitialiserEpingles,
    loadSavedPrompts: prompts.loadSavedPrompts,
    loadPromptTemplates: prompts.loadPromptTemplates,
    loadArchives: archives.loadArchives,
    loadLlmConnectors: llm.loadLlmConnectors,
    loadUsageData: utilisation.loadUsageData,
    loadUserMemory: memoire.loadUserMemory,
    loadSandboxTab: sandbox.loadSandboxTab,
    loadGitConnectors: git.loadGitConnectors,
    loadConnexions: connexions.loadConnexions,
    loadSecrets: secrets.charger,
    cnxReset: connexions.cnxReset,
    cancelMemoryEdit: memoire.cancelMemoryEdit,
    startNewTemplate: () => prompts.startNewTemplate(),
    stopSandboxPolling: stopSandboxPolling,
    reinitialisations: [
      razArchives,
      razPrompts,
      secrets.reinitialiserVue,
      () => {
        mcp.mcpSearch.value = "";
      },
    ],
    etatsSales: [memoire.memoryDirty, prompts.templateDirty, secrets.sale],
  });
  liens.closeSettings = (sauter) => modale.closeSettings(sauter);

  /** Secret de connecteur : son onglet ou sa section (`onglet:section` : Comptes Git, Modèles IA), ou le gestionnaire MCP à la place des Paramètres. */
  function ouvrirGestionnaireSecret(cible: string): void {
    if (cible === "mcp") {
      void modale.closeSettings().then(() => {
        if (!showSettingsModal.value) mcp.openMcpManager();
      });
      return;
    }
    const [onglet = cible, section = ""] = cible.split(":");
    modale.settingsTab.value = onglet;
    if (section) modale.settingsSections.value[onglet] = section;
    if (cible === "secrets:git") void git.loadGitConnectors();
    if (cible === "ai_models") void llm.loadLlmConnectors();
  }

  return {
    ...llm,
    ...connexions,
    ...git,
    ...memoire,
    ...utilisation,
    ...apparence,
    ...mcp,
    ...prompts,
    ...archives,
    ...aide,
    ...sandbox,
    ...preferences,
    ...agents,
    ...beta,
    ...modale,
    showSettingsModal,
    secretsCompte: reactive(secrets),
    loadSecrets: secrets.charger,
    passwordSaving: persistance.passwordSaving,
    settingsDirty: persistance.settingsDirty,
  };
}

export type SurfaceReglages = ReturnType<typeof setupReglages>;
