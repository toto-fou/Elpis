<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ConsoleShell.vue — console shell: sidebar, header, pages, save bar and Ctrl+K search. -->
<script setup lang="ts">
import { defineAsyncComponent } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { dateFormatter } from "../../features/admin/timestamps";
import TransitionMenu from "../common/TransitionMenu.vue";
import ConsoleSidebar from "./ConsoleSidebar.vue";
import ConsoleHeader from "./ConsoleHeader.vue";
import OverviewPage from "./OverviewPage.vue";
import MetricsPage from "./MetricsPage.vue";
import ToolCallsTab from "./ToolCallsTab.vue";
import RunsTab from "./RunsTab.vue";
import TechnicalLogTab from "./TechnicalLogTab.vue";
import TabsPage from "./TabsPage.vue";
import GeneralPage from "./GeneralPage.vue";
import AppearancePage from "./AppearancePage.vue";
import ConnectionsPage from "./ConnectionsPage.vue";
import ModelsPage from "./ModelsPage.vue";
import SecurityPage from "./SecurityPage.vue";
import AccountsPage from "./AccountsPage.vue";
import PromptsPage from "./PromptsPage.vue";
import SecretsPage from "./SecretsPage.vue";
import SandboxPage from "./SandboxPage.vue";
import SubagentsPage from "./SubagentsPage.vue";
import RoutinesAdminPage from "./RoutinesAdminPage.vue";
import MaintenancePage from "./MaintenancePage.vue";
import DataPage from "./DataPage.vue";
import ConsoleModals from "./ConsoleModals.vue";
import LoadError from "./LoadError.vue";
import { t } from "../../platform/i18n";

const adm = useAdminDomain();

/** Admin-only views, loaded on first open: they stay out of the chat pages chunk. */
const SecurityLogTab = defineAsyncComponent({
  loader: () => import("./SecurityLogTab.vue"),
  errorComponent: LoadError,
  delay: 200,
});
const LoggingPage = defineAsyncComponent({
  loader: () => import("./LoggingPage.vue"),
  errorComponent: LoadError,
  delay: 200,
});

const EnterpriseSignInPage = defineAsyncComponent({
  loader: () => import("./EnterpriseSignInPage.vue"),
  errorComponent: LoadError,
  delay: 200,
});

const hour = dateFormatter({ timeStyle: "short" });
</script>

