<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/LogEventDrawer.vue — Logs › Security: detail drawer of a row (all fields, details as indented JSON, signature without key). -->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";

import { focusKeeper, trapTab } from "../../utils/focus";

import { useAdminDomain } from "../../features/admin/domain";
import { localDateTime } from "../../features/admin/timestamps";
import { actionLabel } from "../../features/admin/security-log-display";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";

const adm = useAdminDomain();
const guard = focusKeeper();
const row = computed(() => adm.securitySelection);
const drawerEl = ref<HTMLElement | null>(null);
const position = computed(() => adm.securityRows.findIndex((l) => l.ref === row.value?.ref));
const json = computed(() => JSON.stringify(row.value?.details ?? null, null, 2));
const FIELDS = [
  "ts",
  "user_id",
  "username",
  "ip",
  "service",
  "host",
  "boot",
  "seq",
  "outcome",
  "kid",
  "v",
] as const;
/** Names of the raw log fields, shown as they are in the file. */
const RAW = { time: "time", utc: "UTC", details: "details" } as const;
const MONO: ReadonlySet<string> = new Set(["ts", "ip", "boot", "kid"]);
const OUTCOME_LABELS: Record<string, TextKey> = {
  success: "admin:security_log.drawer.outcome.success",
  failure: "admin:security_log.drawer.outcome.failure",
  unknown: "admin:security_log.drawer.outcome.unknown",
};
/** `ref` = "day:position": file and byte of the row. */
const eventFile = computed(() => {
  const [day, byte] = (row.value?.ref ?? "").split(":");
  return { name: day ? `audit-${day}.jsonl` : "", byte: byte ?? "" };
});

function onKeydown(ev: KeyboardEvent): void {
  trapTab(ev, drawerEl.value);
  if (ev.key === "Escape") adm.closeEvent();
  else if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
    ev.preventDefault();
    adm.adjacentEvent(ev.key === "ArrowDown" ? 1 : -1);
  }
}
watch(row, (l, before) => {
  if (l && !before) guard.remember();
  if (l) void nextTick(() => drawerEl.value?.focus());
  else if (before) void nextTick(() => guard.restore());
});
onBeforeUnmount(() => adm.closeEvent());
</script>

<template>
  <teleport to="body">
    <Transition name="adm-tiroir">
      <div v-if="row" class="adm-drawer-backdrop" @click.self="adm.closeEvent()">
        <aside
          ref="drawerEl"
          class="adm-drawer sup-secu-tiroir"
          role="dialog"
          aria-modal="true"
          aria-labelledby="secu-tiroir-titre"
          tabindex="-1"
          @keydown="onKeydown"
        >
          <header class="adm-drawer__head">
            <i class="ph ph-shield-check adm-card__icon" aria-hidden="true"></i>
            <div class="min-w-0">
              <div id="secu-tiroir-titre" class="adm-drawer__title sup-mono">{{ row.action }}</div>
              <div class="sup-secu-tiroir__sous">
                {{ actionLabel(row.action) }}{{ actionLabel(row.action) ? " · " : ""
                }}{{ localDateTime(row.ts) }}
              </div>
            </div>
            <div class="sup-secu-tiroir__nav">
              <button
                type="button"
                class="adm-btn adm-btn--icon"
                :aria-label="t('admin:security_log.drawer.newer')"
                :title="t('admin:security_log.drawer.newer_title')"
                :disabled="position <= 0"
                @click="adm.adjacentEvent(-1)"
              >
                <i class="ph ph-caret-up" aria-hidden="true"></i>
              </button>
              <button
                type="button"
                class="adm-btn adm-btn--icon"
                :aria-label="t('admin:security_log.drawer.older')"
                :title="t('admin:security_log.drawer.older_title')"
                :disabled="position < 0 || position >= adm.securityRows.length - 1"
                @click="adm.adjacentEvent(1)"
              >
                <i class="ph ph-caret-down" aria-hidden="true"></i>
              </button>
              <button
                type="button"
                class="adm-btn adm-btn--icon"
                :aria-label="t('common:actions.close')"
                :title="t('admin:security_log.drawer.close_title')"
                @click="adm.closeEvent()"
              >
                <i class="ph ph-x" aria-hidden="true"></i>
              </button>
            </div>
          </header>
          <div class="adm-drawer__body custom-scrollbar">
            <div class="flex flex-wrap items-center gap-2">
              <span
                class="adm-status"
                :data-state="
                  row.outcome === 'success' ? 'ok' : row.outcome === 'failure' ? 'down' : 'unknown'
                "
                >{{ t(OUTCOME_LABELS[row.outcome] ?? "admin:security_log.drawer.outcome.unknown") }}</span
              >
              <span class="adm-muted text-xs">
                <template v-if="row.signed"
                  ><i class="ph ph-seal-check sup-secu-sig--ok" aria-hidden="true"></i>
                  {{ t("admin:security_log.drawer.signed") }}</template
                >
                <template v-else
                  ><i class="ph ph-seal" aria-hidden="true"></i>
                  {{ t("admin:security_log.drawer.unsigned") }}</template
                >
              </span>
            </div>
            <dl class="sup-champs sup-champs--tiroir">
              <dt>{{ RAW.time }}</dt>
              <dd>
                {{ localDateTime(row.ts) }}
                <span class="adm-muted">{{ t("admin:security_log.drawer.local_time") }}</span><br />
                <span class="sup-mono">{{ row.time ?? "—" }}</span>
                <span class="adm-muted">{{ RAW.utc }}</span>
              </dd>
              <template v-for="c in FIELDS" :key="c">
                <dt>{{ c }}</dt>
                <dd :class="MONO.has(c) ? 'sup-mono' : undefined">{{ row[c] ?? "null" }}</dd>
              </template>
              <dt>{{ t("admin:security_log.drawer.file") }}</dt>
              <dd>
                <span class="sup-mono">{{ eventFile.name }}</span>
                <span class="adm-muted">
                  {{ t("admin:security_log.drawer.position", { position: eventFile.byte }) }}</span
                >
              </dd>
            </dl>
            <div>
              <div class="sup-secu-bloc-titre">{{ RAW.details }}</div>
              <pre class="sup-secu-json">{{ json }}</pre>
            </div>
          </div>
          <footer class="adm-drawer__foot sup-secu-tiroir__pied">
            <button
              v-if="row.user_id !== null || row.username"
              type="button"
              class="adm-btn adm-tool adm-btn--sm"
              @click="
                adm.securityFilterOn(
                  'account',
                  row.user_id !== null ? String(row.user_id) : (row.username ?? ''),
                )
              "
            >
              <i class="ph ph-user" aria-hidden="true"></i> {{ t("admin:security_log.drawer.this_account") }}
            </button>
            <button
              v-if="row.ip"
              type="button"
              class="adm-btn adm-tool adm-btn--sm"
              @click="adm.securityFilterOn('ip', row.ip)"
            >
              <i class="ph ph-globe-simple" aria-hidden="true"></i>
              {{ t("admin:security_log.drawer.this_ip") }}
            </button>
            <button
              type="button"
              class="adm-btn adm-tool adm-btn--sm"
              @click="adm.securityFilterOn('action', row.action)"
            >
              <i class="ph ph-funnel" aria-hidden="true"></i> {{ t("admin:security_log.drawer.this_action") }}
            </button>
          </footer>
        </aside>
      </div>
    </Transition>
  </teleport>
</template>
