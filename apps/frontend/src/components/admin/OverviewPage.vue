<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/OverviewPage.vue — page Vue d'ensemble. -->
<script setup lang="ts">
import { useAdminDomain } from "../../features/admin/domain";
import { t } from "../../platform/i18n";

const adm = useAdminDomain();
</script>

<template>
  <div v-if="adm.adminTab === 'overview'" class="adm-ov animate-[fadeIn_0.2s]">
    <div v-if="!adm.overview && adm.overviewLoading" class="adm-card p-6" aria-busy="true">
      <div class="adm-skeleton w-64 mb-3"></div>
      <div class="adm-skeleton w-96"></div>
    </div>
    <p v-else-if="!adm.overview && adm.overviewFailed" class="adm-empty adm-empty--error">
      {{ t("admin:overview.unavailable") }}
      <button type="button" class="adm-link" @click="adm.loadOverview()">
        {{ t("common:actions.retry") }}
      </button>
    </p>

    <template v-if="adm.overview">
      <section class="adm-card" aria-labelledby="ov-todo-h">
        <header class="adm-card__head">
          <i class="ph ph-bell adm-card__icon" aria-hidden="true"></i>
          <div class="flex items-center gap-2">
            <h2 id="ov-todo-h" class="adm-card__title">{{ t("admin:overview.todo") }}</h2>
            <span v-if="adm.overview.alerts.length" class="adm-pill">{{ adm.overview.alerts.length }}</span>
          </div>
        </header>
        <ul v-if="adm.overview.alerts.length" class="adm-ov__alerts">
          <li v-for="a in adm.overview.alerts" :key="a.id" class="adm-ov__alert" :data-level="a.level">
            <i
              class="ph adm-ov__alert-icon"
              :class="a.level === 'danger' ? 'ph-warning-octagon' : 'ph-warning'"
              aria-hidden="true"
            ></i>
            <div class="min-w-0 flex-1">
              <div class="adm-ov__alert-title">
                <span class="sr-only"
                  >{{
                    a.level === "danger" ? t("admin:overview.alert") : t("admin:overview.warning")
                  }} </span>{{ a.title }}
              </div>
              <div v-if="adm.overviewAlertDetail(a)" class="adm-ov__alert-detail">
                {{ adm.overviewAlertDetail(a) }}
              </div>
            </div>
            <button
              v-if="a.action === 'restart'"
              type="button"
              class="adm-btn adm-btn--warn adm-btn--sm"
              @click="adm.runOverviewAction(a)"
            >
              <i class="ph ph-power" aria-hidden="true"></i> {{ t("admin:shell.restart.restart") }}
            </button>
            <button
              v-else-if="a.action === 'backup'"
              type="button"
              class="adm-btn adm-tool adm-btn--sm"
              @click="adm.runOverviewAction(a)"
            >
              <i class="ph ph-download-simple" aria-hidden="true"></i>
              {{ t("admin:overview.download_backup") }}
            </button>
            <button
              v-else-if="a.action === 'page' && adm.adminCanOpen(a.page)"
              type="button"
              class="adm-btn adm-btn--quiet adm-btn--sm"
              :aria-label="t('admin:overview.open_alert', { title: a.title })"
              @click="adm.runOverviewAction(a)"
            >
              {{ t("admin:overview.open") }} <i class="ph ph-arrow-right" aria-hidden="true"></i>
            </button>
          </li>
        </ul>
        <p v-else class="adm-ov__calm">
          <i class="ph ph-check-circle" aria-hidden="true"></i> {{ t("admin:overview.all_clear") }}
        </p>
      </section>

      <section class="adm-card" aria-labelledby="ov-svc-h">
        <header class="adm-card__head">
          <i class="ph ph-plugs-connected adm-card__icon" aria-hidden="true"></i>
          <div>
            <h2 id="ov-svc-h" class="adm-card__title">{{ t("admin:overview.services") }}</h2>
          </div>
          <div class="adm-card__actions">
            <button
              v-if="adm.adminIsAdmin"
              type="button"
              class="adm-btn adm-tool adm-btn--sm"
              :disabled="adm.overviewLoading"
              :title="t('admin:overview.test_all_title')"
              @click="adm.loadOverview(true)"
            >
              <i
                class="ph ph-arrows-clockwise"
                :class="adm.overviewLoading ? 'animate-spin' : ''"
                aria-hidden="true"
              ></i>
              {{ t("admin:overview.test_all") }}
            </button>
          </div>
        </header>
        <table class="adm-table adm-ov__svc">
          <caption class="sr-only">
            {{
              t("admin:overview.services_caption")
            }}
          </caption>
          <thead class="sr-only">
            <tr>
              <th scope="col">{{ t("admin:overview.col.service") }}</th>
              <th scope="col">{{ t("admin:overview.col.address") }}</th>
              <th scope="col">{{ t("admin:overview.col.status") }}</th>
              <th scope="col">{{ t("admin:overview.col.detail") }}</th>
              <th scope="col">{{ t("admin:overview.col.page") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="s in adm.overview.services" :key="s.id">
              <th scope="row" class="adm-ov__svc-name">{{ s.label }}</th>
              <td class="adm-ov__svc-target">{{ s.target || "—" }}</td>
              <td>
                <span class="adm-status" :data-state="s.state">
                  <i class="ph" :class="adm.overviewStateIcon(s.state)" aria-hidden="true"></i>
                  {{ adm.overviewStateLabel(s.state) }}
                </span>
              </td>
              <td class="adm-ov__svc-detail">
                {{ s.detail === adm.overviewStateLabel(s.state) ? "" : s.detail }}
              </td>
              <td class="text-right">
                <button
                  v-if="s.page && adm.adminCanOpen(s.page)"
                  type="button"
                  class="adm-btn adm-btn--icon"
                  :title="t('admin:overview.configure_service', { name: s.label })"
                  :aria-label="t('admin:overview.configure_service', { name: s.label })"
                  @click="adm.goAdminPage(s.page)"
                >
                  <i class="ph ph-arrow-right" aria-hidden="true"></i>
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </section>

      <section class="adm-card" aria-labelledby="ov-24-h">
        <header class="adm-card__head">
          <i class="ph ph-clock-counter-clockwise adm-card__icon" aria-hidden="true"></i>
          <div>
            <h2 id="ov-24-h" class="adm-card__title">{{ t("admin:overview.last_24h") }}</h2>
          </div>
          <div class="adm-card__actions">
            <button
              type="button"
              class="adm-btn adm-btn--quiet adm-btn--sm"
              @click="adm.goAdminPage('dashboard')"
            >
              {{ t("admin:overview.metrics") }} <i class="ph ph-arrow-right" aria-hidden="true"></i>
            </button>
          </div>
        </header>
        <dl class="adm-ov__kpis">
          <div>
            <dt>{{ t("admin:overview.kpi.active_users") }}</dt>
            <dd>{{ adm.formatCompact(adm.overview.kpis.users) }}</dd>
          </div>
          <div>
            <dt :title="t('admin:overview.kpi.turns_title')">{{ t("admin:overview.kpi.turns") }}</dt>
            <dd>{{ adm.formatCompact(adm.overview.kpis.turns) }}</dd>
          </div>
          <div>
            <dt>{{ t("admin:overview.kpi.tokens") }}</dt>
            <dd>{{ adm.formatCompact(adm.overview.kpis.tokens) }}</dd>
          </div>
          <div :class="{ 'is-warn': adm.overview.kpis.tool_failures > 0 }">
            <dt>{{ t("admin:overview.kpi.tool_failures") }}</dt>
            <dd>
              {{ adm.formatCompact(adm.overview.kpis.tool_failures)
              }}<span class="adm-ov__of"> / {{ adm.formatCompact(adm.overview.kpis.tool_calls) }}</span>
            </dd>
          </div>
          <div>
            <dt>{{ t("admin:overview.kpi.last_backup") }}</dt>
            <dd class="adm-ov__txt">{{ adm.overviewBackupLabel() }}</dd>
          </div>
        </dl>
      </section>

      <nav v-if="adm.adminIsAdmin" class="adm-ov__shortcuts" :aria-label="t('admin:overview.shortcuts')">
        <button type="button" class="adm-btn adm-tool adm-btn--sm" @click="adm.overviewShortcut('account')">
          <i class="ph ph-user-plus" aria-hidden="true"></i> {{ t("admin:overview.shortcut.create_account") }}
        </button>
        <button type="button" class="adm-btn adm-tool adm-btn--sm" @click="adm.overviewShortcut('engine')">
          <i class="ph ph-plugs" aria-hidden="true"></i> {{ t("admin:overview.shortcut.add_engine") }}
        </button>
        <button type="button" class="adm-btn adm-tool adm-btn--sm" @click="adm.overviewShortcut('logs')">
          <i class="ph ph-terminal-window" aria-hidden="true"></i> {{ t("admin:overview.shortcut.logs") }}
        </button>
        <button type="button" class="adm-btn adm-tool adm-btn--sm" @click="adm.overviewShortcut('backup')">
          <i class="ph ph-download-simple" aria-hidden="true"></i> {{ t("admin:overview.shortcut.backup") }}
        </button>
      </nav>

      <details v-if="adm.adminIsAdmin && adm.overviewSetupLeft" class="adm-card adm-ov__setup">
        <summary>
          <i class="ph ph-list-checks adm-card__icon" aria-hidden="true"></i>
          <span class="adm-card__title">{{ t("admin:overview.setup") }}</span>
          <span class="adm-pill"
            >{{ adm.overview.setup.length - adm.overviewSetupLeft }} / {{ adm.overview.setup.length }}</span
          >
        </summary>
        <ul class="adm-ov__steps">
          <li v-for="st in adm.overview.setup" :key="st.id" :class="{ 'is-done': st.done }">
            <i class="ph" :class="st.done ? 'ph-check-circle' : 'ph-circle'" aria-hidden="true"></i>
            <span class="flex-1"
              >{{ st.label
              }}<span class="sr-only">{{
                st.done ? t("admin:overview.step_done") : t("admin:overview.step_todo")
              }}</span></span
            >
            <button v-if="!st.done" type="button" class="adm-link" @click="adm.goAdminPage(st.page)">
              {{ t("admin:overview.configure") }}
            </button>
          </li>
        </ul>
      </details>
    </template>
  </div>
</template>
