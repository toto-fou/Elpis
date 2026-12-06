// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/inference.ts — console › Inférence : mode d'ordonnancement LLM, compression conversationnelle, connecteurs LLM partagés avec fournisseurs autorisés et sélecteur de moteur unique. */
import {
  schemaCompressionConfig,
  schemaReponseCapacitesLlm,
  schemaReponseConnecteursPartages,
  schemaReponseFournisseursAutorises,
  schemaReponseFournisseursEcrits,
  schemaReponseModeOrdonnancement,
  schemaReponseRapportMoteur,
  schemaReponseSondeCapacites,
  schemaReponseTestConnecteurLlm,
} from "@elpis/contracts";
import type { ConnecteurLlm, RapportMoteur, ReponseConnecteursPartages } from "@elpis/contracts";
import type { Ref } from "vue";

import type { ApiResult } from "../../platform/http/resultat";
import { signalerEchec, signalerLecture, texteEchec } from "./echec";
import type { BaseAdmin } from "./etat";
import { gardeFocus as creerGardeFocus, piegerTab } from "../../utils/focus";

/** Pourquoi la clé d'un connecteur partagé est inutilisable (`key_error`), dit à l'administrateur. */
const MOTIFS_CLE: Readonly<Record<string, string>> = {
  vault_unavailable: "Clé du coffre indisponible sur ce serveur (./elpis doctor).",
  undecryptable: "Clé illisible avec la clé actuelle du coffre : ressaisissez-la (ou ./elpis vault rekey).",
  missing: "Clé absente du coffre (supprimée) : ressaisissez-la.",
  legacy_unreadable: "Ancienne clé illisible (clé de chiffrement changée) : ressaisissez-la.",
  legacy_pending: "Ancienne clé pas encore rangée dans le coffre (journal de démarrage, ./elpis doctor).",
};

interface FormulaireConnecteurPartage {
  id?: number;
  provider_type: string;
  base_url: string;
  api_key: string;
  label: string;
  default_model: string;
  models_json: string;
  context_window: number | null;
  max_models: number | null;
  max_concurrency: number | null;
}

type ResultatTest = {
  testing?: boolean;
  ok?: boolean;
  error?: string;
  sonde?: RapportMoteur;
  [cle: string]: unknown;
};

