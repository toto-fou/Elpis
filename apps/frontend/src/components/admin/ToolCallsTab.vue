<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ToolCallsTab.vue — Activity › Tool calls: summary per tool and latest errors. -->
<script setup lang="ts">
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { formatNumber } from "../../platform/format";
import type { TextKey } from "../../platform/i18n";
import { localDateTime, isoUtc } from "../../features/admin/timestamps";
import { toolStateClass, isRunId, statusLabel } from "../../features/admin/activity-labels";
import PeriodPicker from "./PeriodPicker.vue";
import SortHeader from "./SortHeader.vue";
import RefreshStatus from "./RefreshStatus.vue";
import ListFooter from "./ListFooter.vue";
import { t } from "../../platform/i18n";

const adm = useAdminDomain();
const filter = computed(() => adm.toolsFilter);
const filtered = computed(
  () => !!(filter.value.q || filter.value.statut || filter.value.outil || filter.value.serveur),
);
const STATUSES = [
  ["", "admin:tool_calls.status.all"],
  ["error", "admin:tool_calls.status.error"],
  ["blocked", "admin:tool_calls.status.blocked"],
  ["timeout", "admin:tool_calls.status.timeout"],
] as const satisfies readonly (readonly [string, TextKey])[];
const account = (s: string): number => {
  const totals = adm.obsSummary.totals;
  if (s === "error") return totals.n_error ?? 0;
  if (s === "blocked") return totals.n_blocked ?? 0;
  if (s === "timeout") return totals.n_timeout ?? 0;
  return (totals.n_error ?? 0) + (totals.n_blocked ?? 0) + (totals.n_timeout ?? 0);
};
const tools = computed(() => adm.obsSummary.per_tool.map((tool) => tool.tool_name).sort());
const chooseTool = (toolName: string): void =>
  adm.filterTools({ outil: adm.toolsFilter.outil === toolName ? "" : toolName });
const viewRun = (runId: string | null): void => {
  if (!isRunId(runId)) return;
  adm.showRun(runId);
  void adm.goAdminTab("activity", "runs");
  if (adm.user && adm.user.role === "admin") void adm.showRunDetails(runId, [runId], { admin: true });
};
const tiles = computed(() => {
  const totals = adm.obsSummary.totals;
  return [
    { label: "admin:tool_calls.tile.calls", value: totals.n },
    {
      label: "admin:tool_calls.tile.errors",
      value: totals.n_error ?? 0,
      tint: "danger",
      help: "admin:tool_calls.tile.errors_help",
    },
    {
      label: "admin:tool_calls.tile.blocked",
      value: totals.n_blocked ?? 0,
      tint: "warn",
      help: "admin:tool_calls.tile.blocked_help",
    },
    {
      label: "admin:tool_calls.tile.timeouts",
      value: totals.n_timeout ?? 0,
      tint: "warn",
      help: "admin:tool_calls.tile.timeouts_help",
    },
    {
      label: "admin:tool_calls.tile.total_time",
      value: Math.round((totals.total_ms ?? 0) / 1000),
      unit: "s",
      help: "admin:tool_calls.tile.total_time_help",
    },
  ] as { label: TextKey; value: number; tint?: string; help?: TextKey; unit?: string }[];
});
const TOP_MAX = 50;
const ONE_DECIMAL_SHARE = { style: "percent", maximumFractionDigits: 1 } as const;
const shownTop = computed(() => adm.obsSummary.per_tool.slice(0, TOP_MAX));
const topOthers = computed(() => Math.max(0, adm.obsSummary.per_tool.length - TOP_MAX));
</script>