<template>
  <ConsoleSidebar />

  <div class="adm-main flex-1 flex flex-col min-w-0">
    <ConsoleHeader />

    <div
      v-if="adm.adminIsAdmin && adm.restartPending.length && adm.adminTab !== 'overview'"
      class="adm-restartbar"
      role="status"
    >
      <div class="adm-col adm-restartbar__in" :class="{ 'adm-col--wide': adm.adminPage.wide }">
        <i class="ph ph-arrow-clockwise" aria-hidden="true"></i>
        <span
          ><b>{{ t("admin:shell.restart.needed") }}</b> ·
          {{ t("admin:shell.restart.pending", { count: adm.restartPending.length }) }}</span
        >
        <span class="flex-1"></span>
        <button type="button" class="adm-link" @click="adm.goAdminPage('overview')">
          {{ t("admin:shell.restart.details") }}
        </button>
        <button type="button" class="adm-btn adm-btn--warn adm-btn--sm" @click="adm.restartServer()">
          {{ t("admin:shell.restart.restart") }}
        </button>
      </div>
    </div>

    <main
      id="adm-main"
      :ref="
        (el) => {
          adm.adminScroller = el as typeof adm.adminScroller;
        }
      "
      class="adm-scroller custom-scrollbar"
      tabindex="-1"
    >
      <div class="adm-col adm-page" :class="{ 'adm-col--wide': adm.adminPage.wide }">
        <div
          v-if="adm.pageLoading.failures.length"
          class="adm-load-error"
          role="alert"
          data-chargement-impossible
        >
          <i class="ph ph-warning-circle" aria-hidden="true"></i>
          <span class="flex-1 min-w-0">
            <b>{{ t("admin:shell.load_error.title") }}</b>
            <span class="adm-load-error__detail">
              · {{ adm.pageLoading.failures[0]?.message }}
              {{
                adm.pageLoading.fraicheur
                  ? t("admin:shell.load_error.data_from", { time: hour(adm.pageLoading.fraicheur) })
                  : t("admin:shell.load_error.no_data")
              }}
            </span>
          </span>
          <button type="button" class="adm-btn adm-tool adm-btn--sm" @click="adm.retryLoading">
            {{ t("common:actions.retry") }}
          </button>
        </div>
        <OverviewPage />

        <MetricsPage />
        <TabsPage v-slot="{ tabId }" page="activity" :label="t('admin:nav.pages.activity.label')">
          <RunsTab v-if="tabId === 'runs'" />
          <ToolCallsTab v-else-if="tabId === 'tool-calls'" />
        </TabsPage>
        <TabsPage v-slot="{ tabId }" page="logs" :label="t('admin:nav.pages.logs.label')">
          <TechnicalLogTab v-if="tabId === 'technical'" />
          <SecurityLogTab v-else-if="tabId === 'security'" />
        </TabsPage>

        <GeneralPage />
        <AppearancePage />
        <ConnectionsPage />
        <ModelsPage />
        <SecurityPage />
        <AccountsPage />
        <PromptsPage />
        <SecretsPage />
        <SandboxPage />
        <SubagentsPage />
        <RoutinesAdminPage />
        <MaintenancePage />
        <DataPage />
        <EnterpriseSignInPage v-if="adm.adminTab === 'oidc'" />
        <LoggingPage v-if="adm.adminTab === 'audit-logging'" />
      </div>
    </main>

    <transition name="adm-bar">
      <div
        v-if="adm.adminDirtyCount"
        class="adm-savebar"
        role="region"
        :aria-label="t('admin:shell.savebar.label')"
      >
        <div class="adm-col adm-savebar__in" :class="{ 'adm-col--wide': adm.adminPage.wide }">
          <span class="adm-savebar__count" aria-live="polite">
            <span class="adm-savebar__dot" aria-hidden="true"></span
            >{{ t("admin:shell.savebar.changes", { count: adm.adminDirtyCount }) }}
          </span>
          <button
            type="button"
            class="adm-btn adm-btn--quiet adm-btn--sm"
            aria-controls="adm-changes"
            :aria-expanded="adm.adminChangesOpen ? 'true' : 'false'"
            @click="adm.adminChangesOpen = !adm.adminChangesOpen"
          >
            {{ t("admin:shell.savebar.view") }}
          </button>
          <span class="flex-1"></span>
          <kbd class="adm-kbd" :title="t('admin:shell.savebar.keyboard_save')">{{
            t("admin:shell.savebar.shortcut")
          }}</kbd>
          <button
            type="button"
            class="adm-btn adm-btn--quiet"
            :disabled="adm.isSavingAdminPage"
            @click="adm.discardAdminPage()"
          >
            {{ t("common:actions.cancel") }}
          </button>
          <button
            type="button"
            class="adm-btn adm-btn--primary"
            :disabled="adm.isSavingAdminPage"
            @click="adm.saveAdminPage()"
          >
            <i
              class="ph text-base"
              :class="adm.isSavingAdminPage ? 'ph-spinner-gap animate-spin' : 'ph-floppy-disk'"
              aria-hidden="true"
            ></i>
            {{ adm.isSavingAdminPage ? t("admin:shell.savebar.saving") : t("common:actions.save") }}
          </button>
          <TransitionMenu up>
            <div
              v-if="adm.adminChangesOpen"
              id="adm-changes"
              class="adm-changes menu-ancre-gauche"
              role="dialog"
              :aria-label="t('admin:shell.savebar.details')"
            >
              <ul>
                <li v-for="c in adm.adminPageChanges" :key="c.store + ':' + c.path" class="adm-changes__row">
                  <span class="adm-changes__lbl"
                    >{{ adm.adminChangeLabel(c)
                    }}<i
                      v-if="adm.adminChangeNeedsRestart(c)"
                      class="ph ph-arrow-clockwise adm-changes__restart"
                      :title="t('admin:shell.savebar.restart_needed')"
                      :aria-label="t('admin:shell.savebar.restart_needed')"
                    ></i
                  ></span>
                  <span v-if="adm.adminChangeSecret(c)" class="adm-changes__vals">{{
                    t("admin:shell.savebar.key_changed")
                  }}</span>
                  <span v-else-if="c.store !== 'prompt'" class="adm-changes__vals">
                    <s>{{ adm.adminChangeValue(c.before) }}</s> → <b>{{ adm.adminChangeValue(c.after) }}</b>
                  </span>
                  <span v-else class="adm-changes__vals">{{ t("admin:shell.savebar.text_changed") }}</span>
                  <button
                    v-if="adm.adminChangeRevertible(c)"
                    type="button"
                    class="adm-btn adm-btn--icon"
                    :title="t('admin:shell.savebar.revert', { name: adm.adminChangeLabel(c) })"
                    :aria-label="t('admin:shell.savebar.revert', { name: adm.adminChangeLabel(c) })"
                    @click="adm.revertAdminChange(c)"
                  >
                    <i class="ph ph-arrow-counter-clockwise" aria-hidden="true"></i>
                  </button>
                </li>
              </ul>
            </div>
          </TransitionMenu>
        </div>
      </div>
    </transition>
  </div>

  <div
    v-if="adm.showSidebar"
    class="fixed inset-0 bg-black/40 z-40 lg:hidden"
    @click="adm.showSidebar = false"
  ></div>

  <ConsoleModals />

  <Transition name="modal">
    <div v-if="adm.paletteOpen" class="adm-palette-backdrop" @click.self="adm.closePalette()">
      <div
        class="adm-palette"
        role="dialog"
        aria-modal="true"
        :aria-label="t('admin:palette.label')"
        @keydown="adm.onPaletteKey"
      >
        <div class="adm-palette__search">
          <i class="ph ph-magnifying-glass" aria-hidden="true"></i>
          <input
            :ref="
              (el) => {
                adm.paletteInput = el as typeof adm.paletteInput;
              }
            "
            v-model="adm.paletteQuery"
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="adm-palette-list"
            aria-autocomplete="list"
            :aria-activedescendant="adm.paletteResults.length ? 'adm-pal-' + adm.paletteIndex : undefined"
            :placeholder="t('admin:palette.placeholder')"
            autocomplete="off"
            spellcheck="false"
            :aria-label="t('admin:palette.search_label')"
          />
          <kbd class="adm-kbd">{{ t("admin:palette.escape") }}</kbd>
        </div>
        <ul
          id="adm-palette-list"
          class="adm-palette__list"
          role="listbox"
          :aria-label="t('admin:palette.results')"
        >
          <li
            v-for="(r, i) in adm.paletteResults"
            :id="'adm-pal-' + i"
            :key="r.key"
            role="option"
            :aria-selected="i === adm.paletteIndex ? 'true' : 'false'"
            class="adm-palette__item"
            :class="{ 'is-active': i === adm.paletteIndex }"
            @mousemove="adm.paletteIndex = i"
            @click="adm.runPaletteItem(r)"
          >
            <i class="ph adm-palette__icon" :class="r.icon" aria-hidden="true"></i>
            <span class="adm-palette__label"
              ><template v-for="(g, k) in r.segs" :key="k"
                ><mark v-if="g.hit">{{ g.t }}</mark
                ><template v-else>{{ g.t }}</template></template
              ></span
            >
            <span v-if="r.meta" class="adm-palette__meta">{{ r.meta }}</span>
            <span class="adm-palette__kind">{{ r.kindLabel }}</span>
          </li>
          <li v-if="!adm.paletteResults.length" class="adm-palette__empty" role="presentation">
            {{ t("admin:palette.empty") }}
          </li>
        </ul>
      </div>
    </div>
  </Transition>
</template>
