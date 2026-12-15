<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ProviderRightsSection.vue — identity provider drawer, Access step: Elpis roles and groups from the provider groups (folded, off by default). -->
<script setup lang="ts">
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import ProviderGroupList from "./ProviderGroupList.vue";
import { t } from "../../platform/i18n";

const LISTS = [
  {
    list: "admin_groups",
    field: "ent-admin-groupe",
    label: "admin:sso.drawer_rights.admin_groups",
    attr: { "data-admin-ajouter": "" },
  },
  {
    list: "moderator_groups",
    field: "ent-mod-groupe",
    label: "admin:sso.drawer_rights.moderator_groups",
    attr: { "data-mod-ajouter": "" },
  },
] as const;

const adm = useAdminDomain();
const f = computed(() => adm.authForm);
const lockAll = computed(() => adm.authFrozen(""));
const elpisGroups = computed(() => adm.groupsList);
const groupName = (id: number): string =>
  elpisGroups.value.find((g) => g.id === id)?.name ?? t("admin:sso.drawer_rights.group_number", { id });
const isMissing = (id: number): boolean => !elpisGroups.value.some((g) => g.id === id);
</script>

<template>
  <div v-if="f" class="space-y-2" data-droits-fournisseur data-section-tiroir="droits">
    <details class="adm-details" data-droits-section>
      <summary>{{ t("admin:sso.drawer_rights.title") }}</summary>
      <div class="space-y-3 mt-2">
        <label class="adm-checks__item" :title="t('admin:sso.drawer_rights.roles_title')">
          <input
            id="ent-roles-actif"
            v-model="f.roles_enabled"
            type="checkbox"
            :disabled="!!lockAll"
            :title="lockAll"
          />
          {{ t("admin:sso.drawer_rights.roles") }}
        </label>

        <ProviderGroupList
          v-for="r in LISTS"
          :key="r.field"
          :list="r.list"
          :field="r.field"
          :label="t(r.label)"
          :hint="t('admin:sso.drawer_rights.exact_value_hint')"
          :add-attrs="r.attr"
        />

        <label class="adm-checks__item" :title="t('admin:sso.drawer_rights.groups_title')">
          <input
            id="ent-groupes-actif"
            v-model="f.map_enabled"
            type="checkbox"
            :disabled="!!lockAll"
            :title="lockAll"
          />
          {{ t("admin:sso.drawer_rights.groups") }}
        </label>
        <ul v-if="f.map.length" class="adm-rows" :aria-label="t('admin:sso.drawer_rights.mappings_aria')">
          <li
            v-for="(c, i) in f.map"
            :key="c.external + '#' + c.group_id"
            class="adm-row adm-row--full"
            data-correspondance
          >
            <div class="flex items-center gap-2 min-w-0 text-xs">
              <span class="font-mono min-w-0 flex-1 break-all">{{ c.external }}</span>
              <span aria-hidden="true">→</span>
              <span :class="isMissing(c.group_id) ? 'text-amber-700' : ''">{{ groupName(c.group_id) }}</span>
              <button
                type="button"
                class="adm-btn adm-btn--icon adm-btn--danger-hover"
                :aria-label="t('admin:sso.drawer_rights.remove_mapping_aria', { name: c.external })"
                :disabled="!!lockAll"
                @click="adm.authRemoveMapping(i)"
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
            :aria-label="t('admin:sso.drawer_rights.provider_group')"
            :placeholder="t('admin:sso.drawer_rights.provider_group')"
            :disabled="!!lockAll"
            :title="lockAll || t('admin:sso.drawer_rights.exact_value_hint')"
            @keydown.enter.prevent="adm.authAddMapping()"
          />
          <select
            id="ent-map-groupe"
            v-model.number="f.map_groupe"
            class="set-select"
            :aria-label="t('admin:sso.drawer_rights.elpis_group_aria')"
            :disabled="!!lockAll"
            :title="lockAll"
          >
            <option :value="0">{{ t("admin:sso.drawer_rights.elpis_group_option") }}</option>
            <option v-for="g in elpisGroups" :key="g.id" :value="g.id">{{ g.name }}</option>
          </select>
          <button
            type="button"
            class="adm-btn adm-btn--quiet adm-btn--sm"
            data-map-ajouter
            :disabled="!!lockAll || f.map_externe.trim() === '' || f.map_groupe < 1"
            @click="adm.authAddMapping()"
          >
            {{ t("common:actions.add") }}
          </button>
        </div>
      </div>
    </details>

    <template v-if="f.admin_groups.length">
      <p class="adm-field__warn" role="alert" data-avertissement-admin>
        {{ t("admin:sso.drawer_rights.admin_warning") }}
      </p>
      <p
        v-if="adm.authAdminWithoutSecondFactor"
        class="adm-field__warn"
        role="alert"
        data-exiger-second-facteur
      >
        {{
          f.roles_enabled
            ? t("admin:sso.drawer_rights.second_factor_required")
            : t("admin:sso.drawer_rights.second_factor_roles")
        }}
      </p>
    </template>
  </div>
</template>
