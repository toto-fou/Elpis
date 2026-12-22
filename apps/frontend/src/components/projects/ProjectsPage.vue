<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/projects/ProjectsPage.vue — full-screen Projects page: list of the projects, or one project with its Chats and Instructions tabs. -->
<script setup lang="ts">
import { computed } from "vue";

import { useDomain } from "../../features/chat/page/domains";
import { shortDate } from "../../features/projects/dates";
import { PROJECTS_KEY } from "../../features/projects/projects";
import { t } from "../../platform/i18n";
import ProjectDetail from "./ProjectDetail.vue";

const p = useDomain(PROJECTS_KEY);
const open = computed(() => p.projects.find((x) => x.id === p.openProject) ?? null);
/** Most recently used first, a project without a chat by its own date. */
const rows = computed(() =>
  p.projects
    .map((project) => {
      const chats = p.projectChats(project.id);
      return { project, count: chats.length, at: Number(chats[0]?.updated_at ?? project.updated_at) };
    })
    .sort((a, b) => b.at - a.at),
);
const BUTTON =
  "inline-flex items-center gap-1.5 px-3 min-h-8 rounded-lg border border-slate-200 bg-white text-[13px] text-slate-700 hover:bg-slate-50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500";
const DANGER = BUTTON.replace("text-slate-700 hover:bg-slate-50", "text-red-700 hover:bg-red-50");
const PRIMARY =
  "inline-flex items-center gap-1.5 px-3.5 min-h-8 rounded-lg bg-blue-600 text-white text-[13px] font-semibold hover:bg-blue-700 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500";

async function create(): Promise<void> {
  const created = await p.createProject();
  if (created) p.openProject = created.id;
}
</script>

<template>
  <div
    v-if="p.currentView === 'projects'"
    role="region"
    :aria-label="t('projects:title')"
    class="absolute inset-0 z-[45] bg-white flex flex-col"
    data-projects-page
  >
    <header
      class="min-h-16 shrink-0 flex flex-wrap items-center gap-3 px-4 py-2 bg-white border-b border-slate-200"
    >
      <button
        type="button"
        :title="t(open ? 'projects:back_to_list' : 'projects:back_to_chat')"
        :aria-label="t(open ? 'projects:back_to_list' : 'projects:back_to_chat')"
        class="w-9 h-9 rounded-lg text-slate-500 hover:bg-slate-50 hover:text-slate-700 flex items-center justify-center transition-colors shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        data-projects-back
        @click="p.leaveProjectsPage()"
      >
        <i class="ph ph-arrow-left text-lg" aria-hidden="true"></i>
      </button>
      <i class="ph ph-folders text-blue-500 text-2xl shrink-0" aria-hidden="true"></i>
      <div class="flex-1 min-w-40">
        <p v-if="open" class="text-xs text-slate-500">{{ t("projects:title") }}</p>
        <h2 class="font-bold text-base text-slate-900 tracking-tight leading-tight truncate">
          {{ open ? open.name : t("projects:title") }}
        </h2>
        <p v-if="!open" class="text-xs text-slate-500 truncate">{{ t("projects:subtitle") }}</p>
      </div>
      <template v-if="open">
        <button type="button" :class="BUTTON" data-project-rename @click="p.renameProject(open)">
          <i class="ph ph-pencil-simple" aria-hidden="true"></i> {{ t("common:actions.rename") }}
        </button>
        <button type="button" :class="DANGER" data-project-delete @click="p.deleteProject(open)">
          <i class="ph ph-trash" aria-hidden="true"></i> {{ t("common:actions.delete") }}
        </button>
        <button type="button" :class="PRIMARY" data-project-chat @click="p.startProjectChat()">
          <i class="ph ph-plus" aria-hidden="true"></i> {{ t("chat:page.sidebar.new_chat") }}
        </button>
      </template>
      <button v-else type="button" :class="PRIMARY" data-project-new @click="create">
        <i class="ph ph-plus" aria-hidden="true"></i> {{ t("projects:new") }}
      </button>
    </header>

    <ProjectDetail v-if="open" :key="open.id" :project="open" />
    <div v-else class="flex-1 min-h-0 overflow-y-auto px-6 py-5">
      <p
        v-if="!rows.length"
        class="max-w-md mx-auto mt-16 text-center text-sm text-slate-500"
        data-projects-empty
      >
        {{ t("projects:empty") }}
      </p>
      <ul v-else class="max-w-[860px] mx-auto flex flex-col gap-0.5">
        <li v-for="r in rows" :key="r.project.id">
          <button
            type="button"
            class="w-full min-h-11 px-3 rounded-lg flex items-center gap-3 text-left hover:bg-slate-50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            :data-project="r.project.id"
            @click="p.openProject = r.project.id"
          >
            <i class="ph ph-folder text-lg text-slate-500 shrink-0" aria-hidden="true"></i>
            <span class="flex-1 truncate text-sm font-medium text-slate-800">{{ r.project.name }}</span>
            <span class="text-xs text-slate-500 shrink-0">{{
              t("projects:chat_count", { count: r.count })
            }}</span>
            <span class="w-20 text-right text-xs text-slate-500 shrink-0">{{ shortDate(r.at) }}</span>
          </button>
        </li>
      </ul>
    </div>
  </div>
</template>