export function creerInference(b: BaseAdmin) {
  const { vue, ctx, e, lien, http } = b;
  const { computed, ref } = vue;
  const { showToast, openConfirm } = ctx;
  const { llmScheduling, compressionCfg, admLlmAllowed } = e;

  // ── Mode d'ordonnancement ────────────────────────────────────────────────
  const llmSchedulingProbing = ref(false);
  const llmSchedulingSaving = ref(false);

  async function loadLlmScheduling(): Promise<void> {
    const r = await http.requete("/api/admin/llm-capabilities", {}, { schema: schemaReponseCapacitesLlm });
    if (r.type !== "ok") return;
    llmScheduling.value = r.valeur;
    lien.markAdminStoreClean("scheduling");
  }
  /** Re-déclenche le probe côté serveur (llama-server redémarré, `--slots` ajouté). */
  async function probeLlmCapabilities(): Promise<void> {
    if (llmSchedulingProbing.value) return;
    llmSchedulingProbing.value = true;
    try {
      const r = await http.requete(
        "/api/admin/llm-capabilities/probe",
        { method: "POST" },
        { schema: schemaReponseSondeCapacites },
      );
      if (r.type === "ok") {
        if (llmScheduling.value) llmScheduling.value.capabilities = r.valeur.capabilities || {};
        showToast("Capacités llama re-détectées", "success");
      } else signalerEchec(ctx, r, "La détection des capacités a échoué : demandez à votre administrateur.");
      await loadLlmScheduling();
    } finally {
      llmSchedulingProbing.value = false;
    }
  }
  /** Le mode choisi est pris en compte à la requête suivante, sans redémarrage ; le bilan est affiché par la page. */
  async function saveLlmSchedulingMode(): Promise<boolean> {
    if (!llmScheduling.value || llmSchedulingSaving.value) return false;
    llmSchedulingSaving.value = true;
    try {
      const r = await http.requete(
        "/api/admin/llm-scheduling-mode",
        { method: "POST" },
        { json: { mode: llmScheduling.value.configured_mode }, schema: schemaReponseModeOrdonnancement },
      );
      if (r.type === "ok" && llmScheduling.value) {
        llmScheduling.value.configured_mode = r.valeur.configured_mode;
        llmScheduling.value.effective_mode = r.valeur.effective_mode;
        return true;
      }
      return false;
    } finally {
      llmSchedulingSaving.value = false;
    }
  }

  // ── Moteur intégré : sonde du profil déclaré ─────────────────────────────
  const rapportMoteur: Ref<RapportMoteur | null> = ref(null);
  const rapportMoteurTest = ref(false);
  async function loadRapportMoteur(): Promise<void> {
    const r = await http.requete("/api/admin/llm/engine", {}, { schema: schemaReponseRapportMoteur });
    if (r.type === "ok") rapportMoteur.value = r.valeur.rapport;
  }
  /** « Tester » : sonde complète (adresses, version, modèle, contexte, métriques, options manquantes). */
  async function testerMoteurIntegre(): Promise<void> {
    if (rapportMoteurTest.value) return;
    rapportMoteurTest.value = true;
    try {
      const r = await http.requete(
        "/api/admin/llm/engine/test",
        { method: "POST" },
        { schema: schemaReponseRapportMoteur },
      );
      if (r.type === "ok") rapportMoteur.value = r.valeur.rapport;
      else signalerEchec(ctx, r, "Sonde du moteur impossible : demandez à votre administrateur.");
    } finally {
      rapportMoteurTest.value = false;
    }
  }

  // ── Compression conversationnelle ────────────────────────────────────────
  const compressionSaving = ref(false);
  async function loadCompressionCfg(): Promise<void> {
    const r = await http.requete("/api/admin/compression-config", {}, { schema: schemaCompressionConfig });
    if (r.type !== "ok") return;
    compressionCfg.value = r.valeur;
    lien.markAdminStoreClean("compression");
  }
  async function saveCompressionCfg(): Promise<boolean> {
    if (!compressionCfg.value || compressionSaving.value) return false;
    compressionSaving.value = true;
    try {
      const r = await http.requete(
        "/api/admin/compression-config",
        { method: "POST" },
        { json: compressionCfg.value, schema: schemaCompressionConfig },
      );
      if (r.type !== "ok") return false;
      compressionCfg.value = r.valeur;
      return true;
    } finally {
      compressionSaving.value = false;
    }
  }

  // ── Connecteurs LLM partagés ─────────────────────────────────────────────
  const admLlmConnectors: Ref<ConnecteurLlm[]> = ref([]);
  const admLlmPresets: Ref<ReponseConnecteursPartages["presets"]> = ref({});
  const admLlmAllProviders: Ref<string[]> = ref([]);
  const admLlmCloudTypes: Ref<string[]> = ref([]);
  const admLlmForm: Ref<FormulaireConnecteurPartage | null> = ref(null);
  const admLlmBusy = ref(false);
  const admLlmTest: Ref<Record<string, ResultatTest>> = ref({});

  async function loadAdminLlmConnectors(): Promise<void> {
    let signale = false;
    const signaler = (r: ApiResult<unknown>): void => {
      if (signale) return;
      signale = signalerLecture(ctx, r, "Connecteurs indisponibles : demandez à votre administrateur.");
    };
    const [c, a] = await Promise.all([
      http.requete("/api/admin/llm/connectors", {}, { schema: schemaReponseConnecteursPartages }),
      http.requete("/api/admin/llm/allowed-providers", {}, { schema: schemaReponseFournisseursAutorises }),
    ]);
    if (c.type === "ok") {
      admLlmConnectors.value = c.valeur.connectors;
      admLlmPresets.value = c.valeur.presets;
      admLlmAllProviders.value = c.valeur.all_provider_types;
    } else signaler(c);
    if (a.type === "ok") {
      admLlmAllowed.value = a.valeur.allowed;
      admLlmCloudTypes.value = a.valeur.cloud_provider_types;
      lien.markAdminStoreClean("allowed");
    } else signaler(a);
  }
  const admLlmLabel = (pt: string): string => admLlmPresets.value[pt]?.label || pt;
  const admLlmMotifCle = (code: string | null | undefined): string =>
    (code && MOTIFS_CLE[code]) || "Clé du connecteur inutilisable.";
  function newAdmLlmConnector(): void {
    admLlmForm.value = {
      provider_type: "vllm",
      base_url: "",
      api_key: "",
      label: "",
      default_model: "",
      models_json: "",
      context_window: null,
      max_models: null,
      max_concurrency: null,
    };
  }
  function editAdmLlmConnector(c: ConnecteurLlm): void {
    admLlmForm.value = {
      id: c.id,
      provider_type: c.provider_type,
      base_url: c.base_url || "",
      api_key: "",
      label: c.label || "",
      default_model: c.default_model || "",
      models_json: c.models_json || "",
      context_window: c.context_window || null,
      max_models: c.max_models || null,
      max_concurrency: c.max_concurrency || null,
    };
  }

  // ── Sélecteur de moteur unique ───────────────────────────────────────────
  const engineSel = e.engineSel;
  const engineConnector = computed(
    () => admLlmConnectors.value.find((c) => String(c.id) === String(engineSel.value)) ?? null,
  );
  const engineDrawer: Ref<HTMLElement | null> = ref(null);
  const gardeFocus = creerGardeFocus();

  function onEngineSelect(): void {
    const v = engineSel.value;
    if (v === "__local__") {
      closeEngineDrawer();
      return;
    }
    if (!admLlmForm.value) gardeFocus.remember();
    if (v === "__new__") newAdmLlmConnector();
    else {
      const c = admLlmConnectors.value.find((x) => String(x.id) === String(v));
      if (c) editAdmLlmConnector(c);
      else {
        closeEngineDrawer();
        return;
      }
    }
    void ctx.nextTick().then(() => {
      const el = engineDrawer.value;
      const premier = el?.querySelector<HTMLElement>("select, input, textarea");
      (premier ?? el)?.focus();
    });
  }
  function closeEngineDrawer(): void {
    const etaitOuvert = !!admLlmForm.value;
    engineSel.value = "__local__";
    admLlmForm.value = null;
    if (etaitOuvert) gardeFocus.restore();
  }
  function onEngineDrawerKey(ev: KeyboardEvent): void {
    piegerTab(ev, engineDrawer.value);
  }

  async function saveAdmLlmConnector(): Promise<void> {
    const f = admLlmForm.value;
    if (!f) return;
    admLlmBusy.value = true;
    try {
      const edition = !!f.id;
      const url = edition ? "/api/admin/llm/connectors/" + f.id : "/api/admin/llm/connectors";
      const corps: Record<string, unknown> = {
        base_url: (f.base_url || "").trim(),
        label: (f.label || "").trim(),
        default_model: (f.default_model || "").trim(),
        models_json: (f.models_json || "").trim(),
      };
      if (!edition) corps["provider_type"] = f.provider_type;
      if ((f.api_key || "").trim()) corps["api_key"] = f.api_key.trim();
      // Capacité d'un serveur llama.cpp : vide = découverte (null côté serveur).
      if (f.provider_type === "llamacpp") {
        for (const k of ["context_window", "max_models", "max_concurrency"] as const) {
          const v = f[k];
          corps[k] = typeof v === "number" && v > 0 ? Math.round(v) : null;
        }
      }
      const r = await http.requete(url, { method: edition ? "PUT" : "POST" }, { json: corps });
      if (r.type === "ok") {
        await loadAdminLlmConnectors();
        closeEngineDrawer();
        showToast(edition ? "Connecteur mis à jour" : "Connecteur ajouté", "success");
      } else
        signalerEchec(ctx, r, "Échec : demandez à votre administrateur.", {
          detail: true,
          ambigu: "Connecteur non confirmé : vérifiez la liste ou demandez à votre administrateur.",
        });
    } finally {
      admLlmBusy.value = false;
    }
  }
  async function deleteAdmLlmConnector(c: ConnecteurLlm): Promise<void> {
    const ok = await openConfirm(
      "Supprimer le connecteur partagé ?",
      admLlmLabel(c.provider_type) + (c.label ? " · " + c.label : ""),
      true,
    );
    if (!ok) return;
    const r = await http.requete("/api/admin/llm/connectors/" + c.id, { method: "DELETE" });
    if (r.type === "ok") {
      closeEngineDrawer();
      await loadAdminLlmConnectors();
      showToast("Supprimé", "success");
    } else
      signalerEchec(ctx, r, "Suppression impossible : demandez à votre administrateur.", {
        detail: true,
        ambigu: "Suppression non confirmée : vérifiez la liste ou demandez à votre administrateur.",
      });
  }
  async function testAdmLlmConnector(c: ConnecteurLlm): Promise<void> {
    admLlmTest.value = { ...admLlmTest.value, [c.id]: { testing: true } };
    const r = await http.requete(
      "/api/admin/llm/connectors/" + c.id + "/test?sonde=1",
      { method: "POST" },
      { schema: schemaReponseTestConnecteurLlm },
    );
    if (r.type === "ok") {
      admLlmTest.value = { ...admLlmTest.value, [c.id]: { ...r.valeur } };
      return;
    }
    const error = texteEchec(r);
    const { [c.id]: _abandoned, ...others } = admLlmTest.value;
    admLlmTest.value = error === null ? others : { ...others, [c.id]: { ok: false, error } };
  }
  function toggleAdmAllowed(pt: string): void {
    const cur = admLlmAllowed.value.slice();
    const i = cur.indexOf(pt);
    if (i >= 0) cur.splice(i, 1);
    else cur.push(pt);
    admLlmAllowed.value = cur;
  }
  async function saveAdmAllowed(): Promise<boolean> {
    const r = await http.requete(
      "/api/admin/llm/allowed-providers",
      { method: "PUT" },
      { json: { allowed: admLlmAllowed.value }, schema: schemaReponseFournisseursEcrits },
    );
    if (r.type !== "ok") return false;
    admLlmAllowed.value = r.valeur.allowed;
    return true;
  }

  return {
    rapportMoteur,
    rapportMoteurTest,
    loadRapportMoteur,
    testerMoteurIntegre,
    llmScheduling,
    llmSchedulingProbing,
    llmSchedulingSaving,
    loadLlmScheduling,
    probeLlmCapabilities,
    saveLlmSchedulingMode,
    compressionCfg,
    compressionSaving,
    loadCompressionCfg,
    saveCompressionCfg,
    admLlmConnectors,
    admLlmPresets,
    admLlmAllProviders,
    admLlmCloudTypes,
    admLlmAllowed,
    admLlmForm,
    admLlmBusy,
    admLlmTest,
    admLlmLabel,
    admLlmMotifCle,
    loadAdminLlmConnectors,
    newAdmLlmConnector,
    editAdmLlmConnector,
    saveAdmLlmConnector,
    deleteAdmLlmConnector,
    testAdmLlmConnector,
    toggleAdmAllowed,
    saveAdmAllowed,
    engineSel,
    engineConnector,
    onEngineSelect,
    engineDrawer,
    closeEngineDrawer,
    onEngineDrawerKey,
  };
}
