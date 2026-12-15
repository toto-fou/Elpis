<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/routines/RoutineForm.vue — create and edit form in tabs (general, schedule, task, tools). -->
<script setup lang="ts">
import { computed } from "vue";

import AssistantButton from "../common/AssistantButton.vue";
import { useRoutinesDomain } from "../../features/routines/domain";
import { t } from "../../platform/i18n";

const rt = useRoutinesDomain();

// Only categories that have at least one tool are offered to a routine.
const localCategories = computed(() =>
  (rt.mcpUserCategories || []).filter((c) => !Array.isArray(c["tools"]) || c["tools"].length > 0),
);

async function toSkillAssistant(): Promise<void> {
  if (await rt.confirmDiscard()) rt.openAssistant("skill");
}
</script>

<template>
  <!-- CREATE / EDIT form — ONE compact column (max-w-2xl): a single GROUP of fields at a time -->
  <div class="flex-1 flex flex-col min-h-0">
    <nav
      :aria-label="t('routines:form.sections')"
      class="flex items-center gap-1 min-w-0 overflow-x-auto px-5 py-2 border-b border-slate-200 shrink-0"
      data-routine-tabs
    >
      <button
        v-for="tab in rt.routineEditTabs"
        :key="tab.id"
        type="button"
        :aria-current="rt.routineEditTab === tab.id ? 'true' : undefined"
        class="px-3 py-1.5 rounded-md text-xs font-medium transition-colors shrink-0 flex items-center gap-1.5"
        :class="
          rt.routineEditTab === tab.id
            ? 'bg-slate-100 text-slate-900'
            : 'text-slate-500 hover:text-slate-700 hover:bg-slate-50'
        "
        @click="rt.routineEditTab = tab.id"
      >
        <i
          class="ph text-sm"
          :class="[tab.icon, rt.routineEditTab === tab.id ? 'text-blue-600' : 'text-slate-400']"
        ></i
        >{{ t(tab.label) }}
      </button>
    </nav>
    <!-- Full-width scroller (see read view) + tight vertical rhythm: the 2-column form fits WITHOUT -->
    <div class="flex-1 overflow-y-auto custom-scrollbar min-h-0">
      <div class="px-5 py-5 max-w-2xl w-full mx-auto">
        <!-- ONE group at a time, driven by the tabs (routineEditTab) -->

        <!-- ═══════ General ═══════ -->
        <section v-show="rt.routineEditTab === 'general'" class="space-y-3">
          <div class="flex items-end gap-3">
            <div class="flex-1">
              <label class="text-[11px] font-medium text-slate-500 block mb-1">{{
                t("routines:form.name")
              }}</label>
              <input
                v-model="rt.routineForm.name"
                :placeholder="t('routines:form.name_placeholder')"
                class="set-input"
              />
            </div>
            <!-- Input NOT clipped (absolute+opacity-0, not sr-only): focusing a sr-only input would scroll the shell -->
            <label class="relative flex items-center gap-2 pb-1.5 cursor-pointer shrink-0">
              <input
                v-model="rt.routineForm.enabled"
                type="checkbox"
                class="peer absolute inset-0 opacity-0 cursor-pointer"
              />
              <div class="set-switch-track peer-checked:bg-blue-600 peer-checked:border-blue-600"></div>
              <span class="text-xs text-slate-600">{{ t("routines:form.active") }}</span>
            </label>
          </div>

          <!-- ── History PER ROUTINE: bounded log + filtered/bounded notifications -->
          <div class="set-block space-y-2.5" data-routine-history>
            <div class="flex items-center gap-2">
              <i class="ph ph-clock-counter-clockwise text-blue-500"></i>
              <span class="text-xs font-semibold text-slate-700">{{ t("routines:form.history.title") }}</span>
              <span class="text-[10px] text-slate-400">{{ t("routines:form.history.hint") }}</span>
            </div>
            <div class="grid gap-2 sm:grid-cols-3">
              <div>
                <label class="text-[11px] font-medium text-slate-500 block mb-1">{{
                  t("routines:form.history.runs_kept")
                }}</label>
                <input
                  v-model.number="rt.routineForm.runs_keep"
                  type="number"
                  min="0"
                  :max="rt.ROUTINE_KEEP_MAX"
                  :placeholder="'0'"
                  :title="t('routines:form.history.runs_kept_hint')"
                  class="set-input set-control--sm"
                  data-history-runs-keep
                />
              </div>
              <div>
                <label class="text-[11px] font-medium text-slate-500 block mb-1">{{
                  t("routines:form.history.notifications")
                }}</label>
                <select
                  v-model="rt.routineForm.notify_on"
                  class="set-select set-control--sm w-full"
                  data-history-notify-on
                >
                  <option v-for="m in rt.ROUTINE_NOTIFY_MODES" :key="m.id" :value="m.id">
                    {{ t(m.label) }}
                  </option>
                </select>
              </div>
              <div>
                <label class="text-[11px] font-medium text-slate-500 block mb-1">{{
                  t("routines:form.history.notifications_kept")
                }}</label>
                <input
                  v-model.number="rt.routineForm.notify_keep"
                  type="number"
                  min="0"
                  :max="rt.ROUTINE_KEEP_MAX"
                  :disabled="rt.routineForm.notify_on === 'none'"
                  :placeholder="'0'"
                  :title="t('routines:form.history.notifications_kept_hint')"
                  class="set-input set-control--sm disabled:opacity-50"
                  data-history-notify-keep
                />
              </div>
            </div>
          </div>
        </section>

        <!-- ═══════ Schedule ═══════ -->
        <section v-show="rt.routineEditTab === 'schedule'" class="space-y-3">
          <div class="set-block space-y-2.5">
            <!-- Frequency -->
            <select v-model="rt.schedule.freq" class="set-select w-full">
              <option value="minutes">{{ t("routines:form.freq.minutes") }}</option>
              <option value="hourly">{{ t("routines:form.freq.hourly") }}</option>
              <option value="daily">{{ t("routines:form.freq.daily") }}</option>
              <option value="weekly">{{ t("routines:form.freq.weekly") }}</option>
              <option value="monthly">{{ t("routines:form.freq.monthly") }}</option>
              <option value="custom">{{ t("routines:form.freq.custom") }}</option>
              <option value="none">{{ t("routines:form.freq.none") }}</option>
            </select>

            <!-- Every X minutes -->
            <div v-if="rt.schedule.freq === 'minutes'" class="flex items-center gap-2 text-sm text-slate-600">
              <span>{{ t("routines:form.every") }}</span>
              <input
                v-model.number="rt.schedule.everyMinutes"
                type="number"
                min="1"
                max="59"
                class="set-input !w-20 text-center"
              />
              <span>{{ t("routines:form.minutes") }}</span>
            </div>

            <!-- Every hour -->
            <div
              v-else-if="rt.schedule.freq === 'hourly'"
              class="flex items-center gap-2 text-sm text-slate-600"
            >
              <span>{{ t("routines:form.at_minute") }}</span>
              <input
                v-model.number="rt.schedule.atMinute"
                type="number"
                min="0"
                max="59"
                class="set-input !w-20 text-center"
              />
              <span>{{ t("routines:form.of_each_hour") }}</span>
            </div>

            <!-- Every day -->
            <div
              v-else-if="rt.schedule.freq === 'daily'"
              class="flex items-center gap-2 text-sm text-slate-600"
            >
              <span>{{ t("routines:form.at_time") }}</span>
              <input
                v-model="rt.schedule.time"
                type="time"
                :title="t('routines:form.server_time')"
                class="set-input !w-auto"
              />
            </div>

            <!-- Every week -->
            <div v-else-if="rt.schedule.freq === 'weekly'" class="space-y-2">
              <div class="flex flex-wrap gap-1">
                <button
                  v-for="d in rt.weekdayChips"
                  :key="d.day"
                  type="button"
                  class="w-10 h-8 rounded-md text-xs font-medium transition-colors border"
                  :class="
                    rt.isWeekday(d.day)
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                  "
                  @click="rt.toggleWeekday(d.day)"
                >
                  {{ t(d.label) }}
                </button>
              </div>
              <div class="flex items-center gap-2 text-sm text-slate-600">
                <span>{{ t("routines:form.at_time_lower") }}</span>
                <input
                  v-model="rt.schedule.time"
                  type="time"
                  :title="t('routines:form.server_time')"
                  class="set-input !w-auto"
                />
              </div>
            </div>

            <!-- Every month -->
            <div
              v-else-if="rt.schedule.freq === 'monthly'"
              class="flex items-center gap-2 text-sm text-slate-600 flex-wrap"
            >
              <span>{{ t("routines:form.on_day") }}</span>
              <select v-model.number="rt.schedule.dayOfMonth" class="set-select">
                <option v-for="n in 31" :key="n" :value="n">{{ n }}</option>
              </select>
              <span>{{ t("routines:form.of_month_at") }}</span>
              <input
                v-model="rt.schedule.time"
                type="time"
                :title="t('routines:form.server_time')"
                class="set-input !w-auto"
              />
            </div>

            <!-- Advanced (raw cron) -->
            <div v-else-if="rt.schedule.freq === 'custom'">
              <input v-model="rt.schedule.custom" :placeholder="'0 9 * * *'" class="set-input font-mono" />
              <p class="text-[10px] text-slate-400 mt-1">
                <i18next :translation="t('routines:form.cron_format')">
                  <template #format>
                    <span class="font-mono">{{ t("routines:form.cron_format_fields") }}</span>
                  </template>
                </i18next>
              </p>
            </div>

            <!-- No schedule -->
            <p v-else-if="rt.schedule.freq === 'none'" class="text-xs text-slate-500">
              {{ t("routines:form.manual_only") }}
            </p>

            <!-- Live summary -->
            <div class="flex items-center gap-2 pt-2.5 border-t border-slate-100">
              <i class="ph ph-clock text-blue-500"></i>
              <span class="text-xs text-slate-700 font-medium">{{ rt.scheduleSummary }}</span>
              <span
                class="text-[10px] text-slate-400 font-mono ml-auto"
                :title="t('routines:form.cron_built_hint')"
                >{{ rt.builtCron }}</span
              >
            </div>
          </div>

          <!-- ── INCOMING webhook: an HTTP sender (forge, CI, monitoring) triggers this routine — secret-based auth -->
          <div class="set-block space-y-2.5">
            <div class="flex items-center gap-2">
              <i class="ph ph-lightning text-blue-500"></i>
              <span class="text-xs font-semibold text-slate-700">{{ t("routines:form.webhook.title") }}</span>
              <span
                v-if="rt.webhookEnabled"
                class="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700"
                >{{ t("routines:form.webhook.active") }}</span
              >
            </div>

            <p v-if="rt.routineEditMode === 'create'" class="text-[11px] text-slate-400 italic">
              {{ t("routines:form.webhook.save_first") }}
            </p>

            <template v-else>
              <div class="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  :disabled="rt.webhookBusy"
                  class="text-xs px-2.5 py-1.5 rounded-md bg-blue-600 text-white hover:bg-blue-700 transition-colors disabled:opacity-50 flex items-center gap-1.5"
                  @click="rt.rotateWebhook"
                >
                  <i class="ph ph-key"></i> {{ t("routines:form.webhook.generate") }}
                </button>
                <button
                  v-if="rt.webhookEnabled"
                  type="button"
                  :disabled="rt.webhookBusy"
                  class="text-xs px-2.5 py-1.5 rounded-md bg-slate-100 hover:bg-red-50 text-slate-600 hover:text-red-600 transition-colors disabled:opacity-50 flex items-center gap-1.5"
                  @click="rt.disableWebhook"
                >
                  <i class="ph ph-power"></i> {{ t("routines:form.webhook.disable") }}
                </button>
              </div>

              <!-- Token: shown ONCE only, right after generation -->
              <div v-if="rt.webhookSecret">
                <label class="text-[11px] font-medium text-amber-700 block mb-1"
                  >{{ t("routines:form.webhook.token") }}
                  <span class="font-normal">{{ t("routines:form.webhook.token_once") }}</span></label
                >
                <div class="flex items-center gap-1.5">
                  <code
                    class="text-[11px] font-mono bg-amber-50 border border-amber-200 rounded px-1.5 py-1 truncate flex-1 min-w-0"
                    >{{ rt.webhookSecret }}</code
                  >
                  <button
                    type="button"
                    :title="t('routines:form.webhook.copy')"
                    class="w-7 h-7 shrink-0 rounded-md bg-white border border-amber-200 text-amber-700 hover:bg-amber-100 flex items-center justify-center"
                    @click="rt.copyWebhookText(rt.webhookSecret)"
                  >
                    <i class="ph ph-copy" style="font-size: 12px"></i>
                  </button>
                </div>
              </div>

              <div v-if="rt.webhookEnabled" class="space-y-2.5">
                <div>
                  <label class="text-[11px] font-medium text-slate-500 block mb-1">{{
                    t("routines:form.webhook.url")
                  }}</label>
                  <div class="flex items-center gap-1.5">
                    <code
                      class="text-[11px] font-mono bg-slate-50 border border-slate-200 rounded px-1.5 py-1 truncate flex-1 min-w-0"
                      >{{ rt.webhookUrl() }}</code
                    >
                    <button
                      type="button"
                      :title="t('routines:form.webhook.copy')"
                      class="w-7 h-7 shrink-0 rounded-md bg-white border border-slate-200 text-slate-500 hover:text-blue-600 hover:border-blue-300 flex items-center justify-center"
                      @click="rt.copyWebhookText(rt.webhookUrl())"
                    >
                      <i class="ph ph-copy" style="font-size: 12px"></i>
                    </button>
                  </div>
                </div>
                <div class="grid gap-2 sm:grid-cols-3">
                  <div>
                    <label class="text-[11px] font-medium text-slate-500 block mb-1">{{
                      t("routines:form.webhook.events")
                    }}</label>
                    <!-- raw local state (parsed on save): a derived field re-normalised every keystroke and evicted the -->
                    <input
                      v-model="rt.webhookEventsInput"
                      :title="t('routines:form.webhook.events_hint')"
                      :placeholder="t('routines:form.webhook.events_placeholder')"
                      class="set-input set-control--sm font-mono"
                    />
                  </div>
                  <div>
                    <label class="text-[11px] font-medium text-slate-500 block mb-1">{{
                      t("routines:form.webhook.branch")
                    }}</label>
                    <input
                      v-model="rt.webhookFilterForm.branch"
                      placeholder="—"
                      class="set-input set-control--sm font-mono"
                    />
                  </div>
                  <div>
                    <label class="text-[11px] font-medium text-slate-500 block mb-1">{{
                      t("routines:form.webhook.repo")
                    }}</label>
                    <input
                      v-model="rt.webhookFilterForm.repo"
                      :placeholder="t('routines:form.webhook.repo_placeholder')"
                      class="set-input set-control--sm font-mono"
                    />
                  </div>
                </div>
                <button
                  type="button"
                  :disabled="rt.webhookBusy"
                  class="text-xs px-2.5 py-1.5 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors disabled:opacity-50 flex items-center gap-1.5"
                  @click="rt.saveWebhookFilter()"
                >
                  <i class="ph ph-check"></i> {{ t("common:actions.save") }}
                </button>
              </div>
            </template>
          </div>

          <!-- ── Chaining (Jenkins-style): starts after another routine — saved with the routine (global button) -->
          <div class="set-block space-y-2.5">
            <div class="flex items-center gap-2">
              <i class="ph ph-link text-blue-500"></i>
              <span class="text-xs font-semibold text-slate-700">{{ t("routines:form.chain.title") }}</span>
            </div>
            <div class="grid gap-2 sm:grid-cols-2">
              <div>
                <label class="text-[11px] font-medium text-slate-500 block mb-1">{{
                  t("routines:form.chain.after")
                }}</label>
                <select v-model="rt.routineForm.trigger_after_id" class="set-select set-control--sm w-full">
                  <option :value="null">{{ t("routines:form.chain.none") }}</option>
                  <option
                    v-for="r in rt.routines.filter((x) => x.id !== rt.selectedRoutineId)"
                    :key="r.id"
                    :value="r.id"
                  >
                    {{ r.name }}
                  </option>
                </select>
              </div>
              <div>
                <label class="text-[11px] font-medium text-slate-500 block mb-1">{{
                  t("routines:form.chain.if")
                }}</label>
                <select
                  v-model="rt.routineForm.trigger_after_on"
                  :disabled="!rt.routineForm.trigger_after_id"
                  class="set-select set-control--sm w-full disabled:opacity-50"
                >
                  <option value="ok">{{ t("routines:form.chain.success") }}</option>
                  <option value="error">{{ t("routines:form.chain.failure") }}</option>
                  <option value="always">{{ t("routines:form.chain.always") }}</option>
                </select>
              </div>
            </div>
          </div>
        </section>

        <!-- ═══════ Task (model, prompts, reasoning) ═══════ -->
        <section v-show="rt.routineEditTab === 'prompt'" class="space-y-3">
          <!-- Server + model: the pair is ATOMIC (two servers can expose the same model name), hence two -->
          <div class="grid grid-cols-2 gap-3">
            <div>
              <label class="text-[11px] font-medium text-slate-500 block mb-1">{{
                t("routines:form.task.server")
              }}</label>
              <select
                v-model="rt.routineForm.connector_id"
                class="set-select w-full"
                @change="rt.onRoutineConnectorChange"
              >
                <option v-if="rt.builtinAllowed" :value="null">{{ t("routines:form.task.builtin") }}</option>
                <option v-for="c in rt.pickerConnectors || []" :key="c.id" :value="c.id">
                  {{ c.label }}
                </option>
              </select>
            </div>
            <div>
              <label class="text-[11px] font-medium text-slate-500 block mb-1">{{
                t("routines:form.task.model")
              }}</label>
              <select v-model="rt.routineForm.model" class="set-select w-full">
                <option value="">
                  {{
                    rt.routineModelsUnavailable
                      ? t("routines:form.task.models_unavailable")
                      : t("routines:form.task.default_model")
                  }}
                </option>
                <option v-for="m in rt.routineModelOptions" :key="m.id" :value="m.id">
                  {{ m.label }}
                </option>
              </select>
            </div>
          </div>

          <!-- Prompt (system) -->
          <div>
            <label class="text-[11px] font-medium text-slate-500 block mb-1"
              >{{ t("routines:form.task.system_prompt") }}
              <span class="text-slate-400">{{ t("routines:form.task.optional") }}</span></label
            >
            <textarea
              v-model="rt.routineForm.system_prompt"
              rows="2"
              :placeholder="t('routines:form.task.system_prompt_placeholder')"
              class="set-textarea !min-h-0"
            ></textarea>
          </div>

          <!-- Task prompt -->
          <div>
            <label class="text-[11px] font-medium text-slate-500 block mb-1">{{
              t("routines:form.task.task_prompt")
            }}</label>
            <textarea
              v-model="rt.routineForm.task_prompt"
              rows="5"
              :placeholder="t('routines:form.task.task_prompt_placeholder')"
              class="set-textarea"
            ></textarea>
          </div>

          <!-- Reasoning mode — input NOT clipped (see the "Active" toggle): sr-only here would trigger the shell's scroll trap -->
          <label class="relative flex items-center gap-2 cursor-pointer w-fit">
            <input
              v-model="rt.routineForm.thinking_mode"
              type="checkbox"
              class="peer absolute inset-0 opacity-0 cursor-pointer"
            />
            <div class="set-switch-track peer-checked:bg-blue-600 peer-checked:border-blue-600"></div>
            <span class="text-xs text-slate-600">{{ t("routines:form.task.thinking_mode") }}</span>
          </label>
        </section>

        <!-- ═══════ Tools: MCP, skills ═══════ -->
        <section v-show="rt.routineEditTab === 'tools'" class="space-y-3">
          <!-- MCP servers: ONE single container, two groups separated by a rule -->
          <div>
            <label class="text-[11px] font-medium text-slate-500 block mb-1.5">{{
              t("routines:form.tools.mcp_servers")
            }}</label>
            <div class="border border-slate-200 rounded-lg p-3 space-y-3">
              <!-- Local tools -->
              <div>
                <div class="text-xs font-semibold text-slate-600 mb-1.5">
                  {{ t("routines:form.tools.local") }}
                </div>
                <div v-if="localCategories.length === 0" class="text-[11px] text-slate-400 italic">
                  {{ t("routines:form.tools.no_local") }}
                </div>
                <div v-else class="grid gap-0.5 sm:grid-cols-2" data-mcp-local>
                  <label
                    v-for="cat in localCategories"
                    :key="cat.name"
                    class="relative flex items-center gap-2 px-2 py-1.5 rounded-md hover:bg-slate-50 cursor-pointer min-w-0"
                  >
                    <input
                      type="checkbox"
                      :checked="rt.isLocalCatOn(cat.name)"
                      class="peer absolute inset-0 opacity-0 cursor-pointer"
                      @change="rt.toggleRoutineLocalCat(cat.name)"
                    />
                    <i class="ph text-base text-slate-400 shrink-0" :class="cat.icon || 'ph-package'"></i>
                    <span class="text-xs text-slate-700 truncate flex-1">{{ cat.label || cat.name }}</span>
                    <div class="set-switch-track peer-checked:bg-blue-600 peer-checked:border-blue-600"></div>
                  </label>
                </div>
              </div>
              <!-- External servers -->
              <div class="pt-3 border-t border-slate-100">
                <div class="text-xs font-semibold text-slate-600 mb-1.5">
                  {{ t("routines:form.tools.external") }}
                </div>
                <div v-if="rt.pinnedServers.length === 0" class="text-[11px] text-slate-400 italic">
                  {{ t("routines:form.tools.no_external") }}
                </div>
                <div v-else class="grid gap-0.5 sm:grid-cols-2" data-mcp-external>
                  <label
                    v-for="srv in rt.pinnedServers"
                    :key="srv.id"
                    class="relative flex items-center gap-2 px-2 py-1.5 rounded-md hover:bg-slate-50 cursor-pointer min-w-0"
                  >
                    <input
                      type="checkbox"
                      :checked="rt.isExternalOn(srv.id)"
                      class="peer absolute inset-0 opacity-0 cursor-pointer"
                      @change="rt.toggleRoutineExternal(srv)"
                    />
                    <span class="text-xs text-slate-700 truncate flex-1">{{ srv.name }}</span>
                    <span class="text-[9px] text-slate-400 font-mono shrink-0">{{ srv.type }}</span>
                    <div class="set-switch-track peer-checked:bg-blue-600 peer-checked:border-blue-600"></div>
                  </label>
                </div>
              </div>
            </div>
          </div>
        </section>

        <!-- ═══════ Skills ═══════ -->
        <section v-show="rt.routineEditTab === 'tools'" class="space-y-3 mt-6 pt-5 border-t border-slate-100">
          <!-- Attached skills: the run's agent has no skill index — the body of each ticked skill is injected into its -->
          <div>
            <label class="text-[11px] font-medium text-slate-500 block mb-1.5">
              {{ t("routines:form.skills.title") }}
              <span class="text-slate-400">{{ t("routines:form.task.optional") }}</span>
              <!-- &nbsp;: Vue (condense mode) drops the blank node between spans -->
              <span v-if="rt.routineSkillsCount" class="text-slate-400"
                >&nbsp;{{ t("routines:form.skills.selected", { count: rt.routineSkillsCount }) }}</span
              >
            </label>
            <div class="border border-slate-200 rounded-lg p-3">
              <!-- Sub-skills are LISTED under their package by default (the chevron folds): folded by default, they used to look like -->
              <p class="text-[10px] text-slate-400 mb-1.5">
                {{ t("routines:form.skills.package_hint") }}
              </p>
              <p
                v-if="rt.routineSkillsLoadedOk && rt.noPersonalRoutineSkills"
                class="text-[11px] text-slate-400 italic mb-1.5"
              >
                <i18next :translation="t('routines:form.skills.none_personal')">
                  <template #link>
                    <AssistantButton
                      link
                      :label="t('routines:form.skills.create_with_assistant')"
                      class="not-italic"
                      @click="toSkillAssistant"
                    />
                  </template>
                </i18next>
              </p>
              <div v-if="rt.routineSkillsLoading && !rt.routineSkills.length" class="text-center py-2">
                <i class="ph ph-spinner animate-spin text-slate-300"></i>
              </div>
              <!-- (pass 6, F13) — loading failure ≠ empty list: before, a failing /api/skills showed -->
              <div
                v-else-if="!rt.routineSkillsLoadedOk"
                class="text-[11px] text-slate-400 italic flex items-center gap-2"
              >
                <span>{{ t("routines:form.skills.load_error") }}</span>
                <button
                  type="button"
                  class="text-blue-600 hover:underline font-medium not-italic"
                  @click="rt.reloadRoutineSkills()"
                >
                  {{ t("common:actions.retry") }}
                </button>
              </div>
              <div v-else-if="!rt.routineSkills.length" class="text-[11px] text-slate-400 italic">
                {{ t("routines:form.skills.none_available") }}
              </div>
              <!-- Tree: roots (packages, expandable via chevron) → indented sub-skills. -->
              <div v-else class="max-h-[45vh] overflow-y-auto custom-scrollbar space-y-0.5">
                <template v-for="node in rt.routineSkillTree" :key="node.skill.id || node.skill.name">
                  <div class="flex items-center gap-1">
                    <button
                      v-if="node.children.length"
                      type="button"
                      :aria-expanded="rt.isSkillExpanded(node.skill.id || node.skill.name) ? 'true' : 'false'"
                      :aria-label="t('routines:form.skills.children_of', { name: node.skill.name })"
                      class="w-5 h-5 rounded flex items-center justify-center text-slate-400 hover:bg-slate-50 hover:text-slate-600 shrink-0 transition-colors"
                      @click="rt.toggleSkillExpand(node.skill.id || node.skill.name)"
                    >
                      <i
                        class="ph text-[11px]"
                        :class="
                          rt.isSkillExpanded(node.skill.id || node.skill.name)
                            ? 'ph-caret-down'
                            : 'ph-caret-right'
                        "
                      ></i>
                    </button>
                    <span v-else class="w-5 shrink-0"></span>
                    <label
                      :title="node.skill.description || ''"
                      class="flex items-center gap-2 p-1 rounded hover:bg-slate-50 cursor-pointer flex-1 min-w-0"
                    >
                      <input
                        type="checkbox"
                        :checked="rt.isRoutineSkillOn(node.skill.id || node.skill.name)"
                        class="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                        @change="rt.toggleRoutineSkill(node.skill.id || node.skill.name)"
                      />
                      <i class="ph ph-graduation-cap text-sm text-slate-400 shrink-0"></i>
                      <span class="text-xs text-slate-700 truncate flex-1">{{ node.skill.name }}</span>
                      <span v-if="node.children.length" class="text-[9px] text-slate-400 shrink-0">{{
                        t("routines:form.skills.children_count", { count: node.children.length })
                      }}</span>
                      <span
                        v-else-if="rt.skillDomainBadge(node.skill)"
                        class="text-[9px] text-slate-400 shrink-0"
                        >{{ rt.skillDomainBadge(node.skill) }}</span
                      >
                    </label>
                  </div>
                  <template v-if="rt.isSkillExpanded(node.skill.id || node.skill.name)">
                    <div
                      v-for="c in node.children"
                      :key="c.id || c.name"
                      class="flex items-center gap-1"
                      :style="{ paddingLeft: 0.25 + (c.depth || 1) * 1.5 + 'rem' }"
                    >
                      <label
                        :title="c.description || ''"
                        class="flex items-center gap-2 p-1 rounded hover:bg-slate-50 cursor-pointer flex-1 min-w-0"
                      >
                        <input
                          type="checkbox"
                          :checked="rt.isRoutineSkillOn(c.id || c.name)"
                          class="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                          @change="rt.toggleRoutineSkill(c.id || c.name)"
                        />
                        <i class="ph ph-arrow-elbow-down-right text-[11px] text-slate-300 shrink-0"></i>
                        <span class="text-xs text-slate-600 truncate flex-1">{{
                          rt.skillLeafLabel(c, node.skill)
                        }}</span>
                      </label>
                    </div>
                  </template>
                </template>
              </div>
              <!-- Selections that no longer resolve (skill deleted/renamed): visible, removable, and stripped from the payload on -->
              <div
                v-if="rt.orphanRoutineSkills.length"
                class="mt-1.5 pt-1.5 border-t border-slate-100 flex flex-wrap gap-1"
              >
                <span
                  v-for="sid in rt.orphanRoutineSkills"
                  :key="'orph:' + sid"
                  :title="t('routines:form.skills.orphan_hint')"
                  class="text-[11px] px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-700 flex items-center gap-1"
                >
                  {{ sid }}
                  <button
                    type="button"
                    class="hover:text-amber-900 flex items-center"
                    :aria-label="t('routines:form.skills.remove', { name: sid })"
                    @click="rt.removeRoutineSkill(sid)"
                  >
                    <i class="ph ph-x text-[10px]"></i>
                  </button>
                </span>
              </div>
            </div>
          </div>
        </section>

        <!-- (The run log lives ONLY in the read view.) -->
      </div>
    </div>
    <!-- /full-width scroller -->

    <!-- action bar -->
    <div class="border-t border-slate-200 px-3 py-2 flex items-center gap-2 shrink-0">
      <button
        v-if="rt.routineEditMode === 'edit'"
        :disabled="rt.routinesBusy || !!(rt.viewed && !rt.viewed.enabled)"
        :title="rt.viewed && !rt.viewed.enabled ? t('routines:view.paused_hint') : ''"
        class="text-xs px-3 py-1.5 rounded-md bg-emerald-50 hover:bg-emerald-100 text-emerald-700 transition-colors flex items-center gap-1.5 disabled:opacity-50"
        @click="rt.runRoutineNow"
      >
        <i class="ph ph-play"></i> {{ t("routines:view.run_now") }}
      </button>
      <button
        v-if="rt.routineEditMode === 'edit'"
        :disabled="rt.routinesBusy"
        class="text-xs px-3 py-1.5 rounded-md bg-white border border-slate-200 hover:bg-red-50 hover:border-red-200 hover:text-red-600 text-slate-600 transition-colors flex items-center gap-1.5 disabled:opacity-50"
        @click="rt.deleteRoutine()"
      >
        <i class="ph ph-trash"></i> {{ t("common:actions.delete") }}
      </button>
      <div class="ml-auto flex items-center gap-2">
        <button
          class="text-xs px-3 py-1.5 rounded-md bg-white border border-slate-200 hover:bg-slate-50 text-slate-600 transition-colors"
          @click="rt.cancelRoutineEdit"
        >
          {{ t("common:actions.cancel") }}
        </button>
        <button
          :disabled="rt.routinesBusy"
          class="text-xs px-3 py-1.5 rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 transition-colors flex items-center gap-1.5"
          @click="rt.saveRoutine"
        >
          <i class="ph ph-floppy-disk"></i>
          {{ rt.routineEditMode === "edit" ? t("common:actions.save") : t("common:actions.create") }}
        </button>
      </div>
    </div>
  </div>
</template>
