<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/PageComptes.vue — pages Comptes et Groupes. -->
<script setup lang="ts">
import type { CompteConsole } from "@elpis/contracts";
import { computed } from "vue";

import { domaineAdmin } from "../../features/admin/domaine";
import type { GroupeAffiche } from "../../features/admin/etat";
import EditeurGroupe from "./EditeurGroupe.vue";

const adm = domaineAdmin();

const OPTIONS_SERVEURS = [
  ["inherit", "Groupes", "Suit ses groupes ; sans règle de groupe, tous"],
  ["all", "Tous", "Tous les serveurs, y compris ceux ajoutés plus tard"],
  ["list", "Liste", "Seulement les serveurs cochés"],
] as const;
const OPTIONS_MODELES = [
  ["inherit", "Groupes", "Suit ses groupes ; sans règle de groupe, autorisé"],
  ["allow", "Oui", "Peut charger et décharger les modèles"],
  ["deny", "Non", "Ne peut ni charger ni décharger"],
] as const;
const ORDRE_TITRE =
  "Règle du compte d'abord ; sinon les groupes s'additionnent ; sans règle, tout est ouvert. Modèles : un seul groupe à Oui suffit.";

/** Groupes du fournisseur SSO qui remplissent chaque groupe Elpis (correspondances des sources actives ou non). */
const ssoParGroupe = computed(() => {
  const m = new Map<number, string[]>();
  for (const p of adm.authEtat?.providers ?? [])
    if (p.group_map.enabled)
      for (const x of p.group_map.map) m.set(x.group_id, [...(m.get(x.group_id) ?? []), x.external]);
  return m;
});
const colonneSso = computed(() => ssoParGroupe.value.size > 0);

const serveursDuGroupe = (g: GroupeAffiche): string =>
  g.llm_engine_keys === null
    ? "Sans règle"
    : g.llm_engine_keys.includes("*")
      ? "Tous"
      : g.llm_engine_keys
          .map((k) => adm.admLlmAccessOptions.find((o) => o.key === k)?.label ?? k)
          .join(", ") || "Aucun";
const modelesDuGroupe = (g: GroupeAffiche): string =>
  g.llm_can_manage_models === null ? "Sans règle" : g.llm_can_manage_models ? "Oui" : "Non";

/** Colonne « Connexion » : seulement si un fournisseur est configuré ou si un compte porte une identité externe. */
const colonneConnexion = computed(
  () => (adm.authEtat?.providers.length ?? 0) > 0 || adm.usersList.some((u) => u.identity),
);

const COLONNES = [
  { champ: "username", label: "Compte", titre: "" },
  { champ: "role", label: "Rôle", titre: "" },
  { champ: "group_names", label: "Groupes", titre: "" },
  { champ: "servers", label: "Serveurs", titre: "Serveurs d'inférence utilisables" },
  { champ: "models", label: "Modèles", titre: "Charger / décharger les modèles" },
  { champ: "sandbox", label: "Sandbox", titre: "" },
  { champ: "machines", label: "Machines", titre: "Machines desktop pilotables" },
] as const;
const FILTRES = [
  { id: "admin", label: "Admins" },
  { id: "sans-groupe", label: "Sans groupe" },
] as const;

const ariaTri = (champ: string): "ascending" | "descending" | "none" =>
  adm.usersSort.field !== champ ? "none" : adm.usersSort.dir > 0 ? "ascending" : "descending";

/** Libellé de connexion : « Locale », ou le fournisseur (son libellé, à défaut son identifiant) et l'identifiant externe. */
function connexion(u: CompteConsole): { fournisseur: string; identifiant: string } {
  const i = u.identity;
  if (!i) return { fournisseur: "Locale", identifiant: "" };
  const p = adm.authEtat?.providers.find((x) => x.id === i.provider_id);
  return { fournisseur: p?.label ?? i.provider_id, identifiant: i.ext_username ?? "" };
}

function ajouterAuGroupe(ev: Event): void {
  const sel = ev.target instanceof HTMLSelectElement ? ev.target : null;
  const id = Number(sel?.value);
  if (sel) sel.value = "";
  if (id) void adm.ajouterSelectionAuGroupe(id);
}
</script>

