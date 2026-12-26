<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/projects/ProjectEditor.vue — project dialog, laid out as the routine editor: name on top, sections on the left (chats, instructions, memory, folder), actions at the bottom. -->
<script setup lang="ts">
import { PROJECT_INSTRUCTIONS_MAX, PROJECT_NAME_MAX } from "@elpis/contracts";
import type { Project } from "@elpis/contracts";
import { computed, ref } from "vue";

import { useDomain } from "../../features/chat/page/domains";
import { titleMatches } from "../../features/chat/history/search";
import { shortDate } from "../../features/projects/dates";
import { PROJECTS_KEY } from "../../features/projects/projects";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { chatTitle } from "../../utils/chat-title";
import ProjectFolder from "./ProjectFolder.vue";
import ProjectMemory from "./ProjectMemory.vue";

const props = defineProps<{ project: Project }>();
const p = useDomain(PROJECTS_KEY);
const PAGE = 50;
const TABS: readonly { id: "chats" | "instructions" | "memory" | "folder"; label: TextKey; icon: string }[] =
  [
    { id: "chats", label: "projects:tab_chats", icon: "ph-chat-circle" },
    { id: "instructions", label: "projects:tab_instructions", icon: "ph-note-pencil" },
    { id: "memory", label: "projects:tab_memory", icon: "ph-brain" },
    { id: "folder", label: "projects:tab_folder", icon: "ph-folder" },
  ];
const tab = ref<(typeof TABS)[number]["id"]>("chats");
const filter = ref("");
const limit = ref(PAGE);
const saving = ref(false);

const all = computed(() => p.projectChats(props.project.id));
const found = computed(() => all.value.filter((c) => titleMatches(chatTitle(c.title), filter.value)));
const field = (key: "name" | "instructions") =>
  computed({
    get: () => p.projectDrafts[props.project.id]?.[key] ?? props.project[key],
    set: (v: string) => p.draftProject(props.project, { [key]: v }),
  });
const name = field("name");
const text = field("instructions");
const changed = computed(() => p.projectDrafts[props.project.id] !== undefined);

async function save(): Promise<void> {
  saving.value = true;
  await p.saveProject(props.project);
  saving.value = false;
}
</script>

<template>
  <div
    data-a11y-modal
    role="dialog"
    aria-modal="true"
    :aria-label="project.name"
    class="fixed inset-0 z-[6000] flex items-center justify-center bg-slate-900/60 p-4"
    data-project-editor
    @click.self="p.closeProject()"
  >
    <div
      class="bg-white rounded-2xl shadow-2xl ring-1 ring-slate-200 w-full max-w-[900px] h-[min(680px,calc(100vh-2rem))] overflow-hidden flex flex-col"
    >
      <header class="flex items-center gap-3.5 pl-6 pr-4 py-4 border-b border-slate-200 shrink-0">
        <span class="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
          <i class="ph ph-folder text-xl" aria-hidden="true"></i>
        </span>
        <input
          v-model="name"
          :readonly="saving"
          type="text"
          :maxlength="PROJECT_NAME_MAX"
          :aria-label="t('projects:name')"
          :title="t('projects:name')"
          class="flex-1 min-w-0 -ml-2 px-2 h-9 rounded-lg border border-transparent hover:border-slate-200 focus:border-blue-500 bg-transparent text-[17px] font-semibold text-slate-900 outline-none transition-colors"
          data-project-name
        />
        <button
          type="button"
          :aria-label="t('common:actions.close')"
          :title="t('common:actions.close')"
          class="w-9 h-9 rounded-lg text-slate-500 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center transition-colors shrink-0"
          @click="p.closeProject()"
        >
          <i class="ph ph-x text-lg" aria-hidden="true"></i>
        </button>
      </header>

      <div class="flex-1 min-h-0 flex flex-col md:flex-row">
        <nav
          :aria-label="t('projects:sections')"
          class="md:w-52 shrink-0 flex flex-col gap-0.5 p-3 border-b md:border-b-0 md:border-r border-slate-200 bg-slate-50"
        >
          <button
            v-for="x in TABS"
            :key="x.id"
            type="button"
            :aria-current="tab === x.id ? 'true' : undefined"
            class="h-10 px-3 rounded-lg flex items-center gap-2.5 text-sm text-left transition-colors"
            :class="
              tab === x.id
                ? 'bg-white text-slate-900 font-semibold ring-1 ring-slate-200'
                : 'text-slate-600 hover:bg-slate-100'
            "
            :data-project-tab="x.id"
            @click="tab = x.id"
          >
            <i
              class="ph text-[17px] w-[18px] text-center shrink-0"
              :class="[x.icon, tab === x.id ? 'text-blue-600' : 'text-slate-400']"
              aria-hidden="true"
            ></i>
            <span class="flex-1 truncate">{{ t(x.label, { total: all.length }) }}</span>
          </button>
        </nav>
        <div class="flex-1 min-w-0 overflow-y-auto custom-scrollbar">
          <div class="px-6 py-5 min-h-full flex flex-col gap-3">
            <template v-if="tab === 'chats'">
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
                    <span class="flex-1 truncate text-sm text-slate-800">{{ chatTitle(c.title) }}</span>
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
            </template>
            <template v-else-if="tab === 'instructions'">
              <textarea
                v-model="text"
                :readonly="saving"
                rows="17"
                :maxlength="PROJECT_INSTRUCTIONS_MAX"
                :aria-label="t('projects:tab_instructions')"
                :placeholder="t('projects:instructions_placeholder')"
                class="set-textarea w-full"
                data-project-instructions
              ></textarea>
              <span class="text-xs text-slate-500 tabular-nums">{{
                t("projects:instructions_length", { used: text.length, max: PROJECT_INSTRUCTIONS_MAX })
              }}</span>
            </template>
            <ProjectMemory v-else-if="tab === 'memory'" :project="project" />
            <ProjectFolder v-else :project="project" />
          </div>
        </div>
      </div>

      <footer class="flex items-center gap-2 px-6 py-3.5 border-t border-slate-200 shrink-0">
        <button
          type="button"
          class="h-9 px-3 rounded-lg text-sm text-red-700 hover:bg-red-50 transition-colors"
          data-project-delete
          @click="p.deleteProject(project)"
        >
          {{ t("common:actions.delete") }}
        </button>
        <button
          type="button"
          class="h-9 px-3 rounded-lg text-sm text-slate-700 hover:bg-slate-100 flex items-center gap-1.5 transition-colors"
          data-project-chat
          @click="p.startProjectChat(project.id)"
        >
          <i class="ph ph-plus" aria-hidden="true"></i>{{ t("chat:page.sidebar.new_chat") }}
        </button>
        <div class="ml-auto flex items-center gap-2">
          <button
            type="button"
            class="h-9 px-3.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-sm text-slate-800 transition-colors"
            data-project-close
            @click="p.closeProject()"
          >
            {{ t(changed ? "common:actions.cancel" : "common:actions.close") }}
          </button>
          <button
            v-if="changed"
            type="button"
            :disabled="saving || !name.trim()"
            class="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-sm font-medium text-white transition-colors disabled:opacity-50"
            data-project-save
            @click="save"
          >
            {{ t("common:actions.save") }}
          </button>
        </div>
      </footer>
    </div>
  </div>
</template>
