<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/ComposerChips.vue — composer row status chips: plan mode, session tasks, context (tokens, block, percentage or ring, per Settings); discreet buttons, shortened when the row is narrow. -->
<script setup lang="ts">
import { computed } from "vue";

import { MODELS_DOMAIN_KEY, PAGE_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { countTasks, contextChip } from "../../../features/chat/page/chips";
import { useProjects } from "../../../features/projects/projects";
import { useChatPreferences } from "../../../features/settings/chat-display";
import { t } from "../../../platform/i18n";
import TransitionMenu from "../../common/TransitionMenu.vue";
import ProjectChip from "../../projects/ProjectChip.vue";
import ContextTokens from "./ContextTokens.vue";
import ContextGauge from "./ContextGauge.vue";

// `narrow` (narrow): row under 420 px, shortened labels (accessible names stay whole).
const props = defineProps<{ narrow?: boolean }>();
const p = useDomain(PAGE_DOMAIN_KEY);
const mod = useDomain(MODELS_DOMAIN_KEY);
const pref = useChatPreferences();

// "Tokens" shape: the original display, which also shows duration and rate during the turn; otherwise the gauge.
const tokens = computed(() => pref.context === "tokens" && (!!mod.liveGen || !!mod.ctxUsage?.total));
const chip = computed(() => (pref.context === "tokens" ? null : contextChip(mod.liveGen, mod.ctxUsage)));
const tasks = computed(() => countTasks(p.todoList ?? []));
// Chosen before the first message; afterwards the chat moves by its menu.
const projects = useProjects();
const startsIn = computed(() => !!projects && !p.currentChatId && !p.messages.length);
const visible = computed(
  () => startsIn.value || p.planMode || tasks.value.total > 0 || !!chip.value || tokens.value,
);
const BULLET =
  "inline-flex items-center gap-1 h-7 px-1.5 rounded-lg text-xs font-medium text-slate-500 transition-colors";
</script>

<template>
  <div v-if="visible" class="flex flex-wrap items-center gap-0.5 min-w-0" data-puces-composeur>
    <ProjectChip v-if="startsIn" />
    <span v-if="p.planMode" data-plan-chip>
      <button
        type="button"
        :class="[BULLET, 'hover:text-slate-700 hover:bg-slate-100']"
        :title="t('chat:page.composer_chips.plan_title')"
        :aria-label="t('chat:page.composer_chips.plan_off')"
        @click="p.setPlanMode(false)"
      >
        <i class="ph ph-binoculars text-sm" aria-hidden="true"></i>
        <span v-if="!props.narrow">{{ t("chat:page.composer_chips.plan") }}</span>
        <i class="ph ph-x text-[11px]" aria-hidden="true"></i>
      </button>
    </span>

    <div v-if="tasks.total" class="relative" data-todo-flyout>
      <button
        type="button"
        :class="[
          BULLET,
          p.todoPanelOpen ? 'bg-slate-100 text-slate-700' : 'hover:text-slate-700 hover:bg-slate-100',
        ]"
        :title="tasks.inProgress || t('chat:page.composer_chips.tasks_title')"
        :aria-label="t('chat:page.composer_chips.tasks_label', { done: tasks.done, total: tasks.total })"
        :aria-expanded="p.todoPanelOpen ? 'true' : 'false'"
        aria-haspopup="true"
        data-puce-taches
        @click="p.todoPanelOpen = !p.todoPanelOpen"
      >
        <i class="ph ph-list-checks text-sm" aria-hidden="true"></i>
        <span class="tabular-nums">{{
          props.narrow
            ? `${tasks.done}/${tasks.total}`
            : t("chat:page.composer_chips.tasks_count", { done: tasks.done, total: tasks.total })
        }}</span>
        <span
          v-if="tasks.inProgress"
          class="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse motion-reduce:animate-none"
          aria-hidden="true"
        ></span>
      </button>
      <TransitionMenu up>
        <div
          v-if="p.todoPanelOpen"
          class="menu-ancre-gauche absolute bottom-full left-0 mb-2 w-80 max-w-[calc(100vw-2rem)] bg-white border border-slate-200 rounded-xl shadow-2xl z-[100] overflow-hidden"
        >
          <div class="px-3 py-2 flex items-center gap-2 border-b border-slate-100 bg-slate-50">
            <span class="text-xs font-semibold text-slate-800">{{
              t("chat:page.composer_chips.tasks_title")
            }}</span>
            <span class="text-xs text-slate-500 tabular-nums">{{ tasks.done }}/{{ tasks.total }}</span>
            <button
              type="button"
              :title="t('common:actions.close')"
              :aria-label="t('common:actions.close')"
              class="ml-auto w-6 h-6 rounded-md flex items-center justify-center text-slate-500 hover:text-slate-800 hover:bg-slate-100"
              @click.stop="p.todoPanelOpen = false"
            >
              <i class="ph ph-x text-sm" aria-hidden="true"></i>
            </button>
          </div>
          <ul class="px-3 py-2 space-y-1.5 max-h-64 overflow-y-auto text-xs">
            <li v-for="(task, i) in p.todoList" :key="i" class="flex items-start gap-2">
              <i
                class="ph text-sm mt-0.5 shrink-0"
                :class="{
                  'ph-circle text-slate-400': task.status === 'pending',
                  'ph-circle-notch text-blue-600 animate-spin motion-reduce:animate-none':
                    task.status === 'in_progress',
                  'ph-check text-emerald-600': task.status === 'completed',
                  'ph-x text-slate-400': task.status === 'cancelled',
                }"
                aria-hidden="true"
              ></i>
              <span
                class="min-w-0 break-words"
                :class="{
                  'text-slate-700': task.status === 'pending',
                  'text-slate-900 font-medium': task.status === 'in_progress',
                  'text-slate-500 line-through': task.status === 'completed' || task.status === 'cancelled',
                }"
                >{{ task.content }}</span
              >
            </li>
          </ul>
        </div>
      </TransitionMenu>
    </div>

    <ContextTokens v-if="tokens" />
    <ContextGauge v-else-if="chip" :context="chip" :shape="pref.context" :narrow="props.narrow" />
  </div>
</template>