<template>
  <div v-if="['accounts', 'groups'].includes(adm.adminTab)" class="animate-[fadeIn_0.2s]">
    <div class="space-y-6 min-w-0">
      <section v-if="adm.adminTab === 'accounts'" id="accounts" class="adm-card scroll-mt-32">
        <header class="adm-card__head">
          <i class="ph ph-user-circle adm-card__icon" aria-hidden="true"></i>
          <div>
            <h3 class="adm-card__title">
              Comptes <span class="font-normal text-slate-500">· {{ adm.filteredSortedUsers.length }}</span>
            </h3>
          </div>
        </header>

        <div class="adm-users__outils">
          <div class="adm-users__puces" role="group" aria-label="Filtrer les comptes">
            <button
              v-for="f in FILTRES"
              :key="f.id"
              type="button"
              class="adm-chip"
              :data-filtre="f.id"
              :aria-pressed="adm.usersFilters.includes(f.id) ? 'true' : 'false'"
              @click="adm.toggleUsersFilter(f.id)"
            >
              {{ f.label }}
            </button>
          </div>
          <div
            v-if="adm.comptesChoisis.length"
            class="adm-users__masse"
            role="toolbar"
            aria-label="Actions groupées"
            data-actions-groupees
          >
            <span class="text-sm" role="status">{{ adm.comptesChoisis.length }} sélectionné(s)</span>
            <select
              class="set-select"
              aria-label="Ajouter au groupe"
              data-masse-groupe
              @change="ajouterAuGroupe($event)"
            >
              <option value="">Ajouter au groupe…</option>
              <option v-for="g in adm.groupsList" :key="g.id" :value="g.id">{{ g.name }}</option>
            </select>
            <button
              type="button"
              class="adm-btn adm-tool"
              data-masse-reset
              :disabled="
                adm.comptesChoisis.length !== 1 || adm.comptesChoisis[0]?.has_local_password === false
              "
              :title="
                adm.comptesChoisis.length !== 1
                  ? 'Un compte à la fois'
                  : adm.comptesChoisis[0]?.has_local_password === false
                    ? 'Ce compte n\'a pas de mot de passe local'
                    : undefined
              "
              @click="adm.reinitialiserSelection"
            >
              <i class="ph ph-key" aria-hidden="true"></i> Réinitialiser
            </button>
            <button
              type="button"
              class="adm-btn adm-tool"
              data-masse-supprimer
              @click="adm.supprimerSelection"
            >
              <i class="ph ph-trash" aria-hidden="true"></i> Supprimer
            </button>
            <button type="button" class="adm-btn adm-btn--quiet" @click="adm.viderSelectionComptes">
              Désélectionner
            </button>
          </div>
        </div>

        <div v-if="!adm.filteredSortedUsers.length && !adm.chargementPage.echecs.length" class="px-5">
          <p class="adm-empty">
            {{ adm.usersSearch ? "Aucun compte ne correspond au filtre." : "Aucun compte enregistré." }}
          </p>
        </div>

        <div v-else-if="adm.filteredSortedUsers.length" class="overflow-x-auto">
          <table class="adm-users w-full text-sm text-left">
            <thead class="text-slate-500 text-xs">
              <tr>
                <th scope="col" class="adm-users__sel">
                  <input
                    type="checkbox"
                    data-comptes-tout
                    aria-label="Sélectionner les comptes de la page"
                    :checked="adm.pageEntiereChoisie"
                    @change="adm.toggleToutesChoisies"
                  />
                </th>
                <th
                  v-for="c in COLONNES"
                  :key="c.champ"
                  scope="col"
                  class="px-3 py-2.5"
                  :title="c.titre"
                  :aria-sort="ariaTri(c.champ)"
                >
                  <button
                    type="button"
                    class="flex items-center gap-1 hover:text-slate-800 transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500/40 rounded"
                    :data-tri="c.champ"
                    @click="adm.toggleUsersSort(c.champ)"
                  >
                    {{ c.label }}
                    <i
                      class="ph text-[10px]"
                      :class="
                        adm.usersSort.field === c.champ
                          ? adm.usersSort.dir > 0
                            ? 'ph-caret-up'
                            : 'ph-caret-down'
                          : 'ph-caret-up-down text-slate-300'
                      "
                      aria-hidden="true"
                    ></i>
                  </button>
                </th>
                <th
                  v-if="colonneConnexion"
                  scope="col"
                  class="px-3 py-2.5"
                  title="Mot de passe local ou SSO OpenID Connect"
                >
                  Connexion
                </th>
                <th scope="col" class="px-5 py-2.5"><span class="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              <template v-for="u in adm.pagedUsers" :key="u.id">
                <tr
                  :class="adm.userEditOpen(u) ? 'adm-users__open' : 'hover:bg-slate-50'"
                  class="transition-colors"
                >
                  <td class="adm-users__sel">
                    <input
                      type="checkbox"
                      data-compte-choisi
                      :aria-label="'Sélectionner ' + u.username"
                      :checked="adm.comptesSelection.includes(u.id)"
                      @change="adm.toggleCompteChoisi(u.id)"
                    />
                  </td>
                  <td class="px-3 py-2.5">
                    <div class="flex items-center gap-3">
                      <img
                        v-if="u.avatar"
                        :src="'/avatars/' + u.avatar"
                        alt=""
                        class="w-7 h-7 rounded-full object-cover"
                      />
                      <div
                        v-else
                        class="w-7 h-7 rounded-full bg-blue-100 flex items-center justify-center text-[11px] font-bold text-blue-700"
                        aria-hidden="true"
                      >
                        {{ u.username.substring(0, 2).toUpperCase() }}
                      </div>
                      <div class="min-w-0">
                        <div class="font-medium text-slate-800 truncate">
                          {{ u.username
                          }}<span v-if="u.id === adm.user.id" class="adm-users__muted font-normal">
                            · vous</span
                          >
                        </div>
                        <div class="adm-users__muted font-mono">#{{ u.id }}</div>
                        <span
                          v-if="u.suspended_at"
                          class="adm-pill adm-pill--warn"
                          data-compte-desactive
                          :title="adm.titreDesactivation(u)"
                          >Désactivé</span
                        >
                      </div>
                    </div>
                  </td>
                  <td class="px-3 py-2.5">
                    <span v-if="u.is_admin === 1" class="adm-pill elpis-role-admin-badge">{{
                      adm.admRoleLabel(u)
                    }}</span>
                    <span v-else-if="u.is_admin === 2" class="adm-pill adm-pill--mod">{{
                      adm.admRoleLabel(u)
                    }}</span>
                    <span v-else class="text-xs text-slate-600">{{ adm.admRoleLabel(u) }}</span>
                  </td>
                  <td class="px-3 py-2.5">
                    <div v-if="u.group_names" class="flex flex-wrap gap-1">
                      <span v-for="g in u.group_names.split(', ')" :key="g" class="adm-pill">{{ g }}</span>
                    </div>
                    <span v-else class="adm-users__muted">—</span>
                  </td>
                  <td class="px-3 py-2.5" data-llm-servers :title="adm.admLlmAccessServersTitle(u)">
                    <div class="adm-acces">
                      <span class="adm-acces__val">{{ adm.admLlmAccessServersLabel(u) }}</span>
                      <span
                        class="adm-acces__via"
                        :class="{ 'is-propre': u.llm_engine_source === 'user' }"
                        data-origine
                        >{{ adm.admLlmAccessServersVia(u) }}</span
                      >
                    </div>
                  </td>
                  <td class="px-3 py-2.5" data-llm-manage :title="adm.admLlmAccessManageTitle(u)">
                    <div class="adm-acces">
                      <span class="adm-acces__val">{{ adm.admLlmAccessManageLabel(u) }}</span>
                      <span
                        class="adm-acces__via"
                        :class="{ 'is-propre': u.llm_manage_source === 'user' }"
                        data-origine
                        >{{ adm.admLlmAccessManageVia(u) }}</span
                      >
                    </div>
                  </td>
                  <td class="px-3 py-2.5 whitespace-nowrap">
                    <div
                      class="text-xs tabular-nums"
                      :class="
                        u.sandbox_quota_mb > 0 && u.sandbox_used_mb / u.sandbox_quota_mb >= 0.9
                          ? 'text-red-600 font-semibold'
                          : 'text-slate-700'
                      "
                    >
                      {{ u.sandbox_used_mb || 0 }} /
                      {{ u.sandbox_quota_mb > 0 ? u.sandbox_quota_mb + " Mo" : "illimité" }}
                    </div>
                    <div
                      class="adm-users__muted flex items-center gap-1"
                      :title="
                        u.forced_network_profile_id
                          ? 'Profil réseau imposé'
                          : 'Profil réseau choisi par le compte'
                      "
                    >
                      <i v-if="u.forced_network_profile_id" class="ph ph-lock-simple" aria-label="imposé"></i
                      >{{ adm.admNetProfileName(u.network_profile_id) }}
                    </div>
                  </td>
                  <td class="px-3 py-2.5" data-desktop :title="adm.admDesktopTitle(u)">
                    <span class="adm-pill">{{ adm.admDesktopLabel(u) }}</span>
                  </td>
                  <td v-if="colonneConnexion" class="px-3 py-2.5" data-connexion>
                    <span v-if="!u.identity" class="text-xs text-slate-600">{{
                      connexion(u).fournisseur
                    }}</span>
                    <template v-else>
                      <span class="adm-pill">{{ connexion(u).fournisseur }}</span>
                      <div v-if="connexion(u).identifiant" class="adm-users__muted font-mono truncate">
                        {{ connexion(u).identifiant }}
                      </div>
                    </template>
                  </td>
                  <td class="px-5 py-2.5">
                    <div class="flex items-center justify-end gap-1">
                      <button
                        type="button"
                        class="adm-btn adm-btn--quiet"
                        :aria-expanded="adm.userEditOpen(u) ? 'true' : 'false'"
                        :aria-controls="'user-edit-' + u.id"
                        @click="adm.toggleUserEdit(u)"
                      >
                        {{ adm.userEditOpen(u) ? "Fermer" : "Modifier" }}
                        <i
                          class="ph text-xs"
                          :class="adm.userEditOpen(u) ? 'ph-caret-up' : 'ph-caret-down'"
                          aria-hidden="true"
                        ></i>
                      </button>
                      <button
                        v-if="u.has_local_password !== false"
                        type="button"
                        class="adm-btn adm-btn--icon"
                        :title="'Mot de passe de ' + u.username"
                        :aria-label="'Réinitialiser le mot de passe de ' + u.username"
                        @click="adm.openResetModal(u)"
                      >
                        <i class="ph ph-key" aria-hidden="true"></i>
                      </button>
                      <button
                        v-if="u.identity && u.id !== adm.user.id"
                        type="button"
                        class="adm-btn adm-btn--icon"
                        data-detacher
                        :title="'Détacher ' + u.username + ' de son fournisseur : le compte redevient local'"
                        :aria-label="'Détacher ' + u.username"
                        @click="adm.detachOuvrir(u)"
                      >
                        <i class="ph ph-link-break" aria-hidden="true"></i>
                      </button>
                      <button
                        v-if="u.id !== adm.user.id"
                        type="button"
                        class="adm-btn adm-btn--icon adm-btn--danger-hover"
                        :title="'Supprimer ' + u.username + (u.identity ? '. ' + adm.mentionSuppression : '')"
                        :aria-label="'Supprimer ' + u.username"
                        @click="adm.deleteUser(u)"
                      >
                        <i class="ph ph-trash" aria-hidden="true"></i>
                      </button>
                    </div>
                  </td>
                </tr>
                <tr v-if="adm.userEdit && adm.userEditOpen(u)" :id="'user-edit-' + u.id">
                  <td :colspan="colonneConnexion ? 10 : 9" class="p-0">
                    <form
                      class="adm-user-edit"
                      role="group"
                      :aria-label="'Réglages de ' + u.username"
                      data-user-edit
                      @submit.prevent="adm.saveUserEdit"
                      @keydown.esc.stop="adm.closeUserEdit"
                    >
                      <div class="adm-user-edit__grid">
                        <section class="adm-form" aria-label="Compte">
                          <h4 class="adm-form__tete">Compte</h4>
                          <label class="adm-form__label" :for="'ue-role-' + u.id">Rôle</label>
                          <div v-if="u.role_managed" class="adm-form__ctrl" data-role-gere>
                            <div class="adm-form__ligne">
                              <select
                                v-if="adm.rolesRetrogradables(u).length > 1"
                                :id="'ue-role-' + u.id"
                                v-model="adm.userEdit.role"
                                :disabled="u.id === adm.user.id"
                                class="set-select"
                                data-user-edit-first
                              >
                                <option
                                  v-for="r in adm.rolesRetrogradables(u)"
                                  :key="r.value"
                                  :value="r.value"
                                >
                                  {{ r.label }}
                                </option>
                              </select>
                              <span v-else>{{ adm.admRoleLabel(u) }}</span>
                              <span
                                class="adm-pill"
                                title="Le rôle de ce compte est donné par un groupe de votre fournisseur d'identité. Vous pouvez seulement le rétrograder ; il sera recalculé à sa prochaine connexion."
                                >géré par le fournisseur</span
                              >
                            </div>
                          </div>
                          <div v-else class="adm-form__ctrl">
                            <select
                              :id="'ue-role-' + u.id"
                              v-model="adm.userEdit.role"
                              :disabled="u.id === adm.user.id"
                              class="set-select"
                              data-user-edit-first
                            >
                              <option value="user">Utilisateur</option>
                              <option value="moderator">Modérateur</option>
                              <option value="admin">Administrateur</option>
                            </select>
                          </div>
                          <span class="adm-form__label">Groupes</span>
                          <div class="adm-form__ctrl">
                            <input
                              v-model="adm.userEditFiltreGroupes"
                              type="search"
                              class="set-input"
                              placeholder="Filtrer les groupes…"
                              aria-label="Filtrer les groupes"
                            />
                            <div
                              class="adm-checks adm-checks--defile"
                              role="group"
                              aria-label="Groupes"
                              data-user-groupes
                            >
                              <div v-if="!adm.groupsList.length" class="adm-checks__empty">Aucun groupe</div>
                              <div v-else-if="!adm.userEditGroupes.length" class="adm-checks__empty">
                                Aucun groupe
                              </div>
                              <label v-for="g in adm.userEditGroupes" :key="g.id" class="adm-checks__item">
                                <input
                                  v-model="adm.userEdit.groups"
                                  type="checkbox"
                                  :value="g.id"
                                  class="w-4 h-4 rounded border-slate-300 text-blue-600"
                                />
                                <span class="truncate">{{ g.name }}</span>
                                <span class="adm-checks__meta" :title="adm.regleGroupe(g)">{{
                                  adm.regleGroupe(g)
                                }}</span>
                              </label>
                            </div>
                          </div>
                          <template v-if="u.id !== adm.user.id">
                            <span class="adm-form__label">État</span>
                            <div class="adm-form__ctrl" data-desactivation>
                              <div class="adm-form__ligne">
                                <span>{{ u.suspended_at ? "Désactivé" : "Actif" }}</span>
                                <button
                                  v-if="!u.suspended_at"
                                  type="button"
                                  class="adm-btn adm-btn--danger"
                                  data-desactiver
                                  @click="adm.changerDesactivation(u, true)"
                                >
                                  <i class="ph ph-prohibit" aria-hidden="true"></i> Désactiver
                                </button>
                                <button
                                  v-else
                                  type="button"
                                  class="adm-btn adm-tool"
                                  data-reactiver
                                  @click="adm.changerDesactivation(u, false)"
                                >
                                  <i class="ph ph-power" aria-hidden="true"></i> Réactiver
                                </button>
                              </div>
                            </div>
                          </template>
                        </section>

                        <section class="adm-form" aria-label="Inférence" data-llm-access>
                          <h4 class="adm-form__tete">Inférence</h4>
                          <span class="adm-form__label">Serveurs</span>
                          <div class="adm-form__ctrl" data-llm-access-servers>
                            <div
                              class="adm-seg adm-seg--sm adm-seg--plein"
                              role="group"
                              aria-label="Serveurs"
                            >
                              <button
                                v-for="o in OPTIONS_SERVEURS"
                                :key="o[0]"
                                type="button"
                                :title="o[2]"
                                :class="['adm-seg__btn', adm.userEdit.engineMode === o[0] ? 'is-active' : '']"
                                :aria-pressed="adm.userEdit.engineMode === o[0] ? 'true' : 'false'"
                                @click="adm.userEdit.engineMode = o[0]"
                              >
                                {{ o[1] }}
                              </button>
                            </div>
                            <div
                              v-if="adm.userEdit.engineMode === 'list'"
                              class="adm-checks"
                              data-llm-access-list
                            >
                              <div v-if="!adm.admLlmAccessOptions.length" class="adm-checks__empty">
                                Aucun serveur
                              </div>
                              <label
                                v-for="e in adm.admLlmAccessOptions"
                                :key="e.key"
                                class="adm-checks__item"
                                :title="e.base_url || e.provider_type"
                              >
                                <input
                                  v-model="adm.userEdit.engineKeys"
                                  type="checkbox"
                                  :value="e.key"
                                  class="w-4 h-4 rounded border-slate-300 text-blue-600"
                                />
                                <span class="truncate">{{ e.label }}</span>
                                <span class="adm-checks__meta">{{
                                  e.enabled ? e.provider_type : "désactivé"
                                }}</span>
                              </label>
                            </div>
                            <span
                              v-if="
                                adm.userEdit.engineMode === 'list' &&
                                adm.admLlmAccessOptions.length &&
                                !adm.userEdit.engineKeys.length
                              "
                              class="adm-field__warn"
                              >Aucun serveur coché : aucun accès</span
                            >
                          </div>
                          <span class="adm-form__label" title="Charger / décharger les modèles">Modèles</span>
                          <div class="adm-form__ctrl" data-llm-access-manage>
                            <div
                              class="adm-seg adm-seg--sm adm-seg--plein"
                              role="group"
                              aria-label="Gérer les modèles"
                            >
                              <button
                                v-for="o in OPTIONS_MODELES"
                                :key="o[0]"
                                type="button"
                                :title="o[2]"
                                :class="['adm-seg__btn', adm.userEdit.manage === o[0] ? 'is-active' : '']"
                                :aria-pressed="adm.userEdit.manage === o[0] ? 'true' : 'false'"
                                @click="adm.userEdit.manage = o[0]"
                              >
                                {{ o[1] }}
                              </button>
                            </div>
                          </div>
                          <template v-if="adm.userEditResultat">
                            <span class="adm-form__label">Résultat</span>
                            <div class="adm-form__ctrl">
                              <ul class="adm-resultat" data-resultat-acces>
                                <li
                                  v-for="r in adm.userEditResultat.serveurs"
                                  :key="r.cle"
                                  :class="{ 'is-non': !r.ok }"
                                >
                                  <i class="ph" :class="r.ok ? 'ph-check' : 'ph-x'" aria-hidden="true"></i>
                                  <span class="truncate"
                                    >{{ r.libelle
                                    }}<span class="sr-only">{{ r.ok ? " : ouvert" : " : fermé" }}</span></span
                                  >
                                  <span
                                    class="adm-resultat__via"
                                    :class="{ 'is-propre': r.via === 'Compte' }"
                                    >{{ r.ok ? r.via : "—" }}</span
                                  >
                                </li>
                                <li :class="{ 'is-non': !adm.userEditResultat.modeles.ok }">
                                  <i
                                    class="ph"
                                    :class="adm.userEditResultat.modeles.ok ? 'ph-check' : 'ph-x'"
                                    aria-hidden="true"
                                  ></i>
                                  <span title="Charger / décharger les modèles"
                                    >Modèles<span class="sr-only">{{
                                      adm.userEditResultat.modeles.ok ? " : autorisé" : " : interdit"
                                    }}</span></span
                                  >
                                  <span
                                    class="adm-resultat__via"
                                    :class="{ 'is-propre': adm.userEditResultat.modeles.via === 'Compte' }"
                                    >{{ adm.userEditResultat.modeles.via }}</span
                                  >
                                </li>
                              </ul>
                              <span class="adm-ordre" :title="ORDRE_TITRE"
                                >Ordre : <b>Compte</b> › <b>Groupes</b> › <b>Tout</b></span
                              >
                            </div>
                          </template>
                        </section>

                        <section class="adm-form" aria-label="Sandbox et machines">
                          <h4 class="adm-form__tete">Sandbox et machines</h4>
                          <label class="adm-form__label" :for="'ue-quota-' + u.id">Quota</label>
                          <div class="adm-form__ctrl">
                            <div class="adm-form__ligne">
                              <input
                                :id="'ue-quota-' + u.id"
                                v-model.number="adm.userEdit.quota"
                                type="number"
                                min="0"
                                step="512"
                                class="set-input adm-num--sm"
                                title="0 = illimité"
                              />
                              <span class="adm-unit">Mo · {{ u.sandbox_used_mb || 0 }} utilisés</span>
                            </div>
                          </div>
                          <label class="adm-form__label" :for="'ue-reseau-' + u.id">Réseau</label>
                          <div class="adm-form__ctrl">
                            <select
                              :id="'ue-reseau-' + u.id"
                              v-model="adm.userEdit.network"
                              class="set-select"
                              aria-label="Profil réseau imposé"
                            >
                              <option value="">Au choix du compte</option>
                              <option v-for="p in adm.usersNetProfiles" :key="p.id" :value="p.id">
                                {{ p.name }} (imposé)
                              </option>
                            </select>
                          </div>
                          <span class="adm-form__label">Machines</span>
                          <div class="adm-form__ctrl" data-desktop-access>
                            <div class="adm-checks" role="group" aria-label="Machines">
                              <div v-if="!adm.usersDesktopTargets.length" class="adm-checks__empty">
                                Aucune machine déclarée
                              </div>
                              <label
                                v-for="t in adm.usersDesktopTargets"
                                :key="t.name"
                                class="adm-checks__item"
                                :class="{ 'is-locked': t.access !== 'list' }"
                                :title="
                                  t.access !== 'list'
                                    ? 'Machine ouverte à tous (Connexions → Agents de contrôle)'
                                    : ''
                                "
                              >
                                <input
                                  v-if="t.access === 'list'"
                                  v-model="adm.userEdit.desktop"
                                  type="checkbox"
                                  :value="t.name"
                                  class="w-4 h-4 rounded border-slate-300 text-blue-600"
                                />
                                <input
                                  v-else
                                  type="checkbox"
                                  checked
                                  disabled
                                  class="w-4 h-4 rounded border-slate-300"
                                />
                                <span class="truncate">{{ t.name }}</span>
                                <span class="adm-checks__meta">{{
                                  t.access === "list" ? (t.os === "win" ? "Windows" : "Linux") : "ouverte"
                                }}</span>
                              </label>
                            </div>
                          </div>
                          <span class="adm-form__label" title="Jetons personnels et applications autorisées"
                            >Jetons</span
                          >
                          <div class="adm-form__ctrl" data-user-access>
                            <div class="adm-form__ligne">
                              <span v-if="!adm.userEdit.access" class="adm-users__muted">Chargement…</span>
                              <template v-else>
                                <span
                                  >{{ adm.userEdit.access.tokens.length }} jeton{{
                                    adm.userEdit.access.tokens.length > 1 ? "s" : ""
                                  }}
                                  · {{ adm.userEdit.access.grants.length }} application{{
                                    adm.userEdit.access.grants.length > 1 ? "s" : ""
                                  }}</span
                                >
                                <button
                                  v-if="
                                    adm.userEdit.access.tokens.length || adm.userEdit.access.grants.length
                                  "
                                  type="button"
                                  class="adm-btn adm-btn--quiet"
                                  title="Révoquer tous les jetons et applications autorisées"
                                  @click="adm.revokeUserAccess(u)"
                                >
                                  Tout révoquer
                                </button>
                              </template>
                            </div>
                          </div>
                        </section>
                      </div>
                      <div class="adm-user-edit__foot">
                        <span class="adm-users__muted">{{
                          adm.userEdit.role === "admin"
                            ? "Administrateur : accès complet"
                            : adm.userEditDirty
                              ? "Modifications non enregistrées"
                              : ""
                        }}</span>
                        <button type="button" class="adm-btn adm-btn--quiet" @click="adm.closeUserEdit">
                          Annuler
                        </button>
                        <button
                          type="submit"
                          class="adm-btn adm-btn--primary"
                          :disabled="!adm.userEditDirty || adm.userEdit.saving"
                        >
                          {{ adm.userEdit.saving ? "Enregistrement…" : "Enregistrer" }}
                        </button>
                      </div>
                    </form>
                  </td>
                </tr>
              </template>
            </tbody>
          </table>
        </div>

        <div
          v-if="adm.usersPageCount > 1"
          class="px-5 py-2.5 border-t border-slate-100 flex items-center justify-between"
        >
          <span class="text-xs text-slate-500"
            >Page {{ Math.min(adm.usersPage, adm.usersPageCount) }} sur {{ adm.usersPageCount }}</span
          >
          <div class="flex gap-1.5">
            <button
              :disabled="Math.min(adm.usersPage, adm.usersPageCount) <= 1"
              aria-label="Page précédente"
              type="button"
              class="adm-btn adm-btn--icon adm-tool"
              @click="adm.usersPage = Math.max(1, Math.min(adm.usersPage, adm.usersPageCount) - 1)"
            >
              <i class="ph ph-caret-left text-xs" aria-hidden="true"></i>
            </button>
            <button
              :disabled="Math.min(adm.usersPage, adm.usersPageCount) >= adm.usersPageCount"
              aria-label="Page suivante"
              type="button"
              class="adm-btn adm-btn--icon adm-tool"
              @click="
                adm.usersPage = Math.min(adm.usersPageCount, Math.min(adm.usersPage, adm.usersPageCount) + 1)
              "
            >
              <i class="ph ph-caret-right text-xs" aria-hidden="true"></i>
            </button>
          </div>
        </div>
      </section>

      <section v-if="adm.adminTab === 'groups'" id="groups" class="adm-card scroll-mt-32">
        <header class="adm-card__head">
          <i class="ph ph-users-three adm-card__icon" aria-hidden="true"></i>
          <div class="min-w-0">
            <h3 class="adm-card__title">
              Groupes
              <span v-if="adm.groupsList.length" class="font-normal text-slate-500"
                >· {{ adm.groupsList.length }}</span
              >
            </h3>
          </div>
          <div class="adm-card__actions">
            <button
              type="button"
              class="adm-btn adm-tool"
              :aria-expanded="adm.groupEditOpen(null) ? 'true' : 'false'"
              aria-controls="group-edit-nouveau"
              data-nouveau-groupe
              @click="adm.toggleGroupEdit(null)"
            >
              <i class="ph ph-plus" aria-hidden="true"></i> Nouveau groupe
            </button>
          </div>
        </header>

        <div v-if="adm.groupEditOpen(null)" id="group-edit-nouveau">
          <EditeurGroupe :groupe="null" :sso="[]" />
        </div>

        <p v-if="!adm.groupsList.length && !adm.groupEditOpen(null)" class="adm-empty px-5 py-4">
          Aucun groupe. Créez-en un pour régler l'accès de plusieurs comptes d'un coup.
        </p>
        <div v-else-if="adm.groupsList.length" class="overflow-x-auto">
          <table class="adm-users w-full text-sm text-left">
            <thead class="text-slate-500 text-xs">
              <tr>
                <th scope="col" class="px-5 py-2.5">Groupe</th>
                <th scope="col" class="px-3 py-2.5">Membres</th>
                <th scope="col" class="px-3 py-2.5" title="Serveurs d'inférence ouverts aux membres">
                  Serveurs
                </th>
                <th scope="col" class="px-3 py-2.5" title="Charger / décharger les modèles">Modèles</th>
                <th
                  v-if="colonneSso"
                  scope="col"
                  class="px-3 py-2.5"
                  title="Groupes du fournisseur SSO qui le remplissent"
                >
                  SSO
                </th>
                <th scope="col" class="px-5 py-2.5"><span class="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              <template v-for="g in adm.groupsList" :key="g.id">
                <tr
                  :class="adm.groupEditOpen(g) ? 'adm-users__open' : 'hover:bg-slate-50'"
                  class="transition-colors"
                  data-groupe
                >
                  <td class="px-5 py-2.5">
                    <div class="font-medium text-slate-800">{{ g.name }}</div>
                    <div v-if="g.description" class="adm-users__muted">{{ g.description }}</div>
                  </td>
                  <td class="px-3 py-2.5 tabular-nums">{{ g.member_count }}</td>
                  <td
                    class="px-3 py-2.5"
                    :class="{ 'adm-users__muted': g.llm_engine_keys === null }"
                    data-groupe-serveurs
                  >
                    {{ serveursDuGroupe(g) }}
                  </td>
                  <td
                    class="px-3 py-2.5"
                    :class="{ 'adm-users__muted': g.llm_can_manage_models === null }"
                    data-groupe-modeles
                  >
                    {{ modelesDuGroupe(g) }}
                  </td>
                  <td v-if="colonneSso" class="px-3 py-2.5">
                    <div v-if="ssoParGroupe.get(g.id)" class="flex flex-wrap gap-1">
                      <span v-for="x in ssoParGroupe.get(g.id)" :key="x" class="adm-pill font-mono">{{
                        x
                      }}</span>
                    </div>
                    <span v-else class="adm-users__muted">—</span>
                  </td>
                  <td class="px-5 py-2.5">
                    <div class="flex items-center justify-end">
                      <button
                        type="button"
                        class="adm-btn adm-btn--quiet"
                        :aria-expanded="adm.groupEditOpen(g) ? 'true' : 'false'"
                        :aria-controls="'group-edit-' + g.id"
                        @click="adm.toggleGroupEdit(g)"
                      >
                        {{ adm.groupEditOpen(g) ? "Fermer" : "Modifier" }}
                        <i
                          class="ph text-xs"
                          :class="adm.groupEditOpen(g) ? 'ph-caret-up' : 'ph-caret-down'"
                          aria-hidden="true"
                        ></i>
                      </button>
                    </div>
                  </td>
                </tr>
                <tr v-if="adm.groupEditOpen(g)" :id="'group-edit-' + g.id">
                  <td :colspan="colonneSso ? 6 : 5" class="p-0">
                    <EditeurGroupe :groupe="g" :sso="ssoParGroupe.get(g.id) ?? []" />
                  </td>
                </tr>
              </template>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  </div>
</template>
