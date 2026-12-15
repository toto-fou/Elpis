<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/SecurityLogTab.vue — Logs › Security (admins): state of the signed log, filters, list paged by cursor, detail, export and integrity check. -->
<script setup lang="ts">
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { localDateTime, isoUtc } from "../../features/admin/timestamps";
import { LOG_CATEGORIES, LOG_SERVICES, effectiveAction } from "../../features/admin/security-log";
import {
  ACTION_KEYS,
  actionLabel,
  actionClass,
  detailsSummary,
} from "../../features/admin/security-log-display";
import { formatBytes } from "../../features/admin/formats";
import SecurityLogBanner from "./SecurityLogBanner.vue";
import PeriodPicker from "./PeriodPicker.vue";
import RefreshStatus from "./RefreshStatus.vue";
import LogExportModal from "./LogExportModal.vue";
import LogVerificationResult from "./LogVerificationResult.vue";
import LogEventDrawer from "./LogEventDrawer.vue";
import { formatNumber } from "../../platform/format";
import { t } from "../../platform/i18n";

const adm = useAdminDomain();
const activeFilters = computed(
  () =>
    (adm.securityFilters.category || adm.securityFilters.action.trim() ? 1 : 0) +
    (["account", "outcome", "ip", "service", "text"] as const).filter((k) => adm.securityFilters[k].trim())
      .length,
);
const first = computed(() => (adm.securityPageRanks[adm.securityPageNumber] ?? 0) + 1);
const markerFilter = computed(() => effectiveAction(adm.securityFilters).startsWith("audit.writer"));
const inputValue = (ev: Event): string => (ev.target as HTMLInputElement).value;
const ticked = (ev: Event): boolean => (ev.target as HTMLInputElement).checked;
</script>

