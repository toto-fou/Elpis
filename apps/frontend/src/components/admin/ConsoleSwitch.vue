<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ConsoleSwitch.vue — console switch: hidden checkbox, track and label (fixed, or by state); id, data-field, aria-label and listeners go to the checkbox. -->
<script setup lang="ts">
import { nextTick } from "vue";

import { t } from "../../platform/i18n";

defineOptions({ inheritAttrs: false });
const active = defineModel<boolean>();
defineProps<{ text?: string; onLabel?: string; offLabel?: string; title?: string }>();
/** The box shows what is kept: a change refused leaves it as it was. */
async function change(e: Event): Promise<void> {
  const box = e.target as HTMLInputElement;
  active.value = box.checked;
  await nextTick();
  box.checked = !!active.value;
}
</script>

<template>
  <label :title="title" class="relative inline-flex items-center gap-2 cursor-pointer w-fit">
    <input v-bind="$attrs" :checked="active" type="checkbox" class="sr-only peer" @change="change" />
    <span class="set-switch-track block peer-checked:bg-blue-600 peer-checked:border-blue-600"></span>
    <span class="text-sm text-slate-700">{{
      text ?? (active ? (onLabel ?? t("admin:fields.on")) : (offLabel ?? t("admin:fields.off")))
    }}</span>
  </label>
</template>
