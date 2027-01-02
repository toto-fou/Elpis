<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/StatusText.vue — how something is doing: a sign, then a few words. -->
<script setup lang="ts">
import { SIGNS } from "../../features/admin/status";
import type { Status } from "../../features/admin/status";

defineProps<{ status: Status }>();
</script>

<template>
  <span class="adm-status" :data-state="status.sign">
    <i v-if="SIGNS[status.sign]" class="ph" :class="SIGNS[status.sign]" aria-hidden="true"></i
    ><span>{{ status.text }}</span>
  </span>
</template>
