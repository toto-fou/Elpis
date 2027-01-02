<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ConsoleSidebar.vue — panel of the console, built like the chat's: search, families, the pages of the chosen one unfolded under it, account; folded, its first column stays; a drawer over the page in a narrow window. -->
<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import type { PageSignal } from "../../features/admin/page-state";
import type { FamilyAdmin, PageAdmin } from "../../features/admin/registry";
import { slideRail } from "../../features/common/glide";
import { t } from "../../platform/i18n";
import { isNarrow } from "../../utils/dom";
import { focusKeeper } from "../../utils/focus";
import { skinDescription, skinLabel } from "../../utils/look-names";
import RailMenu from "../common/RailMenu.vue";

const adm = useAdminDomain();
const rail = useTemplateRef<HTMLElement>("rail");
const opener = focusKeeper();

// Folded or open: the page glides aside; a drawer covers it, and gives the focus back.
watch(
  () => adm.showSidebar,
  (open) => {
    if (!isNarrow()) void slideRail(rail.value!, open);
    else if (open) opener.remember();
    else if (rail.value?.contains(globalThis.document.activeElement)) opener.restore();
  },
  { flush: "sync" },
);

/** The family of the page on screen shows its pages, until a press on it folds them. */
const folded = ref(false);
watch(
  () => adm.adminTab,
  () => (folded.value = false),
);
const isHere = (f: FamilyAdmin): boolean => f.id === adm.adminPage.family;
const isOpen = (f: FamilyAdmin): boolean => f.pages.length > 1 && isHere(f) && !folded.value;

async function open(page: PageAdmin | undefined): Promise<void> {
  if (page && (await adm.goAdminPage(page.id)) && isNarrow()) adm.showSidebar = false;
}
function press(f: FamilyAdmin): void {
  if (f.pages.length > 1 && isHere(f)) folded.value = !folded.value;
  else void open(f.pages[0]);
}

const SIGNAL_ICONS = { down: "ph-x-circle", warn: "ph-warning" } as const;
const signalOf = (p: PageAdmin): PageSignal | undefined => adm.pageSignals.get(p.id);
const troubleOf = (p: PageAdmin): "down" | "warn" | null => {
  const state = signalOf(p)?.state;
  return state === "down" || state === "warn" ? state : null;
};
const pagesInTrouble = (f: FamilyAdmin): number =>
  isOpen(f) ? 0 : f.pages.filter((p) => p.id !== "overview" && troubleOf(p)).length;
function pageTitle(p: PageAdmin): string {
  const signal = signalOf(p);
  return [p.label, signal?.state === "off" ? t("admin:nav.off") : signal?.detail].filter(Boolean).join(" · ");
}

const role = computed(() =>
  adm.user?.role === "admin"
    ? t("admin:common.role.admin")
    : adm.user?.role === "moderator"
      ? t("admin:common.role.moderator")
      : t("admin:common.role.user"),
);
const MODES = [
  { id: "system", label: "admin:shell.mode.system", icon: "ph-monitor" },
  { id: "light", label: "admin:shell.mode.light", icon: "ph-sun" },
  { id: "dark", label: "admin:shell.mode.dark", icon: "ph-moon" },
] as const;
const currentSkin = computed(() => adm.settings.skin || "");
async function signOut(): Promise<void> {
  if (await adm.adminConfirmLeave()) adm.logout();
}
</script>

