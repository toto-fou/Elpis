<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/common/AssistantButton.vue — the "Assistant" (spark) button shared by the entries of the creation assistants: a button or a link. -->
<script setup lang="ts">
import { t } from "../../platform/i18n";

withDefaults(defineProps<{ link?: boolean; label?: string; buttonClass?: string }>(), {
  link: false,
  label: undefined,
  buttonClass: "",
});
</script>

<template>
  <button
    type="button"
    :class="
      buttonClass ||
      (link
        ? 'text-xs text-blue-600 hover:underline inline-flex items-center gap-1'
        : 'text-xs px-3 py-1.5 rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50 transition-colors flex items-center gap-1.5')
    "
  >
    <i class="ph ph-sparkle"></i> {{ label ?? t("shell:assistant_button.label") }}
  </button>
</template>
