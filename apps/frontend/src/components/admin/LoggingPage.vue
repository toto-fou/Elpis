<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/LoggingPage.vue — System › Security log: how long it is kept, whether it can be trusted, the hold of its purge, its forwarding to syslog and who writes in it. -->
<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { formatBytes } from "../../features/admin/formats";
import { says } from "../../features/admin/status";
import type { Status } from "../../features/admin/status";
import { formatServerDay, isoUtc, localDateTime } from "../../features/admin/timestamps";
import { formatNumber } from "../../platform/format";
import { t } from "../../platform/i18n";
import AlertList from "./AlertList.vue";
import type { Alert } from "./AlertList.vue";
import ConsoleRow from "./ConsoleRow.vue";
import CopyText from "./CopyText.vue";
import LogVerificationResult from "./LogVerificationResult.vue";
import ServicePage from "./ServicePage.vue";
import StatusText from "./StatusText.vue";

const RULE = {
  example: "deploy/rsyslog/60-elpis.conf.example",
  target: "/etc/rsyslog.d/60-elpis.conf",
  command: "sudo ./elpis audit setup",
  guide: "docs/operations/security-journal.md",
} as const;
/** Alerts settled by writing the values on screen to config.json. */
const REWRITTEN: ReadonlySet<string> = new Set(["audit-settings", "audit-settings-witness"]);
const MIN_REASON = 5;
const SOON_DAYS = 30;

const adm = useAdminDomain();
const state = computed(() => adm.auditState);
const forwarding = computed(() => state.value?.forwarding);
const counted = (count: number): { count: number; n: string } => ({ count, n: formatNumber(count) });

const alerts = computed<Alert[]>(() => {
  const rewrite = {
    action: t("admin:logging.retention.rewrite"),
    busy: adm.auditBusy,
    run: () => adm.rewriteAudit(),
  };
  const found = (state.value?.alerts ?? [])
    // The purge row says it already.
    .filter((alert) => alert.id !== "audit-hold")
    .map((alert) => (REWRITTEN.has(alert.id) ? { ...alert, ...rewrite } : alert));
  if (state.value?.retention.out_of_bounds)
    found.push({
      id: "bounds",
      level: "warn",
      title: t("admin:audit.out_of_bounds"),
      detail: "",
      ...rewrite,
    });
  return found;
});
/** What makes the log worth believing. */
const trust = computed<Status[]>(() => {
  if (!state.value) return [];
  const { signed, clock_synchronized: clock, write_failures: failures } = state.value;
  return [
    signed ? says(t("admin:audit.signed"), "ok") : says(t("admin:audit.unsigned"), "warn"),
    clock === null
      ? says(t("admin:audit.clock_unknown"))
      : clock
        ? says(t("admin:audit.clock"), "ok")
        : says(t("admin:audit.clock_off"), "warn"),
    failures.count
      ? says(t("admin:audit.failures", counted(failures.count)), "down")
      : says(t("admin:audit.no_failure"), "ok"),
  ];
});
const purge = computed<Status>(() => {
  const { hold, hold_reason: reason, invalid } = state.value?.retention ?? {};
  if (hold) return says(t("admin:audit.frozen", { reason }), "warn");
  if (invalid) return says(t("admin:logging.suspended_unreadable"), "down");
  const { expected, agent, rule, active } = forwarding.value ?? {};
  return expected && !(agent && rule && active)
    ? says(t("admin:logging.suspended_forwarding"), "down")
    : says(t("admin:logging.tonight"), "ok");
});
/** How the host sends the log away. */
const sending = computed<Status>(() => {
  const { agent, rule, active } = forwarding.value ?? {};
  if (!agent) return says(t("admin:audit.not_set_up"), "off");
  if (!rule) return says(t("admin:audit.no_rule", { agent }), "todo");
  if (active === null) return says(t("admin:audit.agent_unknown", { agent }));
  return active
    ? says(t("admin:audit.agent_on", { agent }), "ok")
    : says(t("admin:audit.agent_off", { agent }), "down");
});
const queue = computed(() => {
  const { type, file, max_disk: size } = forwarding.value?.queue ?? {};
  return [type, file, size && t("admin:logging.queue_max", { size })].filter(Boolean).join(" · ");
});
const certificates = computed(() =>
  (forwarding.value?.certificates ?? []).map(({ path, role, expires_at: end, days_left: days }) => ({
    path,
    name: t(role === "ca" ? "admin:logging.cert_ca" : "admin:logging.cert_client"),
    status:
      days === null || !end
        ? says(t("admin:logging.unreadable_by_elpis"))
        : says(
            t(days < 0 ? "admin:logging.expired_on" : "admin:logging.expires_on", {
              date: formatServerDay(end.slice(0, 10)),
            }),
            days < 0 ? "down" : days < SOON_DAYS ? "warn" : "ok",
          ),
  })),
);
const files = computed(() => {
  if (!state.value) return "";
  const { files: count, oldest: from, newest: to } = state.value;
  const span = from && to ? { from: formatServerDay(from), to: formatServerDay(to) } : null;
  return [t("admin:logging.files", counted(count)), span ? t("admin:logging.from_to", span) : ""]
    .filter(Boolean)
    .join(", ");
});
const disk = computed(() => {
  const { free_bytes: free, total_bytes: total, days_left: days } = state.value?.disk ?? {};
  if (free === undefined || total === undefined) return "";
  return [
    t("admin:logging.disk_free", { free: formatBytes(free), total: formatBytes(total) }),
    typeof days === "number"
      ? t(days ? "admin:logging.full_in" : "admin:audit.full_today", counted(days))
      : "",
  ]
    .filter(Boolean)
    .join(", ");
});
const writers = computed(() =>
  (state.value?.writers ?? []).map((w) => ({
    ...w,
    status: w.stopped
      ? says(t("admin:logging.writers.stopped_cleanly"), "off")
      : w.failures
        ? says(t("admin:logging.failures", counted(w.failures)), "down")
        : says(t("admin:logging.writers.running"), "ok"),
  })),
);

