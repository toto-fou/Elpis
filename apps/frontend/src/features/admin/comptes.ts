// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/comptes.ts — console › Utilisateurs & accès : table des comptes (tri, filtre, pages), éditeur de compte en ligne, groupes, accès aux serveurs d'inférence, réinitialisation de mot de passe. */
import { suivreChargement } from "./suivi-chargement";
import {
  CLE_TOUS_MOTEURS,
  resolveAccess,
  schemaReponseAccesCompte,
  schemaReponseComptesConsole,
  schemaReponseGroupesConsole,
} from "@elpis/contracts";
import type { CompteConsole, PolitiqueAcces, schemaMoteurChoisissable } from "@elpis/contracts";
import type { Ref } from "vue";

import { listeObjets, objet } from "../../utils/lecture-json";
import { confirmerParMot } from "./confirmation";
import { messageEchecAdmin, schemaObjet, signalerEchec, signalerLecture } from "./echec";
import { heureLocale } from "./horodatage";
import type { BaseAdmin, GroupeAffiche } from "./etat";
import { lireChemin } from "./etat";
import { z } from "zod";

type MoteurChoisissable = z.infer<typeof schemaMoteurChoisissable> & { base_url?: string };
type AccesCompte = z.infer<typeof schemaReponseAccesCompte>;

/** Mutation dont l'issue est inconnue (réseau, panne serveur, réponse illisible) : l'administrateur vérifie la liste. */
const AMBIGU = {
  ambigu: "Opération non confirmée : vérifiez la liste ou demandez à votre administrateur.",
} as const;
/** Suspension : seule l'indication de propagation compte, sa absence ne défait pas l'action. */
const schemaSuspension = z.looseObject({ propagated: z.boolean().optional() });
const TAILLE_PAGE = 25;

type ModeMoteurs = "inherit" | "all" | "list";
type ModeGestion = "inherit" | "allow" | "deny";

interface FormulaireAcces {
  engineMode: ModeMoteurs;
  engineKeys: string[];
  manage: ModeGestion;
  _origKeys: string | null;
  _origManage: boolean | null;
}

interface EditionCompte extends FormulaireAcces {
  id: number;
  user: CompteConsole;
  saving: boolean;
  role: string;
  groups: number[];
  quota: number | string;
  network: string;
  desktop: string[];
  _orig: string;
  access?: AccesCompte;
}

/** Éditeur de groupe déplié sous sa ligne ; `id` à `null` = nouveau groupe. */
interface EditionGroupe extends FormulaireAcces {
  id: number | null;
  name: string;
  description: string;
  membres: number[];
  saving: boolean;
  _orig: string;
}

/** Ce que la saisie donnerait : chaque serveur, ouvert ou non, et ce qui l'ouvre (groupes, Compte, Défaut, Admin). */
export interface ResultatAcces {
  serveurs: { cle: string; libelle: string; ok: boolean; via: string }[];
  modeles: { ok: boolean; via: string };
}

interface TriUtilisateurs {
  field: string;
  dir: 1 | -1;
}

const SOURCES_ACCES: Readonly<Record<string, string>> = {
  admin: "Administrateur : accès complet",
  user: "Réglé sur le compte",
  groups: "Selon ses groupes",
  default: "Aucune règle : tout est ouvert",
};
/** Origine courte d'un accès, sous la valeur ; `groups` : les groupes qui l'ouvrent. */
const ORIGINES: Readonly<Record<string, string>> = {
  admin: "Admin",
  user: "Compte",
  default: "Défaut",
  unreadable: "Illisible",
};
const origine = (source: string, groupes: readonly string[]): string =>
  source === "groups" ? (groupes.length ? "via " + groupes.join(", ") : "Groupes") : (ORIGINES[source] ?? "");

function formulaireAcces(
  cles: readonly string[] | null | undefined,
  gestion: boolean | null | undefined,
): FormulaireAcces {
  const k = Array.isArray(cles) ? cles : null;
  return {
    engineMode: k === null ? "inherit" : k.includes("*") ? "all" : "list",
    engineKeys: k ? k.filter((x) => x !== "*") : [],
    manage: gestion === true ? "allow" : gestion === false ? "deny" : "inherit",
    _origKeys: k ? JSON.stringify(k) : null,
    _origManage: gestion === true || gestion === false ? gestion : null,
  };
}

function chargeAcces(m: FormulaireAcces): {
  body: { engine_keys: string[] | null; can_manage_models: boolean | null };
  changed: boolean;
} {
  const keys =
    m.engineMode === "inherit"
      ? null
      : m.engineMode === "all"
        ? ["*"]
        : m.engineKeys.filter((x) => x !== "*");
  const manage = m.manage === "allow" ? true : m.manage === "deny" ? false : null;
  const changed = (keys === null ? null : JSON.stringify(keys)) !== m._origKeys || manage !== m._origManage;
  return { body: { engine_keys: keys, can_manage_models: manage }, changed };
}

const MENTION_SUPPRESSION =
  "Supprimer n'est pas bannir : le compte sera recréé à la prochaine connexion par le fournisseur d'identité. Pour interdire l'accès, désactivez-le.";

const roleDe = (u: CompteConsole): string =>
  u.is_admin === 1 ? "admin" : u.is_admin === 2 ? "moderator" : "user";