<template>
  <div
    v-show="adm.showSidebar"
    aria-hidden="true"
    class="elpis-voile-volet lg:hidden fixed inset-0 z-[45] bg-slate-900/50"
    @click="adm.showSidebar = false"
  ></div>
  <aside
    ref="rail"
    data-slide-rail
    class="elpis-slide-panel elpis-rail"
    :data-folded="adm.showSidebar ? null : ''"
    :aria-label="t('admin:shell.sidebar.label')"
  >
    <div class="elpis-rail-body">
      <header class="elpis-rail-head">
        <img :src="adm.appLogo" alt="" />
        <b :data-brand="adm.brandName">{{ adm.brandName }}</b>
        <button
          type="button"
          class="elpis-rail-tool elpis-rail-fold"
          :title="adm.showSidebar ? t('admin:shell.sidebar.collapse') : t('admin:shell.sidebar.expand')"
          :aria-expanded="adm.showSidebar"
          @click="adm.showSidebar = !adm.showSidebar"
        >
          <i
            class="ph"
            :class="adm.showSidebar ? 'ph-caret-double-left' : 'ph-caret-double-right'"
            aria-hidden="true"
          ></i>
        </button>
      </header>
      <button
        type="button"
        class="elpis-rail-row adm-rail-search"
        :title="t('admin:shell.sidebar.search_title')"
        aria-keyshortcuts="Control+K"
        data-console-search
        @click="adm.openPalette"
      >
        <i class="ph ph-magnifying-glass" aria-hidden="true"></i>
        <span>{{ t("admin:shell.sidebar.search") }}</span>
        <kbd aria-hidden="true">{{ t("admin:shell.shortcut.palette") }}</kbd>
      </button>

      <div class="elpis-rail-scroll">
        <div class="elpis-rail-top">
          <nav :aria-label="t('admin:nav.label')">
            <div v-for="f in adm.adminNav" :key="f.id" class="adm-family" :class="{ 'is-open': isOpen(f) }">
              <button
                type="button"
                class="elpis-rail-row"
                :class="{ 'adm-family__here': f.pages.length > 1 && isHere(f) }"
                :title="t(f.labelKey)"
                :aria-current="f.pages.length === 1 && isHere(f) ? 'page' : undefined"
                :aria-controls="f.pages.length > 1 ? 'adm-family-' + f.id : undefined"
                :aria-expanded="f.pages.length > 1 ? isOpen(f) : undefined"
                :data-family="f.id"
                @click="press(f)"
              >
                <i class="ph" :class="f.icon" aria-hidden="true"></i>
                <span>{{ t(f.labelKey) }}</span>
                <em
                  v-if="pagesInTrouble(f)"
                  class="adm-family__count"
                  :title="t('admin:nav.attention', { count: pagesInTrouble(f) })"
                  ><span aria-hidden="true">{{ pagesInTrouble(f) }}</span
                  ><span class="sr-only">{{
                    t("admin:nav.attention", { count: pagesInTrouble(f) })
                  }}</span></em
                >
                <i
                  v-if="f.pages.length > 1"
                  class="ph ph-caret-right adm-family__caret"
                  aria-hidden="true"
                ></i>
              </button>
              <!-- Folded: out of the tab order (visibility), its height follows the grid row. -->
              <div v-if="f.pages.length > 1" :id="'adm-family-' + f.id" class="adm-family__fold">
                <div class="adm-family__pages">
                  <button
                    v-for="p in f.pages"
                    :key="p.id"
                    type="button"
                    class="elpis-rail-row"
                    :title="pageTitle(p)"
                    :aria-current="adm.adminTab === p.id ? 'page' : undefined"
                    :data-page="p.id"
                    @click="open(p)"
                  >
                    <i class="ph" :class="p.icon" aria-hidden="true"></i>
                    <span>{{ p.label }}</span>
                    <i
                      v-if="troubleOf(p)"
                      class="ph adm-family__signal"
                      :class="[SIGNAL_ICONS[troubleOf(p)!], { 'is-down': troubleOf(p) === 'down' }]"
                      aria-hidden="true"
                    ></i>
                    <small v-else-if="signalOf(p)?.state === 'off'">{{ t("admin:nav.off") }}</small>
                  </button>
                </div>
              </div>
            </div>
          </nav>
        </div>
      </div>

      <footer class="elpis-rail-foot">
        <RailMenu
          up
          class="elpis-rail-account"
          :label="t('admin:shell.account_appearance')"
          :title="adm.user?.username"
          :aria-label="t('admin:shell.account_button', { name: adm.user?.username ?? '' })"
          data-menu-compte
        >
          <template #button>
            <img v-if="adm.user?.avatar" :src="'/avatars/' + adm.user.avatar" alt="" />
            <span v-else class="elpis-rail-disc">{{
              (adm.user?.username ?? "").slice(0, 2).toUpperCase()
            }}</span>
            <b>{{ adm.user?.username }}</b>
            <i class="ph ph-caret-up-down" aria-hidden="true"></i>
          </template>
          <header data-compte-identite>
            <b>{{ adm.user?.username }}</b>
            <small>{{ role }}</small>
          </header>
          <hr />
          <div class="adm-looks" role="group" :aria-label="t('admin:shell.mode.label')">
            <span>{{ t("admin:shell.mode.label") }}</span>
            <button
              v-for="m in MODES"
              :key="m.id"
              type="button"
              role="menuitemradio"
              class="elpis-rail-tool"
              :title="t(m.label)"
              :aria-checked="adm.themeMode === m.id"
              @click="adm.setThemeMode(m.id)"
            >
              <i class="ph" :class="m.icon" aria-hidden="true"></i>
            </button>
          </div>
          <div
            v-if="adm.APP_SKINS.length > 1"
            class="adm-looks adm-looks--skins"
            role="group"
            :aria-label="t('admin:shell.skin')"
          >
            <button
              v-for="sk in adm.APP_SKINS"
              :key="'skin-' + sk.id"
              type="button"
              role="menuitemradio"
              class="elpis-rail-tool"
              :title="[skinLabel(sk), skinDescription(sk)].filter(Boolean).join(' · ')"
              :aria-label="skinLabel(sk)"
              :aria-checked="currentSkin === sk.id"
              @click="adm.setAppSkin(sk.id)"
            >
              <span
                class="adm-swatch"
                aria-hidden="true"
                :style="{ '--sw-rail': sk.sw[0], '--sw-bg': sk.sw[1], '--sw-acc': sk.sw[2] }"
              ></span>
            </button>
          </div>
          <template v-if="adm.severalLanguages">
            <hr />
            <button
              v-for="l in adm.languagesOffered"
              :key="'lang-' + l.code"
              type="button"
              role="menuitemradio"
              class="elpis-rail-row"
              :lang="l.code"
              :aria-checked="adm.chosenLanguage === l.code"
              @click="adm.setLanguage(l.code)"
            >
              <i class="ph" :class="{ 'ph-check': adm.chosenLanguage === l.code }" aria-hidden="true"></i>
              <span>{{ l.name }}</span>
            </button>
          </template>
          <hr />
          <button
            type="button"
            role="menuitemcheckbox"
            class="elpis-rail-row"
            :title="t('admin:shell.open_on_sign_in_title')"
            :aria-checked="!!adm.adminAutoOpen"
            @click="adm.toggleAdminAutoOpen"
          >
            <i class="ph" :class="{ 'ph-check': adm.adminAutoOpen }" aria-hidden="true"></i>
            <span>{{ t("admin:shell.open_on_sign_in") }}</span>
          </button>
          <button type="button" role="menuitem" class="elpis-rail-row" data-compte-sortie @click="signOut">
            <i class="ph ph-sign-out" aria-hidden="true"></i>
            <span>{{ t("admin:shell.sign_out") }}</span>
          </button>
        </RailMenu>
        <div class="elpis-rail-tools">
          <button
            type="button"
            class="elpis-rail-tool"
            :title="t('admin:shell.page_help')"
            data-adm-help
            @click="adm.openHelp(adm.adminPage.chapter)"
          >
            <i class="ph ph-question" aria-hidden="true"></i>
          </button>
          <a
            :href="adm.mainAppUrl || '/'"
            class="elpis-rail-tool elpis-rail-admin"
            :title="t('admin:shell.back_to_chat')"
            data-adm-chat
            @click.prevent="adm.goToMainApp"
          >
            <i class="ph ph-chat-circle" aria-hidden="true"></i>
          </a>
        </div>
      </footer>
    </div>
  </aside>
</template>
