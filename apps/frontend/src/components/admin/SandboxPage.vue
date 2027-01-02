<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/SandboxPage.vue — Sandbox › Resources and Background tasks: their settings, under what needs attention. -->
<script setup lang="ts">
import SandboxAlerts from "./SandboxAlerts.vue";
import ServicePage from "./ServicePage.vue";
</script>

<template>
  <ServicePage>
    <template #banner><SandboxAlerts /></template>
  </ServicePage>
</template>