export function creerComptes(b: BaseAdmin) {
  const { vue, ctx, e, lien, refs, http } = b;
  const { computed, ref, watch } = vue;
  const { showToast, openConfirm } = ctx;
  const { usersList, usersNetProfiles, usersDesktopTargets, groupsList } = e;

  // ── Table des comptes ────────────────────────────────────────────────────
  const usersSearch = ref("");
  const usersSort: Ref<TriUtilisateurs> = ref({ field: "id", dir: 1 });
  const usersPage = ref(1);
  const usersFilters: Ref<string[]> = ref([]);
  const FILTRES_COMPTES: Readonly<Record<string, (u: CompteConsole) => boolean>> = {
    admin: (u) => u.is_admin === 1,
    "sans-groupe": (u) => !u.group_names,
  };
  /** Valeur de tri d'une colonne : texte ou nombre, comparés champ par champ. */
  function valeurTri(u: CompteConsole, champ: string): string | number {
    switch (champ) {
      case "role":
        return u.is_admin === 1 ? 0 : u.is_admin === 2 ? 1 : 2;
      case "servers":
        return u.is_admin === 1 || u.llm_effective_engine_keys == null
          ? Number.MAX_SAFE_INTEGER
          : u.llm_effective_engine_keys.length;
      case "models":
        return admLlmAccessManageLabel(u) === "Oui" ? 1 : 0;
      case "sandbox":
        return u.sandbox_quota_mb > 0 ? (u.sandbox_used_mb || 0) / u.sandbox_quota_mb : 0;
      case "machines":
        return machinesAutorisees(u).length;
      default: {
        const v = (u as Record<string, unknown>)[champ];
        return typeof v === "string" ? v : Number(v) || 0;
      }
    }
  }
  const filteredSortedUsers = computed(() => {
    const q = usersSearch.value.trim().toLowerCase();
    let items = usersList.value;
    if (q)
      items = items.filter(
        (u) =>
          (u.username || "").toLowerCase().includes(q) || (u.group_names || "").toLowerCase().includes(q),
      );
    for (const f of usersFilters.value) {
      const test = FILTRES_COMPTES[f];
      if (test) items = items.filter(test);
    }
    const { field, dir } = usersSort.value;
    return [...items].sort((a, c) => {
      const va = valeurTri(a, field);
      const vb = valeurTri(c, field);
      if (typeof va === "string" || typeof vb === "string") {
        return String(va).localeCompare(String(vb), undefined, { numeric: true }) * dir;
      }
      return (va - vb) * dir;
    });
  });
  const usersPageCount = computed(() =>
    Math.max(1, Math.ceil(filteredSortedUsers.value.length / TAILLE_PAGE)),
  );
  const pagedUsers = computed(() => {
    const page = Math.min(usersPage.value, usersPageCount.value);
    return filteredSortedUsers.value.slice((page - 1) * TAILLE_PAGE, page * TAILLE_PAGE);
  });
  function toggleUsersSort(field: string): void {
    const s = usersSort.value;
    usersSort.value = s.field === field ? { field, dir: s.dir === 1 ? -1 : 1 } : { field, dir: 1 };
  }
  function toggleUsersFilter(f: string): void {
    usersFilters.value = usersFilters.value.includes(f)
      ? usersFilters.value.filter((x) => x !== f)
      : [...usersFilters.value, f];
  }
  watch([usersSearch, usersFilters], () => {
    usersPage.value = 1;
  });

  // ── Sélection et actions groupées ────────────────────────────────────────
  const comptesSelection: Ref<number[]> = ref([]);
  const comptesChoisis = computed(() => usersList.value.filter((u) => comptesSelection.value.includes(u.id)));
  const pageEntiereChoisie = computed(
    () => pagedUsers.value.length > 0 && pagedUsers.value.every((u) => comptesSelection.value.includes(u.id)),
  );
  function toggleCompteChoisi(id: number): void {
    comptesSelection.value = comptesSelection.value.includes(id)
      ? comptesSelection.value.filter((x) => x !== id)
      : [...comptesSelection.value, id];
  }
  function toggleToutesChoisies(): void {
    const ids = pagedUsers.value.map((u) => u.id);
    comptesSelection.value = pageEntiereChoisie.value
      ? comptesSelection.value.filter((x) => !ids.includes(x))
      : [...new Set([...comptesSelection.value, ...ids])];
  }
  const viderSelectionComptes = (): void => {
    comptesSelection.value = [];
  };
  watch(usersList, (liste) => {
    comptesSelection.value = comptesSelection.value.filter((id) => liste.some((u) => u.id === id));
  });
  const autresQueMoi = (): CompteConsole[] =>
    comptesChoisis.value.filter((u) => u.id !== refs.user.value?.id);

  /** Ajoute les comptes choisis au groupe, sans retirer leurs autres groupes. */
  async function ajouterSelectionAuGroupe(idGroupe: number): Promise<void> {
    const cibles = comptesChoisis.value.filter((u) => !u.group_ids.includes(idGroupe));
    let echecs = 0;
    for (const u of cibles) {
      const r = await http.requete(
        `/api/admin/users/${u.id}/groups`,
        { method: "PUT" },
        { json: { group_ids: [...u.group_ids, idGroupe] } },
      );
      if (r.type !== "ok") echecs += 1;
    }
    await loadUsers();
    await loadGroups();
    const ok = cibles.length - echecs;
    showToast(
      echecs ? `${ok} compte(s) ajouté(s), ${echecs} échec(s)` : `${ok} compte(s) ajouté(s) au groupe`,
      echecs ? "warning" : "success",
    );
  }
  /** Supprime les comptes choisis (le vôtre excepté) après saisie du mot ; la sandbox suit le choix de la seconde question. */
  async function supprimerSelection(): Promise<void> {
    const cibles = autresQueMoi();
    if (!cibles.length) return;
    const noms = cibles.map((u) => u.username).join(", ");
    const confirme = await confirmerParMot(
      ctx,
      `Supprimer ${cibles.length} compte(s) ?`,
      `${noms}. Toutes leurs conversations seront supprimées. Action irréversible.` +
        (cibles.some((u) => u.identity) ? " " + MENTION_SUPPRESSION : ""),
      "SUPPRIMER",
      "Supprimer",
    );
    if (!confirme) return;
    const avecBac = await openConfirm(
      "Supprimer également leurs sandboxes ?",
      "Tous les fichiers des sandboxes de ces comptes seraient supprimés.",
      true,
      "Supprimer les sandboxes",
      "Non, conserver",
    );
    let echecs = 0;
    for (const u of cibles) {
      const r = await http.requete(`/api/admin/users/${u.id}` + (avecBac ? "?delete_sandbox=true" : ""), {
        method: "DELETE",
      });
      if (r.type !== "ok") echecs += 1;
    }
    viderSelectionComptes();
    await loadUsers();
    void lien.loadAdminStats();
    const ok = cibles.length - echecs;
    showToast(
      echecs ? `${ok} compte(s) supprimé(s), ${echecs} échec(s)` : `${ok} compte(s) supprimé(s)`,
      echecs ? "warning" : "success",
    );
  }

  // ── Accès aux serveurs d'inférence ───────────────────────────────────────
  const admLlmAccessOptions: Ref<MoteurChoisissable[]> = ref([]);
  let optionsChargees = false;

  async function loadAdmLlmAccessOptions(force?: boolean): Promise<void> {
    if (optionsChargees && !force) return;
    const r = await http.requete("/api/admin/llm/engine-options", {}, { schema: schemaObjet });
    if (r.type === "ok") {
      admLlmAccessOptions.value = listeObjets(r.valeur["engines"]) as MoteurChoisissable[];
      optionsChargees = true;
    } else signalerLecture(ctx, r, "Liste des moteurs indisponible : demandez à votre administrateur.");
  }
  const libelleMoteur = (cle: string): string =>
    admLlmAccessOptions.value.find((o) => o.key === cle)?.label ?? cle;

  function admLlmAccessServersLabel(u: CompteConsole | null | undefined): string {
    const eff = u?.llm_effective_engine_keys;
    if (!u || u.is_admin === 1 || eff == null) return "Tous";
    if (!eff.length) return "Aucun";
    const total = admLlmAccessOptions.value.length;
    return total ? `${eff.length} / ${total}` : String(eff.length);
  }
  function admLlmAccessServersTitle(u: CompteConsole | null | undefined): string {
    if (!u) return "";
    const src = SOURCES_ACCES[u.llm_engine_source] || "";
    const eff = u.llm_effective_engine_keys;
    if (u.is_admin === 1 || eff == null) return src;
    return src + (eff.length ? " — " + eff.map(libelleMoteur).join(", ") : " — aucun serveur");
  }
  const admLlmAccessManageLabel = (u: CompteConsole | null | undefined): string =>
    !u || u.llm_effective_can_manage_models !== false ? "Oui" : "Non";
  const admLlmAccessManageTitle = (u: CompteConsole | null | undefined): string =>
    u ? "Charger / décharger les modèles — " + (SOURCES_ACCES[u.llm_manage_source] || "") : "";

  const groupesDe = (ids: readonly number[]): GroupeAffiche[] =>
    ids.map((id) => groupsList.value.find((g) => g.id === id)).filter((g): g is GroupeAffiche => !!g);
  const politiqueDe = (g: GroupeAffiche): PolitiqueAcces => ({
    engine_keys: g.llm_engine_keys,
    can_manage_models: g.llm_can_manage_models,
  });
  const ouvre = (g: GroupeAffiche, cle: string): boolean =>
    !!g.llm_engine_keys && (g.llm_engine_keys.includes(CLE_TOUS_MOTEURS) || g.llm_engine_keys.includes(cle));

  /** Règle d'un groupe en quelques mots : « 2 serveurs · modèles non », « Sans règle ». */
  function regleGroupe(g: GroupeAffiche): string {
    const k = g.llm_engine_keys;
    const n = k ? k.filter((x) => x !== CLE_TOUS_MOTEURS).length : 0;
    const srv = !k
      ? ""
      : k.includes(CLE_TOUS_MOTEURS)
        ? "Tous les serveurs"
        : n
          ? `${n} serveur${n > 1 ? "s" : ""}`
          : "Aucun serveur";
    const mod = g.llm_can_manage_models === null ? "" : `modèles ${g.llm_can_manage_models ? "oui" : "non"}`;
    return [srv, mod].filter(Boolean).join(" · ") || "Sans règle";
  }

  /** Résultat de la règle commune `resolveAccess` pour une saisie (règle propre, groupes, rôle). */
  function resultatAcces(
    propre: PolitiqueAcces,
    idsGroupes: readonly number[],
    admin: boolean,
  ): ResultatAcces {
    const gs = groupesDe(idsGroupes);
    const r = resolveAccess(propre, gs.map(politiqueDe), { isAdmin: admin });
    const serveurs = admLlmAccessOptions.value.map((o) => {
      const ok = r.engine_keys === null || r.engine_keys.has(o.key);
      const via = gs.filter((g) => ouvre(g, o.key)).map((g) => g.name);
      return { cle: o.key, libelle: o.label, ok, via: ok ? origine(r.engine_source, via) : "" };
    });
    const viaModeles = gs.filter((g) => g.llm_can_manage_models === r.can_manage_models).map((g) => g.name);
    return { serveurs, modeles: { ok: r.can_manage_models, via: origine(r.manage_source, viaModeles) } };
  }

  /** Origine des serveurs d'un compte enregistré : les groupes à règle de serveurs, ou Compte, Défaut, Admin. */
  function admLlmAccessServersVia(u: CompteConsole): string {
    const gs = groupesDe(u.group_ids).filter((g) => g.llm_engine_keys !== null);
    return origine(
      u.llm_engine_source,
      gs.map((g) => g.name),
    );
  }
  /** Origine du droit de gérer les modèles : les groupes qui donnent la valeur retenue, ou Compte, Défaut, Admin. */
  function admLlmAccessManageVia(u: CompteConsole): string {
    const gs = groupesDe(u.group_ids).filter(
      (g) => g.llm_can_manage_models === u.llm_effective_can_manage_models,
    );
    return origine(
      u.llm_manage_source,
      gs.map((g) => g.name),
    );
  }

  async function enregistrerAcces(url: string, m: FormulaireAcces): Promise<boolean> {
    const { body, changed } = chargeAcces(m);
    if (!changed) return true;
    const r = await http.requete(url, { method: "PUT" }, { json: body });
    if (r.type === "ok") return true;
    signalerEchec(ctx, r, "Accès aux serveurs non enregistré", { detail: true, ...AMBIGU });
    return false;
  }

  // ── Chargement des comptes ───────────────────────────────────────────────
  async function loadUsers(notifier?: unknown): Promise<void> {
    if (!refs.user.value?.is_admin) return;
    const ok = await suivreChargement(
      "loadUsers",
      async () => {
        const r = await http.requete(
          "/api/admin/users-with-groups",
          {},
          { schema: schemaReponseComptesConsole },
        );
        if (r.type !== "ok") return false;
        const d = r.valeur;
        usersList.value = d.users;
        usersNetProfiles.value = d.network_profiles as typeof usersNetProfiles.value;
        usersDesktopTargets.value = d.desktop_targets;
        void loadAdmLlmAccessOptions(notifier === true);
        return true;
      },
      () => loadUsers(),
    );
    if (notifier === true) {
      if (ok) showToast("Liste des utilisateurs rechargée", "success");
      else showToast("Échec du rechargement", "error");
    }
  }

  async function deleteUser(u: CompteConsole): Promise<void> {
    const confirme = await confirmerParMot(
      ctx,
      `Supprimer l'utilisateur "${u.username}" ?`,
      "Cette action est irréversible. Toutes ses conversations seront supprimées." +
        (u.identity ? " " + MENTION_SUPPRESSION : ""),
      "SUPPRIMER",
      "Supprimer",
    );
    if (!confirme) return;
    const avecBac = await openConfirm(
      "Supprimer également sa sandbox ?",
      `Voulez-vous aussi supprimer tous les fichiers de la sandbox de "${u.username}" ?`,
      true,
      "Supprimer la sandbox",
      "Non, conserver",
    );
    const r = await http.requete(
      `/api/admin/users/${u.id}` + (avecBac ? "?delete_sandbox=true" : ""),
      { method: "DELETE" },
      { schema: schemaObjet },
    );
    if (r.type !== "ok") {
      signalerEchec(ctx, r, "Suppression impossible : demandez à votre administrateur.", {
        detail: true,
        ambigu: "Suppression non confirmée : vérifiez la liste des utilisateurs.",
      });
      return;
    }
    const data = r.valeur;
    if (data["sandbox_deleted"]) {
      showToast("Utilisateur et sandbox supprimés");
    } else if (data["sandbox_error"]) {
      showToast(`Utilisateur supprimé, sandbox NON supprimée : ${String(data["sandbox_error"])}`, "warning");
    } else {
      showToast("Utilisateur supprimé" + (avecBac ? " (sandbox introuvable)" : ""));
    }
    void loadUsers();
    void lien.loadAdminStats();
  }

  async function setUserSandboxQuota(u: CompteConsole, nouveauMo: unknown): Promise<void> {
    const mo = parseInt(String(nouveauMo), 10);
    if (isNaN(mo) || mo < 0) {
      showToast("Quota invalide", "error");
      return;
    }
    const r = await http.requete(
      `/api/admin/users/${u.id}/sandbox-quota`,
      { method: "POST" },
      { json: { quota_mb: mo } },
    );
    if (r.type === "ok") {
      showToast(`Quota de ${u.username} : ${mo} Mo`);
      u.sandbox_quota_mb = mo;
    } else
      signalerEchec(ctx, r, "Quota non enregistré : demandez à votre administrateur.", {
        detail: true,
        ...AMBIGU,
      });
  }

  /** Impose un profil réseau (valeur vide : choix rendu au compte). L'événement est reçu pour réécrire le `<select>` en cas de refus. */
  async function setUserNetworkProfile(u: CompteConsole, ev?: Event): Promise<void> {
    const el = ev?.target instanceof HTMLSelectElement ? ev.target : null;
    const pid = String(el?.value || "");
    const avant = u.forced_network_profile_id || "";
    if (pid === avant) return;
    const retablir = (): void => {
      u.forced_network_profile_id = avant;
      if (el) el.value = avant;
    };
    if (pid) {
      const prof = usersNetProfiles.value.find((p) => p.id === pid);
      const ok = await openConfirm(
        `Imposer « ${prof ? prof.name : pid} » à ${u.username} ?`,
        "L'utilisateur ne pourra plus changer de profil réseau, et son conteneur sera recréé.",
        false,
        "Imposer",
      );
      if (!ok) {
        retablir();
        return;
      }
    }
    const r = await http.requete(
      `/api/admin/users/${u.id}/network-profile`,
      { method: "POST" },
      { json: { profile_id: pid || null }, schema: schemaObjet },
    );
    if (r.type !== "ok") {
      retablir();
      signalerEchec(ctx, r, "Profil réseau non modifié : demandez à votre administrateur.", {
        detail: true,
        ...AMBIGU,
      });
      return;
    }
    const d = r.valeur;
    u.forced_network_profile_id =
      typeof d["forced_network_profile_id"] === "string" ? d["forced_network_profile_id"] : "";
    u.network_profile_id =
      typeof d["network_profile_id"] === "string" && d["network_profile_id"]
        ? d["network_profile_id"]
        : u.network_profile_id;
    showToast(pid ? `${u.username} : profil imposé` : `${u.username} : choix rendu`, "success");
  }

  // ── Réinitialisation du mot de passe ─────────────────────────────────────
  const resetTarget: Ref<CompteConsole | null> = ref(null);
  const newPasswordInput = ref("");
  const resetCibles: Ref<CompteConsole[]> = ref([]);
  function openResetModal(u: CompteConsole): void {
    if (u.has_local_password === false) return;
    resetCibles.value = [];
    resetTarget.value = u;
    newPasswordInput.value = "";
  }
  /** Un compte à la fois : un mot de passe temporaire commun ouvrirait chaque compte aux autres titulaires. */
  function reinitialiserSelection(): void {
    const cibles = autresQueMoi();
    if (cibles.length !== 1 || cibles[0]?.has_local_password === false) return;
    resetCibles.value = [];
    resetTarget.value = cibles[0] ?? null;
    newPasswordInput.value = "";
  }
  function fermerReset(): void {
    resetTarget.value = null;
    resetCibles.value = [];
  }
  const resetLibelle = computed(() =>
    resetCibles.value.length ? `${resetCibles.value.length} comptes` : (resetTarget.value?.username ?? ""),
  );
  async function confirmReset(): Promise<void> {
    const cibles = resetCibles.value.length
      ? resetCibles.value
      : resetTarget.value
        ? [resetTarget.value]
        : [];
    if (!cibles.length || !newPasswordInput.value) return;
    let echecs = 0;
    let detail: string | null = null;
    for (const cible of cibles) {
      const r = await http.requete(
        "/api/admin/reset-password",
        { method: "POST" },
        { json: { target_id: cible.id, new_password: newPasswordInput.value } },
      );
      if (r.type !== "ok") {
        echecs += 1;
        detail =
          messageEchecAdmin(r, "Réinitialisation impossible : demandez à votre administrateur.", {
            detail: true,
          }) ?? detail;
      }
    }
    if (!echecs) {
      showToast(cibles.length > 1 ? `Mot de passe changé pour ${cibles.length} comptes` : "Ok");
      fermerReset();
      newPasswordInput.value = "";
    } else if (detail !== null) {
      showToast(cibles.length > 1 ? `${echecs} échec(s) : ${detail}` : detail, "error");
    }
  }

  // ── Groupes ──────────────────────────────────────────────────────────────
  const groupEdit: Ref<EditionGroupe | null> = ref(null);
  const groupEditFiltre = ref("");

  async function loadGroups(): Promise<void> {
    await suivreChargement(
      "loadGroups",
      async () => {
        const r = await http.requete("/api/admin/groups", {}, { schema: schemaReponseGroupesConsole });
        if (r.type !== "ok") return false;
        groupsList.value = r.valeur.groups;
        return true;
      },
      () => loadGroups(),
    );
  }
  const instantaneGroupe = (ed: EditionGroupe): string =>
    JSON.stringify({
      name: ed.name.trim(),
      description: ed.description.trim(),
      llm: chargeAcces(ed).body,
      membres: [...ed.membres].sort((a, b) => a - b),
    });
  const groupEditOpen = (g: GroupeAffiche | null): boolean =>
    !!groupEdit.value && groupEdit.value.id === (g ? g.id : null);
  const closeGroupEdit = (): void => {
    groupEdit.value = null;
  };
  /** Déplie l'éditeur d'un groupe, ou d'un nouveau groupe (`null`) ; un second clic le replie. */
  function toggleGroupEdit(g: GroupeAffiche | null): void {
    if (groupEditOpen(g)) {
      closeGroupEdit();
      return;
    }
    const ed: EditionGroupe = {
      id: g ? g.id : null,
      name: g ? g.name : "",
      description: g ? g.description || "" : "",
      ...formulaireAcces(g ? g.llm_engine_keys : null, g ? g.llm_can_manage_models : null),
      membres: g ? usersList.value.filter((u) => u.group_ids.includes(g.id)).map((u) => u.id) : [],
      saving: false,
      _orig: "",
    };
    ed._orig = instantaneGroupe(ed);
    groupEdit.value = ed;
    groupEditFiltre.value = "";
    void loadAdmLlmAccessOptions(true);
    void ctx.nextTick().then(() => {
      document.querySelector<HTMLInputElement>(`#group-edit-${g ? g.id : "nouveau"} input`)?.focus();
    });
  }
  const groupEditDirty = computed(
    () => !!groupEdit.value && instantaneGroupe(groupEdit.value) !== groupEdit.value._orig,
  );
  /** Comptes de l'éditeur de groupe, filtrés par nom. */
  const groupEditComptes = computed(() => {
    const q = groupEditFiltre.value.trim().toLowerCase();
    return q ? usersList.value.filter((u) => u.username.toLowerCase().includes(q)) : usersList.value;
  });
  /** Membres cochés qui ont leur propre règle : elle passe avant celle du groupe. */
  const groupEditReglesPropres = computed(() => {
    const ed = groupEdit.value;
    if (!ed) return [];
    return usersList.value
      .filter(
        (u) => ed.membres.includes(u.id) && (u.llm_engine_keys !== null || u.llm_can_manage_models !== null),
      )
      .map((u) => {
        const quoi = [
          u.llm_engine_keys !== null ? "serveurs" : "",
          u.llm_can_manage_models !== null ? "modèles" : "",
        ];
        return `${u.username} (${quoi.filter(Boolean).join(", ")})`;
      });
  });
  /** Un seul Enregistrer : nom et description, accès, puis un PUT par compte dont l'appartenance change. */
  async function saveGroupEdit(): Promise<void> {
    const ed = groupEdit.value;
    if (!ed || ed.saving || !ed.name.trim() || !groupEditDirty.value) return;
    const o = objet(JSON.parse(ed._orig));
    ed.saving = true;
    let gid = ed.id;
    if (gid === null || ed.name.trim() !== o["name"] || ed.description.trim() !== o["description"]) {
      const r = await http.requete(
        gid === null ? "/api/admin/groups" : `/api/admin/groups/${gid}`,
        { method: gid === null ? "POST" : "PUT" },
        { json: { name: ed.name.trim(), description: ed.description.trim() }, schema: schemaObjet },
      );
      if (r.type !== "ok") {
        signalerEchec(ctx, r, "Groupe non enregistré", { detail: true, ...AMBIGU });
        ed.saving = false;
        return;
      }
      if (gid === null) gid = typeof r.valeur["id"] === "number" ? r.valeur["id"] : null;
    }
    if (gid === null) {
      ed.saving = false;
      showToast("Groupe non confirmé : vérifiez la liste des groupes.", "warning");
      await loadGroups();
      return;
    }
    const nouveau = ed.id === null;
    ed.id = gid;
    let ok = await enregistrerAcces(`/api/admin/groups/${gid}/llm-access`, ed);
    const avant = new Set(Array.isArray(o["membres"]) ? (o["membres"] as number[]) : []);
    for (const u of usersList.value) {
      if (!ok) break;
      const dedans = ed.membres.includes(u.id);
      if (dedans === avant.has(u.id)) continue;
      const ids = dedans ? [...u.group_ids, gid] : u.group_ids.filter((x) => x !== gid);
      ok = !!(await appelEdition(`/api/admin/users/${u.id}/groups`, "PUT", { group_ids: ids }, u.username));
    }
    ed.saving = false;
    await loadGroups();
    await loadUsers();
    if (ok) {
      closeGroupEdit();
      showToast(nouveau ? "Groupe créé" : "Groupe modifié");
    }
  }
  async function confirmDeleteGroup(g: GroupeAffiche): Promise<void> {
    const ok = await openConfirm(
      `Supprimer "${g.name}" ?`,
      `Les ${g.member_count} membre(s) seront désaffectés.`,
      true,
    );
    if (!ok) return;
    const r = await http.requete(`/api/admin/groups/${g.id}`, { method: "DELETE" });
    if (r.type === "ok") {
      if (groupEditOpen(g)) closeGroupEdit();
      await loadGroups();
      await loadUsers();
      showToast("Groupe supprimé");
    } else
      signalerEchec(ctx, r, "Suppression impossible : demandez à votre administrateur.", {
        ambigu: "Suppression non confirmée : vérifiez la liste des groupes.",
      });
  }

  // ── Éditeur de compte en ligne ───────────────────────────────────────────
  const userEdit: Ref<EditionCompte | null> = ref(null);
  const ROLES_PAR_NIVEAU = [
    { value: "admin", label: "Administrateur" },
    { value: "moderator", label: "Modérateur" },
    { value: "user", label: "Utilisateur" },
  ];
  const admRoleLabel = (u: CompteConsole): string =>
    ROLES_PAR_NIVEAU.find((r) => r.value === roleDe(u))?.label ?? "Utilisateur";
  const rolesRetrogradables = (u: CompteConsole): { value: string; label: string }[] =>
    ROLES_PAR_NIVEAU.slice(ROLES_PAR_NIVEAU.findIndex((r) => r.value === roleDe(u)));
  function admNetProfileName(id: string): string {
    const p = usersNetProfiles.value.find((x) => x.id === id);
    return p ? p.name : id || "—";
  }
  function machinesAutorisees(u: CompteConsole): string[] {
    const ts = usersDesktopTargets.value;
    if (u.is_admin === 1) return ts.map((t) => t.name);
    return ts
      .filter((t) => t.access !== "list" || (t.allowed_users || []).includes(u.username))
      .map((t) => t.name);
  }
  function admDesktopLabel(u: CompteConsole): string {
    const total = usersDesktopTargets.value.length;
    if (!total) return "—";
    const n = machinesAutorisees(u).length;
    return n === total ? "Toutes" : n ? `${n} / ${total}` : "Aucune";
  }
  function admDesktopTitle(u: CompteConsole): string {
    if (u.is_admin === 1) return "Administrateur : toutes les machines";
    const noms = machinesAutorisees(u);
    return noms.length ? noms.join(", ") : "Aucune machine pilotable";
  }
  function instantaneEdition(ed: EditionCompte): string {
    return JSON.stringify({
      role: ed.role,
      groups: [...ed.groups].sort(),
      llm: chargeAcces(ed).body,
      quota: ed.quota,
      network: ed.network,
      desktop: [...ed.desktop].sort(),
    });
  }
  /** Accès par jeton du compte (jetons personnels, applications OAuth) : tout se coupe d'un geste. */
  async function loadUserAccess(id: number): Promise<void> {
    const r = await http.requete(`/api/admin/users/${id}/access`, {}, { schema: schemaReponseAccesCompte });
    if (r.type === "ok") {
      if (userEdit.value && userEdit.value.id === id)
        userEdit.value = { ...userEdit.value, access: r.valeur };
    } else signalerLecture(ctx, r, "Accès par jeton indisponibles : demandez à votre administrateur.");
  }
  async function revokeUserAccess(u: CompteConsole): Promise<void> {
    const ok = await openConfirm(
      "Révoquer les accès par jeton ?",
      `Tous les jetons personnels et applications autorisées de ${u.username} seront révoqués.`,
      true,
      "Révoquer",
    );
    if (!ok) return;
    const r = await http.requete(`/api/admin/users/${u.id}/access/revoke`, { method: "POST" });
    if (r.type === "ok") {
      showToast("Accès par jeton révoqués.");
      void loadUserAccess(u.id);
    } else signalerEchec(ctx, r, "Révocation impossible : demandez à votre administrateur.");
  }
  /** Date de désactivation en infobulle, avec l'auteur quand c'est un administrateur. */
  function titreDesactivation(u: CompteConsole): string {
    const quand = heureLocale(u.suspended_at);
    return u.suspended_by === "admin" ? `${quand} · par un administrateur` : quand;
  }
  /** Désactive ou réactive un compte après confirmation ; un refus du serveur (400, 409) s'affiche avec son message. */
  async function changerDesactivation(u: CompteConsole, desactiver: boolean): Promise<void> {
    const ok = desactiver
      ? await openConfirm(
          `Désactiver ${u.username} ?`,
          "Ce compte ne pourra plus se connecter. Ses sessions sont fermées, ses jetons et ses accès d'applications sont révoqués, ses routines sont bloquées, ses données sont conservées.",
          true,
          "Désactiver",
        )
      : await openConfirm(
          `Réactiver ${u.username} ?`,
          "Ce compte pourra de nouveau se connecter.",
          false,
          "Réactiver",
        );
    if (!ok) return;
    const action = desactiver ? "suspend" : "unsuspend";
    const r = await http.requete(
      `/api/admin/users/${u.id}/${action}`,
      { method: "POST" },
      { schema: schemaSuspension },
    );
    if (r.type !== "ok") {
      signalerEchec(ctx, r, "Mise à jour du compte impossible : demandez à votre administrateur.", {
        detail: true,
        ...AMBIGU,
      });
      return;
    }
    const propage = desactiver ? (r.valeur.propagated ?? true) : true;
    if (propage) showToast(`${u.username} : ${desactiver ? "compte désactivé" : "compte réactivé"}`);
    else
      showToast(
        `${u.username} : compte désactivé ; ses tâches en cours s'arrêteront à leur prochaine étape.`,
        "warning",
      );
    await loadUsers();
  }
  const userEditOpen = (u: CompteConsole): boolean => !!(userEdit.value && userEdit.value.id === u.id);
  const closeUserEdit = (): void => {
    userEdit.value = null;
  };
  function toggleUserEdit(u: CompteConsole): void {
    if (userEditOpen(u)) {
      closeUserEdit();
      return;
    }
    const ed: EditionCompte = {
      id: u.id,
      user: u,
      saving: false,
      role: roleDe(u),
      groups: u.group_ids ? [...u.group_ids] : [],
      ...formulaireAcces(u.llm_engine_keys, u.llm_can_manage_models),
      quota: Number(u.sandbox_quota_mb) || 0,
      network: u.forced_network_profile_id || "",
      desktop: usersDesktopTargets.value
        .filter((t) => t.access === "list" && (t.allowed_users || []).includes(u.username))
        .map((t) => t.name),
      _orig: "",
    };
    ed._orig = instantaneEdition(ed);
    userEdit.value = ed;
    userEditFiltreGroupes.value = "";
    void loadAdmLlmAccessOptions(true);
    void loadUserAccess(u.id);
    void ctx.nextTick().then(() => {
      const el =
        document.querySelector<HTMLElement>(`#user-edit-${u.id} [data-user-edit-first]`) ??
        document.querySelector<HTMLInputElement | HTMLSelectElement>(
          `#user-edit-${u.id} input, #user-edit-${u.id} select`,
        );
      if (el && !(el as HTMLInputElement).disabled) el.focus();
    });
  }
  const userEditDirty = computed(
    () => !!userEdit.value && instantaneEdition(userEdit.value) !== userEdit.value._orig,
  );
  const userEditFiltreGroupes = ref("");
  /** Groupes de l'éditeur de compte, filtrés par nom. */
  const userEditGroupes = computed(() => {
    const q = userEditFiltreGroupes.value.trim().toLowerCase();
    return q ? groupsList.value.filter((g) => g.name.toLowerCase().includes(q)) : groupsList.value;
  });
  const userEditResultat = computed((): ResultatAcces | null => {
    const ed = userEdit.value;
    return ed ? resultatAcces(chargeAcces(ed).body, ed.groups, ed.role === "admin") : null;
  });

  async function appelEdition(
    url: string,
    methode: string,
    corps: unknown,
    quoi: string,
  ): Promise<Record<string, unknown> | null> {
    const r = await http.requete(url, { method: methode }, { json: corps, schema: schemaObjet });
    if (r.type === "ok") return r.valeur;
    signalerEchec(ctx, r, `${quoi} : échec`, { detail: true, ...AMBIGU });
    return null;
  }

  /** Les listes `allowed_users` vivent dans config.json : le formulaire Connexions chargé doit les reprendre, sans se croire modifié. */
  function synchroniserFormulaireMachines(cibles: unknown): void {
    if (!Array.isArray(cibles)) return;
    const machines = cibles as { name: string; os: string; access: string; allowed_users: string[] }[];
    usersDesktopTargets.value = machines;
    const form = e.configForm.value?.desktop?.targets;
    if (!Array.isArray(form)) return;
    const etaitPropre =
      e.adminPristine.value.config === null || e.adminPristine.value.config === lien.storeSnapshot("config");
    for (const t of form) {
      const n = machines.find((x) => x.name === t.name);
      if (n) t.allowed_users = [...(n.allowed_users || [])];
    }
    const brutes = lireChemin(e.configRaw, "desktop.targets");
    if (brutes.found && Array.isArray(brutes.value)) {
      for (const t of brutes.value as { name?: string; allowed_users?: string[] }[]) {
        const n = machines.find((x) => x.name === t.name);
        if (n) t.allowed_users = [...(n.allowed_users || [])];
      }
    }
    if (etaitPropre) lien.markAdminStoreClean("config");
  }

  /** Un seul Enregistrer n'envoie que ce qui a changé, dans l'ordre rôle, groupes, inférence, quota, réseau, machines. */
  async function saveUserEdit(): Promise<void> {
    const ed = userEdit.value;
    if (!ed || ed.saving || !userEditDirty.value) return;
    const u = ed.user;
    const o = objet(JSON.parse(ed._orig));
    const quota = parseInt(String(ed.quota), 10);
    if (isNaN(quota) || quota < 0) {
      showToast("Quota invalide", "error");
      return;
    }
    if (ed.network && ed.network !== o["network"]) {
      const prof = usersNetProfiles.value.find((p) => p.id === ed.network);
      const ok = await openConfirm(
        `Imposer « ${prof ? prof.name : ed.network} » à ${u.username} ?`,
        "Son profil réseau sera verrouillé et son conteneur recréé.",
        false,
        "Imposer",
      );
      if (!ok) return;
    }
    ed.saving = true;
    const base = `/api/admin/users/${u.id}`;
    let ok = true;
    if (ok && ed.role !== o["role"])
      ok = !!(await appelEdition(`${base}/role`, "POST", { role: ed.role }, "Rôle"));
    if (ok && JSON.stringify([...ed.groups].sort()) !== JSON.stringify(o["groups"]))
      ok = !!(await appelEdition(`${base}/groups`, "PUT", { group_ids: ed.groups }, "Groupes"));
    if (ok) ok = await enregistrerAcces(`${base}/llm-access`, ed);
    if (ok && quota !== o["quota"])
      ok = !!(await appelEdition(`${base}/sandbox-quota`, "POST", { quota_mb: quota }, "Quota"));
    if (ok && ed.network !== o["network"])
      ok = !!(await appelEdition(
        `${base}/network-profile`,
        "POST",
        { profile_id: ed.network || null },
        "Réseau",
      ));
    if (ok && JSON.stringify([...ed.desktop].sort()) !== JSON.stringify(o["desktop"])) {
      const r = await appelEdition(`${base}/desktop-targets`, "PUT", { targets: ed.desktop }, "Machines");
      ok = !!r;
      if (r) synchroniserFormulaireMachines(r["desktop_targets"]);
    }
    ed.saving = false;
    await loadUsers();
    if (ok) {
      closeUserEdit();
      showToast(`${u.username} : réglages enregistrés`);
    }
  }

  return {
    usersList,
    usersNetProfiles,
    usersDesktopTargets,
    usersSearch,
    usersSort,
    usersFilters,
    toggleUsersFilter,
    comptesSelection,
    comptesChoisis,
    pageEntiereChoisie,
    toggleCompteChoisi,
    toggleToutesChoisies,
    viderSelectionComptes,
    ajouterSelectionAuGroupe,
    supprimerSelection,
    reinitialiserSelection,
    resetCibles,
    resetLibelle,
    fermerReset,
    usersPage,
    usersPageCount,
    pagedUsers,
    filteredSortedUsers,
    toggleUsersSort,
    loadUsers,
    deleteUser,
    setUserSandboxQuota,
    setUserNetworkProfile,
    resetTarget,
    newPasswordInput,
    openResetModal,
    confirmReset,
    groupsList,
    loadGroups,
    regleGroupe,
    groupEdit,
    groupEditFiltre,
    groupEditOpen,
    toggleGroupEdit,
    closeGroupEdit,
    groupEditDirty,
    groupEditComptes,
    groupEditReglesPropres,
    saveGroupEdit,
    confirmDeleteGroup,
    admLlmAccessOptions,
    loadAdmLlmAccessOptions,
    admLlmAccessServersLabel,
    admLlmAccessServersTitle,
    admLlmAccessManageLabel,
    admLlmAccessManageTitle,
    admLlmAccessServersVia,
    admLlmAccessManageVia,
    userEdit,
    userEditDirty,
    userEditFiltreGroupes,
    userEditGroupes,
    userEditResultat,
    userEditOpen,
    toggleUserEdit,
    closeUserEdit,
    saveUserEdit,
    revokeUserAccess,
    titreDesactivation,
    changerDesactivation,
    admRoleLabel,
    rolesRetrogradables,
    admNetProfileName,
    admDesktopLabel,
    admDesktopTitle,
    mentionSuppression: MENTION_SUPPRESSION,
  };
}
