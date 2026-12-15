<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/LoadError.vue — console: message shown when a lazily loaded page chunk could not be downloaded. -->
<script setup lang="ts">
import { t } from "../../platform/i18n";
</script>

<template>
  <p class="adm-empty" role="alert">{{ t("admin:common.load_failed") }}</p>
</template>
