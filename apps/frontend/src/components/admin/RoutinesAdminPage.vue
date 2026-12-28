<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/RoutinesAdminPage.vue — Routines page: access by group, slots and wait, public webhooks, tools denied to routines, every account's routines. -->
<script setup lang="ts">
import { computed } from "vue";
import type { AdminRoutine } from "@elpis/contracts";

import { useAdminDomain } from "../../features/admin/domain";
import { cronToText } from "../../features/routines/schedule";
import { formatDateTime } from "../../platform/format";
import { t } from "../../platform/i18n";
import { categoryLabel } from "../../utils/tool-categories";
import ConsoleCardHead from "./ConsoleCardHead.vue";
import ConsoleNumberField from "./ConsoleNumberField.vue";
import ConsoleRow from "./ConsoleRow.vue";
import ConsoleSwitch from "./ConsoleSwitch.vue";

const adm = useAdminDomain();

function trigger(r: AdminRoutine): string {
  if (r.cron_expr) return cronToText(r.cron_expr);
  if (r.webhook_enabled) return t("admin:routines.list.webhook");
  if (r.trigger_after_id !== null) return t("admin:routines.list.chained");
  return t("admin:routines.list.manual");
}

function state(r: AdminRoutine): string {
  if (r.running_count > 0) return t("admin:routines.list.running");
  if (r.waiting_count > 0) return t("admin:routines.list.waiting");
  return r.enabled ? t("admin:routines.list.active") : t("admin:routines.list.paused");
}

/** Group 0 matches no account: only administrators, who always may, keep routines. */
const adminsOnly = computed(
  () => adm.routinesConfig.groups.length > 0 && adm.routinesConfig.groups.every((g) => g <= 0),
);

function inRange(value: number, bounds: readonly [number, number]): boolean {
  return Number.isInteger(value) && value >= bounds[0] && value <= bounds[1];
}
</script>

