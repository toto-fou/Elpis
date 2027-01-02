<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/BetaPage.vue — Beta features: which ones the accounts are offered. -->
<script setup lang="ts">
import { t } from "../../platform/i18n";
import ServicePage from "./ServicePage.vue";
</script>

<template>
  <ServicePage :heading="t('admin:beta.heading')" />
</template>
