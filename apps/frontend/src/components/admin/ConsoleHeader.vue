<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ConsoleHeader.vue — title line of a console page, inside its column: opener of the panel in a narrow window, icon, title, how its service is doing, then what is done on the whole page. -->
<script setup lang="ts">
import { computed, ref } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { whileBusy } from "../../features/admin/failure";
import { SERVICES, statusOf, testsOfPage } from "../../features/admin/services";
import { t } from "../../platform/i18n";
import ActivityActions from "./ActivityActions.vue";
import ConsoleSwitch from "./ConsoleSwitch.vue";
import CopyText from "./CopyText.vue";
import StatusText from "./StatusText.vue";

const adm = useAdminDomain();
const home = computed(() => adm.adminTab === "overview");
/** The home page is that of the first steps on a new instance. */
const title = computed(() =>
  home.value && adm.setupSteps ? { icon: "ph-flag", label: t("admin:setup.title") } : adm.adminPage,
);
const service = computed(() => (adm.pageReady ? SERVICES[adm.adminTab] : undefined));
const status = computed(() => statusOf(adm, adm.adminTab));
const tests = computed(() => (adm.pageReady ? testsOfPage(adm, adm.adminTab) : []));
const testing = ref(false);
/** Tries every service of the page, then reads again what the panel says of them. */
const test = (): Promise<unknown> =>
  whileBusy(testing, async () => {
    await Promise.all(tests.value.map((run) => run()));
    await adm.loadOverview(true);
  });
const power = computed({
  get: () => !!service.value?.power && adm.readField(service.value.power) === true,
  set: (on) => {
    if (service.value?.power) adm.writeField(service.value.power, on);
  },
});
</script>

<template>
  <header class="adm-title">
    <button
      type="button"
      class="lg:hidden adm-btn adm-btn--icon"
      :title="t('admin:shell.sidebar.expand')"
      :aria-label="t('admin:shell.sidebar.expand')"
      @click="adm.showSidebar = true"
    >
      <i class="ph ph-list" aria-hidden="true"></i>
    </button>
    <i class="ph adm-title__icon" :class="title.icon" aria-hidden="true"></i>
    <h1
      :ref="
        (el) => {
          adm.adminH1 = el as typeof adm.adminH1;
        }
      "
      tabindex="-1"
    >
      {{ title.label }}
    </h1>
    <StatusText v-if="status?.text" :status="status" />
    <span class="flex-1"></span>

    <button
      v-if="adm.adminTab === 'accounts'"
      type="button"
      :title="t('admin:shell.header.reload_list')"
      :aria-label="t('admin:shell.header.reload_list')"
      class="adm-btn adm-btn--icon"
      @click="adm.loadUsers(true)"
    >
      <i class="ph ph-arrows-clockwise" aria-hidden="true"></i>
    </button>

    <ActivityActions v-else-if="['metrics', 'runs', 'tool-calls'].includes(adm.adminTab)" />
    <CopyText
      v-else-if="adm.adminTab === 'folders' && adm.places.list"
      :text="adm.places.list"
      :label="t('admin:folders.copy')"
    />

    <button
      v-if="tests.length || (home && adm.adminIsAdmin && !adm.setupSteps)"
      type="button"
      class="adm-btn adm-tool"
      :disabled="testing"
      @click="test()"
    >
      <i class="ph" :class="testing ? 'ph-spinner-gap animate-spin' : 'ph-pulse'" aria-hidden="true"></i>
      {{ home ? t("admin:overview.test_all") : t("admin:probes.test") }}
    </button>
    <ConsoleSwitch
      v-if="service?.power"
      v-model="power"
      :data-field="service.power"
      :on-label="t('admin:status.switched_on')"
      :off-label="t('admin:status.switched_off')"
      :aria-label="adm.adminPage.label"
      :title="service.powerHint && t(service.powerHint)"
    />
  </header>
</template>
