<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ServicePage.vue — page of a service, in the same order everywhere: what needs attention, its day, its settings in one card (those left at their default folded), then what goes with it and what happened to it. -->
<script setup lang="ts">
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { DAY_ROWS } from "../../features/admin/measures";
import { SERVICES } from "../../features/admin/services";
import { SETTINGS } from "../../features/admin/settings";
import { t } from "../../platform/i18n";
import ServiceDay from "./ServiceDay.vue";
import ServiceEvents from "./ServiceEvents.vue";
import SettingRow from "./SettingRow.vue";

/** `banner`: above the card; `first`, `last`: a block before or after the usual settings; `aside`: beside the card; `below`: under it; any other: the control of the setting drawn by the page. */
defineSlots<Record<string, (props: { id: string }) => unknown>>();
/** Title of the card when it is a list rather than settings. */
defineProps<{ heading?: string }>();
const adm = useAdminDomain();
// A page is mounted again for each address: its settings never change under it.
const page = adm.adminTab;
const power = SERVICES[page]?.power;
/** A service turned off has no day to tell. */
const active = computed(() => page in DAY_ROWS && (!power || adm.readField(power) === true));
const settings = (SETTINGS[page] ?? []).filter((s) => s.field !== power && (s.kind !== "own" || s.part));
const shown = computed(() => settings.filter(adm.settingShown));
const usual = computed(() => shown.value.filter((s) => !s.advanced));
const raised = computed(() => shown.value.filter((s) => s.advanced && adm.settingRaised(s)));
const others = computed(() => shown.value.filter((s) => s.advanced && !adm.settingRaised(s)));
</script>

<template>
  <div class="sv-page">
    <slot id="" name="banner"></slot>
    <ServiceDay v-if="active" />
    <div :class="{ 'sv-beside': $slots['aside'] }">
      <section class="adm-card sv-card">
        <h2>{{ heading ?? t("admin:settings.card") }}</h2>
        <div class="adm-rows">
          <slot id="" name="first"></slot>
          <SettingRow v-for="s in usual" :key="s.field" :field="s.field">
            <template v-if="s.kind === 'own' && s.part" #default="{ id }">
              <slot :id="id" :name="s.part"></slot>
            </template>
          </SettingRow>
          <slot id="" name="last"></slot>
          <SettingRow v-for="s in raised" :key="s.field" :field="s.field" />
        </div>
        <details v-if="others.length" class="sv-more">
          <summary>
            <i class="ph ph-caret-right" aria-hidden="true"></i>{{ t("admin:settings.more")
            }}<span>{{ t("admin:settings.by_default", { count: others.length }) }}</span>
          </summary>
          <div class="sv-more__rows">
            <SettingRow v-for="s in others" :key="s.field" :field="s.field" />
          </div>
        </details>
      </section>
      <aside v-if="$slots['aside']" class="sv-aside"><slot id="" name="aside"></slot></aside>
    </div>
    <slot id="" name="below"></slot>
    <ServiceEvents v-if="active" />
  </div>
</template>
