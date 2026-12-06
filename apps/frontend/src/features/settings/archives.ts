// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/archives.ts — Paramètres › Archives et données : conversations archivées (restauration, suppression groupée), vidage des conversations et de l'espace de développement. */
import { schemaListeChats, schemaReponseSuppressions } from "@elpis/contracts";
import type { ResumeChat } from "@elpis/contracts";
import type { Ref } from "vue";
import { z } from "zod";

import type { ApiResult } from "../../platform/http/resultat";
import { messageEchec } from "../../platform/http/resultat";
import type { CtxReglages, VueReglages } from "./types";

/** Nombre d'éléments supprimés ; absent, la réponse reste acceptée (l'action a eu lieu). */
const schemaSupprimes = z.looseObject({ deleted: z.number().optional() });

export function creerArchives(vue: VueReglages, ctx: CtxReglages) {
  const { ref } = vue;
  const { showToast, openConfirm, http } = ctx;
  const archivesList: Ref<ResumeChat[]> = ref([]);
  const archiveSelectMode = ref(false);
  const archiveSelected: Ref<string[]> = ref([]);

  /** Message d'échec d'une action, sauf fin de session (déjà annoncée) ou réponse périmée. */
  function signaler(r: ApiResult<unknown>, repli: string): void {
    const message = messageEchec(r, repli);
    if (message !== null) showToast(message, "error");
  }

  async function loadArchives(): Promise<void> {
    const r = await http.requete("/api/saved/chats?archived=1", {}, { schema: schemaListeChats });
    if (r.type === "ok") archivesList.value = r.valeur.items;
    else signaler(r, "Liste des archives indisponible : demandez à votre administrateur.");
  }

  async function restoreArchive(id: string): Promise<void> {
    const r = await http.requete(`/api/saved/chats/${id}/unarchive`, { method: "POST" });
    if (r.type === "ok") {
      void loadArchives();
      void ctx.loadChatsList?.();
    } else signaler(r, "Restauration impossible : réessayez ou demandez à votre administrateur.");
  }

  async function deleteArchive(id: string, title?: string): Promise<void> {
    const confirme = await openConfirm(
      "Supprimer cette conversation archivée ?",
      title || "",
      true,
      "Supprimer",
    );
    if (!confirme) return;
    const r = await http.requete(`/api/saved/chats/${id}`, { method: "DELETE" });
    if (r.type === "ok") void loadArchives();
    else signaler(r, "Suppression impossible : réessayez ou demandez à votre administrateur.");
  }

  function toggleArchiveSelect(id: string): void {
    const i = archiveSelected.value.indexOf(id);
    if (i >= 0) archiveSelected.value.splice(i, 1);
    else archiveSelected.value.push(id);
  }

  /** Désarchivage groupé : boucle sur la route unitaire (idempotente, pas de route par lot). */
  async function unarchiveSelectedArchives(): Promise<void> {
    const ids = archiveSelected.value.slice();
    if (!ids.length) return;
    let ok = 0;
    for (const id of ids) {
      const r = await http.requete(`/api/saved/chats/${id}/unarchive`, { method: "POST" });
      if (r.type === "ok") ok++;
    }
    showToast(
      `${ok} conversation(s) restaurée(s)` + (ok < ids.length ? ` (${ids.length - ok} échec)` : ""),
      ok === ids.length ? "success" : "error",
    );
    archiveSelected.value = [];
    archiveSelectMode.value = false;
    void loadArchives();
    void ctx.loadChatsList?.();
  }

  async function deleteSelectedArchives(): Promise<void> {
    const confirme = await openConfirm(
      `Supprimer ${archiveSelected.value.length} archive(s) ?`,
      "Cette action est irréversible.",
      true,
    );
    if (!confirme) return;
    const r = await http.requete(
      "/api/saved/chats/delete-batch",
      { method: "POST" },
      { json: { ids: archiveSelected.value }, schema: schemaReponseSuppressions },
    );
    if (r.type === "ok") {
      showToast(`${r.valeur.deleted} archive(s) supprimée(s)`);
      archiveSelected.value = [];
      archiveSelectMode.value = false;
      void loadArchives();
    } else signaler(r, "Suppression impossible : réessayez ou demandez à votre administrateur.");
  }

  async function clearSandbox(): Promise<void> {
    const confirme = await openConfirm(
      "Vider l'espace de développement ?",
      "Tous les fichiers et dossiers de votre sandbox seront définitivement supprimés.",
      true,
      "Tout supprimer",
    );
    if (!confirme) return;
    const r = await http.requete("/api/sandbox/clear", { method: "POST" }, { schema: schemaSupprimes });
    if (r.type === "ok") {
      showToast(`${r.valeur.deleted ?? 0} élément(s) supprimé(s)`);
      void ctx.loadSandboxFiles?.();
      void ctx.checkExternalModsSoon?.(0);
    } else signaler(r, "Le nettoyage n'a pas abouti : réessayez ou demandez à votre administrateur.");
  }

  async function clearAllChats(): Promise<void> {
    const confirme = await openConfirm(
      "Supprimer toutes les conversations ?",
      "Toutes vos conversations actives seront définitivement supprimées. Les archives ne sont pas affectées.",
      true,
      "Tout supprimer",
    );
    if (!confirme) return;
    const r = await http.requete(
      "/api/saved/chats/clear-all",
      { method: "POST" },
      { schema: schemaSupprimes },
    );
    if (r.type === "ok") {
      showToast(`${r.valeur.deleted ?? 0} conversation(s) supprimée(s)`);
      void ctx.loadChatsList?.();
    } else signaler(r, "Suppression impossible : réessayez ou demandez à votre administrateur.");
  }

  /** Remise à plat à la fermeture des Paramètres. */
  function reinitialiserAFermeture(): void {
    archiveSelectMode.value = false;
    archiveSelected.value = [];
  }

  return {
    archivesList,
    archiveSelectMode,
    archiveSelected,
    loadArchives,
    restoreArchive,
    deleteArchive,
    toggleArchiveSelect,
    unarchiveSelectedArchives,
    deleteSelectedArchives,
    clearSandbox,
    clearAllChats,
    reinitialiserAFermeture,
  };
}
