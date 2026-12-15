<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/TabsPage.vue — console page with sub-tabs (Activity, Logs): tab bar, no bar when only one tab is left, and the slot for the active tab's content. -->
<script setup lang="ts">
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import ConsoleSubtabs from "./ConsoleSubtabs.vue";

const props = defineProps<{ page: string; label: string }>();
defineSlots<{ default(p: { tabId: string }): unknown }>();

const adm = useAdminDomain();
const tabs = computed(() => adm.openableTabs(props.page).map((o) => ({ ...o, changed: false })));
const withBar = computed(() => tabs.value.length > 1);
const tab = computed({
  get: () => adm.activeTab(props.page),
  set: (v: string) => void adm.goAdminTab(props.page, v),
});
</script>

<template>
  <div v-if="adm.adminTab === page" class="animate-[fadeIn_0.2s] space-y-3">
    <ConsoleSubtabs v-if="withBar" v-model="tab" :label="label" :page="page" :tabs="tabs" />
    <div
      :id="withBar ? 'onglet-' + page + '-' + tab : undefined"
      :role="withBar ? 'tabpanel' : undefined"
      :aria-labelledby="withBar ? 'onglet-bouton-' + page + '-' + tab : undefined"
    >
      <slot :tab-id="tab" />
    </div>
  </div>
</template>
