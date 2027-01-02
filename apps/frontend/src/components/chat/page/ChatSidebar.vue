<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/ChatSidebar.vue — sidebar: brand, new chat, pages, conversations (search, selection), account; folded, its first column stays; a drawer over the page in a narrow window. -->
<script setup lang="ts">
import { computed, useTemplateRef, watch } from "vue";

import { roleLabel } from "../../../features/chat/page/account";
import { BAR_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { slideRail } from "../../../features/common/glide";
import { ELPIS_LOGO } from "../../../features/common/logo";
import { useProjects } from "../../../features/projects/projects";
import { t } from "../../../platform/i18n";
import { chatTitle } from "../../../utils/chat-title";
import { isNarrow } from "../../../utils/dom";
import { focusKeeper } from "../../../utils/focus";
import BetaBadge from "../../common/BetaBadge.vue";
import RailMenu from "../../common/RailMenu.vue";
import HistoryRow from "./HistoryRow.vue";
import NotificationsBell from "./NotificationsBell.vue";

const b = useDomain(BAR_DOMAIN_KEY);
const p = useProjects();
const rail = useTemplateRef<HTMLElement>("rail");
const opener = focusKeeper();

// Away (editor in full screen), folded, open: the page glides aside; a drawer covers it, and gives the focus back.
watch(
  () => (b.editorFullscreen ? 0 : b.showSidebar ? 2 : 1),
  (now, before) => {
    if (!isNarrow()) void slideRail(rail.value!, now > before);
    else if (now === 2) opener.remember();
    else if (rail.value?.contains(globalThis.document.activeElement)) opener.restore();
  },
  { flush: "sync" },
);

const more = computed(() =>
  (
    [
      {
        view: "studio",
        label: "chat:page.more_pages.studio",
        title: "chat:page.more_pages.studio_title",
        icon: "ph-images-square",
        shown: b.imageAvailable,
        open: () => b.openStudio(),
      },
      {
        view: "agents",
        label: "chat:page.more_pages.agents",
        title: "chat:page.more_pages.agents_title",
        icon: "ph-robot",
        shown: b.features.agents,
        open: () => b.openAgentsPage(),
      },
    ] as const
  ).filter((m) => m.shown),
);
const morePage = computed(() => more.value.find((m) => m.view === b.currentView));
const currentPage = (view: string): "page" | undefined => (b.currentView === view ? "page" : undefined);
</script>

<template>
  <div
    v-show="b.showSidebar && !b.editorFullscreen"
    aria-hidden="true"
    class="elpis-voile-volet lg:hidden fixed inset-0 z-[45] bg-slate-900/50"
    @click="b.showSidebar = false"
  ></div>
  <aside
    ref="rail"
    data-slide-rail
    class="elpis-slide-panel elpis-rail"
    :data-folded="b.showSidebar ? null : ''"
    :inert="b.editorFullscreen"
  >
    <div class="elpis-rail-body">
      <header class="elpis-rail-head elpis-kiki-hote">
        <!-- Skin with the "kiki" mascot: it stands for the emblem, and runs on hover (kiki/skin.css). -->
        <span
          v-if="b.currentSkin.mascot === 'kiki' && b.appLogo === ELPIS_LOGO"
          class="elpis-kiki-logo"
          aria-hidden="true"
        >
          <span class="socle-mascotte elpis-kiki-repos" data-perso="kiki" data-etat="repos"></span>
          <span class="socle-mascotte elpis-kiki-marche" data-perso="kiki" data-etat="running"></span>
        </span>
        <img v-else :src="b.appLogo" alt="" />
        <b :data-brand="b.brandName">{{ b.brandName }}</b>
        <button
          type="button"
          class="elpis-rail-tool elpis-rail-fold"
          :title="b.showSidebar ? t('chat:page.sidebar.collapse_panel') : t('chat:page.sidebar.open_panel')"
          :aria-expanded="b.showSidebar"
          @click="b.showSidebar = !b.showSidebar"
        >
          <i
            class="ph"
            :class="b.showSidebar ? 'ph-caret-double-left' : 'ph-caret-double-right'"
            aria-hidden="true"
          ></i>
        </button>
      </header>
      <button
        type="button"
        class="elpis-rail-row elpis-rail-new"
        :title="t('chat:page.sidebar.new_chat_title')"
        @click="b.startNewChat"
      >
        <i class="ph ph-plus" aria-hidden="true"></i>
        <span>{{ t("chat:page.sidebar.new_chat") }}</span>
        <kbd aria-hidden="true">{{ t("chat:page.sidebar.new_chat_keys") }}</kbd>
      </button>

      <div class="chat-history-scroll elpis-rail-scroll">
        <div class="elpis-rail-top">
          <!-- MCP and Sandbox open beside the chat: a page in the way gives it back. -->
          <nav>
            <button
              v-if="b.settings.enable_mcp"
              type="button"
              class="elpis-rail-row"
              :title="b.showMcpPanel ? t('chat:page.sidebar.mcp_on') : t('chat:page.sidebar.mcp')"
              :aria-pressed="b.showMcpPanel"
              @click="
                b.currentView = 'chat';
                b.togglePanel('mcp');
              "
            >
              <i class="ph ph-plug" aria-hidden="true"></i>
              <span>{{ t("chat:page.sidebar.mcp") }}</span>
            </button>
            <button
              v-if="b.settings.enable_editor"
              type="button"
              class="elpis-rail-row"
              :title="b.showEditor ? t('chat:page.sidebar.sandbox_open') : t('chat:page.sidebar.sandbox')"
              :aria-pressed="b.showEditor"
              data-precharge="editeur"
              @click="
                b.currentView = 'chat';
                b.toggleEditor();
              "
            >
              <i class="ph ph-cube" aria-hidden="true"></i>
              <span>{{ t("chat:page.sidebar.sandbox") }}</span>
            </button>
            <button
              type="button"
              class="elpis-rail-row"
              :title="t('chat:page.sidebar.routines')"
              :aria-current="currentPage('routines')"
              data-precharge="routines"
              @click="b.openRoutinesPage"
            >
              <i class="ph ph-clock-countdown" aria-hidden="true"></i>
              <span>{{ t("chat:page.sidebar.routines") }}</span>
            </button>
            <button
              v-if="p?.projectsAvailable"
              type="button"
              class="elpis-rail-row"
              :title="b.showSidebar ? t('projects:subtitle') : t('projects:title')"
              :aria-current="currentPage('projects')"
              data-precharge="projects"
              data-menu-projects
              @click="p.openProjectsPage()"
            >
              <i class="ph ph-folders" aria-hidden="true"></i>
              <span>{{ t("projects:title") }}</span>
              <BetaBadge />
            </button>
            <RailMenu
              v-if="more.length"
              class="elpis-rail-row"
              :label="t('chat:page.more_menu.label')"
              :title="t('chat:page.more_menu.title', { pages: more.map((m) => t(m.label)).join(', ') })"
              :aria-current="morePage && 'page'"
              data-menu-plus
            >
              <template #button>
                <i class="ph ph-dots-three-circle" aria-hidden="true"></i>
                <span>{{ t("chat:page.more_menu.label") }}</span>
                <small v-if="morePage" data-menu-plus-actif>{{ t(morePage.label) }}</small>
                <i class="ph ph-caret-right" aria-hidden="true"></i>
              </template>
              <button
                v-for="m in more"
                :key="m.view"
                type="button"
                role="menuitem"
                class="elpis-rail-row"
                :title="t(m.title)"
                :aria-current="currentPage(m.view)"
                :data-precharge="m.view"
                @click="m.open"
              >
                <i class="ph" :class="m.icon" aria-hidden="true"></i><span>{{ t(m.label) }}</span>
              </button>
            </RailMenu>
          </nav>
          <div class="elpis-rail-bar">
            <input
              v-if="b.searchOpen"
              :ref="(el) => (b.chatSearchRef = el as HTMLInputElement | null)"
              v-model="b.chatSearch"
              :placeholder="t('chat:page.sidebar.search_placeholder')"
              :aria-label="t('chat:page.sidebar.search_chats')"
              @keydown.escape="b.closeChatSearch"
            />
            <b v-else-if="b.chatSelectMode">{{
              t("chat:page.sidebar.selected", { count: b.chatSelected.length })
            }}</b>
            <span v-else>{{ t("chat:page.sidebar.chats") }}</span>
            <button
              type="button"
              class="elpis-rail-tool elpis-rail-find"
              :title="t('chat:page.sidebar.search_chats')"
              @click="
                b.showSidebar = true;
                b.openChatSearch();
              "
            >
              <i
                class="ph"
                :class="b.isSearchingChats ? 'ph-spinner animate-spin' : 'ph-magnifying-glass'"
                aria-hidden="true"
              ></i>
            </button>
            <button
              v-if="b.searchOpen"
              type="button"
              class="elpis-rail-tool"
              :title="t('chat:page.sidebar.search_close')"
              @click="b.closeChatSearch"
            >
              <i class="ph ph-x" aria-hidden="true"></i>
            </button>
            <button
              v-else-if="b.chatHistory.length || b.chatSelectMode"
              type="button"
              class="elpis-rail-tool"
              :title="b.chatSelectMode ? t('chat:page.sidebar.end_selection') : t('chat:page.sidebar.select')"
              :aria-pressed="b.chatSelectMode"
              @click="b.toggleChatSelectMode()"
            >
              <i class="ph" :class="b.chatSelectMode ? 'ph-x' : 'ph-check-square'" aria-hidden="true"></i>
            </button>
          </div>
        </div>
        <!-- A row that goes fades out, the next ones move up (.elpis-ligne-*); not while a search is open. -->
        <TransitionGroup
          v-if="b.chatHistory.length"
          tag="div"
          class="elpis-rail-list"
          :name="b.searchOpen ? undefined : 'elpis-ligne'"
          :css="!b.searchOpen"
        >
          <HistoryRow
            v-for="c in b.chatHistory"
            :id="c.id"
            :key="c.id"
            :title="chatTitle(c.title)"
            :project-id="c.project_id"
            :renamed="c._renamed"
            :archived="!!c.archived"
            :excerpt="c.excerpt"
          />
        </TransitionGroup>
        <p v-else-if="b.chatSearch" class="elpis-rail-note">
          {{ b.isSearchingChats ? t("chat:page.sidebar.searching") : t("chat:page.sidebar.no_results") }}
        </p>
        <p v-else class="elpis-rail-note">
          <i18next :translation="t('chat:page.sidebar.empty')">
            <template #br><br /></template>
            <template #new-chat>
              <b>{{ t("chat:page.sidebar.new_chat") }}</b>
            </template>
          </i18next>
        </p>
      </div>

      <footer v-if="b.chatSelectMode && b.showSidebar" class="elpis-rail-foot elpis-rail-bulk">
        <button type="button" :disabled="!b.chatSelected.length" @click="b.bulkArchiveChats()">
          <i class="ph ph-archive" aria-hidden="true"></i>{{ t("chat:page.chat_menu.archive") }}
        </button>
        <button type="button" :disabled="!b.chatSelected.length" @click="b.bulkDeleteChats()">
          <i class="ph ph-trash" aria-hidden="true"></i>{{ t("chat:page.chat_menu.delete") }}
        </button>
      </footer>
      <footer v-else class="elpis-rail-foot">
        <RailMenu
          up
          class="elpis-rail-account"
          :label="t('chat:page.account_menu.label')"
          :title="b.user.username"
          :aria-label="t('chat:page.account_menu.button', { name: b.user.username })"
          data-menu-compte
        >
          <template #button>
            <img v-if="b.user.avatar" :src="'/avatars/' + b.user.avatar" alt="" />
            <span v-else class="elpis-rail-disc">{{ b.user.username.slice(0, 2).toUpperCase() }}</span>
            <b>{{ b.user.username }}</b>
            <i class="ph ph-caret-up-down" aria-hidden="true"></i>
          </template>
          <header data-compte-identite>
            <b>{{ b.user.username }}</b>
            <small>{{ roleLabel(b.user) }}</small>
          </header>
          <hr />
          <button type="button" role="menuitem" class="elpis-rail-row" @click="b.openHelp()">
            <i class="ph ph-question" aria-hidden="true"></i>
            <span>{{ t("chat:page.account_menu.help") }}</span>
          </button>
          <button type="button" role="menuitem" class="elpis-rail-row" @click="b.showInfoModal = true">
            <i class="ph ph-info" aria-hidden="true"></i>
            <span>{{ t("chat:page.account_menu.about") }}</span>
          </button>
          <hr />
          <button type="button" role="menuitem" class="elpis-rail-row" data-compte-sortie @click="b.logout()">
            <i class="ph ph-sign-out" aria-hidden="true"></i>
            <span>{{ t("chat:page.account_menu.sign_out") }}</span>
          </button>
        </RailMenu>
        <div class="elpis-rail-tools">
          <NotificationsBell />
          <button
            type="button"
            class="elpis-rail-tool"
            :title="t('chat:page.sidebar.settings')"
            data-precharge="settings"
            @click="b.openSettings"
          >
            <i class="ph ph-gear" aria-hidden="true"></i>
          </button>
          <button
            v-if="b.user.is_admin || b.user.role === 'moderator'"
            type="button"
            class="elpis-rail-tool elpis-rail-admin"
            :title="t('chat:page.sidebar.admin')"
            @click="b.goToAdmin"
          >
            <i class="ph ph-shield-check" aria-hidden="true"></i>
          </button>
        </div>
      </footer>
    </div>
  </aside>
</template>
