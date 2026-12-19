<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/templates/VariableMenu.vue — list of variables proposed at the cursor of a template content, grouped, active row kept visible. -->
<script setup lang="ts">
import { useTemplateRef } from "vue";

import { trackActiveRow } from "../../features/chat/composer/active-row";
import type { VariableRow } from "../../features/templates/editor";
import { t } from "../../platform/i18n";

const props = defineProps<{ rows: readonly VariableRow[]; index: number; query: string }>();
const emit = defineEmits<{ choose: [row: VariableRow]; hover: [index: number] }>();

trackActiveRow(useTemplateRef<HTMLUListElement>("list"), () => props.index, "li[data-variable-row]");
</script>

<template>
  <div
    class="tpl-menu menu-ancre-gauche w-80 bg-white border border-slate-200 rounded-xl shadow-2xl z-50 overflow-hidden"
    data-variable-menu
    @mousedown.prevent
  >
    <div
      class="shrink-0 px-3 py-2 text-xs font-semibold text-slate-500 border-b border-slate-100 flex items-center gap-2 bg-slate-50"
    >
      <i class="ph ph-brackets-curly text-blue-500" aria-hidden="true"></i>
      {{ t("settings:templates.variables") }}
      <span v-if="props.query" class="text-blue-600 font-mono truncate">{{ props.query }}</span>
      <span class="ml-auto shrink-0 font-normal" aria-hidden="true">{{
        t("chat:page.slash_menu.keys_hint")
      }}</span>
    </div>
    <ul
      id="tpl-variables"
      ref="list"
      role="listbox"
      :aria-label="t('settings:templates.variables')"
      class="min-h-0 overflow-y-auto custom-scrollbar py-1"
    >
      <template v-for="(row, i) in props.rows" :key="i">
        <li
          v-if="row.group !== props.rows[i - 1]?.group"
          role="presentation"
          class="px-3 pt-1.5 pb-0.5 text-[11px] font-semibold text-slate-500 select-none"
        >
          {{ t(row.group) }}
        </li>
        <li
          :id="`tpl-variable-${i}`"
          data-variable-row
          role="option"
          :aria-selected="props.index === i ? 'true' : 'false'"
          :class="props.index === i ? 'bg-blue-50 text-blue-700' : 'text-slate-700'"
          class="flex items-center gap-2.5 px-3 py-1.5 cursor-pointer text-sm"
          @click="emit('choose', row)"
          @mousemove="emit('hover', i)"
        >
          <i class="ph shrink-0 text-blue-400 text-base" :class="row.icon" aria-hidden="true"></i>
          <span class="shrink-0">{{ row.label }}</span>
          <span v-if="props.query && row.creates" class="font-mono text-[11px] text-blue-600 truncate">{{
            row.creates.name
          }}</span>
          <span class="ml-auto min-w-0 truncate text-[11px] text-slate-500">{{ row.hint }}</span>
        </li>
      </template>
    </ul>
  </div>
</template>
