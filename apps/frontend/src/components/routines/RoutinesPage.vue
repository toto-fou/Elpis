<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/routines/RoutinesPage.vue — routines page: header (back, actions), list, read view or form. -->
<script setup lang="ts">
import AssistantButton from "../common/AssistantButton.vue";
import RoutineForm from "./RoutineForm.vue";
import RoutineList from "./RoutineList.vue";
import RoutineView from "./RoutineView.vue";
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
    <!-- == Header ================================================ -->
    <header
      class="h-16 shrink-0 flex items-center justify-between gap-3 px-4 bg-white border-b border-slate-200"
    >
      <div class="flex items-center gap-3 min-w-0 shrink-0">
        <button
          :title="rt.routineIsEditing ? t('routines:page.cancel_and_back') : t('routines:page.back_to_chat')"
          class="w-9 h-9 rounded-lg text-slate-500 hover:bg-slate-50 hover:text-slate-700 flex items-center justify-center transition-colors shrink-0"
          @click="rt.routineIsEditing ? rt.cancelRoutineEdit() : rt.closeRoutinesPage()"
        >
          <i class="ph ph-arrow-left text-lg"></i>
        </button>
        <i class="ph ph-clock-countdown text-blue-500 text-2xl shrink-0"></i>
        <div class="min-w-0">
          <h2 class="font-bold text-base text-slate-900 tracking-tight leading-tight">
            <span
              v-if="rt.routineDirty"
              class="text-amber-700"
              :title="t('routines:page.unsaved')"
              :aria-label="t('routines:page.unsaved')"
              data-routine-dirty
              >{{ "● " }}</span>{{
              !rt.routineIsEditing
                ? t("routines:page.title")
                : rt.routineEditMode === "edit"
                  ? t("routines:page.edit_title")
                  : t("routines:page.new_title")
            }}
          </h2>
          <p
            v-if="!rt.routineIsEditing"
            class="text-xs text-slate-500 truncate"
            :title="t('routines:page.subtitle_hint')"
          >
            {{ t("routines:page.subtitle") }}
          </p>
          <p v-else class="text-xs text-slate-500 truncate">
            {{ rt.routineForm.name || t("routines:page.unnamed") }} · {{ rt.scheduleSummary }}
          </p>
        </div>
      </div>

      <div v-if="!rt.routineIsEditing" class="flex items-center gap-1.5 shrink-0">
        <button
          class="text-xs px-3 py-1.5 rounded-md bg-blue-600 text-white hover:bg-blue-700 transition-colors flex items-center gap-1.5"
          @click="rt.startCreateRoutine"
        >
          <i class="ph ph-plus"></i> {{ t("routines:page.new") }}
        </button>
        <AssistantButton :title="t('routines:page.assistant_title')" @click="rt.openAssistant('routine')" />
        <button
          :title="t('routines:page.refresh')"
          class="w-9 h-9 rounded-md text-slate-500 hover:bg-slate-50 transition-colors flex items-center justify-center"
          @click="rt.loadRoutines"
        >
          <i class="ph ph-arrow-clockwise" :class="rt.routinesLoading && 'animate-spin'"></i>
        </button>
      </div>
    </header>

    <!-- == Body: two columns (list | editor) ===================== -->
    <div class="flex-1 flex min-h-0">
      <RoutineList />
      <!-- RIGHT: editor / placeholder -->
      <div class="flex-1 flex flex-col min-h-0">
        <!-- Empty: only when there is no routine (otherwise the view opens by itself). -->
        <div
          v-if="rt.routineEditMode === ''"
          class="flex-1 flex flex-col items-center justify-center text-center px-6"
        >
          <i class="ph ph-clock-countdown text-slate-300 text-3xl block mb-3"></i>
          <p v-if="rt.routinesLoading && !rt.routines.length" class="text-sm text-slate-400">
            {{ t("common:states.loading") }}
          </p>
          <template v-else-if="rt.routines.length === 0">
            <p class="text-sm text-slate-500">{{ t("routines:page.none_scheduled") }}</p>
            <button
              class="mt-3 text-xs px-3 py-1.5 rounded-md bg-blue-600 text-white hover:bg-blue-700 transition-colors"
              @click="rt.startCreateRoutine"
            >
              {{ t("routines:page.create") }}
            </button>
            <AssistantButton class="mt-2" @click="rt.openAssistant('routine')" />
          </template>
          <p v-else class="text-sm text-slate-500">
            {{ t("routines:page.select_hint") }}
          </p>
        </div>

        <RoutineView v-else-if="rt.routineEditMode === 'view' && rt.viewed" />
        <RoutineForm v-else />
      </div>
    </div>
  </div>
</template>
