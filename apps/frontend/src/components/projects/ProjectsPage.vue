<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/projects/ProjectsPage.vue — projects page, laid out as the routines page: header, creation button over the cards, one card per project (right click: its menu), editor dialog. -->
<script setup lang="ts">
import { computed } from "vue";

import { useDomain } from "../../features/chat/page/domains";
import { PROJECTS_KEY } from "../../features/projects/projects";
import { formatRelativeTime } from "../../features/routines/run-log";
import { t } from "../../platform/i18n";
import { chatTitle } from "../../utils/chat-title";
import ProjectEditor from "./ProjectEditor.vue";

const p = useDomain(PROJECTS_KEY);
const open = computed(() => p.projects.find((x) => x.id === p.openProject) ?? null);
/** Most recently used first, a project without a chat by its own date. */
const cards = computed(() =>
  p.projects
    .map((project) => {
      const chats = p.projectChats(project.id);
      const parts = [t("projects:chat_count", { count: chats.length })];
      if (project.folder) parts.push(t("projects:card_folder", { name: project.folder }));
      return {
        project,
        last: chats[0],
        summary: parts.join(" · "),
        at: Number(chats[0]?.updated_at ?? project.updated_at),
      };
    })
    .sort((a, b) => b.at - a.at),
);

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
    <header class="h-16 shrink-0 flex items-center gap-3 px-4 bg-white border-b border-slate-200">
      <button
        type="button"
        :title="t('projects:back_to_chat')"
        :aria-label="t('projects:back_to_chat')"
        class="w-9 h-9 rounded-lg text-slate-500 hover:bg-slate-50 hover:text-slate-700 flex items-center justify-center transition-colors shrink-0"
        data-projects-back
        @click="p.leaveProjectsPage()"
      >
        <i class="ph ph-arrow-left text-lg" aria-hidden="true"></i>
      </button>
      <h2 class="font-bold text-base text-slate-900 tracking-tight">{{ t("projects:title") }}</h2>
    </header>

    <div class="flex-1 min-h-0 overflow-y-auto custom-scrollbar">
      <section :aria-label="t('projects:list_title')" class="max-w-[1120px] mx-auto px-8 py-7">
        <div class="flex flex-wrap items-center gap-3 mb-3">
          <h2 class="text-base font-semibold text-slate-900">{{ t("projects:list_title") }}</h2>
          <span v-if="cards.length" class="text-sm text-slate-500">{{
            t("projects:count", { count: cards.length })
          }}</span>
          <button
            type="button"
            class="ml-auto h-9 px-3.5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 text-sm font-medium transition-colors flex items-center gap-1.5 shrink-0"
            data-project-new
            @click="create"
          >
            <i class="ph ph-plus" aria-hidden="true"></i> {{ t("projects:new") }}
          </button>
        </div>
        <p
          v-if="!cards.length"
          class="text-sm text-slate-500 border border-dashed border-slate-200 rounded-xl px-4 py-8 text-center"
          data-projects-empty
        >
          {{ t("projects:empty") }}
        </p>
        <ul v-else class="space-y-2.5">
          <li v-for="{ project, last, summary, at } in cards" :key="project.id">
            <article
              class="relative flex flex-wrap items-center gap-4 pl-5 pr-4 py-4 border border-slate-200 rounded-xl bg-white hover:border-blue-200 transition-colors"
              :data-project-card="project.id"
              @contextmenu.prevent="
                p.openContextMenu($event, 'project', { id: String(project.id), title: project.name })
              "
            >
              <span
                class="w-9 h-9 rounded-lg flex items-center justify-center shrink-0 bg-blue-50 text-blue-600"
                aria-hidden="true"
              >
                <i class="ph ph-folder text-lg"></i>
              </span>
              <div class="flex-1 min-w-40">
                <h3 class="flex text-[15px] font-semibold">
                  <button
                    type="button"
                    class="min-w-0 truncate text-left text-slate-900 after:absolute after:inset-0 after:content-[''] focus:outline-none focus-visible:underline"
                    :data-project="project.id"
                    @click="p.openProject = project.id"
                  >
                    {{ project.name }}
                  </button>
                </h3>
                <p class="mt-0.5 text-[13px] text-slate-600 truncate">{{ summary }}</p>
                <p class="mt-1.5 text-xs text-slate-500">
                  {{ t("projects:card_activity", { when: formatRelativeTime(at) }) }}
                </p>
              </div>
              <div class="relative z-[1] ml-auto flex items-center gap-1.5 shrink-0">
                <!-- The only optional action comes first: the others keep their place from card to card. -->
                <button
                  v-if="last"
                  type="button"
                  :title="chatTitle(last.title)"
                  :aria-label="t('projects:card_last_named', { name: project.name })"
                  class="h-9 px-3 rounded-lg text-slate-700 hover:bg-slate-100 text-sm font-medium flex items-center gap-1.5 transition-colors"
                  data-card-action="last"
                  @click="p.loadChat(last.id)"
                >
                  <i class="ph ph-chat-circle" aria-hidden="true"></i>{{ t("projects:card_last") }}
                </button>
                <button
                  type="button"
                  :title="t('chat:page.sidebar.new_chat')"
                  :aria-label="t('projects:card_chat_named', { name: project.name })"
                  class="w-9 h-9 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 flex items-center justify-center transition-colors"
                  data-card-action="chat"
                  @click="p.startProjectChat(project.id)"
                >
                  <i class="ph ph-plus text-lg" aria-hidden="true"></i>
                </button>
                <button
                  type="button"
                  :aria-label="t('projects:edit_named', { name: project.name })"
                  class="h-9 px-3 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-sm font-medium flex items-center gap-1.5 transition-colors"
                  data-card-action="edit"
                  @click="p.openProject = project.id"
                >
                  <i class="ph ph-pencil-simple" aria-hidden="true"></i>{{ t("common:actions.edit") }}
                </button>
              </div>
            </article>
          </li>
        </ul>
      </section>
    </div>

    <!-- Out of the page, whose layer is under the sidebar. -->
    <Teleport to="body">
      <Transition name="modal">
        <ProjectEditor v-if="open" :key="open.id" :project="open" />
      </Transition>
    </Teleport>
  </div>
</template>
