<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/projects/ProjectDetail.vue — one project: its chats (title filter, menu of each row), instructions (draft kept until saved), memory and sandbox folder. -->
<script setup lang="ts">
import { PROJECT_INSTRUCTIONS_MAX } from "@elpis/contracts";
import type { Project } from "@elpis/contracts";
import { computed, ref } from "vue";

import { useDomain } from "../../features/chat/page/domains";
import { titleMatches } from "../../features/chat/history/search";
import { shortDate } from "../../features/projects/dates";
import { PROJECTS_KEY } from "../../features/projects/projects";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import ProjectFolder from "./ProjectFolder.vue";
import ProjectMemory from "./ProjectMemory.vue";

const props = defineProps<{ project: Project }>();
const p = useDomain(PROJECTS_KEY);
const PAGE = 50;
const TABS = ["chats", "instructions", "memory", "folder"] as const;
const LABELS: Record<(typeof TABS)[number], TextKey> = {
  chats: "projects:tab_chats",
  instructions: "projects:tab_instructions",
  memory: "projects:tab_memory",
  folder: "projects:tab_folder",
};
const tab = ref<(typeof TABS)[number]>("chats");
const filter = ref("");
const limit = ref(PAGE);
const saving = ref(false);

const all = computed(() => p.projectChats(props.project.id));
const found = computed(() =>
  filter.value.trim() ? all.value.filter((c) => titleMatches(c.title, filter.value)) : all.value,
);
const text = computed({
  get: () => p.instructionDrafts[props.project.id] ?? props.project.instructions,
  set: (v) => {
    if (v === props.project.instructions) delete p.instructionDrafts[props.project.id];
    else p.instructionDrafts[props.project.id] = v;
  },
});
const changed = computed(() => p.instructionDrafts[props.project.id] !== undefined);

async function save(): Promise<void> {
  saving.value = true;
  await p.saveInstructions(props.project);
  saving.value = false;
}

/** Arrow keys between the tabs: focus and selection follow. */
function onTabKey(e: KeyboardEvent): void {
  if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
  const step = e.key === "ArrowRight" ? 1 : TABS.length - 1;
  tab.value = TABS[(TABS.indexOf(tab.value) + step) % TABS.length] ?? "chats";
  globalThis.document.getElementById("project-tab-" + tab.value)?.focus();
}
</script>

<template>
  <div class="flex-1 min-h-0 overflow-y-auto px-6 py-5">
    <div class="max-w-[860px] mx-auto flex flex-col gap-4">
      <div
        role="tablist"
        :aria-label="project.name"
        class="flex gap-1 border-b border-slate-200"
        @keydown="onTabKey"
      >
        <button
          v-for="id in TABS"
          :id="'project-tab-' + id"
          :key="id"
          type="button"
          role="tab"
          class="min-h-10 px-3.5 -mb-px border-b-2 text-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-t"
          :class="
            tab === id
              ? 'border-blue-600 font-semibold text-slate-900'
              : 'border-transparent font-medium text-slate-600 hover:text-slate-800'
          "
          :aria-selected="tab === id ? 'true' : 'false'"
          :aria-controls="'project-panel-' + id"
          :tabindex="tab === id ? 0 : -1"
          :data-project-tab="id"
          @click="tab = id"
        >
          {{ t(LABELS[id], { total: all.length }) }}
        </button>
      </div>

      <div
        v-if="tab === 'chats'"
        id="project-panel-chats"
        role="tabpanel"
        aria-labelledby="project-tab-chats"
        class="flex flex-col gap-2"
      >
        <p v-if="!all.length" class="py-10 text-center text-sm text-slate-500">
          {{ t("projects:no_chats") }}
        </p>
        <template v-else>
          <input
            v-model="filter"
            type="search"
            :placeholder="t('chat:page.sidebar.search')"
            :aria-label="t('chat:page.sidebar.search')"
            class="w-full px-3 h-9 rounded-lg border border-slate-200 bg-white text-sm text-slate-800 outline-none focus:border-blue-500"
            data-project-filter
          />
          <p v-if="!found.length" class="py-6 text-center text-sm text-slate-500">
            {{ t("chat:page.sidebar.no_results") }}
          </p>
          <div
            v-for="c in found.slice(0, limit)"
            :key="c.id"
            class="group flex items-center rounded-lg hover:bg-slate-50 transition-colors"
            @contextmenu.prevent="p.openContextMenu($event, 'chat', c)"
          >
            <button
              type="button"
              class="flex-1 min-w-0 h-10 pl-3 flex items-center gap-3 text-left rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              :data-project-chat-row="c.id"
              @click="p.loadChat(c.id)"
            >
              <span class="flex-1 truncate text-sm text-slate-800">{{ c.title }}</span>
              <span class="text-xs text-slate-500 shrink-0">{{ shortDate(Number(c.updated_at)) }}</span>
            </button>
            <button
              type="button"
              :title="t('chat:page.chat_header.menu')"
              :aria-label="t('chat:page.chat_header.menu')"
              aria-haspopup="menu"
              class="w-8 h-8 mx-1 rounded-md flex items-center justify-center text-slate-500 hover:text-slate-700 hover:bg-slate-100 transition-colors shrink-0"
              @click.stop="p.openContextMenu($event, 'chat', c)"
            >
              <i class="ph ph-dots-three-outline-vertical" aria-hidden="true"></i>
            </button>
          </div>
          <button
            v-if="found.length > limit"
            type="button"
            class="self-center px-3 min-h-8 rounded-lg text-[13px] text-slate-600 hover:bg-slate-50"
            @click="limit += PAGE"
          >
            {{ t("projects:show_more") }}
          </button>
        </template>
      </div>

      <div
        v-else-if="tab === 'instructions'"
        id="project-panel-instructions"
        role="tabpanel"
        aria-labelledby="project-tab-instructions"
        class="flex flex-col gap-2"
      >
        <textarea
          v-model="text"
          rows="14"
          :maxlength="PROJECT_INSTRUCTIONS_MAX"
          :aria-label="t('projects:tab_instructions')"
          :placeholder="t('projects:instructions_placeholder')"
          class="set-textarea w-full"
          data-project-instructions
        ></textarea>
        <div class="flex items-center gap-2 min-h-8">
          <span class="flex-1 text-xs text-slate-500 tabular-nums">{{
            t("projects:instructions_length", { used: text.length, max: PROJECT_INSTRUCTIONS_MAX })
          }}</span>
          <template v-if="changed">
            <button
              type="button"
              class="px-3 min-h-8 rounded-lg border border-slate-200 bg-white text-[13px] text-slate-700 hover:bg-slate-50 transition-colors"
              @click="text = project.instructions"
            >
              {{ t("common:actions.cancel") }}
            </button>
            <button
              type="button"
              :disabled="saving"
              class="px-3.5 min-h-8 rounded-lg bg-blue-600 text-white text-[13px] font-semibold hover:bg-blue-700 transition-colors"
              data-project-save
              @click="save"
            >
              {{ t("common:actions.save") }}
            </button>
          </template>
        </div>
      </div>

      <div
        v-else
        :id="'project-panel-' + tab"
        role="tabpanel"
        :aria-labelledby="'project-tab-' + tab"
        class="flex flex-col gap-3"
      >
        <ProjectMemory v-if="tab === 'memory'" :project="project" />
        <ProjectFolder v-else :project="project" />
      </div>
    </div>
  </div>
</template>
