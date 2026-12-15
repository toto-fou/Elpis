<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/common/BetaBadge.vue — Beta badge next to the name of a feature in beta (menu, console row). -->
<script setup lang="ts">
import { t } from "../../platform/i18n";
</script>

<template>
  <span class="elpis-beta">{{ t("common:beta.badge") }}</span>
</template>
