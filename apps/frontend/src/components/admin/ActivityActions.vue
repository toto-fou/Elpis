<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ActivityActions.vue — title line of the Activity pages: the period of the lists, reading again, and on Metrics the CSV and the Prometheus collection. -->
<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from "vue";

import { REFRESH_S } from "../../features/admin/activity";
import { useAdminDomain } from "../../features/admin/domain";
import { formatTime } from "../../platform/format";
import { t } from "../../platform/i18n";
import { useLayer } from "../../utils/layers";
import TransitionMenu from "../common/TransitionMenu.vue";
import PeriodChoice from "./PeriodChoice.vue";
import ScrapeToken from "./ScrapeToken.vue";

const adm = useAdminDomain();
const onMetrics = computed(() => adm.adminTab === "metrics");

const freshness = computed(() => {
  const { readAt, span, view } = adm.activity;
  if (readAt === null) return t("admin:common.refresh.now");
  const time = formatTime(readAt, { hour: "2-digit", minute: "2-digit" });
  const live = onMetrics.value && view === "live";
  const every = !span.ago && !live;
  return [t("admin:metrics.read_at", { time }), every ? t("admin:metrics.read_every", { n: REFRESH_S }) : ""]
    .filter(Boolean)
    .join(" · ");
});

const collecting = ref(false);
const root = useTemplateRef<HTMLElement>("root");
function close(): void {
  collecting.value = false;
  root.value?.querySelector<HTMLElement>("[aria-haspopup]")?.focus();
}
useLayer(() => collecting.value, close);
watch(collecting, (open, _before, onCleanup) => {
  if (!open) return;
  const away = (e: Event): void => {
    if (!root.value?.contains(e.target as Node)) collecting.value = false;
  };
  globalThis.document.addEventListener("pointerdown", away, true);
  onCleanup(() => globalThis.document.removeEventListener("pointerdown", away, true));
});
</script>

<template>
  <PeriodChoice v-if="!onMetrics" />
  <button
    type="button"
    class="adm-btn adm-btn--icon"
    :title="freshness"
    :aria-label="t('admin:common.refresh.now')"
    @click="adm.activity.reload()"
  >
    <i
      class="ph ph-arrows-clockwise"
      :class="{ 'animate-spin': adm.activity.loading }"
      aria-hidden="true"
    ></i>
  </button>
  <template v-if="onMetrics">
    <button
      type="button"
      class="adm-btn adm-btn--icon"
      :title="t('admin:metrics.export')"
      :aria-label="t('admin:metrics.export')"
      @click="adm.metrics.exportCsv()"
    >
      <i class="ph ph-export" aria-hidden="true"></i>
    </button>
    <div v-if="adm.adminIsAdmin" ref="root" class="relative">
      <button
        type="button"
        class="adm-btn adm-btn--icon"
        :title="t('admin:metrics.collect')"
        :aria-label="t('admin:metrics.collect')"
        aria-haspopup="dialog"
        :aria-expanded="collecting"
        @click="collecting = !collecting"
      >
        <i class="ph ph-plugs-connected" aria-hidden="true"></i>
      </button>
      <TransitionMenu><ScrapeToken v-if="collecting" class="adm-pop mt-menu--wide" /></TransitionMenu>
    </div>
  </template>
</template>
