<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ConsoleSidebar.vue — dark navigation sidebar of the console. -->
<script setup lang="ts">
import { ref } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { consoleChapter } from "../../features/admin/help";
import { useSlidePanel } from "../../features/common/slide-panel";
import TransitionMenu from "../common/TransitionMenu.vue";
import ExpandedConsoleNav from "./ExpandedConsoleNav.vue";
import { t } from "../../platform/i18n";
import { skinDescription, skinLabel } from "../../utils/look-names";

const adm = useAdminDomain();
/** Help opened on the chapter of the page on screen. */
const openHelp = (): unknown => adm.openHelp(consoleChapter(adm.adminPage.id, adm.adminCurrentTab));
const mini = ref<HTMLElement | null>(null);
// Expanded view: kept until its exit ends, the width follows the gesture; focus moves from one view to the other.
const {
  expanded: isExpanded,
  wide: large,
  hooks: crochets,
} = useSlidePanel(
  () => adm.showSidebar,
  () => mini.value,
);
</script>

<template>
  <aside
    class="adm-rail h-full flex flex-col shrink-0 border-r z-50 overflow-hidden elpis-slide-panel"
    :class="large ? 'adm-rail--open' : 'adm-rail--mini'"
    :aria-label="t('admin:shell.sidebar.label')"
  >
    <div v-show="!isExpanded" ref="mini" class="adm-rail__mini">
      <button
        type="button"
        class="adm-rail__icon"
        :title="t('admin:shell.sidebar.expand')"
        :aria-label="t('admin:shell.sidebar.expand')"
        @click="adm.showSidebar = true"
      >
        <i class="ph ph-caret-double-right" aria-hidden="true"></i>
      </button>
      <button
        type="button"
        class="adm-rail__icon"
        :title="t('admin:shell.sidebar.search_title')"
        :aria-label="t('admin:shell.sidebar.search')"
        aria-keyshortcuts="Control+K"
        @click="adm.openPalette"
      >
        <i class="ph ph-magnifying-glass" aria-hidden="true"></i>
      </button>
      <nav class="adm-rail__mini-nav" :aria-label="t('admin:shell.sidebar.mini_nav')">
        <button
          v-for="e in adm.adminNav"
          :key="'m-' + e.id"
          type="button"
          class="adm-rail__icon"
          :class="{ 'is-active': adm.adminPage.entry === e.id }"
          :title="t(e.labelKey)"
          :aria-label="t(e.labelKey)"
          :aria-current="adm.adminPage.entry === e.id ? 'page' : undefined"
          @click="adm.goAdminEntry(e)"
        >
          <i class="ph" :class="e.icon" aria-hidden="true"></i>
          <span
            v-if="e.id === 'overview' && adm.overviewAttention"
            class="adm-rail__dot"
            aria-hidden="true"
          ></span>
        </button>
      </nav>
      <div class="adm-rail__mini-foot">
        <button
          type="button"
          class="adm-rail__icon"
          :title="t('admin:shell.help')"
          :aria-label="t('admin:shell.help')"
          @click="openHelp"
        >
          <i class="ph ph-question" aria-hidden="true"></i>
        </button>
        <button
          type="button"
          class="adm-rail__icon"
          :title="adm.appDark ? t('admin:shell.sidebar.to_light') : t('admin:shell.sidebar.to_dark')"
          :aria-label="adm.appDark ? t('admin:shell.sidebar.to_light') : t('admin:shell.sidebar.to_dark')"
          @click="adm.toggleThemeMode"
        >
          <i class="ph" :class="adm.appDark ? 'ph-sun' : 'ph-moon'" aria-hidden="true"></i>
        </button>
        <a
          :href="adm.mainAppUrl || '/'"
          class="adm-rail__icon"
          :title="t('admin:shell.back_to_chat')"
          :aria-label="t('admin:shell.back_to_chat')"
          @click.prevent="adm.goToMainApp"
        >
          <i class="ph ph-arrow-u-up-left" aria-hidden="true"></i>
        </a>
      </div>
    </div>

    <Transition name="volet" v-bind="crochets">
      <div v-show="adm.showSidebar" class="adm-rail__full">
        <div class="adm-rail__brand">
          <div class="adm-rail__logo" aria-hidden="true"><i class="ph ph-shield-check"></i></div>
          <div class="min-w-0 flex-1">
            <div class="adm-rail__name truncate">
              {{ (adm.settings && adm.settings.assistant_name) || "Elpis" }}
            </div>
            <div class="adm-rail__sub">{{ t("admin:shell.sidebar.subtitle") }}</div>
          </div>
          <button
            type="button"
            class="adm-rail__icon"
            :title="t('admin:shell.sidebar.collapse')"
            :aria-label="t('admin:shell.sidebar.collapse')"
            @click="adm.showSidebar = false"
          >
            <i class="ph ph-caret-double-left" aria-hidden="true"></i>
          </button>
        </div>

        <ExpandedConsoleNav />

        <div class="adm-rail__foot" data-adm-me>
          <button type="button" class="adm-rail__link w-full text-left" data-adm-help @click="openHelp">
            <i class="ph ph-question" aria-hidden="true"></i> {{ t("admin:shell.help") }}
          </button>
          <a :href="adm.mainAppUrl || '/'" class="adm-rail__link" @click.prevent="adm.goToMainApp">
            <i class="ph ph-arrow-u-up-left" aria-hidden="true"></i> {{ t("admin:shell.back_to_chat") }}
          </a>
          <div class="adm-me">
            <img
              v-if="adm.user && adm.user.avatar"
              :src="'/avatars/' + adm.user.avatar"
              class="adm-me__avatar object-cover"
              alt=""
            />
            <div v-else class="adm-me__avatar" aria-hidden="true">
              {{ ((adm.user && adm.user.username) || "??").substring(0, 2).toUpperCase() }}
            </div>
            <div class="min-w-0 flex-1">
              <div class="adm-me__name truncate">{{ adm.user && adm.user.username }}</div>
              <div class="adm-me__role">
                {{
                  adm.user && adm.user.role === "admin"
                    ? t("admin:common.role.admin")
                    : adm.user && adm.user.role === "moderator"
                      ? t("admin:common.role.moderator")
                      : t("admin:common.role.user")
                }}
              </div>
            </div>
            <button
              type="button"
              class="adm-rail__icon"
              :title="adm.appDark ? t('admin:shell.sidebar.to_light') : t('admin:shell.sidebar.to_dark')"
              :aria-label="adm.appDark ? t('admin:shell.sidebar.to_light') : t('admin:shell.sidebar.to_dark')"
              @click="adm.toggleThemeMode"
            >
              <i class="ph" :class="adm.appDark ? 'ph-sun' : 'ph-moon'" aria-hidden="true"></i>
            </button>
            <button
              type="button"
              class="adm-rail__icon"
              :aria-label="t('admin:shell.account_appearance')"
              :title="t('admin:shell.account_appearance')"
              aria-haspopup="dialog"
              :aria-expanded="adm.adminMeOpen ? 'true' : 'false'"
              @click="adm.adminMeOpen = !adm.adminMeOpen"
            >
              <i class="ph ph-dots-three" aria-hidden="true"></i>
            </button>
          </div>

          <TransitionMenu up>
            <div
              v-if="adm.adminMeOpen"
              class="adm-menu"
              role="dialog"
              :aria-label="t('admin:shell.account_appearance')"
            >
              <div class="adm-menu__sec">{{ t("admin:shell.appearance") }}</div>
              <div class="adm-menu__row">
                <div class="adm-seg adm-seg--sm" role="radiogroup" :aria-label="t('admin:shell.mode.label')">
                  <button
                    v-for="m in [
                      { v: 'system', l: t('admin:shell.mode.system') },
                      { v: 'light', l: t('admin:shell.mode.light') },
                      { v: 'dark', l: t('admin:shell.mode.dark') },
                    ]"
                    :key="m.v"
                    type="button"
                    role="radio"
                    :aria-checked="adm.themeMode === m.v ? 'true' : 'false'"
                    class="adm-seg__btn"
                    :class="adm.themeMode === m.v ? 'is-active' : ''"
                    @click="adm.setThemeMode(m.v)"
                  >
                    {{ m.l }}
                  </button>
                </div>
              </div>
              <button
                v-for="sk in adm.APP_SKINS.length > 1 ? adm.APP_SKINS : []"
                :key="'skin-' + sk.id"
                type="button"
                class="adm-menu__item"
                :aria-pressed="((adm.settings && adm.settings.skin) || '') === sk.id ? 'true' : 'false'"
                :title="skinDescription(sk)"
                @click="adm.setAppSkin(sk.id)"
              >
                <span
                  class="adm-swatch"
                  aria-hidden="true"
                  :style="{ '--sw-rail': sk.sw[0], '--sw-bg': sk.sw[1], '--sw-acc': sk.sw[2] }"
                ></span>
                <span class="flex-1">{{ skinLabel(sk) }}</span>
                <i
                  v-if="((adm.settings && adm.settings.skin) || '') === sk.id"
                  class="ph ph-check adm-menu__check"
                  aria-hidden="true"
                ></i>
              </button>
              <template v-if="adm.severalLanguages">
                <div class="adm-menu__sec">{{ t("settings:language.menu") }}</div>
                <button
                  v-for="l in adm.languagesOffered"
                  :key="'lang-' + l.code"
                  type="button"
                  class="adm-menu__item"
                  :lang="l.code"
                  :aria-pressed="adm.chosenLanguage === l.code ? 'true' : 'false'"
                  @click="adm.setLanguage(l.code)"
                >
                  <span class="flex-1">{{ l.name }}</span>
                  <i
                    v-if="adm.chosenLanguage === l.code"
                    class="ph ph-check adm-menu__check"
                    aria-hidden="true"
                  ></i>
                </button>
              </template>
              <div class="adm-menu__sep" role="separator"></div>
              <button
                type="button"
                class="adm-menu__item"
                role="switch"
                :aria-checked="adm.adminAutoOpen ? 'true' : 'false'"
                @click="adm.toggleAdminAutoOpen"
              >
                <i class="ph ph-squares-four" aria-hidden="true"></i>
                <span class="flex-1">{{ t("admin:shell.open_on_sign_in") }}</span>
                <i v-if="adm.adminAutoOpen" class="ph ph-check adm-menu__check" aria-hidden="true"></i>
              </button>
              <button
                type="button"
                class="adm-menu__item"
                @click="
                  adm.adminMeOpen = false;
                  adm.adminConfirmLeave().then((ok) => ok && adm.logout());
                "
              >
                <i class="ph ph-sign-out" aria-hidden="true"></i
                ><span class="flex-1">{{ t("admin:shell.sign_out") }}</span>
              </button>
            </div>
          </TransitionMenu>
        </div>
      </div>
    </Transition>
  </aside>
</template>
