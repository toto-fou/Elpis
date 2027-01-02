<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/IconChoice.vue — icon chosen among those the application offers. -->
<script setup lang="ts">
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";

const value = defineModel<string>({ required: true });
const adm = useAdminDomain();
/** The setting may carry classes after the name of the icon. */
const current = computed(() => value.value.split(" ")[0]);
</script>

<template>
  <div class="sv-icons custom-scrollbar">
    <button
      v-for="icon in adm.appIconPresets"
      :key="icon"
      type="button"
      :aria-pressed="icon === current"
      :aria-label="icon"
      :title="icon"
      @click="value = icon"
    >
      <i class="ph" :class="icon" aria-hidden="true"></i>
    </button>
  </div>
</template>
