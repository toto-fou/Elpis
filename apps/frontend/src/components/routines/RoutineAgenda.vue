<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/routines/RoutineAgenda.vue — week agenda: one column per day, one row per start time, slot overflow marked. -->
<script setup lang="ts">
import { computed } from "vue";

import type { AgendaPill, AgendaRow } from "../../features/routines/agenda";
import type { ListedRoutine } from "../../features/routines/api";
import { useRoutinesDomain } from "../../features/routines/domain";
import { formatDate, formatList } from "../../platform/format";
import { t } from "../../platform/i18n";

const rt = useRoutinesDomain();
const week = computed(() => rt.agenda);
const byId = computed(() => new Map(rt.routines.map((r) => [r.id, r])));
const running = computed(() => rt.routines.reduce((n, r) => n + r.running_count, 0));
const range = computed(() => {
  const days = week.value.days;
  const opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "long" };
  return t("routines:agenda.range", {
    from: formatDate(days[0] ?? new Date(), opts),
    to: formatDate(days[6] ?? new Date(), opts),
  });
});
const unscheduled = computed(() =>
  formatList(week.value.unscheduled.map((id) => byId.value.get(id)?.name ?? "").filter(Boolean)),
);

function rowLabel(row: AgendaRow): string {
  if (row.kind === "now") return t("routines:agenda.now");
  if (row.kind === "time") return row.time;
  const r = row.routineId === null ? undefined : byId.value.get(row.routineId);
  return r ? rt.cronReadable(r.cron_expr) : "";
}

function pillTitle(p: AgendaPill): string {
  const state = {
    planned: "",
    running: t("routines:card.running"),
    waiting: t("routines:card.waiting"),
    off: t("routines:state.paused"),
  }[p.state];
  return state ? `${p.name} · ${state}` : p.name;
}

function open(p: AgendaPill): void {
  const r: ListedRoutine | undefined = byId.value.get(p.id);
  if (r) void rt.openRoutine(r);
}
</script>

<template>
  <section class="elpis-routine-agenda" :aria-label="t('routines:agenda.title')" data-routine-agenda>
    <div class="flex items-center gap-3 mb-3">
      <h2 class="text-base font-semibold text-slate-900">{{ t("routines:agenda.title") }}</h2>
      <span class="text-sm text-slate-500">{{ range }}</span>
      <span class="ml-auto inline-flex items-center gap-2 text-xs text-slate-600" data-agenda-slots>
        <span class="inline-flex gap-0.5" aria-hidden="true">
          <span
            v-for="n in rt.slots"
            :key="n"
            class="w-1.5 h-3 rounded-sm"
            :class="n <= running ? 'bg-blue-600' : 'bg-slate-200'"
          ></span>
        </span>
        {{ t("routines:agenda.slots", { running, slots: rt.slots }) }}
      </span>
    </div>

    <p
      v-if="!week.rows.length"
      class="text-sm text-slate-500 border border-dashed border-slate-200 rounded-xl px-4 py-6 text-center"
    >
      {{ t("routines:agenda.empty") }}
    </p>
    <div
      v-else
      role="table"
      :aria-label="t('routines:agenda.title')"
      class="grid grid-cols-[6.5rem_repeat(7,minmax(0,1fr))] border border-slate-200 rounded-xl overflow-hidden"
    >
      <div role="row" class="contents">
        <span role="columnheader" class="bg-slate-50 border-b border-slate-200"></span>
        <span
          v-for="(day, i) in week.days"
          :key="i"
          role="columnheader"
          class="px-2.5 py-2 text-xs border-b border-l border-slate-200"
          :class="i === week.today ? 'bg-blue-50 text-blue-700' : 'bg-slate-50 text-slate-500'"
        >
          {{ i === week.today ? t("routines:agenda.today") : formatDate(day, { weekday: "short" }) }}
          <b class="font-semibold" :class="i === week.today ? 'text-blue-700' : 'text-slate-900'">{{
            formatDate(day, { day: "numeric" })
          }}</b>
        </span>
      </div>
      <div
        v-for="(row, ri) in week.rows"
        :key="row.kind + row.time + (row.routineId ?? '')"
        role="row"
        class="contents"
      >
        <span
          role="rowheader"
          class="px-2.5 py-2 text-xs font-semibold text-slate-600 tabular-nums"
          :class="ri > 0 && 'border-t border-slate-200'"
          >{{ rowLabel(row) }}</span
        >
        <div
          v-for="(cell, ci) in row.cells"
          :key="ci"
          role="cell"
          class="min-w-0 p-1.5 flex flex-col gap-1 border-l border-slate-200"
          :class="[
            ri > 0 && 'border-t',
            ci === week.today && 'bg-blue-50/40',
            cell.over !== null && 'ring-2 ring-inset ring-amber-600',
          ]"
          :data-agenda-over="cell.over ?? undefined"
        >
          <span
            v-if="cell.over !== null"
            class="inline-flex items-center gap-1 px-1 text-[11px] font-semibold text-amber-700"
          >
            <i class="ph ph-warning" aria-hidden="true"></i>
            {{ t("routines:agenda.over", { count: cell.over, slots: rt.slots }) }}
          </span>
          <button
            v-for="p in cell.pills"
            :key="p.id"
            type="button"
            :title="pillTitle(p)"
            class="w-full min-w-0 flex items-center gap-1.5 px-2 py-1 rounded-md text-xs text-left transition-colors"
            :class="{
              'bg-slate-50 text-slate-800 hover:bg-slate-100': p.state === 'planned',
              'bg-blue-50 text-blue-800 hover:bg-blue-100': p.state === 'running',
              'bg-white text-slate-800 ring-1 ring-inset ring-blue-300 hover:bg-blue-50':
                p.state === 'waiting',
              'bg-slate-50 text-slate-500 hover:bg-slate-100': p.state === 'off',
            }"
            :data-agenda-pill="p.state"
            @click="open(p)"
          >
            <span
              class="w-2 h-2 rounded-full shrink-0"
              :class="{
                'ring-[1.5px] ring-inset ring-slate-400': p.state === 'planned',
                'bg-blue-600 animate-pulse': p.state === 'running',
                'ring-[1.5px] ring-inset ring-blue-600': p.state === 'waiting',
                'bg-slate-300': p.state === 'off',
              }"
              aria-hidden="true"
            ></span>
            <span class="truncate">{{ p.name }}</span>
          </button>
        </div>
      </div>
    </div>
    <p v-if="unscheduled" class="mt-2 text-xs text-slate-500">
      {{ t("routines:agenda.unscheduled", { names: unscheduled }) }}
    </p>
  </section>
</template>
