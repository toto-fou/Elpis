<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/IdentityPage.vue — Appearance › Identity and Home: their settings, and what they give. -->
<script setup lang="ts">
import AppearancePreview from "./AppearancePreview.vue";
import ServicePage from "./ServicePage.vue";
</script>

<template>
  <ServicePage>
    <template #aside><AppearancePreview /></template>
  </ServicePage>
</template>
