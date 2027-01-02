<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ConsoleShell.vue — console shell: sidebar, header, pages, save bar and Ctrl+K search. -->
<script setup lang="ts">
import { computed, defineAsyncComponent, useTemplateRef } from "vue";
import type { Component } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { RECALLED } from "../../features/admin/folders";
import { dateFormatter } from "../../features/admin/timestamps";
import { followSlidePanels } from "../../features/common/glide";
import TransitionMenu from "../common/TransitionMenu.vue";
import AccountsPage from "./AccountsPage.vue";
import BackupPage from "./BackupPage.vue";
import BetaPage from "./BetaPage.vue";
import ConsoleHeader from "./ConsoleHeader.vue";
import ConsoleModals from "./ConsoleModals.vue";
import ConsoleSidebar from "./ConsoleSidebar.vue";
import ChangedSettingsPage from "./ChangedSettingsPage.vue";
import ContainersPage from "./ContainersPage.vue";
import DatabasePage from "./DatabasePage.vue";
import EnginesPage from "./EnginesPage.vue";
import ExternalAccessPage from "./ExternalAccessPage.vue";
import FoldersPage from "./FoldersPage.vue";
import HistoryPage from "./HistoryPage.vue";
import HomePage from "./HomePage.vue";
import HttpsPage from "./HttpsPage.vue";
import IdentityPage from "./IdentityPage.vue";
import LoadError from "./LoadError.vue";
import MachinesPage from "./MachinesPage.vue";
import McpServersPage from "./McpServersPage.vue";
import MetricsPage from "./MetricsPage.vue";
import PasswordPolicyPage from "./PasswordPolicyPage.vue";
import PromptsPage from "./PromptsPage.vue";
import RetentionPage from "./RetentionPage.vue";
import RightsPage from "./RightsPage.vue";
import RoutinesAdminPage from "./RoutinesAdminPage.vue";
import RunsPage from "./RunsPage.vue";
import SandboxPage from "./SandboxPage.vue";
import SecretsPage from "./SecretsPage.vue";
import ServerPlaces from "./ServerPlaces.vue";
import ServicePage from "./ServicePage.vue";
import SessionsPage from "./SessionsPage.vue";
import SignInScreenPage from "./SignInScreenPage.vue";
import SkinsPage from "./SkinsPage.vue";
import SubagentsPage from "./SubagentsPage.vue";
import TechnicalLogPage from "./TechnicalLogPage.vue";
import ToolCallsPage from "./ToolCallsPage.vue";
import ToolHostsPage from "./ToolHostsPage.vue";
import VersionPage from "./VersionPage.vue";
import { t } from "../../platform/i18n";
import { useLayer } from "../../utils/layers";

const adm = useAdminDomain();
useLayer(
  () => adm.adminChangesOpen,
  () => (adm.adminChangesOpen = false),
);

/** Heavy pages, loaded when they are first opened. */
const later = (loader: () => Promise<Component>): Component =>
  defineAsyncComponent({ loader, errorComponent: LoadError, delay: 200 });
const SecurityLogPage = later(() => import("./SecurityLogPage.vue"));
const LoggingPage = later(() => import("./LoggingPage.vue"));
const SsoPage = later(() => import("./SsoPage.vue"));
const NetworkPage = later(() => import("./NetworkPage.vue"));

/** Pages with something of their own; every other one is made of its settings alone. */
const PAGES: Readonly<Record<string, Component>> = {
  overview: HomePage,
  metrics: MetricsPage,
  runs: RunsPage,
  "tool-calls": ToolCallsPage,
  "technical-log": TechnicalLogPage,
  "security-log": SecurityLogPage,
  inference: EnginesPage,
  mcp: McpServersPage,
  "sandbox-agents": SubagentsPage,
  routines: RoutinesAdminPage,
  prompts: PromptsPage,
  vision: MachinesPage,
  "sandbox-limits": SandboxPage,
  "sandbox-network": NetworkPage,
  "sandbox-jobs": SandboxPage,
  "sandbox-containers": ContainersPage,
  "sandbox-toolhosts": ToolHostsPage,
  accounts: AccountsPage,
  rights: RightsPage,
  "password-policy": PasswordPolicyPage,
  sessions: SessionsPage,
  oidc: SsoPage,
  "external-access": ExternalAccessPage,
  identity: IdentityPage,
  welcome: IdentityPage,
  "login-page": SignInScreenPage,
  skins: SkinsPage,
  beta: BetaPage,
  backup: BackupPage,
  database: DatabasePage,
  retention: RetentionPage,
  "audit-logging": LoggingPage,
  folders: FoldersPage,
  https: HttpsPage,
  secrets: SecretsPage,
  version: VersionPage,
  "changed-settings": ChangedSettingsPage,
  history: HistoryPage,
};

