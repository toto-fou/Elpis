<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/HomePage.vue — home page of the console: what needs an administrator, how each service is doing with its day, the day of the application; the first steps instead on a new instance. -->
<script setup lang="ts">
import type { MetricsMeasure } from "@elpis/contracts";
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { fieldsOf, MAIN_ENGINE } from "../../features/admin/engines";
import { gigabytes, glued, NO_FIGURE, tokens, whole } from "../../features/admin/figures";
import type { Slots } from "../../features/admin/figures";
import { rowOf } from "../../features/admin/measure-rows";
import type { Row } from "../../features/admin/measure-rows";
import { NAV_ADMIN } from "../../features/admin/registry";
import { seenStatus } from "../../features/admin/services";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import AlertList from "./AlertList.vue";
import type { Alert } from "./AlertList.vue";
import HomeService from "./HomeService.vue";
import SetupGuide from "./SetupGuide.vue";
import TimelineBoard from "./TimelineBoard.vue";
import TimelineZone from "./TimelineZone.vue";

/** Last changes shown. */
const CHANGES = 3;
/** A service, and what its day counts: a measure, or the runs of an origin. */
interface Shown {
  readonly page: string;
  readonly counts?: { readonly unit: TextKey } & (
    { readonly measure: MetricsMeasure } | { readonly origin: string }
  );
}
const SERVICES: readonly Shown[] = [
  { page: "inference", counts: { measure: "replies", unit: "admin:units.reply" } },
  { page: "compression", counts: { origin: "compaction", unit: "admin:units.summary" } },
  { page: "voice" },
  { page: "images", counts: { origin: "image", unit: "admin:units.image" } },
  { page: "video" },
  { page: "mcp", counts: { measure: "calls", unit: "admin:units.call" } },
  { page: "sandbox-agents", counts: { origin: "subagent", unit: "admin:units.launch" } },
  { page: "routines", counts: { origin: "routine", unit: "admin:units.run" } },
  { page: "vision" },
  { page: "sandbox-containers", counts: { measure: "containers", unit: "admin:units.running" } },
  { page: "sandbox-toolhosts" },
];

const adm = useAdminDomain();
// Left out of the loaders of the page: a moderator has no right to it, and nobody waits for it.
if (adm.adminIsAdmin) {
  void adm.loadHistory();
  void adm.loadGroups();
}

// ── What needs an administrator ───────────────────────────────────────────────
/** Shows an engine unfolded on its address. */
function openEngine(service: string): void {
  const id = service === "llm" ? MAIN_ENGINE : service.replace("conn-", "");
  adm.showEngine(id, true);
  void adm.goSetting("inference", fieldsOf(id).address);
}
/** What settles an alert, by its id: the words of its button, then what it does when it does more than open its page. */
const SETTLED: Readonly<Record<string, readonly [text: TextKey, run?: () => unknown]>> = {
  restart: ["admin:shell.restart.restart", () => adm.restartServer()],
  engine: ["admin:overview.action.engine", () => openEngine("llm")],
  https: ["admin:overview.action.https"],
  backup: ["admin:overview.action.backup", () => adm.downloadBackup("full")],
  "admin-pwd": ["admin:overview.action.accounts"],
  "pwd-policy": ["admin:overview.action.rule"],
  tools: ["admin:overview.action.calls", () => adm.openActivity("tool-calls", "day", "", "failed")],
};
const alerts = computed(() =>
  (adm.overview?.alerts ?? []).map(({ id, level, title, detail, page, paths }): Alert => {
    const [text, run] = SETTLED[id] ?? ["admin:overview.action.settle" as const];
    const alert = { id, level, title, detail: paths ? adm.pagesOf(paths) : detail };
    if (!(page ? adm.adminCanOpen(page) : adm.adminIsAdmin)) return alert;
    const open =
      page === "inference" ? () => openEngine(id.replace("svc-", "")) : () => adm.goAdminPage(page);
    return { ...alert, action: t(text), run: run ?? open };
  }),
);

