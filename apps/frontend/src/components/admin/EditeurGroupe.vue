<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/EditeurGroupe.vue — éditeur d'un groupe (ou d'un nouveau groupe) déplié sous sa ligne : nom, accès des membres, membres à cocher. -->
<script setup lang="ts">
import type { CompteConsole } from "@elpis/contracts";
import { computed } from "vue";

import { domaineAdmin } from "../../features/admin/domaine";
import type { GroupeAffiche } from "../../features/admin/etat";

const props = defineProps<{ groupe: GroupeAffiche | null; sso: readonly string[] }>();
const adm = domaineAdmin();
const cle = computed(() => (props.groupe ? String(props.groupe.id) : "nouveau"));

const OPTIONS_SERVEURS = [
  ["inherit", "Sans règle", "Ce groupe ne restreint pas les serveurs"],
  ["all", "Tous", "Tous les serveurs, y compris ceux ajoutés plus tard"],
  ["list", "Liste", "Seulement les serveurs cochés"],
] as const;
const OPTIONS_MODELES = [
  ["inherit", "Sans règle", "Ce groupe ne règle pas ce droit"],
  ["allow", "Oui", "Peut charger et décharger les modèles"],
  ["deny", "Non", "Ne peut ni charger ni décharger"],
] as const;

/** Autres groupes du compte, à droite de sa ligne. */
function autresGroupes(u: CompteConsole): string {
  return u.group_ids
    .filter((id) => id !== props.groupe?.id)
    .map((id) => adm.groupsList.find((g) => g.id === id)?.name ?? "")
    .filter(Boolean)
    .join(", ");
}
</script>

