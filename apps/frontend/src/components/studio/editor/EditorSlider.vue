<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/studio/editor/EditorSlider.vue — a labelled slider of the editor, its value shown on the label's line. -->
<script setup lang="ts">
const props = defineProps<{
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  shown: string;
  disabled?: boolean;
}>();
const emit = defineEmits<{ update: [value: number] }>();

function onInput(e: Event): void {
  if (!(e.target instanceof HTMLInputElement)) return;
  const v = Number(e.target.value);
  if (Number.isFinite(v)) emit("update", v);
}
</script>

<template>
  <div>
    <label :for="props.id" class="flex justify-between mb-1 text-[12.5px] text-slate-600">
      <span>{{ props.label }}</span><span class="tabular-nums">{{ props.shown }}</span>
    </label>
    <input
      :id="props.id"
      type="range"
      class="w-full accent-blue-600"
      :min="props.min"
      :max="props.max"
      :step="props.step"
      :value="props.value"
      :disabled="props.disabled"
      @input="onInput"
    />
  </div>
</template>
