<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/McpPanelRow.vue — row of the MCP panel: tile, name and what it is for, what the caller adds, switch. -->
<script setup lang="ts">
import { useId } from "vue";

defineProps<{ icon: string; label: string; hint?: string | undefined; tile?: string | undefined }>();
const on = defineModel<boolean>({ required: true });
const id = useId();
</script>

<template>
  <div class="elpis-panel-row" :data-on="on ? '' : null">
    <label :for="id">
      <span class="elpis-panel-tile" :class="tile"><i class="ph" :class="icon" aria-hidden="true"></i></span>
      <span class="elpis-panel-name"
        >{{ label }}<small v-if="hint">{{ hint }}</small></span
      >
    </label>
    <slot></slot>
    <label class="elpis-panel-switch">
      <input :id="id" v-model="on" type="checkbox" role="switch" class="sr-only peer" :aria-label="label" />
      <span class="set-switch-track block peer-checked:bg-blue-600 peer-checked:border-blue-600"></span>
    </label>
  </div>
</template>
