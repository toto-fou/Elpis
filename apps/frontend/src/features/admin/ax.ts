// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/ax.ts — mémoire AX (sites parcourus par le navigateur de l'assistant) : liste, arbre ASCII, suppressions et marquage « périmé », unitaires ou groupés. */
import type { Ref } from "vue";

import { listeObjets, nombre, objet, texte } from "../../utils/lecture-json";
import { schemaObjet, signalerEchec, signalerLecture } from "./echec";
import type { BaseAdmin } from "./etat";

interface SiteAx {
  site: string;
  [cle: string]: unknown;
}

const AMBIGU = {
  ambigu: "Opération non confirmée : vérifiez la liste ou demandez à votre administrateur.",
} as const;

export function creerAx(b: BaseAdmin) {
  const { vue, ctx, http } = b;
  const { ref } = vue;
  const { showToast, openConfirm } = ctx;
  const confirmerSaisie = (titre: string, message: string, mot: string, libelle: string): Promise<boolean> =>
    ctx.openTypedConfirm
      ? ctx.openTypedConfirm(titre, message, mot, libelle)
      : openConfirm(titre, message, true, libelle);
  const axSites: Ref<SiteAx[]> = ref([]);
  const axSelected: Ref<string[]> = ref([]);
  const axExpanded: Ref<Record<string, boolean>> = ref({});
  const axTrees: Ref<Record<string, string>> = ref({});
  const axTreeLoading: Ref<Record<string, boolean>> = ref({});
  const axLoading = ref(false);
  const showAxModal = ref(false);

  async function loadAxSites(): Promise<void> {
    axLoading.value = true;
    try {
      const r = await http.requete("/api/ax/sites", {}, { schema: schemaObjet });
      if (r.type !== "ok") {
        signalerLecture(ctx, r, "Mémoire AX indisponible : demandez à votre administrateur.");
        return;
      }
      axSites.value = listeObjets(r.valeur["sites"]) as SiteAx[];
      axSelected.value = [];
    } finally {
      axLoading.value = false;
    }
  }
  async function openAxModal(): Promise<void> {
    showAxModal.value = true;
    await loadAxSites();
  }

  async function toggleAxSite(site: string): Promise<void> {
    if (axExpanded.value[site]) {
      axExpanded.value = { ...axExpanded.value, [site]: false };
      return;
    }
    axExpanded.value = { ...axExpanded.value, [site]: true };
    if (!axTrees.value[site]) {
      axTreeLoading.value = { ...axTreeLoading.value, [site]: true };
      try {
        const r = await http.requete(
          "/api/ax/sites/" + encodeURIComponent(site) + "/tree-ascii",
          {},
          { schema: schemaObjet },
        );
        if (r.type === "ok")
          axTrees.value = { ...axTrees.value, [site]: texte(r.valeur["ascii"]) || "(vide)" };
        else signalerEchec(ctx, r, "Arbre de " + site + " indisponible : demandez à votre administrateur.");
      } finally {
        axTreeLoading.value = { ...axTreeLoading.value, [site]: false };
      }
    }
  }
  function toggleSelectAllAx(ev: Event): void {
    const coche = ev.target instanceof HTMLInputElement && ev.target.checked;
    axSelected.value = coche ? axSites.value.map((s) => s.site) : [];
  }

  async function deleteSite(site: string, avecIdentifiants?: boolean): Promise<void> {
    const msg = avecIdentifiants
      ? 'Supprimer le site "' + site + '" ET ses credentials ? Action irreversible.'
      : 'Supprimer le site "' + site + '" (garde les credentials) ?';
    const ok = await openConfirm(msg, "", false, "Supprimer");
    if (!ok) return;
    const url =
      "/api/ax/sites/" + encodeURIComponent(site) + (avecIdentifiants ? "?include_credentials=true" : "");
    const r = await http.requete(url, { method: "DELETE" }, { schema: schemaObjet });
    if (r.type !== "ok") {
      signalerEchec(ctx, r, "Suppression impossible : demandez à votre administrateur.", AMBIGU);
      return;
    }
    const d = objet(r.valeur["deleted"]);
    showToast(
      "Site supprime : " + nombre(d["nodes"]) + " noeuds, " + nombre(d["transitions"]) + " transitions",
      "success",
    );
    const arbres = { ...axTrees.value };
    delete arbres[site];
    axTrees.value = arbres;
    const deplies = { ...axExpanded.value };
    delete deplies[site];
    axExpanded.value = deplies;
    await loadAxSites();
  }
  async function deleteCreds(site: string): Promise<void> {
    const ok = await openConfirm('Supprimer les credentials de "' + site + '" ?', "", false, "Supprimer");
    if (!ok) return;
    const r = await http.requete("/api/ax/sites/" + encodeURIComponent(site) + "/credentials", {
      method: "DELETE",
    });
    if (r.type === "ok") {
      showToast("Credentials supprimes", "success");
      await loadAxSites();
    } else signalerEchec(ctx, r, "Suppression impossible : demandez à votre administrateur.", AMBIGU);
  }
  async function markStale(site: string): Promise<void> {
    const r = await http.requete(
      "/api/ax/sites/" + encodeURIComponent(site) + "/mark-stale",
      { method: "POST" },
      { schema: schemaObjet },
    );
    if (r.type !== "ok") {
      signalerEchec(ctx, r, "Marquage impossible : demandez à votre administrateur.", AMBIGU);
      return;
    }
    showToast(nombre(r.valeur["marked"]) + " elements marques stale sur " + site, "success");
    const arbres = { ...axTrees.value };
    delete arbres[site];
    axTrees.value = arbres;
    if (axExpanded.value[site]) {
      await toggleAxSite(site);
      await toggleAxSite(site);
    }
  }
  async function bulkDelete(avecIdentifiants?: boolean): Promise<void> {
    if (axSelected.value.length === 0) return;
    const msg =
      "Supprimer " +
      axSelected.value.length +
      " site(s) ?" +
      (avecIdentifiants ? " Les credentials seront aussi supprimes." : "");
    const ok = await openConfirm(msg, "", false, "Supprimer");
    if (!ok) return;
    const r = await http.requete(
      "/api/ax/bulk-delete",
      { method: "POST" },
      { json: { sites: axSelected.value, include_credentials: avecIdentifiants }, schema: schemaObjet },
    );
    if (r.type !== "ok") {
      signalerEchec(ctx, r, "Suppression impossible : demandez à votre administrateur.", AMBIGU);
      return;
    }
    const d = objet(r.valeur["deleted"]);
    showToast(
      "Supprime : " + nombre(d["sites_processed"]) + " sites, " + nombre(d["nodes"]) + " noeuds",
      "success",
    );
    axTrees.value = {};
    axExpanded.value = {};
    await loadAxSites();
  }
  async function bulkMarkStale(): Promise<void> {
    if (axSelected.value.length === 0) return;
    const ok = await openConfirm(
      "Marquer " + axSelected.value.length + " site(s) comme stale ?",
      "",
      false,
      "Confirmer",
    );
    if (!ok) return;
    const r = await http.requete(
      "/api/ax/bulk-mark-stale",
      { method: "POST" },
      { json: { sites: axSelected.value, include_credentials: false }, schema: schemaObjet },
    );
    if (r.type !== "ok") {
      signalerEchec(ctx, r, "Marquage impossible : demandez à votre administrateur.", AMBIGU);
      return;
    }
    showToast(nombre(r.valeur["marked"]) + " elements marques stale", "success");
    axTrees.value = {};
    await loadAxSites();
  }
  async function confirmWipeAll(): Promise<void> {
    const ok = await confirmerSaisie(
      "Effacer toute la mémoire AX",
      "Tous les sites et tous les identifiants enregistrés. Sans retour arrière.",
      "EFFACER",
      "Effacer",
    );
    if (!ok) return;
    const r = await http.requete("/api/ax/all?confirm=WIPE", { method: "DELETE" }, { schema: schemaObjet });
    if (r.type !== "ok") {
      signalerEchec(ctx, r, "Effacement impossible : demandez à votre administrateur.", AMBIGU);
      return;
    }
    const d = objet(r.valeur["deleted"]);
    showToast(
      "Mémoire AX effacée : " + nombre(d["nodes"]) + " nœuds, " + nombre(d["credentials"]) + " identifiants",
      "success",
    );
    axTrees.value = {};
    axExpanded.value = {};
    axSelected.value = [];
    await loadAxSites();
  }

  return {
    axSites,
    axSelected,
    axExpanded,
    axTrees,
    axTreeLoading,
    axLoading,
    showAxModal,
    openAxModal,
    loadAxSites,
    toggleAxSite,
    toggleSelectAllAx,
    deleteSite,
    deleteCreds,
    markStale,
    bulkDelete,
    bulkMarkStale,
    confirmWipeAll,
  };
}
