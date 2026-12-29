<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/composer/MentionMenu.vue — "@" list of sandbox files: recents then all, pages on scroll, active row kept visible. -->
<script setup lang="ts">
import { useTemplateRef } from "vue";

import { trackActiveRow } from "../../../features/chat/composer/active-row";

import { mentionDirOf, mentionFilenameOf } from "../../../features/chat/composer/composer";
import type { MentionFile } from "../../../features/chat/composer/composer";
import { fileMeta } from "../../../features/editor/file-meta";
import { t } from "../../../platform/i18n";
import TransitionMenu from "../../common/TransitionMenu.vue";

const props = defineProps<{
  open: boolean;
  query: string;
  files: readonly MentionFile[];
  index: number;
  recents: number;
  loading: boolean;
  hasMore: boolean;
}>();
const emit = defineEmits<{ choose: [f: MentionFile]; hover: [i: number]; scroll: [e: Event] }>();
const list = useTemplateRef<HTMLUListElement>("list");

trackActiveRow(list, () => props.index, "li[data-mention-row]");
</script>

<template>
  <TransitionMenu up>
    <div
      v-if="props.open"
      class="absolute bottom-full left-0 right-0 mb-2 bg-white border border-slate-200 rounded-xl shadow-2xl z-50 overflow-hidden"
    >
      <div
        class="px-3 py-2 text-xs font-semibold text-slate-500 border-b border-slate-100 flex items-center gap-2 bg-slate-50"
      >
        <i class="ph ph-at text-blue-500" aria-hidden="true"></i>
        {{ t("chat:composer.mention.insert") }}
        <span v-if="props.query" class="text-blue-600 font-mono">{{ props.query }}</span>
        <span class="ml-auto text-slate-300 normal-case font-normal" aria-hidden="true">{{
          t("chat:composer.mention.keys_hint")
        }}</span>
      </div>
      <div v-if="props.loading" role="status" class="flex items-center justify-center py-5 text-slate-400">
        <i class="ph ph-spinner animate-spin text-lg mr-2"></i> {{ t("chat:composer.mention.loading") }}
      </div>
      <div v-else-if="props.files.length === 0" role="status" class="py-5 text-center text-xs text-slate-400">
        {{ t("chat:composer.mention.none") }}
      </div>
      <ul
        v-else
        id="mention-list"
        ref="list"
        role="listbox"
        :aria-label="t('chat:composer.mention.suggestions', { count: props.files.length })"
        class="max-h-52 overflow-y-auto custom-scrollbar py-1"
        @scroll.passive="emit('scroll', $event)"
      >
        <template v-for="(f, i) in props.files" :key="f.path">
          <li
            v-if="i === 0 && props.recents > 0"
            role="presentation"
            class="px-3 pt-1.5 pb-0.5 text-[11px] font-semibold text-slate-500 pointer-events-none select-none"
          >
            {{ t("chat:composer.mention.recent") }}
          </li>
          <li
            v-if="i === props.recents && props.recents > 0 && i < props.files.length"
            role="presentation"
            class="px-3 pt-2 pb-0.5 text-[11px] font-semibold text-slate-500 pointer-events-none select-none border-t border-slate-100 mt-1"
          >
            {{ t("chat:composer.mention.all") }}
          </li>
          <li
            :id="`mention-opt-${i}`"
            data-mention-row
            role="option"
            :aria-selected="props.index === i ? 'true' : 'false'"
            :class="props.index === i ? 'bg-blue-50 text-blue-700' : 'text-slate-700 hover:bg-slate-50'"
            class="flex items-center gap-2.5 px-3 py-1.5 cursor-pointer transition-colors text-sm"
            @click="emit('choose', f)"
            @mouseover="emit('hover', i)"
          >
            <i
              class="ph shrink-0"
              :class="[fileMeta(f.path).icon, fileMeta(f.path).color]"
              style="font-size: 18px"
            ></i>
            <div class="flex-1 min-w-0 leading-tight">
              <div class="font-mono text-xs font-medium truncate">{{ mentionFilenameOf(f.path) }}</div>
              <div class="font-mono text-[10px] text-slate-400 truncate">{{ mentionDirOf(f.path) }}</div>
            </div>
            <i
              v-if="props.index === i"
              class="ph ph-arrow-bend-down-left text-blue-400 text-xs shrink-0"
              aria-hidden="true"
            ></i>
          </li>
        </template>
        <li
          v-if="props.hasMore"
          role="presentation"
          class="flex items-center justify-center gap-1.5 px-3 py-1.5 text-[10px] text-slate-400 italic"
        >
          <i class="ph ph-dots-three-outline text-xs"></i> {{ t("chat:composer.mention.scroll_more") }}
        </li>
      </ul>
    </div>
  </TransitionMenu>
</template>
