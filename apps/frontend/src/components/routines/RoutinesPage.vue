<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/routines/RoutinesPage.vue — routines page: header, week agenda, routine cards, editor dialog. -->
<script setup lang="ts">
import AssistantButton from "../common/AssistantButton.vue";
import RoutineAgenda from "./RoutineAgenda.vue";
import RoutineEditor from "./RoutineEditor.vue";
import RoutineList from "./RoutineList.vue";
import { useRoutinesDomain } from "../../features/routines/domain";
import { t } from "../../platform/i18n";

const rt = useRoutinesDomain();
</script>

<template>
  <div
    v-if="rt.currentView === 'routines'"
    role="region"
    :aria-label="t('routines:page.region')"
    class="elpis-routines-page absolute inset-0 z-[45] bg-white flex flex-col"
  >
    <header class="h-16 shrink-0 flex items-center gap-3 px-4 bg-white border-b border-slate-200">
      <button
        type="button"
        :title="t('routines:page.back_to_chat')"
        :aria-label="t('routines:page.back_to_chat')"
        class="w-9 h-9 rounded-lg text-slate-500 hover:bg-slate-50 hover:text-slate-700 flex items-center justify-center transition-colors shrink-0"
        @click="rt.closeRoutinesPage()"
      >
        <i class="ph ph-arrow-left text-lg" aria-hidden="true"></i>
      </button>
      <h2 class="font-bold text-base text-slate-900 tracking-tight">{{ t("routines:page.title") }}</h2>
      <div class="ml-auto flex items-center gap-1.5 shrink-0">
        <AssistantButton
          v-if="rt.routinesAllowed"
          :title="t('routines:page.assistant_title')"
          @click="rt.openAssistant('routine')"
        />
        <button
          type="button"
          :title="t('routines:page.refresh')"
          :aria-label="t('routines:page.refresh')"
          class="w-9 h-9 rounded-md text-slate-500 hover:bg-slate-50 transition-colors flex items-center justify-center"
          @click="rt.loadRoutines"
        >
          <i
            class="ph ph-arrow-clockwise"
            :class="rt.routinesLoading && 'animate-spin'"
            aria-hidden="true"
          ></i>
        </button>
        <button
          v-if="rt.routinesAllowed"
          type="button"
          class="h-9 px-3.5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 text-sm font-medium transition-colors flex items-center gap-1.5"
          data-routine-new
          @click="rt.startCreateRoutine"
        >
          <i class="ph ph-plus" aria-hidden="true"></i> {{ t("routines:page.new") }}
        </button>
      </div>
    </header>

    <div class="flex-1 min-h-0 overflow-y-auto custom-scrollbar">
      <div class="max-w-[1120px] mx-auto px-8 py-7 space-y-10">
        <p
          v-if="!rt.routinesAllowed"
          role="status"
          class="flex items-center gap-2 px-4 py-3 rounded-xl bg-slate-100 text-sm text-slate-700"
          data-routines-not-allowed
        >
          <i class="ph ph-lock-simple" aria-hidden="true"></i>{{ t("routines:page.not_allowed") }}
        </p>
        <RoutineAgenda v-if="rt.routines.length" />
        <RoutineList />
      </div>
    </div>

    <RoutineEditor />
  </div>
</template>