<template>
  <div v-if="adm.adminTab === 'routines'" class="animate-[fadeIn_0.2s] space-y-6 min-w-0">
    <section id="routines-access" class="adm-card scroll-mt-32">
      <ConsoleCardHead
        icon="ph-users-three"
        :title="t('admin:routines.access.title')"
        :hint="t('admin:routines.access.help')"
        visible
      />
      <div class="adm-rows">
        <ConsoleRow bare :label="t('admin:routines.access.groups')">
          <div
            class="flex flex-wrap gap-1.5"
            role="group"
            :aria-label="t('admin:routines.access.groups')"
            data-field="routines:groups"
          >
            <button
              type="button"
              class="elpis-img-chip"
              :aria-pressed="!adm.routinesConfig.groups.length ? 'true' : 'false'"
              @click="adm.routinesConfig.groups = []"
            >
              {{ t("admin:routines.access.all") }}
            </button>
            <button
              type="button"
              class="elpis-img-chip"
              :aria-pressed="adminsOnly ? 'true' : 'false'"
              @click="adm.routinesConfig.groups = [0]"
            >
              {{ t("admin:routines.access.admins") }}
            </button>
            <button
              v-for="g in adm.groupsList"
              :key="g.id"
              type="button"
              class="elpis-img-chip"
              :aria-pressed="adm.routinesConfig.groups.includes(g.id) ? 'true' : 'false'"
              @click="adm.toggleRoutinesGroup(g.id)"
            >
              {{ g.name }}
            </button>
          </div>
        </ConsoleRow>
      </div>
    </section>

    <section id="routines-limits" class="adm-card scroll-mt-32">
      <ConsoleCardHead
        icon="ph-gauge"
        :title="t('admin:routines.limits.title')"
        :hint="t('admin:routines.limits.help')"
        visible
      />
      <div class="adm-rows">
        <ConsoleRow bare :label="t('admin:routines.limits.slots')" for="routines-slots">
          <ConsoleNumberField
            id="routines-slots"
            v-model="adm.routinesConfig.slots_per_account"
            data-field="routines:slots_per_account"
            :min="adm.routinesSlotsBounds[0]"
            :max="adm.routinesSlotsBounds[1]"
            class="font-mono"
            :unit="
              t('admin:routines.limits.range', {
                min: adm.routinesSlotsBounds[0],
                max: adm.routinesSlotsBounds[1],
              })
            "
          />
        </ConsoleRow>
        <p
          v-if="!inRange(adm.routinesConfig.slots_per_account, adm.routinesSlotsBounds)"
          role="alert"
          class="py-2 text-[11px] text-red-600 flex items-center gap-1.5"
        >
          <i class="ph ph-warning-circle shrink-0" aria-hidden="true"></i>
          {{
            t("admin:routines.limits.integer_range", {
              min: adm.routinesSlotsBounds[0],
              max: adm.routinesSlotsBounds[1],
            })
          }}
        </p>
        <ConsoleRow
          bare
          :label="t('admin:routines.limits.wait')"
          :hint="t('admin:routines.limits.wait_help')"
          for="routines-wait"
        >
          <ConsoleNumberField
            id="routines-wait"
            v-model="adm.routinesConfig.wait_max_minutes"
            data-field="routines:wait_max_minutes"
            :min="adm.routinesWaitBounds[0]"
            :max="adm.routinesWaitBounds[1]"
            class="font-mono"
            :unit="t('admin:routines.limits.wait_unit')"
          />
        </ConsoleRow>
        <p
          v-if="!inRange(adm.routinesConfig.wait_max_minutes, adm.routinesWaitBounds)"
          role="alert"
          class="py-2 text-[11px] text-red-600 flex items-center gap-1.5"
        >
          <i class="ph ph-warning-circle shrink-0" aria-hidden="true"></i>
          {{
            t("admin:routines.limits.integer_range", {
              min: adm.routinesWaitBounds[0],
              max: adm.routinesWaitBounds[1],
            })
          }}
        </p>
        <ConsoleRow bare :label="t('admin:routines.limits.webhooks')">
          <ConsoleSwitch
            id="routines-public-webhooks"
            v-model="adm.routinesConfig.public_webhooks"
            data-field="routines:public_webhooks"
            :aria-label="t('admin:routines.limits.webhooks')"
            :text="t('admin:routines.limits.webhooks_on')"
          />
        </ConsoleRow>
      </div>
    </section>

    <section id="routines-tools" class="adm-card scroll-mt-32">
      <ConsoleCardHead
        icon="ph-prohibit"
        :title="t('admin:routines.tools.title')"
        :hint="t('admin:routines.tools.help')"
        visible
      />
      <div
        class="flex flex-wrap gap-1.5 px-4 py-3"
        role="group"
        :aria-label="t('admin:routines.tools.title')"
        data-field="routines:denied_tool_categories"
      >
        <button
          v-for="c in adm.toolCategories"
          :key="c.name"
          type="button"
          class="elpis-img-chip"
          :aria-pressed="adm.routinesConfig.denied_tool_categories.includes(c.name) ? 'true' : 'false'"
          @click="adm.toggleDeniedCategory(c.name)"
        >
          <i class="ph" :class="c.icon || 'ph-package'" aria-hidden="true"></i>
          {{ categoryLabel(c) }}
        </button>
        <p v-if="!adm.toolCategories.length" class="text-xs text-slate-500">
          {{ t("admin:routines.tools.none") }}
        </p>
      </div>
    </section>

    <section id="routines-list" class="adm-card scroll-mt-32">
      <ConsoleCardHead
        icon="ph-clock-countdown"
        :title="t('admin:routines.list.title')"
        :hint="t('admin:routines.list.count', { count: adm.adminRoutines.length })"
        visible
      >
        <button
          type="button"
          class="adm-btn ml-auto"
          :aria-label="t('admin:routines.list.refresh')"
          :title="t('admin:routines.list.refresh')"
          @click="adm.loadAdminRoutines()"
        >
          <i
            class="ph ph-arrow-clockwise"
            :class="adm.adminRoutinesLoading && 'animate-spin'"
            aria-hidden="true"
          ></i>
        </button>
      </ConsoleCardHead>
      <p v-if="adm.adminRoutinesFailed" role="alert" class="px-4 py-3 text-sm text-red-700">
        {{ t("admin:routines.list.load_failed") }}
      </p>
      <p v-else-if="!adm.adminRoutines.length" class="px-4 py-3 text-sm text-slate-500">
        {{ t("admin:routines.list.empty") }}
      </p>
      <table v-else class="adm-table w-full" data-admin-routines>
        <thead>
          <tr>
            <th scope="col">{{ t("admin:routines.list.name") }}</th>
            <th scope="col">{{ t("admin:routines.list.account") }}</th>
            <th scope="col">{{ t("admin:routines.list.trigger") }}</th>
            <th scope="col">{{ t("admin:routines.list.state") }}</th>
            <th scope="col">{{ t("admin:routines.list.last") }}</th>
            <th scope="col">
              <span class="sr-only">{{ t("admin:routines.list.actions") }}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in adm.adminRoutines" :key="r.id" :data-admin-routine="r.id">
            <td class="font-medium">{{ r.name }}</td>
            <td>{{ r.owner }}</td>
            <td>{{ trigger(r) }}</td>
            <td>{{ state(r) }}</td>
            <td>
              <template v-if="r.last_started_at !== null">
                {{ formatDateTime(r.last_started_at * 1000, { dateStyle: "short", timeStyle: "short" }) }}
              </template>
            </td>
            <td class="text-right">
              <button
                type="button"
                class="adm-btn adm-btn--sm"
                :aria-label="
                  r.enabled
                    ? t('admin:routines.list.turn_off_named', { name: r.name })
                    : t('admin:routines.list.turn_on_named', { name: r.name })
                "
                @click="adm.setAdminRoutineEnabled(r, !r.enabled)"
              >
                {{ r.enabled ? t("admin:routines.list.turn_off") : t("admin:routines.list.turn_on") }}
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </section>
  </div>
</template>
