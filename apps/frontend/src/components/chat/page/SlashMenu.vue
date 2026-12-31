<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/SlashMenu.vue — composer "/" menu: the commands, or the list of the one being typed. -->
<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from "vue";

import { trackActiveRow } from "../../../features/chat/composer/active-row";
import type { SlashRow } from "../../../features/chat/composer/slash-commands";
import { COMPOSER_DOMAIN_KEY, PAGE_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { t } from "../../../platform/i18n";
import MenuBox from "../../common/MenuBox.vue";
import TransitionMenu from "../../common/TransitionMenu.vue";

const comp = useDomain(COMPOSER_DOMAIN_KEY);
const p = useDomain(PAGE_DOMAIN_KEY);
const view = computed(() => comp.slashView);
const title = computed(() => t(view.value?.command?.label ?? "chat:composer.slash.title"));
trackActiveRow(
  useTemplateRef<HTMLUListElement>("list"),
  () => view.value?.index ?? 0,
  "li[data-slash-row]",
  () => view.value?.filter,
);

/** Rows reached by the scroll: they are drawn with the next forty, the rest as the list goes down. */
const reached = ref(0);
const rows = computed(() => view.value?.rows.slice(0, Math.max(reached.value, view.value.index) + 40) ?? []);
watch(
  () => view.value?.command,
  () => (reached.value = 0),
);
/** Twenty rows at a time: the list is not drawn again for each row that goes by. */
function onScroll(e: Event): void {
  const list = e.target as HTMLElement;
  reached.value = Math.ceil((list.scrollTop + list.clientHeight) / 32 / 20) * 20;
}

/** Height left above the composer, which grows with its text. */
function maxHeight(): string {
  const room = (p.composeColRef?.getBoundingClientRect().top ?? 0) - 60;
  return `${Math.max(160, Math.min(384, room))}px`;
}

/** What the row says after its title: a command describes itself when it is the active one. */
function detailOf(row: SlashRow, active: boolean): string {
  if (row.command && (!active || row.refusal)) return "";
  return row.detail === row.title ? "" : (row.detail ?? "").slice(0, 300);
}

/** Selects under a moving pointer only: a list that opens under a still one keeps its row. */
function hover(e: MouseEvent, row: SlashRow): void {
  if (e.movementX || e.movementY) comp.slashSelect(row);
}
</script>

<template>
  <TransitionMenu up>
    <div
      v-if="view"
      :data-slash-level="view.command?.name ?? 'commands'"
      class="elpis-slash absolute bottom-full left-0 right-0 mb-2 bg-white border border-slate-200 rounded-xl shadow-2xl z-50 overflow-hidden"
      @mousedown.prevent
    >
      <div
        class="px-3 py-2 text-xs font-semibold border-b border-slate-100 flex items-center gap-2 bg-slate-50"
      >
        <i class="ph text-blue-500" :class="view.command?.icon ?? 'ph-terminal'" aria-hidden="true"></i>
        {{ title }}
        <span v-if="view.command" class="font-mono font-normal text-slate-500">/{{ view.command.name }}</span>
        <span class="elpis-slash-keys ml-auto font-normal text-slate-500" aria-hidden="true">{{
          view.keys
        }}</span>
      </div>
      <p v-if="view.message" role="status" class="px-3 py-2 text-sm text-slate-500">{{ view.message }}</p>
      <ul
        v-else
        id="slash-list"
        :key="view.command?.name"
        ref="list"
        role="listbox"
        :aria-label="t('chat:page.slash_menu.suggestions', { label: title, count: view.rows.length })"
        class="overflow-y-auto custom-scrollbar py-1"
        :style="{ maxHeight: maxHeight() }"
        @scroll.passive="onScroll"
      >
        <template v-for="(row, i) in rows" :key="row.key">
          <li
            v-if="row.group && row.group !== rows[i - 1]?.group"
            role="presentation"
            class="px-3 pt-1.5 pb-0.5 text-xs font-semibold text-slate-500"
          >
            {{ row.group }}
          </li>
          <li
            :id="`slash-opt-${i}`"
            data-slash-row
            role="option"
            :aria-selected="i === view.index ? 'true' : 'false'"
            :aria-checked="row.checked"
            :aria-current="row.current ? 'true' : undefined"
            :aria-disabled="row.refusal ? 'true' : undefined"
            :title="row.refusal || row.tip || row.detail || row.title"
            :class="[i === view.index ? 'bg-blue-50' : 'text-slate-700', row.refusal ? 'opacity-50' : '']"
            class="h-8 flex items-center gap-2.5 px-3 cursor-pointer transition-colors text-sm"
            @click="$event.detail > 1 || comp.slashChoose(row, 'click')"
            @mousemove="hover($event, row)"
          >
            <MenuBox v-if="row.checked !== undefined" :checked="row.checked" />
            <i
              v-else-if="row.current"
              class="ph ph-check shrink-0 text-base text-blue-600"
              aria-hidden="true"
            ></i>
            <i
              v-else-if="row.icon"
              class="ph shrink-0 text-base"
              :class="[row.icon, view.asking && i === view.index ? 'text-red-600' : 'text-blue-400']"
              aria-hidden="true"
            ></i>
            <span v-else class="w-4 shrink-0"></span>
            <template v-if="view.asking && i === view.index">
              <span class="elpis-slash-ask truncate font-medium text-red-600">{{ row.question }}</span>
              <span class="elpis-slash-keys ml-auto shrink-0 text-xs text-red-600">{{
                t("chat:composer.slash.confirm")
              }}</span>
            </template>
            <template v-else>
              <span v-if="row.command" class="elpis-slash-name font-mono text-xs font-medium shrink-0"
                >/{{ row.command.name }}</span
              >
              <span
                class="elpis-slash-title truncate"
                :class="[
                  row.command ? 'text-slate-500' : '',
                  row.mono ? 'font-mono text-xs font-medium' : '',
                ]"
                >{{ row.title }}</span
              >
              <span
                v-if="detailOf(row, i === view.index)"
                class="elpis-slash-detail flex-1 truncate text-xs text-slate-500"
                >{{ detailOf(row, i === view.index) }}</span
              >
              <span class="elpis-slash-note ml-auto shrink-0 truncate text-xs text-slate-500">{{
                row.refusal || row.note
              }}</span>
              <i
                v-if="row.command && !row.run && !row.refusal"
                class="ph ph-caret-right shrink-0 text-[11px] text-slate-500"
                aria-hidden="true"
              ></i>
            </template>
          </li>
        </template>
      </ul>
    </div>
  </TransitionMenu>
</template>
