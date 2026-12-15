<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ConsoleSwitch.vue — console switch: hidden checkbox, track and label (fixed, or by state); id, data-field, aria-label and listeners go to the checkbox. -->
<script setup lang="ts">
import { t } from "../../platform/i18n";

defineOptions({ inheritAttrs: false });
const active = defineModel<boolean>();
defineProps<{ text?: string; onLabel?: string; offLabel?: string }>();
</script>

<template>
  <label class="relative inline-flex items-center gap-2 cursor-pointer w-fit">
    <input v-model="active" v-bind="$attrs" type="checkbox" class="sr-only peer" />
    <span class="set-switch-track block peer-checked:bg-blue-600 peer-checked:border-blue-600"></span>
    <span class="text-sm text-slate-700">{{
      text ?? (active ? (onLabel ?? t("admin:fields.on")) : (offLabel ?? t("admin:fields.off")))
    }}</span>
  </label>
</template>
