<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/RefreshStatus.vue — refresh state of a Monitoring page: running, time of the last update or failure, automatic refresh, Refresh button. -->
<script setup lang="ts">
import { computed } from "vue";

import { dateFormatter } from "../../features/admin/timestamps";
import { t } from "../../platform/i18n";

// Explicit default: without it Vue turns a missing `auto` into `false` ("Paused" on a page with no automatic refresh).
const props = withDefaults(
  defineProps<{
    loading: boolean;
    lastUpdated: number | null;
    failed?: boolean;
    /** null: the page does not refresh by itself. */
    auto?: boolean | null;
    cadence?: string;
  }>(),
  { failed: false, auto: null, cadence: "" },
);
const emit = defineEmits<{ refresh: []; toggleAuto: [] }>();

const timeWithSeconds = dateFormatter({ hour: "2-digit", minute: "2-digit", second: "2-digit" });

// The label does not change during a poll: only the icon spins, the line keeps its width.
const label = computed(() => {
  if (props.failed) return t("admin:common.refresh.failed");
  if (props.lastUpdated !== null)
    return t("admin:common.refresh.updated_at", { time: timeWithSeconds(props.lastUpdated) });
  return props.loading ? t("admin:common.refresh.refreshing") : t("admin:common.refresh.not_loaded");
});
</script>

<template>
  <div class="adm-maj" :class="{ 'is-error': failed }" :aria-busy="loading ? 'true' : undefined">
    <span class="adm-maj__etat">
      <i
        class="ph"
        :class="
          loading
            ? 'ph-spinner-gap animate-spin'
            : failed
              ? 'ph-warning-circle'
              : 'ph-clock-counter-clockwise'
        "
        aria-hidden="true"
      ></i>
      <span class="tabular-nums">{{ label }}</span>
    </span>
    <button
      v-if="auto !== null"
      type="button"
      class="adm-maj__auto"
      :aria-pressed="auto ? 'true' : 'false'"
      :title="
        auto
          ? t('admin:common.refresh.auto_on_title', { every: cadence })
          : t('admin:common.refresh.auto_off_title')
      "
      @click="emit('toggleAuto')"
    >
      <span class="adm-maj__point" aria-hidden="true"></span>
      {{ auto ? t("admin:common.refresh.auto_on", { every: cadence }) : t("admin:common.refresh.paused") }}
    </button>
    <button
      type="button"
      class="adm-btn adm-btn--icon adm-tool"
      :title="t('admin:common.refresh.now')"
      :aria-label="t('admin:common.refresh.now')"
      :aria-disabled="loading ? 'true' : undefined"
      @click="loading || emit('refresh')"
    >
      <i class="ph ph-arrows-clockwise" aria-hidden="true"></i>
    </button>
  </div>
</template>
