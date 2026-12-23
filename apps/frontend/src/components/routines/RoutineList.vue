<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/routines/RoutineList.vue — creation button and one card per routine, sorted: state, schedule, last run; run, on/off, last result and edit. -->
<script setup lang="ts">
import { computed } from "vue";

import type { ListedRoutine } from "../../features/routines/api";
import { useRoutinesDomain } from "../../features/routines/domain";
import { formatDateTime } from "../../platform/format";
import { t } from "../../platform/i18n";

const rt = useRoutinesDomain();
const activeCount = computed(() => rt.routines.filter((r) => r.enabled).length);
const pausedCount = computed(() => rt.routines.length - activeCount.value);

function icon(r: ListedRoutine): string {
  if (r.cron_expr) return "ph-clock-countdown";
  if (r.webhook_enabled) return "ph-lightning";
  if (r.trigger_after_id) return "ph-link";
  return "ph-hand-pointing";
}

/** When it runs: the schedule, else its webhook, else the routine it follows, else by hand only (same order as the icon). */
function when(r: ListedRoutine): string {
  if (r.cron_expr) return rt.cronReadable(r.cron_expr);
  if (r.webhook_enabled) return t("routines:card.webhook");
  if (r.trigger_after_id) return t("routines:view.after", { name: rt.routineNameById(r.trigger_after_id) });
  return t("routines:card.manual");
}

function summary(r: ListedRoutine): string {
  const tools = rt.mcpSummary(r.mcp_snapshot, rt.mcpUserCategories);
  return [when(r), r.model || t("routines:view.model_default"), tools.join(", ")].filter(Boolean).join(" · ");
}

/** State shown next to the name, with its tone; `null` for a routine with nothing to report. */
function state(r: ListedRoutine): { text: string; tone: string } | null {
  if (r.running_count > 0) return { text: t("routines:card.running"), tone: "text-blue-700" };
  if (r.waiting_count > 0) return { text: t("routines:card.waiting"), tone: "text-blue-700" };
  if (!r.enabled) return { text: t("routines:state.paused"), tone: "text-slate-500" };
  const at = rt.waitingSoon.get(r.id);
  if (at)
    return {
      text: rt.waitMaxMinutes
        ? t("routines:card.will_wait", { time: at })
        : t("routines:card.will_skip", { time: at }),
      tone: "text-amber-700",
    };
  return null;
}

function lastRunStatus(r: ListedRoutine): string {
  const s = r.last_run?.["status"];
  return typeof s === "string" ? s : "";
}

function lastRunAt(r: ListedRoutine): number | null {
  const at = r.last_run?.["started_at"];
  return typeof at === "number" ? at : null;
}

function nextText(r: ListedRoutine): string {
  const next = rt.nextRunOf(r);
  return next
    ? t("routines:card.next", {
        when: formatDateTime(next, { weekday: "short", hour: "2-digit", minute: "2-digit" }),
      })
    : "";
}
</script>

