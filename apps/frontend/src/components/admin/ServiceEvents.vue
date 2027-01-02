<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ServiceEvents.vue — what happened to a service these last days, under its settings; an event opens the run it comes from. -->
<script setup lang="ts">
import { useAdminDomain } from "../../features/admin/domain";
import { SIGNS } from "../../features/admin/status";
import { PAGE_RUNS } from "../../features/admin/today";
import { t } from "../../platform/i18n";

const adm = useAdminDomain();
/** Where the others are. */
const { origin, outcome = "failed" } = PAGE_RUNS[adm.adminTab] ?? {};
const list = adm.adminTab === "mcp" ? "tool-calls" : "runs";
const openList = (): unknown => adm.openActivity(list, "week", origin, outcome === "failed" ? "failed" : "");
</script>

<template>
  <section v-if="adm.today.events.length" class="sv-events">
    <header>
      <h2 :title="t('admin:day.events_help')">{{ t("admin:day.events") }}</h2>
      <button type="button" class="adm-link" @click="openList()">
        {{ list === "runs" ? t("admin:nav.pages.runs.label") : t("admin:nav.pages.tool_calls.label") }}
      </button>
    </header>
    <ul>
      <li v-for="event in adm.today.events" :key="event.id">
        <component
          :is="event.run ? 'button' : 'div'"
          :type="event.run ? 'button' : undefined"
          @click="event.run && adm.openRun(event.run)"
        >
          <span class="sv-events__at">{{ event.at }}</span>
          <i class="ph" :class="SIGNS[event.sign]" :data-state="event.sign" aria-hidden="true"></i>
          <span
            ><b>{{ event.name }}</b> {{ event.text }}
            <small v-if="event.times > 1">{{ t("admin:day.times", { count: event.times }) }}</small></span
          >
        </component>
      </li>
    </ul>
  </section>
</template>