/** Lines of the save bar, written once each. */
const changes = computed(() =>
  adm.adminPageChanges.map((change) => ({
    change,
    label: adm.adminChangeLabel(change),
    text: adm.adminChangeText(change),
  })),
);

/** The first steps save by themselves. */
const saves = computed(() => adm.adminTab === "overview" && adm.setupSteps !== null);

const hour = dateFormatter({ timeStyle: "short" });

const restartColumn = useTemplateRef<HTMLElement>("restartColumn");
const pageColumn = useTemplateRef<HTMLElement>("pageColumn");
const saveColumn = useTemplateRef<HTMLElement>("saveColumn");
// The columns glide with the panel: by their left edge while they fill the page, by their centre once at their full width.
for (const column of [restartColumn, pageColumn, saveColumn])
  followSlidePanels({
    block: () => column.value,
    anchor: () => {
      const { offsetWidth = 0, parentElement } = column.value ?? {};
      return offsetWidth < (parentElement?.clientWidth ?? 0) ? "center" : "left";
    },
  });
</script>

<template>
  <ConsoleSidebar />

  <div class="adm-main flex-1 flex flex-col min-w-0">
    <div
      v-if="adm.adminIsAdmin && adm.restartPending.length && adm.adminTab !== 'overview'"
      class="adm-restartbar"
      role="status"
    >
      <div ref="restartColumn" class="adm-col adm-restartbar__in">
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
      <div ref="pageColumn" class="adm-col adm-page">
        <ConsoleHeader />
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
        <template v-if="adm.pageReady">
          <component :is="PAGES[adm.adminTab] ?? ServicePage" :key="adm.adminTab" />
          <ServerPlaces
            v-if="adm.adminIsAdmin && RECALLED.has(adm.adminTab)"
            :key="`places-${adm.adminTab}`"
          />
        </template>
        <div v-else-if="!adm.pageLoading.failures.length" class="adm-card" aria-busy="true">
          <span class="sr-only" role="status">{{ t("common:states.loading") }}</span>
          <div class="adm-card__head"><div class="adm-skeleton w-40"></div></div>
          <div class="adm-rows">
            <div v-for="n in 4" :key="n" class="adm-row">
              <div class="adm-skeleton w-32"></div>
              <div class="adm-skeleton w-full"></div>
            </div>
          </div>
        </div>
      </div>
    </main>

    <transition name="adm-bar">
      <div
        v-if="adm.adminDirtyCount && !saves"
        class="adm-savebar"
        role="region"
        :aria-label="t('admin:shell.savebar.label')"
      >
        <div ref="saveColumn" class="adm-col adm-savebar__in">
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
                <li v-for="c in changes" :key="c.change.key" class="adm-changes__row">
                  <span class="adm-changes__lbl"
                    >{{ c.label
                    }}<i
                      v-if="adm.adminChangeNeedsRestart(c.change)"
                      class="ph ph-arrow-clockwise adm-changes__restart"
                      :title="t('admin:shell.savebar.restart_needed')"
                      :aria-label="t('admin:shell.savebar.restart_needed')"
                    ></i
                  ></span>
                  <span class="adm-changes__vals">
                    <template v-if="'note' in c.text">{{ c.text.note }}</template>
                    <template v-else
                      ><s>{{ c.text.before }}</s> → <b>{{ c.text.after }}</b></template
                    >
                  </span>
                  <button
                    v-if="adm.adminChangeRevertible(c.change)"
                    type="button"
                    class="adm-btn adm-btn--icon"
                    :title="t('admin:shell.savebar.revert', { name: c.label })"
                    :aria-label="t('admin:shell.savebar.revert', { name: c.label })"
                    @click="adm.revertAdminChange(c.change)"
                  >
                    <i class="ph ph-arrow-counter-clockwise" aria-hidden="true"></i>
                  </button>
                </li>
                <li v-for="draft in adm.adminDrafts" :key="draft.id" class="adm-changes__row">
                  <span class="adm-changes__lbl">{{ draft.label }}</span>
                  <span class="adm-changes__vals">{{ t("admin:shell.savebar.changed") }}</span>
                  <button
                    type="button"
                    class="adm-btn adm-btn--icon"
                    :title="t('admin:shell.savebar.revert', { name: draft.label })"
                    :aria-label="t('admin:shell.savebar.revert', { name: draft.label })"
                    @click="draft.discard()"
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
