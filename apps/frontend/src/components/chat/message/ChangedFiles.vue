<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/message/ChangedFiles.vue — "Changed files" lines of a reply: statistics, expanded diff, downloads. -->
<script setup lang="ts">
import { computed } from "vue";

import { THREAD_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { t } from "../../../platform/i18n";
import type { MessageEntry } from "../../../features/chat/message/types";

const props = defineProps<{ entry: MessageEntry }>();
const thread = useDomain(THREAD_DOMAIN_KEY);
// One read per render (the list also schedules the statistics computation).
const files = computed(() => thread.diffFilesFor(props.entry.msg, props.entry.idx));
const downloadable = computed(() => files.value.filter((f) => f.change !== "deleted").map((f) => f.path));
</script>

<template>
  <template v-if="!entry.msg.isStreaming && !thread.isDiffEditorEnabled() && thread.hasDiffFiles(entry.msg)">
    <div class="mt-3 diff-rows space-y-1">
      <p class="text-[11.5px] text-slate-500 mb-1.5 ml-0.5">{{ t("chat:message.changed_files.title") }}</p>

      <template v-for="file in files" :key="file.path">
        <div class="diff-file-block">
          <div
            class="diff-row-flat diff-row-flat--clickable group"
            role="button"
            tabindex="0"
            :aria-expanded="file.open ? 'true' : 'false'"
            :aria-label="t('chat:message.changed_files.view_diff', { name: file.name })"
            @click="thread.onDiffRowClick(entry.idx, file)"
            @keydown.enter.prevent="thread.onDiffRowClick(entry.idx, file)"
            @keydown.space.prevent="thread.onDiffRowClick(entry.idx, file)"
          >
            <i
              class="ph text-base shrink-0 self-start mt-0.5"
              :class="
                file.change === 'created'
                  ? 'ph-file-plus text-emerald-600'
                  : file.change === 'deleted'
                    ? 'ph-file-minus text-red-500'
                    : file.change === 'moved'
                      ? 'ph-arrow-bend-up-right text-slate-500'
                      : 'ph-file-code text-slate-500'
              "
            ></i>

            <div class="flex-1 min-w-0">
              <div class="text-[12.5px] font-medium text-slate-800 truncate">
                {{ file.name }}
                <span
                  v-if="file.change === 'created'"
                  class="ml-1 text-[11.5px] font-normal text-slate-600"
                  >{{ t("chat:message.changed_files.created") }}</span
                >
                <span
                  v-else-if="file.change === 'deleted'"
                  class="ml-1 text-[11.5px] font-normal text-slate-600"
                  >{{ t("chat:message.changed_files.deleted") }}</span
                >
                <span
                  v-else-if="file.change === 'moved'"
                  class="ml-1 text-[10.5px] font-normal text-slate-500"
                  >{{ t("chat:message.changed_files.moved") }}</span
                >
              </div>
              <div class="mt-0.5 flex items-center gap-2 text-[11px] font-mono min-w-0">
                <span v-if="file.loading" class="text-slate-400 inline-flex items-center gap-1">
                  <i class="ph ph-spinner-gap animate-spin"></i>
                </span>
                <span v-else-if="file.error" class="text-amber-600" :title="file.error"
                  ><i
                    class="ph ph-warning-circle"
                    :aria-label="t('chat:message.changed_files.stats_unavailable')"
                  ></i
                ></span>
                <template v-else-if="file.computed && !file.noStats">
                  <span v-if="file.additions > 0 || file.deletions > 0" class="font-semibold text-slate-700"
                    >{{ file.additions > 0 ? "+" + file.additions : ""
                    }}{{ file.additions > 0 && file.deletions > 0 ? " " : ""
                    }}{{ file.deletions > 0 ? "−" + file.deletions : "" }}</span
                  >
                  <span v-else class="text-slate-500">{{ t("chat:message.changed_files.no_changes") }}</span>
                </template>
                <span
                  v-if="file.change === 'moved' && file.from"
                  class="text-slate-400 truncate"
                  :title="file.from"
                  >{{ t("chat:message.changed_files.from", { path: file.from }) }}</span
                >
                <template v-else-if="file.dir">
                  <span v-if="file.computed || file.loading || file.error" class="text-slate-300">·</span>
                  <span class="text-slate-400 truncate">{{ file.dir }}</span>
                </template>
              </div>
            </div>

            <button
              v-if="file.change !== 'deleted'"
              type="button"
              class="diff-download-btn shrink-0 self-start mt-0.5"
              :title="t('chat:message.changed_files.download_file', { name: file.name })"
              @click.stop="thread.downloadOneFile(file.path)"
            >
              <i class="ph ph-download-simple text-[13px]"></i>
              <span>{{ t("common:actions.download") }}</span>
            </button>
          </div>

          <div
            v-if="file.open && file.lines"
            class="diff-inline mt-1 ml-2 max-h-80 overflow-auto rounded-md border border-slate-200 bg-slate-50 text-[11px] font-mono leading-snug"
          >
            <div
              v-for="(ln, li) in file.lines"
              :key="li"
              class="px-2 whitespace-pre"
              :class="
                ln.t === '+'
                  ? 'bg-emerald-50 text-slate-800'
                  : ln.t === '-'
                    ? 'bg-red-100 text-slate-800'
                    : ln.t === '@'
                      ? 'text-slate-500 bg-slate-100'
                      : 'text-slate-600'
              "
            >
              {{ (ln.t === "@" ? "" : ln.t) + ln.text }}
            </div>
            <div v-if="!file.lines.length" class="px-2 py-1 text-slate-500">
              {{ t("chat:message.changed_files.no_changes") }}
            </div>
            <div v-if="file.truncated" class="px-2 py-1 text-slate-500">
              {{ t("chat:message.changed_files.diff_truncated") }}
            </div>
          </div>
        </div>
      </template>

      <div v-if="downloadable.length >= 2" class="pt-1 flex justify-end">
        <button
          type="button"
          class="text-[11px] text-slate-500 hover:text-slate-700 inline-flex items-center gap-1.5 px-2 py-1 rounded-md hover:bg-slate-100 transition-colors"
          @click="thread.downloadAllFilesAsZip(downloadable)"
        >
          <i class="ph ph-file-zip text-[12px]"></i>
          {{ t("chat:message.changed_files.download_all") }}
        </button>
      </div>
    </div>
  </template>
</template>
