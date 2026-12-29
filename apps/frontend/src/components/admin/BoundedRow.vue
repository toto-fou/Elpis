<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/BoundedRow.vue — row of a whole number between two bounds, with its error line; other attributes go to the input; read by admin-fields.mts. -->
<script setup lang="ts">
import ConsoleRow from "./ConsoleRow.vue";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";

defineOptions({ inheritAttrs: false });
const value = defineModel<number>({ required: true });
/** `unitKey` and `errorKey` take the bounds as parameters; `zero`: 0 is allowed too, for no cap. */
defineProps<{
  id: string;
  label: string;
  hint?: string;
  bounds: readonly [number, number];
  unitKey: TextKey;
  errorKey: TextKey;
  step?: string;
  zero?: boolean;
  bare?: boolean;
}>();
</script>

<template>
  <ConsoleRow :label="label" :hint="hint" :for="id" :bare="bare">
    <div class="flex items-center gap-2">
      <input
        :id="id"
        v-model.number="value"
        v-bind="$attrs"
        type="number"
        :min="zero ? 0 : bounds[0]"
        :max="bounds[1]"
        :step="step"
        class="set-input adm-num font-mono"
      />
      <span class="adm-unit">{{ t(unitKey, { min: bounds[0], max: bounds[1] }) }}</span>
    </div>
  </ConsoleRow>
  <p
    v-if="!Number.isInteger(value) || (!(zero && value === 0) && (value < bounds[0] || value > bounds[1]))"
    role="alert"
    class="py-2 text-[11px] text-red-600 flex items-center gap-1.5"
  >
    <i class="ph ph-warning-circle shrink-0" aria-hidden="true"></i>
    {{ t(errorKey, { min: bounds[0], max: bounds[1] }) }}
  </p>
</template>
