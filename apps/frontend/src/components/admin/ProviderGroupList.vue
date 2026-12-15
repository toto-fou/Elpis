<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ProviderGroupList.vue — identity provider drawer: a group list (chips to remove, input, Add button). -->
<script setup lang="ts">
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { LIST_INPUTS } from "../../features/admin/identity";
import { t } from "../../platform/i18n";

const props = defineProps<{
  list: keyof typeof LIST_INPUTS;
  field: string;
  label: string;
  hint: string;
  example?: string;
  addAttrs?: Record<string, string>;
}>();

const adm = useAdminDomain();
const f = computed(() => adm.authForm);
const general = computed(() => adm.authFrozen(""));
</script>

<template>
  <div v-if="f" class="adm-field">
    <label class="adm-field__label" :for="props.field">{{ props.label }}</label>
    <ul v-if="f[props.list].length" class="flex flex-wrap gap-1.5" :aria-label="props.label">
      <li v-for="(g, i) in f[props.list]" :key="g" class="adm-pill">
        <span class="font-mono">{{ g }}</span>
        <button
          type="button"
          class="adm-link"
          :aria-label="t('admin:sso.groups.remove', { name: g })"
          :disabled="!!general"
          @click="adm.authRemoveGroup(props.list, i)"
        >
          <i class="ph ph-x" aria-hidden="true"></i>
        </button>
      </li>
    </ul>
    <div class="adm-field__row">
      <input
        :id="props.field"
        v-model="f[LIST_INPUTS[props.list]]"
        class="set-input flex-1"
        :placeholder="props.example"
        :disabled="!!general"
        :title="general || props.hint"
        @keydown.enter.prevent="adm.authAddGroup(props.list)"
      />
      <button
        type="button"
        class="adm-btn adm-btn--quiet adm-btn--sm"
        v-bind="props.addAttrs"
        :disabled="!!general || f[LIST_INPUTS[props.list]].trim() === ''"
        @click="adm.authAddGroup(props.list)"
      >
        {{ t("common:actions.add") }}
      </button>
    </div>
  </div>
</template>
