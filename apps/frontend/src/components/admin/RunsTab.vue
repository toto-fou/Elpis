<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/RunsTab.vue — Activity › Runs. -->
<script setup lang="ts">
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { formatNumber } from "../../platform/format";
import { localDateTime, isoUtc } from "../../features/admin/timestamps";
import { runStateClass, kindLabel, statusLabel } from "../../features/admin/activity-labels";
import PeriodPicker from "./PeriodPicker.vue";
import SortHeader from "./SortHeader.vue";
import RefreshStatus from "./RefreshStatus.vue";
import ListFooter from "./ListFooter.vue";
import { t } from "../../platform/i18n";

const adm = useAdminDomain();
const isAdmin = computed(() => !!adm.user && adm.user.role === "admin");
const f = computed(() => adm.admRunsFilter);
const filtered = computed(
  () => !!(f.value.q || f.value.kind || f.value.status || f.value.userId !== null || f.value.runId),
);
const ACCOUNTS_MAX = 50;
const accounts = computed(() => adm.admRunsAccounts.slice(0, ACCOUNTS_MAX));
const otherAccounts = computed(() => Math.max(0, adm.admRunsAccounts.length - ACCOUNTS_MAX));
const open = (id: string): void => {
  if (isAdmin.value) void adm.showRunDetails(id, [id], { admin: true });
};
const STATUSES_RUN = ["ok", "error", "cancelled", "timeout", "running", "lost"];
</script>

