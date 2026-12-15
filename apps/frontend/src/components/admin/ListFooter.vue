<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ListFooter.vue — footer of a list paged on the server: "1-50 of 1,284", previous and next pages. -->
<script setup lang="ts">
import { computed } from "vue";

import { exceedsLimit, pageCount, windowLabel } from "../../features/admin/pagination";
import { formatNumber } from "../../platform/format";
import { t } from "../../platform/i18n";

const props = defineProps<{
  page: number;
  perPage: number;
  total: number;
  rowCount: number;
  unit: string;
  loading?: boolean;
}>();
const emit = defineEmits<{ page: [page: number] }>();

const pages = computed(() => pageCount(props.total, props.perPage));
</script>

<template>
  <div class="sup-pied">
    <span>
      <b>{{ windowLabel(page, perPage, total, rowCount) }}</b> {{ unit }}
      <span v-if="exceedsLimit(total, perPage)" class="adm-muted">
        {{ t("admin:common.pager.unreachable", { limit: formatNumber(pages * perPage) }) }}
      </span>
    </span>
    <div class="sup-pied__fin">
      <button
        type="button"
        class="adm-btn adm-btn--quiet adm-btn--sm"
        :disabled="page <= 1 || loading"
        @click="emit('page', page - 1)"
      >
        <i class="ph ph-caret-left" aria-hidden="true"></i> {{ t("admin:common.pager.previous") }}
      </button>
      <span class="tabular-nums">{{ t("admin:common.pager.page", { page, pages }) }}</span>
      <button
        type="button"
        class="adm-btn adm-btn--quiet adm-btn--sm"
        :disabled="page >= pages || loading"
        @click="emit('page', page + 1)"
      >
        {{ t("admin:common.pager.next") }} <i class="ph ph-caret-right" aria-hidden="true"></i>
      </button>
    </div>
  </div>
</template>
