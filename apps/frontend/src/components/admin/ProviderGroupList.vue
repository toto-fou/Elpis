<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ProviderGroupList.vue — source of single sign-on: a list of the provider's groups, each with its removal, and the input that adds one. -->
<script setup lang="ts">
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { LIST_INPUTS } from "../../features/admin/identity";
import { t } from "../../platform/i18n";
import ConsoleRow from "./ConsoleRow.vue";

const props = defineProps<{
  list: keyof typeof LIST_INPUTS;
  label: string;
  hint: string;
  example?: string;
}>();
const adm = useAdminDomain();
const f = computed(() => adm.authForm!);
const locked = computed(() => adm.authFrozen(""));
const id = `sso-${props.list}`;
</script>

<template>
  <ConsoleRow :label="label" :hint="hint" :for="id">
    <span v-for="(group, i) in f[list]" :key="group" class="sv-tag">
      <span>{{ group }}</span>
      <button
        type="button"
        :title="t('common:actions.remove')"
        :aria-label="t('admin:sso.groups.remove', { name: group })"
        :disabled="!!locked"
        @click="adm.authRemoveGroup(list, i)"
      >
        <i class="ph ph-x" aria-hidden="true"></i>
      </button>
    </span>
    <input
      :id="id"
      v-model="f[LIST_INPUTS[list]]"
      type="text"
      class="set-input sv-code"
      :placeholder="example"
      :disabled="!!locked"
      :title="locked || undefined"
      autocomplete="off"
      @keydown.enter.prevent="adm.authAddGroup(list)"
      @change="adm.authAddGroup(list)"
    />
  </ConsoleRow>
</template>