<template>
  <form
    v-if="adm.groupEdit"
    class="adm-user-edit"
    role="group"
    :aria-label="groupe ? 'Réglages du groupe ' + groupe.name : 'Nouveau groupe'"
    data-group-edit
    @submit.prevent="adm.saveGroupEdit"
    @keydown.esc.stop="adm.closeGroupEdit"
  >
    <div class="adm-user-edit__grid">
      <section class="adm-form" aria-label="Groupe">
        <h4 class="adm-form__tete">Groupe</h4>
        <label class="adm-form__label" :for="'ge-nom-' + cle">Nom</label>
        <div class="adm-form__ctrl">
          <input
            :id="'ge-nom-' + cle"
            v-model="adm.groupEdit.name"
            type="text"
            class="set-input"
            placeholder="Ex : Équipe Dev"
            data-group-nom
          />
        </div>
        <label class="adm-form__label" :for="'ge-desc-' + cle">Description</label>
        <div class="adm-form__ctrl">
          <input
            :id="'ge-desc-' + cle"
            v-model="adm.groupEdit.description"
            type="text"
            class="set-input"
            placeholder="Facultatif"
          />
        </div>
        <template v-if="sso.length">
          <span class="adm-form__label">SSO</span>
          <div class="adm-form__ctrl">
            <div class="adm-form__ligne" data-group-sso>
              <span
                v-for="x in sso"
                :key="x"
                class="adm-pill font-mono"
                title="Groupe du fournisseur qui remplit ce groupe à chaque connexion"
                >{{ x }}</span
              >
              <button
                type="button"
                class="adm-link"
                title="SSO OpenID Connect › Rôles et groupes"
                @click="adm.goAdminPage('oidc')"
              >
                Correspondance
              </button>
            </div>
          </div>
        </template>
      </section>

      <section class="adm-form" aria-label="Accès des membres" data-llm-access>
        <h4 class="adm-form__tete">Accès des membres</h4>
        <span class="adm-form__label">Serveurs</span>
        <div class="adm-form__ctrl" data-llm-access-servers>
          <div class="adm-seg adm-seg--sm adm-seg--plein" role="group" aria-label="Serveurs">
            <button
              v-for="o in OPTIONS_SERVEURS"
              :key="o[0]"
              type="button"
              :title="o[2]"
              :class="['adm-seg__btn', adm.groupEdit.engineMode === o[0] ? 'is-active' : '']"
              :aria-pressed="adm.groupEdit.engineMode === o[0] ? 'true' : 'false'"
              @click="adm.groupEdit.engineMode = o[0]"
            >
              {{ o[1] }}
            </button>
          </div>
          <div v-if="adm.groupEdit.engineMode === 'list'" class="adm-checks" data-llm-access-list>
            <div v-if="!adm.admLlmAccessOptions.length" class="adm-checks__empty">Aucun serveur</div>
            <label
              v-for="e in adm.admLlmAccessOptions"
              :key="e.key"
              class="adm-checks__item"
              :title="e.base_url || e.provider_type"
            >
              <input
                v-model="adm.groupEdit.engineKeys"
                type="checkbox"
                :value="e.key"
                class="w-4 h-4 rounded border-slate-300 text-blue-600"
              />
              <span class="truncate">{{ e.label }}</span>
              <span class="adm-checks__meta">{{ e.enabled ? e.provider_type : "désactivé" }}</span>
            </label>
          </div>
          <span
            v-if="
              adm.groupEdit.engineMode === 'list' &&
              adm.admLlmAccessOptions.length &&
              !adm.groupEdit.engineKeys.length
            "
            class="adm-field__warn"
            >Aucun serveur coché : aucun accès</span
          >
        </div>
        <span class="adm-form__label" title="Charger / décharger les modèles">Modèles</span>
        <div class="adm-form__ctrl" data-llm-access-manage>
          <div class="adm-seg adm-seg--sm adm-seg--plein" role="group" aria-label="Gérer les modèles">
            <button
              v-for="o in OPTIONS_MODELES"
              :key="o[0]"
              type="button"
              :title="o[2]"
              :class="['adm-seg__btn', adm.groupEdit.manage === o[0] ? 'is-active' : '']"
              :aria-pressed="adm.groupEdit.manage === o[0] ? 'true' : 'false'"
              @click="adm.groupEdit.manage = o[0]"
            >
              {{ o[1] }}
            </button>
          </div>
        </div>
        <span aria-hidden="true"></span>
        <div class="adm-form__ctrl">
          <span
            class="adm-ordre"
            title="Règle du compte d'abord ; sinon les groupes s'additionnent ; sans règle, tout est ouvert. Modèles : un seul groupe à Oui suffit."
            >Ordre : <b>Compte</b> › <b>Groupes</b> › <b>Tout</b></span
          >
          <p v-if="adm.groupEditReglesPropres.length" class="adm-alerte" data-regles-propres>
            ⚠ Règle propre : {{ adm.groupEditReglesPropres.join(" ; ") }}
          </p>
        </div>
      </section>

      <section class="adm-form" aria-label="Membres">
        <h4 class="adm-form__tete">
          Membres
          <span class="tabular-nums" data-group-nb
            >{{ adm.groupEdit.membres.length }} / {{ adm.usersList.length }}</span
          >
        </h4>
        <div class="adm-form__plein">
          <input
            v-model="adm.groupEditFiltre"
            type="search"
            class="set-input"
            placeholder="Filtrer les comptes…"
            aria-label="Filtrer les comptes"
          />
          <div class="adm-checks adm-checks--defile" role="group" aria-label="Membres" data-group-membres>
            <div v-if="!adm.groupEditComptes.length" class="adm-checks__empty">Aucun compte</div>
            <label v-for="u in adm.groupEditComptes" :key="u.id" class="adm-checks__item">
              <input
                v-model="adm.groupEdit.membres"
                type="checkbox"
                :value="u.id"
                class="w-4 h-4 rounded border-slate-300 text-blue-600"
              />
              <span class="truncate">{{ u.username }}</span>
              <span v-if="u.is_admin === 1" class="adm-pill elpis-role-admin-badge">Admin</span>
              <span v-else-if="u.is_admin === 2" class="adm-pill adm-pill--mod">Modérateur</span>
              <span
                v-if="u.llm_engine_keys !== null || u.llm_can_manage_models !== null"
                class="adm-pill adm-pill--propre"
                title="Règle propre au compte : elle passe avant celle du groupe"
                >Propre</span
              >
              <span v-if="u.identity" class="adm-pill">SSO</span>
              <span class="adm-checks__meta" title="Autres groupes">{{ autresGroupes(u) }}</span>
            </label>
          </div>
        </div>
      </section>
    </div>
    <div class="adm-user-edit__foot">
      <button
        v-if="groupe"
        type="button"
        class="adm-btn adm-btn--quiet adm-btn--danger-quiet"
        data-group-supprimer
        @click="adm.confirmDeleteGroup(groupe)"
      >
        <i class="ph ph-trash" aria-hidden="true"></i> Supprimer
      </button>
      <span class="adm-users__muted">{{ adm.groupEditDirty ? "Modifications non enregistrées" : "" }}</span>
      <button type="button" class="adm-btn adm-btn--quiet" @click="adm.closeGroupEdit">Annuler</button>
      <button
        type="submit"
        class="adm-btn adm-btn--primary"
        :disabled="!adm.groupEditDirty || !adm.groupEdit.name.trim() || adm.groupEdit.saving"
      >
        {{ adm.groupEdit.saving ? "Enregistrement…" : groupe ? "Enregistrer" : "Créer" }}
      </button>
    </div>
  </form>
</template>
