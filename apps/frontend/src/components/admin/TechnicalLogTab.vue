<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/TechnicalLogTab.vue — Logs › Technical: history of the shared log and live stream. -->
<script setup lang="ts">
import { useAdminDomain } from "../../features/admin/domain";
import RefreshStatus from "./RefreshStatus.vue";
import { t } from "../../platform/i18n";

const adm = useAdminDomain();
</script>

<template>
  <div :aria-busy="adm.logsLoading ? 'true' : 'false'">
    <div class="adm-card">
      <header class="adm-card__head relative flex-wrap">
        <i class="ph ph-terminal-window adm-card__icon" aria-hidden="true"></i>
        <div>
          <h3 class="adm-card__title">{{ t("admin:logs.title") }}</h3>
          <span class="sr-only">{{ t("admin:logs.recent_hint") }}</span>
        </div>
        <div class="adm-card__actions flex-wrap">
          <span
            class="adm-direct"
            :class="{ 'is-on': adm.streamOpen }"
            :title="adm.streamUnavailable ? t('admin:logs.too_many_streams') : ''"
          >
            <span class="adm-maj__point" aria-hidden="true"></span>
            {{
              adm.streamOpen
                ? t("admin:logs.live")
                : adm.streamUnavailable
                  ? t("admin:logs.live_unavailable")
                  : t("admin:logs.connecting")
            }}
          </span>
          <RefreshStatus
            :loading="adm.logsLoading"
            :last-updated="adm.logsLastUpdate"
            :failed="adm.logsFailure"
            @refresh="adm.loadRecentLogs()"
          />
        </div>
        <div class="adm-progression !bottom-0" :class="{ 'is-on': adm.logsLoading }" aria-hidden="true"></div>
      </header>
      <div class="adm-journal__filtres">
        <input
          v-model="adm.logFilters.query"
          type="search"
          :placeholder="t('admin:logs.filter_text')"
          class="set-input text-sm"
          :aria-label="t('admin:logs.filter_text_label')"
        />
        <select v-model="adm.levelFilter" class="set-input text-sm" :aria-label="t('admin:logs.level')">
          <option value="">{{ t("admin:logs.all_levels") }}</option>
          <option v-for="n in adm.availableLevels" :key="n" :value="n">{{ n }}</option>
        </select>
        <select v-model="adm.serviceFilter" class="set-input text-sm" :aria-label="t('admin:logs.service')">
          <option value="">{{ t("admin:logs.all_services") }}</option>
          <option v-for="n in adm.availableServices" :key="n" :value="n">{{ n }}</option>
        </select>
        <select v-model="adm.categoryFilter" class="set-input text-sm" :aria-label="t('admin:logs.category')">
          <option value="">{{ t("admin:logs.all_categories") }}</option>
          <option v-for="n in adm.availableCategories" :key="n" :value="n">{{ n }}</option>
        </select>
        <label class="flex items-center gap-1.5 text-xs adm-muted cursor-pointer">
          <input v-model="adm.logAutoScroll" type="checkbox" /> {{ t("admin:logs.follow") }}
        </label>
      </div>
      <div
        :ref="
          (el) => {
            adm.logsConsoleRef = el as typeof adm.logsConsoleRef;
          }
        "
        role="log"
        aria-live="polite"
        class="adm-journal custom-scrollbar p-3 font-mono text-xs space-y-0.5"
      >
        <p v-if="!adm.filteredLogs.length" class="adm-empty">{{ t("admin:logs.empty") }}</p>

        <div v-for="l in adm.filteredLogs" :key="l.id || l.ts + '|' + l.message" class="flex gap-2">
          <span class="adm-muted shrink-0">{{ adm.fmtLogTs(l.ts) }}</span>
          <span
            class="shrink-0 font-semibold"
            :class="
              l.level === 'ERROR' ? 'text-rose-600' : l.level === 'WARNING' ? 'text-amber-700' : 'adm-muted'
            "
            >{{ l.level }}</span
          >
          <span class="adm-muted shrink-0">{{ l.service }}</span>
          <span class="min-w-0 break-all">{{ l.message }}</span>
        </div>
      </div>
    </div>
  </div>
</template>