const asked = ref(false);
const reason = ref("");
const reasonField = useTemplateRef<HTMLInputElement>("reasonField");
function askReason(): void {
  asked.value = true;
  void nextTick(() => reasonField.value?.focus());
}
async function freeze(): Promise<void> {
  if (!(await adm.freezePurge(reason.value.trim()))) return;
  asked.value = false;
  reason.value = "";
}
/** The whole log, whatever the period of the page where it is read. */
function check(): void {
  const { oldest: from, newest: to } = state.value ?? {};
  if (from && to) void adm.checkIntegrity({ from, to });
}
</script>

<template>
  <ServicePage>
    <template #banner><AlertList v-if="alerts.length" :alerts="alerts" /></template>
    <template v-if="state" #last>
      <ConsoleRow :label="t('admin:audit.integrity')" :hint="t('admin:audit.integrity_help')">
        <StatusText
          v-for="(fact, i) in trust"
          :key="i"
          :status="fact"
          :title="i || !state.kid ? undefined : t('admin:logging.hmac_key', { kid: state.kid })"
        />
        <button
          id="secu-verifier"
          type="button"
          class="adm-btn adm-tool"
          :disabled="!state.files || adm.securityVerification?.status === 'running'"
          @click="check()"
        >
          <i class="ph ph-seal-check" aria-hidden="true"></i>{{ t("admin:audit.check") }}
        </button>
        <button type="button" class="adm-link" @click="adm.goAdminPage('security-log')">
          {{ t("admin:audit.read") }}
        </button>
      </ConsoleRow>
      <ConsoleRow :label="t('admin:logging.next_purge')" :hint="t('admin:logging.hold.hint')">
        <StatusText :status="purge" />
        <button
          v-if="!asked"
          type="button"
          class="adm-btn adm-tool"
          :disabled="adm.auditBusy"
          @click="state.retention.hold ? adm.resumePurge() : askReason()"
        >
          <i class="ph" :class="state.retention.hold ? 'ph-play' : 'ph-snowflake'" aria-hidden="true"></i
          >{{ state.retention.hold ? t("admin:audit.resume") : t("admin:audit.freeze") }}
        </button>
        <form v-else class="sv-line" @submit.prevent="freeze()">
          <input
            ref="reasonField"
            v-model="reason"
            type="text"
            class="set-input"
            required
            :minlength="MIN_REASON"
            maxlength="500"
            :aria-label="t('admin:logging.hold.reason')"
            :title="t('admin:logging.hold.reason_hint')"
            :placeholder="t('admin:logging.hold.reason_placeholder')"
            @keydown.esc="asked = false"
          />
          <button type="submit" class="adm-btn adm-tool" :disabled="adm.auditBusy">
            <i class="ph ph-snowflake" aria-hidden="true"></i>{{ t("admin:audit.freeze") }}
          </button>
        </form>
        <p v-if="adm.auditDeleted" class="sv-line" role="status">
          {{
            t(
              state.retention.hold
                ? "admin:logging.purge_will_delete_hold"
                : "admin:logging.purge_will_delete",
              counted(adm.auditDeleted),
            )
          }}
        </p>
        <p v-else-if="state.retention.hold && state.retention.eligible_files" class="sv-line">
          {{ t("admin:logging.kept_beyond", counted(state.retention.eligible_files)) }}
        </p>
      </ConsoleRow>
      <ConsoleRow :label="t('admin:audit.forwarding')" :hint="t('admin:logging.forwarding.hint')">
        <StatusText :status="sending" />
        <button
          type="button"
          class="adm-btn adm-tool"
          :title="t('admin:logging.test.hint')"
          :disabled="adm.auditTestBusy"
          @click="adm.writeTestAudit()"
        >
          <i class="ph ph-paper-plane-tilt" aria-hidden="true"></i>{{ t("admin:logging.test.label") }}
        </button>
        <div class="sv-line" role="status">
          <template v-if="adm.auditTest">
            {{ t("admin:audit.test_written", { time: localDateTime(adm.auditTest.ts) }) }}
            <CopyText :text="adm.auditTest.nonce" />
          </template>
        </div>
      </ConsoleRow>
      <ConsoleRow
        v-if="forwarding?.rule"
        :label="t('admin:logging.forwarding.collector')"
        :hint="forwarding.rule"
      >
        <code>{{ forwarding.collector || "—" }}</code>
        <span class="adm-unit">{{ [forwarding.transport, queue].filter(Boolean).join(", ") }}</span>
        <p v-for="c in certificates" :key="c.path" class="sv-line" :title="c.path">
          {{ c.name }} <StatusText :status="c.status" />
        </p>
      </ConsoleRow>
      <ConsoleRow :label="t('admin:logging.storage.files')" :hint="disk || undefined">
        <span>{{ files }}</span>
        <span v-if="state.mode" class="adm-unit">{{
          t("admin:logging.permissions", { mode: state.mode })
        }}</span>
      </ConsoleRow>
      <details v-if="!forwarding?.rule" class="sv-more">
        <summary>
          <i class="ph ph-caret-right" aria-hidden="true"></i
          >{{ t("admin:logging.forwarding.setup_summary") }}
        </summary>
        <p>
          <i18next :translation="t('admin:audit.setup')">
            <template v-for="(text, name) in RULE" :key="name" #[name]>
              <code>{{ text }}</code>
            </template>
          </i18next>
        </p>
      </details>
    </template>
    <template #below>
      <LogVerificationResult @again="check()" />
      <section v-if="writers.length" class="adm-card sv-card">
        <h2>{{ t("admin:audit.writers") }}</h2>
        <div class="adm-rows">
          <div class="sv-scroll">
            <table class="sv-table">
              <thead>
                <tr>
                  <th scope="col">{{ t("admin:logging.forwarding.service") }}</th>
                  <th scope="col">{{ t("admin:logging.writers.last_line") }}</th>
                  <th scope="col">{{ t("admin:logging.writers.last_action") }}</th>
                  <th scope="col">{{ t("admin:logging.writers.state") }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="w in writers" :key="w.host + w.service + w.boot">
                  <th scope="row" :title="`${w.host} · ${w.boot}`">{{ w.service }}</th>
                  <td :title="isoUtc(w.last_ts)">{{ localDateTime(w.last_ts) }}</td>
                  <td>
                    <code>{{ w.last_action }}</code>
                  </td>
                  <td><StatusText :status="w.status" /></td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </template>
  </ServicePage>
</template>
