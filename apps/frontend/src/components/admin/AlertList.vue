<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/AlertList.vue — what needs attention: what it is, its detail, and the way to settle it. -->
<script setup lang="ts">
export interface Alert {
  readonly id: string;
  readonly level: "info" | "warn" | "danger";
  readonly title: string;
  readonly detail?: string;
  /** Said in the tooltip of the detail: names, a server message. */
  readonly more?: string;
  readonly action?: string;
  readonly icon?: string;
  readonly busy?: boolean;
  readonly run?: () => unknown;
}
defineProps<{ alerts: readonly Alert[] }>();
const ICONS = { info: "ph-info", warn: "ph-warning", danger: "ph-warning-octagon" } as const;
</script>

<template>
  <ul class="adm-card sv-alerts">
    <li v-for="alert in alerts" :key="alert.id" :data-level="alert.level">
      <i class="ph" :class="ICONS[alert.level]" aria-hidden="true"></i>
      <div>
        <b>{{ alert.title }}</b>
        <span v-if="alert.detail" :title="alert.more">{{ alert.detail }}</span>
      </div>
      <button
        v-if="alert.action"
        type="button"
        class="adm-btn adm-tool adm-btn--sm"
        :disabled="alert.busy"
        @click="alert.run?.()"
      >
        <i
          v-if="alert.busy || alert.icon"
          class="ph"
          :class="alert.busy ? 'ph-spinner-gap animate-spin' : alert.icon"
          aria-hidden="true"
        ></i
        >{{ alert.action }}
      </button>
    </li>
  </ul>
</template>
