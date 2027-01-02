<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/RefreshStatus.vue — refresh state of a Monitoring page: running, time of the last update or failure, Refresh button. -->
<script setup lang="ts">
import { computed } from "vue";

import { dateFormatter } from "../../features/admin/timestamps";
import { t } from "../../platform/i18n";

const props = defineProps<{ loading: boolean; lastUpdated: number | null; failed?: boolean }>();
const emit = defineEmits<{ refresh: [] }>();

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