<template>
  <div class="space-y-3" :aria-busy="adm.obsLoading ? 'true' : 'false'">
    <div class="relative flex flex-wrap items-center justify-between gap-2">
      <PeriodPicker :period="adm.obsScope" @select="adm.setObsScope($event)" />
      <RefreshStatus
        :loading="adm.obsLoading"
        :last-updated="adm.obsLastUpdate"
        :failed="adm.obsFailure"
        @refresh="adm.reloadPage(true)"
      />
      <div class="adm-progression" :class="{ 'is-on': adm.obsLoading }" aria-hidden="true"></div>
    </div>

    <div class="grid grid-cols-2 lg:grid-cols-5 gap-3">
      <div
        v-for="row in tiles"
        :key="row.label"
        class="adm-stat"
        :class="row.value > 0 && row.tint ? 'adm-stat--' + row.tint : ''"
      >
        <div class="adm-stat__label" :title="row.help ? t(row.help) : undefined">{{ t(row.label) }}</div>
        <div class="adm-stat__value">
          {{ formatNumber(row.value) }}<span v-if="row.unit" class="adm-kpi__unit"> {{ row.unit }}</span>
        </div>
      </div>
    </div>

    <div class="adm-card">
      <div class="adm-card__head">
        <div class="adm-card__title flex items-center gap-2">
          <i class="ph ph-stack adm-card__icon" aria-hidden="true"></i>
          <span :title="t('admin:tool_calls.top_title')">{{ t("admin:tool_calls.top_tools") }}</span>
        </div>
        <span class="adm-row__hint ml-auto">
          {{
            t("admin:tool_calls.observed", {
              count: adm.obsSummary.per_tool.length,
              n: formatNumber(adm.obsSummary.per_tool.length),
            })
          }}
        </span>
      </div>
      <div class="overflow-x-auto">
        <table class="adm-table w-full">
          <thead>
            <tr>
              <th class="text-left">{{ t("admin:tool_calls.col.tool") }}</th>
              <th class="text-right">{{ t("admin:tool_calls.col.calls") }}</th>
              <th class="text-right">{{ t("admin:tool_calls.col.failures") }}</th>
              <th class="text-right">{{ t("admin:tool_calls.col.error_rate") }}</th>
              <th class="text-right">{{ t("admin:tool_calls.col.avg_latency") }}</th>
              <th class="text-right">{{ t("admin:tool_calls.col.total_time") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="adm.obsSummary.per_tool.length === 0">
              <td colspan="6" class="text-center adm-empty">{{ t("admin:tool_calls.empty_top") }}</td>
            </tr>
            <tr
              v-for="row in shownTop"
              :key="row.tool_name"
              class="sup-ligne"
              :class="{ 'is-sel': adm.toolsFilter.outil === row.tool_name }"
              tabindex="0"
              :aria-selected="adm.toolsFilter.outil === row.tool_name"
              @click="chooseTool(row.tool_name)"
              @keydown.enter="chooseTool(row.tool_name)"
            >
              <td class="font-mono">{{ row.tool_name }}</td>
              <td class="text-right tabular-nums font-medium">{{ formatNumber(row.n) }}</td>
              <td
                class="text-right tabular-nums"
                :class="row.n_failed > 0 ? 'text-rose-700 font-medium' : 'text-slate-600'"
              >
                {{ row.n_failed }}
              </td>
              <td class="text-right tabular-nums">
                <span
                  :class="
                    row.n > 0 && row.n_failed / row.n >= 0.1
                      ? 'text-rose-700 font-medium'
                      : row.n > 0 && row.n_failed / row.n >= 0.03
                        ? 'text-slate-700'
                        : 'text-slate-600'
                  "
                >
                  <i
                    v-if="row.n > 0 && row.n_failed / row.n >= 0.03 && row.n_failed / row.n < 0.1"
                    class="ph ph-warning text-amber-600"
                    :title="t('admin:tool_calls.high_failure_rate')"
                    aria-hidden="true"
                  ></i>
                  {{ formatNumber(row.n > 0 ? row.n_failed / row.n : 0, ONE_DECIMAL_SHARE) }}
                </span>
              </td>
              <td class="text-right tabular-nums">
                <span :class="row.avg_ms >= 1000 ? 'text-rose-700' : 'text-slate-700'">
                  <i
                    v-if="row.avg_ms >= 200 && row.avg_ms < 1000"
                    class="ph ph-warning text-amber-600"
                    :title="t('admin:tool_calls.slow_call')"
                    aria-hidden="true"
                  ></i>
                  {{ formatNumber(row.avg_ms)
                  }}<span class="text-slate-500">{{ t("admin:common.units.millisecond") }}</span>
                </span>
              </td>
              <td class="text-right tabular-nums adm-muted">
                {{ formatNumber(Math.round(row.total_ms / 100) / 10) }}{{ t("admin:common.units.second") }}
              </td>
            </tr>
            <tr v-if="topOthers > 0">
              <td colspan="6" class="text-center adm-empty">
                {{ t("admin:tool_calls.other_tools", { count: topOthers, n: formatNumber(topOthers) }) }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div class="adm-card">
      <div class="adm-card__head">
        <div class="adm-card__title flex items-center gap-2">
          <i class="ph ph-warning-octagon adm-card__icon" aria-hidden="true"></i>
          {{ t("admin:tool_calls.errors_title") }}
        </div>
      </div>
      <div class="sup-outils-carte">
        <div class="sup-puces" role="group" :aria-label="t('admin:tool_calls.status_label')">
          <button
            v-for="[v, l] in STATUSES"
            :key="v"
            type="button"
            class="adm-chip"
            :aria-pressed="adm.toolsFilter.statut === v"
            @click="adm.filterTools({ statut: v })"
          >
            {{ t(l) }} <b>{{ formatNumber(account(v)) }}</b>
          </button>
          <span class="adm-muted text-xs self-center" :title="t('admin:tool_calls.period_note_title')">
            {{ t("admin:tool_calls.period_note") }}
          </span>
        </div>
        <select
          class="set-select"
          :aria-label="t('admin:tool_calls.col.tool')"
          :value="adm.toolsFilter.outil"
          @change="adm.filterTools({ outil: ($event.target as HTMLSelectElement).value })"
        >
          <option value="">{{ t("admin:tool_calls.all_tools") }}</option>
          <option
            v-if="adm.toolsFilter.outil && !tools.includes(adm.toolsFilter.outil)"
            :value="adm.toolsFilter.outil"
          >
            {{ adm.toolsFilter.outil }}
          </option>
          <option v-for="o in tools" :key="o" :value="o">{{ o }}</option>
        </select>
        <div class="sup-recherche">
          <i class="ph ph-magnifying-glass" aria-hidden="true"></i>
          <input
            type="search"
            class="set-input"
            :placeholder="t('admin:tool_calls.search_placeholder')"
            :aria-label="t('admin:tool_calls.search_label')"
            maxlength="100"
            :value="adm.toolsFilter.q"
            @input="adm.searchTools(($event.target as HTMLInputElement).value)"
          />
        </div>
        <span v-if="adm.toolsFilter.serveur" class="adm-pill">
          {{ t("admin:tool_calls.server_pill", { name: adm.toolsFilter.serveur }) }}
          <button
            type="button"
            :aria-label="t('admin:tool_calls.remove_server_filter')"
            @click="adm.filterTools({ serveur: '' })"
          >
            <i class="ph ph-x text-[10px]" aria-hidden="true"></i>
          </button>
        </span>
        <button
          v-if="filtered"
          type="button"
          class="adm-btn adm-btn--quiet adm-btn--sm sup-effacer"
          @click="adm.clearToolFilters()"
        >
          <i class="ph ph-x" aria-hidden="true"></i> {{ t("admin:tool_calls.clear_filters") }}
        </button>
      </div>
      <div class="sup-liste custom-scrollbar" :aria-busy="adm.obsLoading ? 'true' : 'false'">
        <table class="adm-table w-full">
          <thead class="adm-thead--sticky">
            <tr>
              <SortHeader
                col="ts"
                :label="t('admin:tool_calls.col.when')"
                :sort="adm.toolsSort"
                @sort="adm.sortTools"
              />
              <SortHeader
                col="tool_name"
                :label="t('admin:tool_calls.col.tool')"
                :sort="adm.toolsSort"
                @sort="adm.sortTools"
              />
              <SortHeader
                col="server_name"
                :label="t('admin:tool_calls.col.server')"
                :sort="adm.toolsSort"
                @sort="adm.sortTools"
              />
              <SortHeader
                col="status"
                :label="t('admin:tool_calls.status_label')"
                :sort="adm.toolsSort"
                @sort="adm.sortTools"
              />
              <SortHeader
                col="duration_ms"
                :label="t('admin:tool_calls.col.duration')"
                right
                :sort="adm.toolsSort"
                @sort="adm.sortTools"
              />
              <th class="text-left">{{ t("admin:tool_calls.col.error") }}</th>
              <SortHeader
                col="run_id"
                :label="t('admin:tool_calls.col.run_node')"
                :sort="adm.toolsSort"
                @sort="adm.sortTools"
              />
            </tr>
          </thead>
          <tbody>
            <template v-if="adm.obsFailures.length === 0">
              <tr v-if="adm.obsLoading && !adm.obsLastUpdate">
                <td colspan="7"><div class="adm-skeleton w-full"></div></td>
              </tr>
              <tr v-else-if="adm.obsFailure">
                <td colspan="7" class="text-center adm-empty adm-empty--error">
                  {{ t("admin:tool_calls.errors_unavailable") }}
                  <button type="button" class="adm-link" @click="adm.loadToolCalls()">
                    {{ t("common:actions.retry") }}
                  </button>
                </td>
              </tr>
              <tr v-else>
                <td colspan="7" class="text-center adm-empty">
                  {{ filtered ? t("admin:tool_calls.empty_filtered") : t("admin:tool_calls.empty_window") }}
                </td>
              </tr>
            </template>
            <tr v-for="(f, idx) in adm.obsFailures" :key="idx">
              <td class="sup-quand">
                <time :datetime="isoUtc(f.ts)" :title="isoUtc(f.ts)">{{ localDateTime(f.ts) }}</time>
              </td>
              <td class="font-mono text-xs">{{ f.tool_name }}</td>
              <td class="font-mono text-xs">
                <button
                  v-if="f.server_name"
                  type="button"
                  class="sup-lien-run"
                  :title="t('admin:tool_calls.filter_server', { name: f.server_name })"
                  @click="adm.filterTools({ serveur: f.server_name })"
                >
                  {{ f.server_name }}
                </button>
                <span v-else class="adm-muted">—</span>
              </td>
              <td>
                <span class="sup-etat" :class="toolStateClass(f.status)">{{ statusLabel(f.status) }}</span>
              </td>
              <td class="text-right tabular-nums text-xs adm-muted">
                {{
                  f.duration_ms === null
                    ? "—"
                    : `${formatNumber(f.duration_ms)} ${t("admin:common.units.millisecond")}`
                }}
              </td>
              <td class="text-xs max-w-xs truncate" :title="f.error_short ?? undefined">
                {{ f.error_short || "—" }}
              </td>
              <td class="text-xs">
                <a
                  v-if="isRunId(f.run_id)"
                  href="#activity/runs"
                  class="sup-lien-run"
                  :title="t('admin:tool_calls.open_run', { id: f.run_id })"
                  @click.prevent="viewRun(f.run_id)"
                  >{{ f.run_id.slice(0, 12) }}</a
                >
                <span v-else class="adm-muted font-mono text-xs">{{ f.run_id || "—" }}</span>
                <span v-if="f.node_id" class="adm-muted font-mono"> / {{ f.node_id }}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <ListFooter
        :page="adm.toolsPage"
        :per-page="adm.toolsPerPage"
        :total="adm.toolsTotal"
        :row-count="adm.obsFailures.length"
        :loading="adm.obsLoading"
        :unit="t('admin:tool_calls.unit')"
        @page="adm.setToolsPage"
      />
    </div>
  </div>
</template>