<template>
  <div class="space-y-3" :aria-busy="adm.admRunsLoading ? 'true' : 'false'">
    <div class="relative flex flex-wrap items-center justify-between gap-2">
      <PeriodPicker :period="adm.admRunsScope" @select="adm.setAdmRunsScope($event)" />
      <RefreshStatus
        :loading="adm.admRunsLoading"
        :last-updated="adm.admRunsLastUpdate"
        :failed="adm.admRunsFailure"
        @refresh="adm.loadAdminRuns(true)"
      />
      <div class="adm-progression" :class="{ 'is-on': adm.admRunsLoading }" aria-hidden="true"></div>
    </div>

    <div class="adm-card">
      <div class="adm-card__head">
        <div class="adm-card__title flex items-center gap-2">
          <i class="ph ph-users adm-card__icon" aria-hidden="true"></i>
          <span :title="t('admin:runs.by_account_title')">{{ t("admin:runs.by_account") }}</span>
        </div>
        <span class="adm-row__hint ml-auto">{{ t("admin:runs.by_account_hint") }}</span>
      </div>
      <div class="overflow-x-auto">
        <table class="adm-table w-full">
          <thead>
            <tr>
              <th class="text-left">{{ t("admin:runs.col.account") }}</th>
              <th class="text-right">{{ t("admin:runs.col.runs") }}</th>
              <th class="text-right" :title="t('admin:runs.col.failures_title')">
                {{ t("admin:runs.col.failures") }}
              </th>
              <th class="text-right" :title="t('admin:runs.col.input_title_cache')">
                {{ t("admin:runs.col.input") }}
              </th>
              <th class="text-right" :title="t('admin:runs.col.output_title_thinking')">
                {{ t("admin:runs.col.output") }}
              </th>
              <th class="text-right" :title="t('admin:runs.col.timing_title')">
                {{ t("admin:runs.col.timing") }}
              </th>
              <th class="text-right">{{ t("admin:runs.col.tools_errors") }}</th>
              <th class="text-right">{{ t("admin:runs.col.files") }}</th>
              <th class="text-right" :title="t('admin:runs.col.sandbox_peaks_title')">
                {{ t("admin:runs.col.sandbox_peaks") }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="!adm.admRunsAccounts.length">
              <td colspan="9" class="text-center adm-empty">{{ t("admin:runs.empty_window") }}</td>
            </tr>
            <tr
              v-for="a in accounts"
              :key="'ra' + a.user_id"
              tabindex="0"
              class="cursor-pointer"
              :class="adm.admRunsFilter.userId === a.user_id ? 'bg-blue-50' : ''"
              @click="adm.toggleAdmRunsAccount(a)"
              @keydown.enter="adm.toggleAdmRunsAccount(a)"
            >
              <td class="text-xs font-medium">{{ a.username || "#" + a.user_id }}</td>
              <td class="text-right tabular-nums text-xs">
                {{ a.runs
                }}<span v-if="a.subagents" class="adm-muted">
                  {{
                    t("admin:runs.plus_subagents", { count: a.subagents, n: formatNumber(a.subagents) })
                  }}</span
                >
              </td>
              <td class="text-right tabular-nums text-xs" :class="a.failed ? 'text-rose-600' : 'adm-muted'">
                {{ a.failed }}
              </td>
              <td
                class="text-right tabular-nums text-xs whitespace-nowrap"
                :title="adm.admRunsTokensTitle(a)"
              >
                {{ adm.admRunsIn(a) }}
              </td>
              <td
                class="text-right tabular-nums text-xs whitespace-nowrap"
                :title="adm.admRunsTokensTitle(a)"
              >
                {{ adm.admRunsOut(a) }}
              </td>
              <td class="text-right tabular-nums text-xs whitespace-nowrap">
                {{ adm.admRunsDuration(a.prefill_ms) }} + {{ adm.admRunsDuration(a.decode_ms) }}
              </td>
              <td class="text-right tabular-nums text-xs">
                {{ a.tool_calls }}<span class="adm-muted"> ({{ a.tool_errors }})</span>
              </td>
              <td class="text-right tabular-nums text-xs">{{ a.files_changed }}</td>
              <td class="text-right tabular-nums text-xs adm-muted">
                <template v-if="a.sandbox_cpu_peak != null">
                  {{ Math.round(a.sandbox_cpu_peak) }} % · {{ Math.round(a.sandbox_mem_peak_mb || 0) }}
                  {{ t("admin:common.units.mebibyte") }}
                </template>
                <template v-else>—</template>
              </td>
            </tr>
            <tr v-if="otherAccounts > 0">
              <td colspan="9" class="text-center adm-empty">
                {{ t("admin:runs.other_accounts", { count: otherAccounts, n: formatNumber(otherAccounts) }) }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div class="adm-card">
      <div class="adm-card__head flex-wrap gap-2">
        <div class="adm-card__title flex items-center gap-2">
          <i class="ph ph-list-magnifying-glass adm-card__icon" aria-hidden="true"></i>
          {{ t("admin:runs.col.runs") }}
          <button
            v-if="adm.admRunsFilter.runId"
            type="button"
            class="adm-pill"
            :title="t('admin:runs.clear_run_filter')"
            @click="adm.setAdmRunsFilter({ runId: '' })"
          >
            {{ adm.admRunsFilter.runId }} <i class="ph ph-x text-[10px]" aria-hidden="true"></i>
          </button>
          <button
            v-if="adm.admRunsFilter.userId !== null"
            type="button"
            class="adm-pill"
            :title="t('admin:runs.clear_account_filter')"
            @click="adm.setAdmRunsFilter({ userId: null, username: '' })"
          >
            {{ adm.admRunsFilter.username }} <i class="ph ph-x text-[10px]" aria-hidden="true"></i>
          </button>
        </div>
      </div>
      <div class="sup-outils-carte">
        <div class="sup-recherche">
          <i class="ph ph-magnifying-glass" aria-hidden="true"></i>
          <input
            type="search"
            class="set-input"
            :placeholder="t('admin:runs.search_placeholder')"
            :aria-label="t('admin:runs.search_label')"
            maxlength="100"
            :value="adm.admRunsFilter.q"
            @input="adm.searchRuns(($event.target as HTMLInputElement).value)"
          />
        </div>
        <select
          class="set-select"
          :value="adm.admRunsFilter.kind"
          :aria-label="t('admin:runs.kind_label')"
          @change="adm.setAdmRunsFilter({ kind: ($event.target as HTMLInputElement).value })"
        >
          <option value="">{{ t("admin:runs.kind_top") }}</option>
          <option value="chat">{{ t("admin:runs.kind_chat") }}</option>
          <option value="routine">{{ t("admin:runs.kind_routine") }}</option>
          <option value="subagent">{{ t("admin:runs.kind_subagent") }}</option>
          <option value="compaction">{{ t("admin:runs.kind_compaction") }}</option>
          <option value="image">{{ t("admin:runs.kind_image") }}</option>
        </select>
        <select
          class="set-select"
          :value="adm.admRunsFilter.status"
          :aria-label="t('admin:runs.status_label')"
          @change="adm.setAdmRunsFilter({ status: ($event.target as HTMLInputElement).value })"
        >
          <option value="">{{ t("admin:runs.all_statuses") }}</option>
          <option v-for="s in STATUSES_RUN" :key="s" :value="s">{{ statusLabel(s) }}</option>
        </select>
        <button
          v-if="filtered"
          type="button"
          class="adm-btn adm-btn--quiet adm-btn--sm sup-effacer"
          @click="adm.clearRunFilters()"
        >
          <i class="ph ph-x" aria-hidden="true"></i> {{ t("admin:runs.clear_filters") }}
        </button>
        <span v-else-if="isAdmin" class="adm-row__hint ml-auto">{{ t("admin:runs.click_hint") }}</span>
      </div>
      <div class="sup-liste custom-scrollbar" :aria-busy="adm.admRunsLoading ? 'true' : 'false'">
        <table class="adm-table w-full">
          <thead class="adm-thead--sticky">
            <tr>
              <SortHeader
                col="started_at"
                :label="t('admin:runs.col.started')"
                :sort="adm.admRunsSort"
                @sort="adm.sortRuns"
              />
              <SortHeader
                col="username"
                :label="t('admin:runs.col.account')"
                :sort="adm.admRunsSort"
                @sort="adm.sortRuns"
              />
              <SortHeader
                col="kind"
                :label="t('admin:runs.kind_label')"
                :sort="adm.admRunsSort"
                @sort="adm.sortRuns"
              />
              <SortHeader
                col="status"
                :label="t('admin:runs.status_label')"
                :sort="adm.admRunsSort"
                @sort="adm.sortRuns"
              />
              <SortHeader
                col="duration"
                :label="t('admin:runs.col.duration')"
                right
                :sort="adm.admRunsSort"
                @sort="adm.sortRuns"
              />
              <SortHeader
                col="input_tokens"
                :label="t('admin:runs.col.input')"
                right
                :hint="t('admin:runs.col.input_title')"
                :sort="adm.admRunsSort"
                @sort="adm.sortRuns"
              />
              <SortHeader
                col="output_tokens"
                :label="t('admin:runs.col.output')"
                right
                :hint="t('admin:runs.col.output_title')"
                :sort="adm.admRunsSort"
                @sort="adm.sortRuns"
              />
              <th class="text-right" :title="t('admin:runs.col.timing_title')">
                {{ t("admin:runs.col.timing") }}
              </th>
              <SortHeader
                col="tool_calls"
                :label="t('admin:runs.col.tools')"
                right
                :sort="adm.admRunsSort"
                @sort="adm.sortRuns"
              />
              <SortHeader
                col="engine"
                :label="t('admin:runs.col.engine')"
                :sort="adm.admRunsSort"
                @sort="adm.sortRuns"
              />
              <th class="text-left">{{ t("admin:runs.col.run") }}</th>
            </tr>
          </thead>
          <tbody>
            <template v-if="!adm.admRunsItems.length">
              <tr v-if="adm.admRunsLoading && !adm.admRunsLastUpdate">
                <td colspan="11"><div class="adm-skeleton w-full"></div></td>
              </tr>
              <tr v-else-if="adm.admRunsFailure">
                <td colspan="11" class="text-center adm-empty adm-empty--error">
                  {{ t("admin:runs.unavailable") }}
                  <button type="button" class="adm-link" @click="adm.loadAdminRuns()">
                    {{ t("common:actions.retry") }}
                  </button>
                </td>
              </tr>
              <tr v-else>
                <td colspan="11" class="text-center adm-empty">{{ t("admin:runs.empty_filters") }}</td>
              </tr>
            </template>
            <tr
              v-for="r in adm.admRunsItems"
              :key="r.id"
              :tabindex="isAdmin ? 0 : -1"
              :class="[isAdmin ? 'sup-ligne' : '', adm.admRunsHighlighted === r.id ? 'is-flash is-sel' : '']"
              :title="isAdmin ? t('admin:runs.open_timeline') : r.id"
              @click="open(r.id)"
              @keydown.enter="open(r.id)"
            >
              <td class="sup-quand">
                <time :datetime="isoUtc(r.started_at)" :title="isoUtc(r.started_at)">{{
                  localDateTime(r.started_at)
                }}</time>
              </td>
              <td class="text-xs">{{ r.username || "#" + r.user_id }}</td>
              <td class="text-xs">{{ kindLabel(r.kind) }}</td>
              <td>
                <span class="sup-etat" :class="runStateClass(r.status)">{{ statusLabel(r.status) }}</span>
              </td>
              <td class="text-right tabular-nums text-xs">
                {{ r.ended_at ? adm.admRunsDuration((r.ended_at - r.started_at) * 1000) : "—" }}
              </td>
              <td
                class="text-right tabular-nums text-xs whitespace-nowrap"
                :title="adm.admRunsTokensTitle(r)"
              >
                {{ adm.admRunsIn(r) }}
              </td>
              <td
                class="text-right tabular-nums text-xs whitespace-nowrap"
                :title="adm.admRunsTokensTitle(r)"
              >
                {{ adm.admRunsOut(r) }}
              </td>
              <td class="text-right tabular-nums text-xs whitespace-nowrap">
                {{ adm.admRunsDuration(r.prefill_ms) }} + {{ adm.admRunsDuration(r.decode_ms) }}
              </td>
              <td class="text-right tabular-nums text-xs">
                {{ r.tool_calls
                }}<span v-if="r.tool_errors" class="text-rose-600"> ({{ r.tool_errors }})</span>
              </td>
              <td class="text-xs adm-muted truncate max-w-[10rem]" :title="r.model">
                {{ r.engine || r.model || "—" }}
              </td>
              <td>
                <span class="sup-mono adm-muted" :title="r.id">{{ r.id.slice(0, 12) }}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <ListFooter
        :page="adm.admRunsPage"
        :per-page="adm.admRunsPerPage"
        :total="adm.admRunsTotal"
        :row-count="adm.admRunsItems.length"
        :loading="adm.admRunsLoading"
        :unit="t('admin:runs.unit')"
        @page="adm.setAdmRunsPage"
      />
    </div>
  </div>
</template>
