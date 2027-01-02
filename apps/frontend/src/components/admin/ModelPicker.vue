<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ModelPicker.vue — name chosen in the list a service announces, typed when it announces none, and the button that reads the list again. -->
<script setup lang="ts">
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import type { Field } from "../../features/admin/settings";
import { t } from "../../platform/i18n";

const props = defineProps<{ id: string; field: Field }>();
const value = defineModel<string>({ required: true });
const adm = useAdminDomain();
const names = computed(() => adm.namesFor(props.field));
const models = computed(() => names.value.source.models);
const known = computed(() => models.value.some((m) => m.id === value.value));
/** What stands for a name out of the list: itself while the list is being read. */
const kept = computed(() =>
  !value.value
    ? t("admin:probes.choose")
    : names.value.source.busy
      ? value.value
      : t("admin:probes.unknown_name", { name: value.value }),
);
</script>

<template>
  <output v-if="names.fixed" :id="id" class="sv-loaded">{{
    models[0]?.label || models[0]?.id || names.source.error || t("admin:probes.loaded_by_service")
  }}</output>
  <select
    v-else-if="!names.typed && (models.length || names.source.busy)"
    :id="id"
    v-model="value"
    class="set-select sv-medium sv-code"
  >
    <option v-if="!known" :value="value" :disabled="!value">
      {{ kept }}
    </option>
    <option v-for="m in models" :key="m.id" :value="m.id">{{ m.label || m.id }}</option>
  </select>
  <input
    v-else
    :id="id"
    v-model="value"
    type="text"
    class="set-input sv-medium sv-code"
    :placeholder="names.placeholder"
    :title="names.typed ? undefined : names.source.error || t('admin:probes.no_list')"
    spellcheck="false"
    autocomplete="off"
  />
  <button
    v-if="!names.typed"
    type="button"
    class="adm-btn adm-btn--icon"
    :disabled="names.source.busy"
    :title="t('admin:probes.reread')"
    :aria-label="t('admin:probes.reread')"
    @click="names.reread()"
  >
    <i class="ph ph-arrows-clockwise" :class="{ 'animate-spin': names.source.busy }" aria-hidden="true"></i>
  </button>
</template>