<template>
  <section :aria-label="t('routines:list.title')" data-routine-list>
    <div class="flex flex-wrap items-center gap-3 mb-3">
      <h2 class="text-base font-semibold text-slate-900">{{ t("routines:list.title") }}</h2>
      <span v-if="rt.routines.length" class="flex items-center gap-1.5 text-sm text-slate-500">
        <span>{{ t("routines:list.active", { count: activeCount }) }}</span>
        <template v-if="pausedCount">
          <span aria-hidden="true">·</span>
          <span>{{ t("routines:list.paused", { count: pausedCount }) }}</span>
        </template>
      </span>
      <div class="ml-auto flex flex-wrap items-center gap-2">
        <span id="routine-sort-label" class="text-xs text-slate-500">{{ t("routines:sort.label") }}</span>
        <div
          role="radiogroup"
          aria-labelledby="routine-sort-label"
          class="inline-flex p-0.5 rounded-lg bg-slate-100"
        >
          <button
            v-for="m in rt.sortModes"
            :key="m.id"
            type="button"
            role="radio"
            :aria-checked="rt.sortMode === m.id ? 'true' : 'false'"
            class="px-3 h-7 rounded-md text-xs transition-colors"
            :class="
              rt.sortMode === m.id ? 'bg-white text-slate-900 font-semibold shadow-sm' : 'text-slate-600'
            "
            @click="rt.sortMode = m.id"
          >
            {{ t(m.label) }}
          </button>
        </div>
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
    </div>

    <div v-if="rt.routinesLoading && !rt.routines.length" class="text-center py-10">
      <i class="ph ph-spinner animate-spin text-slate-400 text-2xl" aria-hidden="true"></i>
    </div>
    <div v-else-if="rt.routinesError" class="text-center py-10">
      <p class="text-sm text-slate-500">{{ rt.routinesError }}</p>
      <button
        type="button"
        class="mt-3 text-xs px-3 py-1.5 rounded-md bg-white border border-slate-200 hover:bg-slate-50 text-slate-600 transition-colors"
        @click="rt.loadRoutines"
      >
        {{ t("common:actions.retry") }}
      </button>
    </div>
    <p
      v-else-if="rt.routines.length === 0"
      class="text-sm text-slate-500 border border-dashed border-slate-200 rounded-xl px-4 py-8 text-center"
    >
      {{ t("routines:list.empty") }}
    </p>
    <ul v-else class="space-y-2.5">
      <li v-for="r in rt.sortedRoutines" :key="r.id">
        <article
          class="relative flex items-center gap-4 pl-5 pr-4 py-4 border border-slate-200 rounded-xl bg-white hover:border-blue-200 transition-colors"
          :data-routine-card="r.id"
        >
          <span
            class="w-9 h-9 rounded-lg flex items-center justify-center shrink-0"
            :class="r.enabled ? 'bg-blue-50 text-blue-600' : 'bg-slate-100 text-slate-400'"
            aria-hidden="true"
          >
            <i class="ph text-lg" :class="icon(r)"></i>
          </span>
          <div class="flex-1 min-w-0">
            <h3 class="flex flex-wrap items-baseline gap-x-2.5 text-[15px] font-semibold">
              <button
                type="button"
                class="text-left after:absolute after:inset-0 after:content-[''] focus:outline-none focus-visible:underline"
                :class="r.enabled ? 'text-slate-900' : 'text-slate-500'"
                @click="rt.openRoutine(r)"
              >
                {{ r.name }}
              </button>
              <span v-if="state(r)" class="text-xs font-medium" :class="state(r)?.tone">{{
                state(r)?.text
              }}</span>
            </h3>
            <p class="mt-0.5 text-[13px] text-slate-600 truncate">{{ summary(r) }}</p>
            <p class="mt-1.5 flex items-center gap-1.5 text-xs text-slate-500 min-w-0">
              <template v-if="lastRunAt(r) !== null">
                <span
                  class="w-2 h-2 rounded-full shrink-0"
                  :class="{
                    'bg-emerald-500': lastRunStatus(r) === 'ok',
                    'bg-red-500': lastRunStatus(r) === 'error' || lastRunStatus(r) === 'orphaned',
                    'bg-blue-600 animate-pulse': lastRunStatus(r) === 'running',
                    'bg-slate-300': ['skipped', 'cancelled', 'waiting'].includes(lastRunStatus(r)),
                  }"
                  aria-hidden="true"
                ></span>
                <span class="shrink-0">{{
                  t("routines:card.last", {
                    status: rt.runStatusLabel(lastRunStatus(r)),
                    when: rt.fmtRelTime(lastRunAt(r)),
                  })
                }}</span>
              </template>
              <span v-else class="shrink-0">{{ t("routines:list.never_run") }}</span>
              <template v-if="nextText(r)">
                <span aria-hidden="true">·</span>
                <span class="truncate">{{ nextText(r) }}</span>
              </template>
            </p>
          </div>
          <div class="relative z-[1] flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              :disabled="!r.enabled || r.running_count > 0 || rt.routinesBusy"
              :title="t('routines:view.run_now')"
              :aria-label="t('routines:card.run_named', { name: r.name })"
              class="w-9 h-9 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 flex items-center justify-center transition-colors disabled:opacity-40 disabled:hover:bg-transparent"
              data-card-action="run"
              @click="rt.runRoutineNow(r)"
            >
              <i class="ph ph-play text-lg" aria-hidden="true"></i>
            </button>
            <button
              type="button"
              :aria-pressed="r.enabled ? 'true' : 'false'"
              :title="r.enabled ? t('routines:card.turn_off') : t('routines:card.turn_on')"
              :aria-label="t('routines:card.active_named', { name: r.name })"
              class="w-9 h-9 rounded-lg flex items-center justify-center transition-colors"
              :class="
                r.enabled ? 'bg-blue-50 text-blue-700 hover:bg-blue-100' : 'text-slate-400 hover:bg-slate-100'
              "
              data-card-action="enabled"
              @click="rt.toggleRoutineEnabled(r)"
            >
              <i class="ph ph-power text-lg" aria-hidden="true"></i>
            </button>
            <button
              v-if="lastRunAt(r) !== null"
              type="button"
              :aria-label="t('routines:card.result_named', { name: r.name })"
              class="h-9 px-3 rounded-lg text-slate-700 hover:bg-slate-100 text-sm font-medium flex items-center gap-1.5 transition-colors"
              data-card-action="result"
              @click="rt.openLastResult(r)"
            >
              <i class="ph ph-article" aria-hidden="true"></i>{{ t("routines:card.result") }}
            </button>
            <button
              type="button"
              :aria-label="t('routines:card.edit_named', { name: r.name })"
              class="h-9 px-3 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-sm font-medium flex items-center gap-1.5 transition-colors"
              data-card-action="edit"
              @click="rt.openRoutine(r)"
            >
              <i class="ph ph-pencil-simple" aria-hidden="true"></i>{{ t("routines:card.edit") }}
            </button>
          </div>
        </article>
      </li>
    </ul>
  </section>
</template>
