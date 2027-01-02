<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/SignInScreenPage.vue — Appearance › Sign-in page: its texts, its logo, the colours of the skin or its own, and what they give. -->
<script setup lang="ts">
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { ownColors } from "../../features/admin/settings/appearance";
import { LOGIN_COLOR_KEYS, LOGIN_COLORS } from "../../features/common/login-colors";
import { t } from "../../platform/i18n";
import AppearancePreview from "./AppearancePreview.vue";
import ConsoleSwitch from "./ConsoleSwitch.vue";
import ServicePage from "./ServicePage.vue";

const adm = useAdminDomain();
/** Off: the page starts from the usual colours, each then chosen on its row. */
const skinColors = computed({
  get: () => !ownColors(adm.readField),
  set: (on) => {
    for (const key of LOGIN_COLOR_KEYS)
      adm.writeField(`config:login_page.${key}`, on ? "" : LOGIN_COLORS[key]);
  },
});
</script>

<template>
  <ServicePage>
    <template #colors>
      <ConsoleSwitch
        v-model="skinColors"
        :aria-label="t('admin:settings.login.colors')"
        :on-label="t('admin:settings.yes')"
        :off-label="t('admin:settings.no')"
      />
    </template>
    <template #aside><AppearancePreview /></template>
  </ServicePage>
</template>
