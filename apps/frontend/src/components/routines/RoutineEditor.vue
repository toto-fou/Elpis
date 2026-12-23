<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/routines/RoutineEditor.vue — routine editor dialog: sections on the left, one at a time, actions at the bottom. -->
<script setup lang="ts">
import { computed } from "vue";

import RoutineForm from "./RoutineForm.vue";
import RoutineRuns from "./RoutineRuns.vue";
import { useRoutinesDomain } from "../../features/routines/domain";
import { t } from "../../platform/i18n";

const rt = useRoutinesDomain();
const creating = computed(() => rt.routineEditMode === "create");
const tabs = computed(() => rt.routineEditTabs.filter((tab) => !creating.value || tab.id !== "runs"));
const current = computed(() => rt.routines.find((r) => r.id === rt.selectedRoutineId) ?? null);
const waitsAt = computed(() => rt.editedWaitsAt);
</script>

<template>
  <Transition name="modal">
    <div
      v-if="rt.routineIsEditing"
      data-a11y-modal
      role="dialog"
      aria-modal="true"
      aria-labelledby="routine-editor-title"
      class="elpis-routines-page fixed inset-0 z-[6000] flex items-center justify-center bg-slate-900/60 p-4"
      data-routine-editor
      @click.self="rt.cancelRoutineEdit()"
    >
      <div
        class="bg-white rounded-2xl shadow-2xl ring-1 ring-slate-200 w-full max-w-[900px] h-[min(680px,calc(100vh-2rem))] overflow-hidden flex flex-col"
      >
        <header class="flex items-center gap-3.5 pl-6 pr-4 py-4 border-b border-slate-200 shrink-0">
          <span
            class="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0"
          >
            <i class="ph text-xl" :class="creating ? 'ph-plus' : 'ph-clock-countdown'" aria-hidden="true"></i>
          </span>
          <div class="flex-1 min-w-0">
            <h3
              id="routine-editor-title"
              class="text-[17px] font-semibold text-slate-900 leading-tight truncate"
            >
              <span
                v-if="rt.routineDirty"
                class="text-amber-700"
                :title="t('routines:page.unsaved')"
                :aria-label="t('routines:page.unsaved')"
                data-routine-dirty
                >{{ "● " }}</span>{{
                creating ? t("routines:page.new_title") : rt.routineForm.name || t("routines:page.unnamed")
              }}
            </h3>
            <p class="text-[13px] text-slate-500 truncate">{{ rt.scheduleSummary }}</p>
          </div>
          <label class="relative flex items-center gap-2 cursor-pointer shrink-0">
            <input
              v-model="rt.routineForm.enabled"
              type="checkbox"
              class="peer absolute inset-0 opacity-0 cursor-pointer"
              data-routine-enabled
            />
            <span class="set-switch-track peer-checked:bg-blue-600 peer-checked:border-blue-600"></span>
            <span class="text-sm text-slate-700">{{ t("routines:form.active") }}</span>
          </label>
          <button
            type="button"
            :aria-label="t('common:actions.close')"
            :title="t('common:actions.close')"
            class="w-9 h-9 rounded-lg text-slate-500 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center transition-colors shrink-0"
            @click="rt.cancelRoutineEdit()"
          >
            <i class="ph ph-x text-lg" aria-hidden="true"></i>
          </button>
        </header>

        <div class="flex-1 min-h-0 flex">
          <nav
            :aria-label="t('routines:form.sections')"
            class="w-52 shrink-0 flex flex-col gap-0.5 p-3 border-r border-slate-200 bg-slate-50"
            data-routine-tabs
          >
            <button
              v-for="tab in tabs"
              :key="tab.id"
              type="button"
              :aria-current="rt.routineEditTab === tab.id ? 'true' : undefined"
              class="h-10 px-3 rounded-lg flex items-center gap-2.5 text-sm text-left transition-colors"
              :class="
                rt.routineEditTab === tab.id
                  ? 'bg-white text-slate-900 font-semibold ring-1 ring-slate-200'
                  : 'text-slate-600 hover:bg-slate-100'
              "
              @click="rt.routineEditTab = tab.id"
            >
              <i
                class="ph text-[17px]"
                :class="[tab.icon, rt.routineEditTab === tab.id ? 'text-blue-600' : 'text-slate-400']"
                aria-hidden="true"
              ></i>
              <span class="flex-1">{{ t(tab.label) }}</span>
              <i
                v-if="tab.id === 'schedule' && waitsAt"
                class="ph ph-warning text-amber-600"
                :title="
                  rt.waitMaxMinutes
                    ? t('routines:card.will_wait', { time: waitsAt })
                    : t('routines:card.will_skip', { time: waitsAt })
                "
                aria-hidden="true"
              ></i>
            </button>
          </nav>
          <div class="flex-1 min-w-0 overflow-y-auto custom-scrollbar">
            <div class="px-9 py-7 max-w-[620px]">
              <RoutineRuns v-if="rt.routineEditTab === 'runs'" />
              <RoutineForm v-else :waits-at="waitsAt" />
            </div>
          </div>
        </div>

        <footer class="flex items-center gap-2 px-6 py-3.5 border-t border-slate-200 shrink-0">
          <template v-if="!creating">
            <button
              type="button"
              :disabled="rt.routinesBusy"
              class="h-9 px-3 rounded-lg text-sm transition-colors disabled:opacity-50"
              :class="
                rt.deleteArmed
                  ? 'bg-red-50 text-red-700 font-semibold ring-1 ring-inset ring-red-300'
                  : 'text-red-700 hover:bg-red-50'
              "
              data-routine-delete
              @click="rt.deleteRoutine()"
            >
              {{ rt.deleteArmed ? t("routines:editor.delete_confirm") : t("common:actions.delete") }}
            </button>
            <button
              type="button"
              :disabled="rt.routinesBusy || !current?.enabled || (current?.running_count ?? 0) > 0"
              :title="current && !current.enabled ? t('routines:view.paused_hint') : ''"
              class="h-9 px-3 rounded-lg text-sm text-slate-700 hover:bg-slate-100 flex items-center gap-1.5 transition-colors disabled:opacity-50"
              @click="rt.runRoutineNow()"
            >
              <i class="ph ph-play" aria-hidden="true"></i>{{ t("routines:view.run_now") }}
            </button>
          </template>
          <div class="ml-auto flex items-center gap-2">
            <button
              type="button"
              class="h-9 px-3.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-sm text-slate-800 transition-colors"
              @click="rt.cancelRoutineEdit()"
            >
              {{ t("common:actions.cancel") }}
            </button>
            <button
              v-if="creating"
              type="button"
              :disabled="rt.routinesBusy"
              class="h-9 px-3.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-sm text-slate-800 transition-colors disabled:opacity-50"
              @click="rt.saveRoutine({ paused: true })"
            >
              {{ t("routines:editor.create_paused") }}
            </button>
            <button
              type="button"
              :disabled="rt.routinesBusy"
              class="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-sm font-medium text-white transition-colors disabled:opacity-50"
              data-routine-save
              @click="rt.saveRoutine()"
            >
              {{ creating ? t("common:actions.create") : t("common:actions.save") }}
            </button>
          </div>
        </footer>
      </div>
    </div>
  </Transition>
</template>
