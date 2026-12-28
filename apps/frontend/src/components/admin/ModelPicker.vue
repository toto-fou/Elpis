<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ModelPicker.vue — name chosen in the list a service announces, typed when it announces none, and the button that reads the list again; id and data-field go to the control. -->
<script setup lang="ts">
import { t } from "../../platform/i18n";

defineOptions({ inheritAttrs: false });
const value = defineModel<string>({ required: true });
defineProps<{
  source: { state: string; error: string; models: readonly { id: string; label?: string }[] };
  /** Written in place of the control when the service loads its model itself. */
  fixed?: { text: string; title: string; class?: string };
  /** Entry of a stored name the service does not announce. */
  absent?: string;
  placeholder: string;
  /** Help of a name that is always typed, without a list. */
  typed?: string;
  rereadLabel: string;
}>();
defineEmits<{ reread: [] }>();
</script>

<template>
  <span v-if="fixed" class="text-sm text-slate-600" :class="fixed.class" :title="fixed.title">
    {{ fixed.text }}
  </span>
  <select
    v-else-if="!typed && source.models.length"
    v-model="value"
    v-bind="$attrs"
    class="set-select w-full max-w-sm font-mono text-xs"
  >
    <option v-if="absent && value && !source.models.some((m) => m.id === value)" :value="value">
      {{ absent }}
    </option>
    <option v-else-if="!absent && !value" value="" disabled>
      {{ t("admin:connections.voice.choose") }}
    </option>
    <option v-for="m in source.models" :key="m.id" :value="m.id">{{ m.label || m.id }}</option>
  </select>
  <input
    v-else
    v-model="value"
    v-bind="$attrs"
    :placeholder="placeholder"
    :title="typed || source.error || t('admin:connections.voice.list_unavailable')"
    class="set-input font-mono text-xs"
  />
  <button
    v-if="!typed"
    type="button"
    :disabled="source.state === 'busy'"
    class="adm-btn adm-btn--icon"
    :title="t('admin:connections.voice.reread_title')"
    :aria-label="rereadLabel"
    @click="$emit('reread')"
  >
    <i
      class="ph ph-arrows-clockwise"
      :class="source.state === 'busy' ? 'animate-spin' : ''"
      aria-hidden="true"
    ></i>
  </button>
</template>
