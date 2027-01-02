<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/TabHelp.vue — title of a Settings tab with its one-line help on demand. -->
<script setup lang="ts">
import { ref, useId } from "vue";

import { t } from "../../platform/i18n";

defineProps<{ title: string }>();
const open = ref(false);
const lineId = useId();
</script>

<template>
  <div>
    <div class="flex items-center gap-2">
      <h3 class="text-base font-semibold text-slate-800">{{ title }}<slot name="badge" /></h3>
      <button
        type="button"
        class="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-700 rounded px-1 py-0.5 min-h-6"
        :aria-expanded="open ? 'true' : 'false'"
        :aria-controls="lineId"
        :title="t('settings:help.show')"
        data-aide-bouton
        @click="open = !open"
      >
        <i class="ph ph-question text-sm" aria-hidden="true"></i>
        {{ t("settings:help.label") }}
      </button>
      <slot name="actions" />
    </div>
    <p v-show="open" :id="lineId" class="text-xs text-slate-500 mt-1" data-aide-ligne>
      <slot></slot>
    </p>
  </div>
</template>
