<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/SectionDroitsFournisseur.vue — tiroir d'un fournisseur d'identité, étape Accès : rôles et groupes Elpis d'après les groupes du fournisseur (repliée, éteinte par défaut). -->
<script setup lang="ts">
import { computed } from "vue";

import { domaineAdmin } from "../../features/admin/domaine";
import ListeGroupesFournisseur from "./ListeGroupesFournisseur.vue";

const LISTES = [
  {
    liste: "admin_groups",
    champ: "ent-admin-groupe",
    label: "Groupes admin",
    attr: { "data-admin-ajouter": "" },
  },
  {
    liste: "moderator_groups",
    champ: "ent-mod-groupe",
    label: "Groupes modérateur",
    attr: { "data-mod-ajouter": "" },
  },
] as const;

const adm = domaineAdmin();
const f = computed(() => adm.authTiroir);
const general = computed(() => adm.authFige(""));
const groupesElpis = computed(() => adm.groupsList);
const nomGroupe = (id: number): string =>
  groupesElpis.value.find((g) => g.id === id)?.name ?? `Groupe n°${id}`;
const absent = (id: number): boolean => !groupesElpis.value.some((g) => g.id === id);
</script>

<template>
  <div v-if="f" class="space-y-2" data-droits-fournisseur data-section-tiroir="droits">
    <details class="adm-details" data-droits-section>
      <summary>Rôles et groupes</summary>
      <div class="space-y-3 mt-2">
        <label
          class="adm-checks__item"
          title="Rôle recalculé à chaque connexion ; dans Comptes, seulement rétrogradable"
        >
          <input
            id="ent-roles-actif"
            v-model="f.roles_enabled"
            type="checkbox"
            :disabled="!!general"
            :title="general"
          />
          Rôles par groupes
        </label>

        <ListeGroupesFournisseur
          v-for="r in LISTES"
          :key="r.champ"
          :liste="r.liste"
          :champ="r.champ"
          :label="r.label"
          indice="Valeur exacte transmise par le fournisseur"
          :attr-ajouter="r.attr"
        />

        <label class="adm-checks__item" title="Seuls les groupes Elpis cités ici sont gérés">
          <input
            id="ent-groupes-actif"
            v-model="f.map_enabled"
            type="checkbox"
            :disabled="!!general"
            :title="general"
          />
          Groupes Elpis par groupes
        </label>
        <ul v-if="f.map.length" class="adm-rows" aria-label="Correspondances de groupes">
          <li
            v-for="(c, i) in f.map"
            :key="c.external + '#' + c.group_id"
            class="adm-row adm-row--full"
            data-correspondance
          >
            <div class="flex items-center gap-2 min-w-0 text-xs">
              <span class="font-mono min-w-0 flex-1 break-all">{{ c.external }}</span>
              <span aria-hidden="true">→</span>
              <span :class="absent(c.group_id) ? 'text-amber-700' : ''">{{ nomGroupe(c.group_id) }}</span>
              <button
                type="button"
                class="adm-btn adm-btn--icon adm-btn--danger-hover"
                :aria-label="'Retirer la correspondance ' + c.external"
                :disabled="!!general"
                @click="adm.authRetirerCorrespondance(i)"
              >
                <i class="ph ph-trash" aria-hidden="true"></i>
              </button>
            </div>
          </li>
        </ul>
        <div class="adm-field__row">
          <input
            id="ent-map-externe"
            v-model="f.map_externe"
            class="set-input flex-1 font-mono text-xs"
            aria-label="Groupe du fournisseur"
            placeholder="Groupe du fournisseur"
            :disabled="!!general"
            :title="general || 'Valeur exacte transmise par le fournisseur'"
            @keydown.enter.prevent="adm.authAjouterCorrespondance()"
          />
          <select
            id="ent-map-groupe"
            v-model.number="f.map_groupe"
            class="set-select"
            aria-label="Groupe Elpis"
            :disabled="!!general"
            :title="general"
          >
            <option :value="0">Groupe Elpis…</option>
            <option v-for="g in groupesElpis" :key="g.id" :value="g.id">{{ g.name }}</option>
          </select>
          <button
            type="button"
            class="adm-btn adm-btn--quiet adm-btn--sm"
            data-map-ajouter
            :disabled="!!general || f.map_externe.trim() === '' || f.map_groupe < 1"
            @click="adm.authAjouterCorrespondance()"
          >
            Ajouter
          </button>
        </div>
      </div>
    </details>

    <template v-if="f.admin_groups.length">
      <p class="adm-field__warn" role="alert" data-avertissement-admin>
        ⚠ Admin Elpis : commandes sur le serveur
      </p>
      <p
        v-if="adm.authAdminSansSecondFacteur"
        class="adm-field__warn"
        role="alert"
        data-exiger-second-facteur
      >
        {{ f.roles_enabled ? "2FA requise (Accès › 2FA)" : "2FA requise pour les rôles (Accès › 2FA)" }}
      </p>
    </template>
  </div>
</template>
