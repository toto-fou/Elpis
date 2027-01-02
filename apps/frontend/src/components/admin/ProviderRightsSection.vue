<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ProviderRightsSection.vue — source of single sign-on: the roles and the groups an account gets from those of its provider. -->
<script setup lang="ts">
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { t } from "../../platform/i18n";
import ConsoleRow from "./ConsoleRow.vue";
import ConsoleSwitch from "./ConsoleSwitch.vue";
import ProviderGroupList from "./ProviderGroupList.vue";

const LISTS = [
  { list: "admin_groups", label: "admin:sso.drawer_rights.admin_groups" },
  { list: "moderator_groups", label: "admin:sso.drawer_rights.moderator_groups" },
] as const;

const adm = useAdminDomain();
const f = computed(() => adm.authForm!);
const locked = computed(() => adm.authFrozen(""));
const known = computed(() => new Map(adm.groupsList.map((g) => [g.id, g.name])));
const roles = computed(
  () => f.value.roles_enabled || !!f.value.admin_groups.length || !!f.value.moderator_groups.length,
);
</script>

<template>
  <ConsoleRow
    :label="t('admin:sso.drawer_rights.roles')"
    :hint="t('admin:sso.drawer_rights.roles_title')"
    for="sso-roles"
  >
    <ConsoleSwitch
      id="sso-roles"
      v-model="f.roles_enabled"
      :on-label="t('admin:settings.yes')"
      :off-label="t('admin:settings.no')"
      :disabled="!!locked"
      :title="locked || undefined"
    />
  </ConsoleRow>
  <template v-if="roles">
    <ProviderGroupList
      v-for="x in LISTS"
      :key="x.list"
      :list="x.list"
      :label="t(x.label)"
      :hint="t('admin:sso.drawer_rights.exact_value_hint')"
    />
    <p v-if="f.admin_groups.length" class="sv-problem" role="alert">
      <i class="ph ph-warning" aria-hidden="true"></i
      >{{
        t(
          adm.authAdminWithoutSecondFactor
            ? "admin:sso.drawer_rights.second_factor_required"
            : "admin:sso.drawer_rights.admin_warning",
        )
      }}
    </p>
  </template>
  <ConsoleRow
    :label="t('admin:sso.drawer_rights.groups')"
    :hint="t('admin:sso.drawer_rights.groups_title')"
    for="sso-groups"
  >
    <ConsoleSwitch
      id="sso-groups"
      v-model="f.map_enabled"
      :on-label="t('admin:settings.yes')"
      :off-label="t('admin:settings.no')"
      :disabled="!!locked"
      :title="locked || undefined"
    />
  </ConsoleRow>
  <ConsoleRow v-if="f.map_enabled || f.map.length" :label="t('admin:sso.drawer_rights.mappings_aria')">
    <span v-for="(c, i) in f.map" :key="`${c.external}#${c.group_id}`" class="sv-tag">
      <span
        >{{ c.external }} →
        {{ known.get(c.group_id) ?? t("admin:sso.drawer_rights.group_number", { id: c.group_id }) }}</span
      >
      <i v-if="!known.has(c.group_id)" class="ph ph-warning" :title="t('admin:settings.unknown_group')"></i>
      <button
        type="button"
        :title="t('common:actions.remove')"
        :aria-label="t('admin:sso.drawer_rights.remove_mapping_aria', { name: c.external })"
        :disabled="!!locked"
        @click="adm.authRemoveMapping(i)"
      >
        <i class="ph ph-x" aria-hidden="true"></i>
      </button>
    </span>
    <input
      id="sso-map-group"
      v-model="f.map_externe"
      type="text"
      class="set-input sv-code"
      :aria-label="t('admin:sso.drawer_rights.provider_group')"
      :placeholder="t('admin:sso.drawer_rights.provider_group')"
      :disabled="!!locked"
      autocomplete="off"
      @keydown.enter.prevent="adm.authAddMapping()"
    />
    <select
      id="sso-map-to"
      v-model.number="f.map_groupe"
      class="set-select"
      :aria-label="t('admin:sso.drawer_rights.elpis_group_aria')"
      :disabled="!!locked"
      @change="adm.authAddMapping()"
    >
      <option :value="0">{{ t("admin:sso.drawer_rights.elpis_group_option") }}</option>
      <option v-for="g in adm.groupsList" :key="g.id" :value="g.id">{{ g.name }}</option>
    </select>
  </ConsoleRow>
</template>
