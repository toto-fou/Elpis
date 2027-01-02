<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/SettingNumber.vue — number of a setting, in its own unit: chosen among the usual values, or typed. -->
<script setup lang="ts">
import { computed, ref } from "vue";

import { numberText, shownNumber, unitText } from "../../features/admin/settings";
import type { SettingOf } from "../../features/admin/settings";
import { t } from "../../platform/i18n";

const props = defineProps<{ id: string; setting: SettingOf<"number"> }>();
/** `""` while the field is empty. */
const value = defineModel<unknown>({ required: true });
const OTHER = "other";

const wanted = ref(false);
const usual = props.setting.usual ?? [];
const typed = computed(() => wanted.value || !usual.includes(value.value as number));
const choice = computed({
  get: () => (typed.value ? OTHER : (value.value as number)),
  set: (next) => {
    wanted.value = next === OTHER;
    if (next !== OTHER) value.value = next;
  },
});

const { unit, step = 1, min, max, zero } = props.setting;
const scale = unit?.scale ?? 1;
const whole = scale > 1 || (scale === 1 && Number.isInteger(step));
const least = zero ? 0 : shownNumber(props.setting, min);
const most = shownNumber(props.setting, max);
const shown = computed({
  get: () => (typeof value.value === "number" ? shownNumber(props.setting, value.value) : ""),
  set: (next: unknown) => {
    // The field stays, even on a usual value.
    wanted.value = true;
    const count = typeof next === "number" ? next * scale : "";
    value.value = count === "" ? "" : whole ? Math.round(count) : Math.round(count * 1e4) / 1e4;
  },
});
</script>

<template>
  <select v-if="usual.length" :id="id" v-model="choice" class="set-select">
    <option v-for="n in usual" :key="n" :value="n">{{ numberText(setting, n) }}</option>
    <option :value="OTHER">{{ t("admin:settings.other") }}</option>
  </select>
  <template v-if="typed">
    <input
      :id="usual.length ? undefined : id"
      v-model.number="shown"
      type="number"
      class="set-input adm-num"
      :min="least"
      :max="most"
      :step="scale === 1 ? step : 'any'"
      :aria-label="usual.length ? t(setting.label) : undefined"
    />
    <span v-if="unit" class="adm-unit">{{ unitText(setting, Number(shown)) }}</span>
  </template>
</template>