<template>
  <div class="space-y-3" :aria-busy="adm.securityLoading ? 'true' : 'false'">
    <SecurityLogBanner />

    <div class="sup-secu-barre">
      <PeriodPicker
        :period="adm.securityRange === 'period' ? adm.securityHours : -1"
        @select="adm.securityChoosePeriod($event)"
      >
        <button
          type="button"
          class="adm-seg__btn"
          :class="{ 'is-active': adm.securityRange === 'dates' }"
          :aria-pressed="adm.securityRange === 'dates' ? 'true' : 'false'"
          @click="adm.securityChooseDates()"
        >
          {{ t("admin:security_log.dates") }}
        </button>
      </PeriodPicker>
      <span v-if="adm.securityRange === 'dates'" class="sup-secu-dates">
        <label for="secu-du">{{ t("admin:security_log.export.from") }}</label>
        <input
          id="secu-du"
          v-model="adm.securityFrom"
          type="date"
          class="set-input"
          @change="adm.securityChooseDates()"
        />
        <label for="secu-au">{{ t("admin:security_log.export.to") }}</label>
        <input
          id="secu-au"
          v-model="adm.securityTo"
          type="date"
          class="set-input"
          @change="adm.securityChooseDates()"
        />
      </span>
      <span v-if="adm.securityDatesError" class="sup-secu-danger text-xs" role="alert">{{
        adm.securityDatesError
      }}</span>
      <div class="sup-secu-barre__fin">
        <RefreshStatus
          :loading="adm.securityLoading"
          :last-updated="adm.securityLastUpdate"
          :failed="adm.securityFailure"
          @refresh="adm.securityRefresh()"
        />
        <button
          id="secu-verifier"
          type="button"
          class="adm-btn adm-tool"
          :disabled="adm.securityVerification?.status === 'running'"
          @click="adm.checkIntegrity()"
        >
          <i class="ph ph-seal-check" aria-hidden="true"></i> {{ t("admin:security_log.verify_action") }}
        </button>
        <button id="secu-exporter" type="button" class="adm-btn adm-tool" @click="adm.openExport()">
          <i class="ph ph-download-simple" aria-hidden="true"></i> {{ t("admin:security_log.export.submit") }}
        </button>
      </div>
      <div class="adm-progression" :class="{ 'is-on': adm.securityLoading }" aria-hidden="true"></div>
    </div>

    <LogVerificationResult />

    <section class="adm-card" aria-labelledby="secu-titre">
      <div class="adm-card__head">
        <i class="ph ph-shield-check adm-card__icon" aria-hidden="true"></i>
        <div>
          <h3 id="secu-titre" class="adm-card__title">{{ t("admin:security_log.title") }}</h3>
          <p class="adm-card__hint sup-hint-large">
            {{ t("admin:security_log.hint") }}
          </p>
        </div>
        <div class="adm-card__actions">
          <span
            v-if="adm.securityPartial"
            class="adm-pill sup-secu-pill-warn"
            :title="t('admin:security_log.partial_pill_title')"
            >{{ t("admin:security_log.partial_pill") }}</span
          >
        </div>
      </div>

      <div class="sup-secu-filtres" role="search" :aria-label="t('admin:security_log.filters_label')">
        <div class="sup-secu-filtres__ligne">
          <select
            class="set-select"
            :aria-label="t('admin:security_log.category_label')"
            :value="adm.securityFilters.category"
            @change="adm.securityChooseCategory(inputValue($event))"
          >
            <option v-for="c in LOG_CATEGORIES" :key="c.prefix" :value="c.prefix">
              {{ t(c.labelKey) }}
            </option>
          </select>
          <input
            v-model.lazy="adm.securityFilters.action"
            class="set-input sup-secu-f-action sup-mono"
            list="secu-actions"
            :placeholder="t('admin:security_log.action_placeholder')"
            :aria-label="t('admin:security_log.action_label')"
            @change="adm.securityEnterAction(inputValue($event))"
          />
          <datalist id="secu-actions">
            <option v-for="(key, action) in ACTION_KEYS" :key="action" :value="action">{{ t(key) }}</option>
          </datalist>
          <div class="adm-seg adm-seg--sm" role="group" :aria-label="t('admin:security_log.result_label')">
            <button
              v-for="r in [
                { v: '', l: t('admin:security_log.result.all') },
                { v: 'success', l: t('admin:security_log.drawer.outcome.success') },
                { v: 'failure', l: t('admin:security_log.drawer.outcome.failure') },
              ]"
              :key="r.v"
              type="button"
              class="adm-seg__btn"
              :class="{ 'is-active': adm.securityFilters.outcome === r.v }"
              :aria-pressed="adm.securityFilters.outcome === r.v ? 'true' : 'false'"
              @click="adm.securityChooseResult(r.v)"
            >
              {{ r.l }}
            </button>
          </div>
        </div>
        <div class="sup-secu-filtres__ligne">
          <input
            v-model.lazy="adm.securityFilters.account"
            class="set-input sup-secu-f-compte"
            :placeholder="t('admin:security_log.account_placeholder')"
            :aria-label="t('admin:security_log.account_label')"
            @change="adm.securityFilter()"
          />
          <input
            v-model.lazy="adm.securityFilters.ip"
            class="set-input sup-secu-f-ip"
            :placeholder="t('admin:security_log.ip_placeholder')"
            :aria-label="t('admin:security_log.ip_label')"
            @change="adm.securityFilter()"
          />
          <select
            v-model="adm.securityFilters.service"
            class="set-select"
            :aria-label="t('admin:security_log.col.service')"
            @change="adm.securityFilter()"
          >
            <option value="">{{ t("admin:security_log.all_services") }}</option>
            <option v-for="s in LOG_SERVICES" :key="s" :value="s">{{ s }}</option>
          </select>
          <div class="sup-recherche">
            <i class="ph ph-magnifying-glass" aria-hidden="true"></i>
            <input
              v-model.lazy="adm.securityFilters.text"
              type="search"
              class="set-input sup-secu-f-texte"
              :placeholder="t('admin:security_log.text_placeholder')"
              :aria-label="t('admin:security_log.text_placeholder')"
              @change="adm.securityFilter()"
            />
          </div>
          <label class="sup-secu-case" :title="t('admin:security_log.markers_title')">
            <input
              type="checkbox"
              :checked="adm.securityMarkers"
              @change="adm.securityToggleMarkers(ticked($event))"
            />
            {{ t("admin:security_log.markers") }}
          </label>
          <button
            v-if="activeFilters"
            type="button"
            class="adm-btn adm-btn--quiet adm-btn--sm sup-effacer"
            @click="adm.securityClear()"
          >
            <i class="ph ph-x" aria-hidden="true"></i>
            {{ t("admin:security_log.clear_filters", { count: activeFilters }) }}
          </button>
        </div>
        <p v-if="markerFilter && !adm.securityMarkers" class="text-xs adm-muted">
          {{ t("admin:security_log.markers_shown") }}
        </p>
      </div>

      <div v-if="adm.securityFailure" class="sup-secu-partiel is-erreur" role="alert">
        <i class="ph ph-warning-circle" aria-hidden="true"></i>
        <span
          >{{ t("admin:security_log.read_failed") }}
          <button type="button" class="adm-link" @click="adm.securityRetry()">
            {{ t("common:actions.retry") }}
          </button></span
        >
      </div>
      <div v-if="adm.securityPartial" class="sup-secu-partiel" role="status">
        <i class="ph ph-hourglass-medium" aria-hidden="true"></i>
        <span
          ><b>{{ t("admin:security_log.partial.title") }}</b>
          {{
            adm.securityStopTs
              ? t("admin:security_log.partial.stopped_at", { time: localDateTime(adm.securityStopTs) })
              : t("admin:security_log.partial.stopped")
          }}</span
        >
      </div>

      <div class="sup-liste custom-scrollbar">
        <table class="adm-table w-full">
          <thead class="adm-thead--sticky">
            <tr>
              <th class="text-left">{{ t("admin:security_log.col.when") }}</th>
              <th class="text-left sup-secu-col-service">{{ t("admin:security_log.col.service") }}</th>
              <th class="text-left">{{ t("admin:security_log.col.account") }}</th>
              <th class="text-left sup-secu-col-ip">{{ t("admin:security_log.col.ip") }}</th>
              <th class="text-left">{{ t("admin:security_log.col.action") }}</th>
              <th class="text-left">{{ t("admin:security_log.col.result") }}</th>
              <th class="text-left">{{ t("admin:security_log.col.details") }}</th>
              <th class="text-right" :title="t('admin:security_log.col.signature_title')">
                {{ t("admin:security_log.col.signature") }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="adm.securityRows.length === 0">
              <td colspan="8" class="text-center adm-empty">
                <template v-if="adm.securityLoading">{{ t("admin:security_log.loading") }}</template>
                <template v-else-if="adm.securityPartial">
                  {{ t("admin:security_log.empty_partial") }}
                </template>
                <template v-else>{{ t("admin:security_log.empty") }}</template>
              </td>
            </tr>
            <tr
              v-for="l in adm.securityRows"
              :key="l.ref"
              class="sup-ligne sup-ligne--neutre"
              :class="{ 'is-sel': adm.securitySelection?.ref === l.ref }"
              tabindex="0"
              :title="t('admin:security_log.open_detail', { action: actionLabel(l.action) || l.action })"
              @click="adm.openEvent(l)"
              @keydown.enter.prevent="adm.openEvent(l)"
              @keydown.space.prevent="adm.openEvent(l)"
            >
              <td class="sup-quand">
                <time :title="isoUtc(l.ts) || (l.time ?? undefined)">{{
                  localDateTime(l.ts) || l.time
                }}</time>
              </td>
              <td class="sup-secu-col-service">
                <span class="sup-etat">{{ l.service ?? "—" }}</span>
              </td>
              <td class="text-xs">
                <template v-if="l.username">{{ l.username }}</template>
                <span v-else class="adm-muted">—</span
                ><span v-if="l.ip" class="sup-secu-ip-sous">{{ l.ip }}</span>
              </td>
              <td class="text-xs tabular-nums sup-secu-col-ip">
                {{ l.ip ?? "" }}<span v-if="!l.ip" class="adm-muted">—</span>
              </td>
              <td>
                <span class="sup-secu-action" :class="actionClass(l.action)">{{ l.action }}</span>
              </td>
              <td>
                <span
                  v-if="l.outcome === 'success'"
                  class="adm-status"
                  data-state="ok"
                  :title="t('admin:security_log.drawer.outcome.success')"
                  ><i class="ph ph-check-circle" aria-hidden="true"></i
                  ><span class="sr-only">{{ t("admin:security_log.drawer.outcome.success") }}</span></span
                >
                <span v-else-if="l.outcome === 'failure'" class="adm-status" data-state="down"
                  ><i class="ph ph-x-circle" aria-hidden="true"></i>
                  {{ t("admin:security_log.drawer.outcome.failure") }}</span
                >
                <span v-else class="adm-status" data-state="unknown"
                  ><i class="ph ph-question" aria-hidden="true"></i>
                  {{ t("admin:security_log.drawer.outcome.unknown") }}</span
                >
              </td>
              <td>
                <div class="sup-secu-details">{{ detailsSummary(l) }}</div>
              </td>
              <td class="text-right">
                <template v-if="l.signed">
                  <i class="ph ph-seal-check sup-secu-sig sup-secu-sig--ok" aria-hidden="true"></i
                  ><span class="sr-only">{{ t("admin:security_log.signed_sr") }}</span>
                </template>
                <template v-else>
                  <span :title="t('admin:security_log.drawer.unsigned')"
                    ><i class="ph ph-seal sup-secu-sig sup-secu-sig--non" aria-hidden="true"></i></span
                  ><span class="sr-only">{{ t("admin:security_log.unsigned_sr") }}</span>
                </template>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="sup-pied">
        <span>
          <template v-if="adm.securityRows.length === 0">{{ t("admin:security_log.no_rows") }}</template>
          <template v-else
            ><i18next :translation="t('admin:security_log.rows_range')"
              ><template #range
                ><b>{{ first }}–{{ first + adm.securityRows.length - 1 }}</b></template
              ></i18next
            ></template
          >
          <template v-if="adm.securityRead">
            · {{ t("admin:security_log.bytes_read", { size: formatBytes(adm.securityRead) }) }}</template
          >
          <template v-if="adm.securityUnreadable">
            ·
            <span class="sup-secu-avert" :title="t('admin:security_log.unreadable_title')">{{
              t("admin:security_log.unreadable_skipped", {
                count: adm.securityUnreadable,
                n: formatNumber(adm.securityUnreadable),
              })
            }}</span>
          </template>
        </span>
        <div class="sup-pied__fin">
          <button
            type="button"
            class="adm-btn adm-btn--quiet adm-btn--sm"
            :disabled="adm.securityPageNumber === 0 || adm.securityLoading"
            @click="adm.securityNewer()"
          >
            <i class="ph ph-caret-left" aria-hidden="true"></i> {{ t("admin:security_log.newer") }}
          </button>
          <button
            type="button"
            class="adm-btn adm-tool adm-btn--sm"
            :disabled="adm.securityNext === null || adm.securityLoading"
            @click="adm.securityOlder()"
          >
            {{ t("admin:security_log.older") }} <i class="ph ph-caret-right" aria-hidden="true"></i>
          </button>
        </div>
      </div>
    </section>

    <LogEventDrawer />
    <LogExportModal />
  </div>
</template>
