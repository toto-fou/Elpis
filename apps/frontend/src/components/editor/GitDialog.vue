<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/editor/GitDialog.vue — frame of the small Git windows: backdrop, title with its icon, close button. -->
<script setup lang="ts">
import { t } from "../../platform/i18n";

defineProps<{ label: string; title: string; icon: string; size: string }>();
const open = defineModel<boolean>({ required: true });
</script>

<template>
  <Transition name="modal">
    <div
      v-if="open"
      class="fixed inset-0 z-[5000] flex items-center justify-center bg-slate-900/80 p-4"
      @click.self="open = false"
      @keydown.esc="open = false"
    >
      <div
        class="bg-white rounded-2xl shadow-2xl ring-1 ring-slate-200 max-w-full overflow-hidden"
        :class="size"
        role="dialog"
        aria-modal="true"
        :aria-label="label"
        tabindex="-1"
        data-a11y-modal
      >
        <div class="px-5 py-4 border-b border-slate-100 flex items-center justify-between shrink-0">
          <h2 class="text-sm font-semibold text-slate-800 flex items-center gap-2.5">
            <span class="w-7 h-7 rounded-lg bg-slate-100 flex items-center justify-center shrink-0"
              ><i class="ph text-base" :class="icon" aria-hidden="true"></i
            ></span>
            {{ title }}
          </h2>
          <button
            :aria-label="t('common:actions.close')"
            class="w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-700 transition-colors flex items-center justify-center shrink-0"
            @click="open = false"
          >
            <i class="ph ph-x text-lg" aria-hidden="true"></i>
          </button>
        </div>
        <slot />
      </div>
    </div>
  </Transition>
</template>
