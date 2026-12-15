<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/PeriodPicker.vue — period selector shared by the Monitoring pages (24 h, 7 d, 30 d), with a slot for one more button. -->
<script setup lang="ts">
import { PERIODS } from "../../features/admin/period";
import { t } from "../../platform/i18n";

defineProps<{ period: number }>();
const emit = defineEmits<{ select: [hours: number] }>();
</script>

<template>
  <div class="adm-seg" role="group" :aria-label="t('admin:common.period')">
    <button
      v-for="p in PERIODS"
      :key="p.hours"
      type="button"
      :class="['adm-seg__btn', period === p.hours ? 'is-active' : '']"
      :aria-pressed="period === p.hours ? 'true' : 'false'"
      @click="emit('select', p.hours)"
    >
      {{ t(p.label) }}
    </button>
    <slot />
  </div>
</template>