// ── Services ──────────────────────────────────────────────────────────────────
function dayOf({ page, counts }: Shown): Row | null {
  const { series } = adm.today;
  if (!series || !counts) return null;
  let day: { readonly total: number | null; readonly slots: Slots } | null | undefined;
  if ("measure" in counts) day = series.measures[counts.measure];
  else day = series.measures.runs_by_origin?.parts?.[counts.origin] ?? { total: 0, slots: [] };
  if (!day || day.total === null) return null;
  const write = (v: number) => [whole(v)[0], t(counts.unit, { count: v })] as const;
  return rowOf(page, { name: "", kind: "bars", total: day.total, slots: day.slots, write });
}
const services = computed(() =>
  SERVICES.map((shown) => ({
    page: NAV_ADMIN.pages[shown.page]!,
    status: seenStatus(adm, shown.page),
    row: dayOf(shown),
  })),
);
const running = computed(() => services.value.filter(({ status }) => status?.sign !== "off"));
const off = computed(() => services.value.filter(({ status }) => status?.sign === "off"));

// ── The day of the application ────────────────────────────────────────────────
const figures = computed(() => {
  const { series } = adm.today;
  if (!series) return [];
  const { users, tokens: spent, disk, memory } = series.measures;
  const free = (all: number, used: typeof disk): string => {
    const now = used?.slots.findLast((v) => v !== null) ?? null;
    return now === null ? NO_FIGURE[0] : glued(gigabytes(all - now));
  };
  const accounts = t("admin:metrics.of", { all: whole(series.accounts)[0] });
  return [
    { name: t("admin:metrics.users"), value: `${whole(users?.total ?? 0)[0]} ${accounts}` },
    { name: t("admin:metrics.tokens"), value: glued(tokens(spent?.total ?? 0)) },
    { name: t("admin:overview.disk_free"), value: free(series.disk_mb, disk) },
    { name: t("admin:overview.memory_free"), value: free(series.memory_mb, memory) },
  ];
});
</script>

<template>
  <SetupGuide v-if="adm.setupSteps" />
  <div v-else class="sv-page">
    <AlertList v-if="alerts.length" :alerts="alerts" :aria-label="t('admin:overview.alerts')" />
    <div class="hm-columns">
      <section class="hm-services">
        <TimelineBoard
          v-if="adm.today.timeline"
          :timeline="adm.today.timeline"
          class="mt--single mt--alone mt--services"
        >
          <template #heading>
            <h2>{{ t("admin:overview.services") }}</h2>
          </template>
          <TimelineZone>
            <HomeService
              v-for="s in running"
              :key="s.page.id"
              :page="s.page"
              :status="s.status"
              :row="s.row"
            />
          </TimelineZone>
        </TimelineBoard>
        <div v-if="off.length" class="hm-off">
          <span>{{ t("admin:overview.off") }}</span>
          <button
            v-for="{ page } in off"
            :key="page.id"
            type="button"
            class="adm-link"
            :disabled="!adm.adminCanOpen(page.id)"
            @click="adm.goAdminPage(page.id)"
          >
            <i class="ph" :class="page.icon" aria-hidden="true"></i>{{ page.label }}
          </button>
        </div>
      </section>
      <aside class="hm-side">
        <section v-if="figures.length" class="hm-day">
          <header>
            <h2>{{ t("admin:metrics.today") }}</h2>
            <button type="button" class="adm-link" @click="adm.openActivity('metrics', 'day')">
              {{ t("admin:nav.pages.metrics.label") }}
            </button>
          </header>
          <dl>
            <div v-for="{ name, value } in figures" :key="name">
              <dt>{{ name }}</dt>
              <dd>{{ value }}</dd>
            </div>
          </dl>
        </section>
        <section v-if="adm.adminIsAdmin" class="hm-day">
          <header>
            <h2>{{ t("admin:history.latest") }}</h2>
            <button type="button" class="adm-link" @click="adm.goAdminPage('history')">
              {{ t("admin:nav.pages.history.label") }}
            </button>
          </header>
          <p v-if="adm.history.said" class="adm-empty">{{ adm.history.said }}</p>
          <ul>
            <li v-for="(change, i) in adm.history.latest.slice(0, CHANGES)" :key="i">
              <span>
                <button type="button" class="sv-name" @click="adm.goSetting(change.page, change.field)">
                  {{ change.name }}
                </button>
                <span v-if="change.place" class="adm-unit">{{ change.place }}</span>
              </span>
              <span class="sv-value">{{ [change.before, change.after].filter(Boolean).join(" → ") }}</span>
              <small>{{ [change.moment, change.by].filter(Boolean).join(", ") }}</small>
            </li>
          </ul>
        </section>
      </aside>
    </div>
  </div>
</template>
