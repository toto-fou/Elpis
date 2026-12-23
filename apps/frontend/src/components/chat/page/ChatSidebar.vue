<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/ChatSidebar.vue — sidebar: collapsed rail and expanded view (brand, new chat, pages, search and grouped history, multiple selection, notifications, account). -->
<script setup lang="ts">
import { computed, ref } from "vue";

import { ELPIS_LOGO } from "../../../features/common/logo";
import { useSlidePanel } from "../../../features/common/slide-panel";
import { BAR_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { vScrollFade } from "../../../features/chat/page/scroll-fade";
import { rowPress, forgetPreload } from "../../../features/chat/history/opening";
import { mergeResults } from "../../../features/chat/history/search";
import { useProjects } from "../../../features/projects/projects";
import { t } from "../../../platform/i18n";
import BetaBadge from "../../common/BetaBadge.vue";
import HistoryList from "./HistoryList.vue";
import AccountMenu from "./AccountMenu.vue";
import MorePagesMenu from "./MorePagesMenu.vue";
import NotificationsBell from "./NotificationsBell.vue";
import { reducedMotion } from "../../../platform/motion";

const b = useDomain(BAR_DOMAIN_KEY);
const p = useProjects();
const rail = ref<HTMLElement | null>(null);
// Expanded view: kept until its exit ends, the width slides with the gesture; focus moves from one view to the other.
const {
  expanded,
  wide: large,
  hooks: brackets,
} = useSlidePanel(
  () => b.showSidebar,
  () => rail.value,
);

// Search: panel titles answer from the first keystroke, the server completes.
const results = computed(() =>
  b.chatSearch
    ? mergeResults(
        b.chatSearch,
        b.groupedHistory.flatMap((g) => g.items),
        b.chatSearchResults,
      )
    : [],
);

// Marked result: the conversation being opened, otherwise the displayed one.
const isCurrent = (id: string): boolean =>
  b.currentView === "chat" && (b.openingChat ?? b.currentChatId) === id;
</script>

<template>
  <!-- `data-slide-rail`: unfolded and folded by the glide of the panels. In editor
               full screen, width 0 and `pointer-events-none` (no click on a sidebar at 0). -->
  <!-- Veil under lg: above the chat column (z 40), under the panel (z 50); a press closes it. -->
  <div
    v-if="b.showSidebar && !b.editorFullscreen"
    aria-hidden="true"
    class="elpis-voile-volet lg:hidden fixed inset-0 bg-slate-900/50"
    @click="b.showSidebar = false"
  ></div>
  <!-- Rail background/text/border: --rail-* tokens (style.css), no more
               bg-[#0f172a] hard-coded: each skin re-tints it through its tokens.
               Chat-side corners rounded (10 px); overflow-hidden clips the footer there. -->
  <aside
    data-slide-rail
    class="elpis-slide-panel h-full flex flex-col shrink-0 border-r rounded-r-[10px] z-50 overflow-hidden"
    :class="[
      b.editorFullscreen ? 'pointer-events-none border-none' : '',
      !b.editorFullscreen && expanded ? 'fixed lg:relative shadow-2xl' : '',
      !b.editorFullscreen && !expanded ? 'hidden lg:flex' : '',
    ]"
    :style="{ width: b.editorFullscreen ? '0px' : large ? '260px' : '48px' }"
  >
    <!-- ============================================================ -->
    <!--  COLLAPSED RAIL (48px) — compact mirror, same vertical order.   -->
    <!-- ============================================================ -->
    <div v-show="!expanded" ref="rail" class="flex flex-col items-center py-3 flex-1 w-12 gap-1">
      <button
        :title="t('chat:page.sidebar.open_panel')"
        class="w-9 h-9 rounded-lg hover:bg-white/10 flex items-center justify-center text-slate-400 hover:text-white transition-colors"
        @click="b.showSidebar = true"
      >
        <i class="ph ph-caret-double-right text-lg"></i>
      </button>
      <button
        :title="b.brandName"
        class="elpis-kiki-hote w-9 h-9 rounded-lg flex items-center justify-center shrink-0 transition-transform hover:scale-105"
        @click="b.showSidebar = true"
      >
        <!-- "kiki" mascot skin (skins registry, ``mascot`` field): the trio replaces the icon at rest, and runs on hover (kiki.css). -->
        <span
          v-if="b.currentSkin.mascot === 'kiki' && b.appLogo === ELPIS_LOGO"
          class="elpis-kiki-logo elpis-kiki-logo--mini"
          aria-hidden="true"
        >
          <span class="socle-mascotte elpis-kiki-repos" data-perso="kiki" data-etat="repos"></span>
          <span class="socle-mascotte elpis-kiki-marche" data-perso="kiki" data-etat="running"></span>
        </span>
        <img v-else :src="b.appLogo" alt="" class="w-8 h-8 rounded-lg object-cover shadow-sm" />
      </button>

      <div class="w-6 h-px bg-white/10 my-1.5"></div>

      <button
        :title="t('chat:page.sidebar.new_chat_title')"
        class="w-9 h-9 rounded-lg bg-blue-700 hover:bg-blue-600 ring-1 ring-inset ring-white/10 text-white shadow-sm shadow-blue-950/50 flex items-center justify-center transition-colors"
        @click="b.startNewChat"
      >
        <i class="ph ph-plus text-base"></i>
      </button>
      <button
        :title="t('chat:page.sidebar.search')"
        class="w-9 h-9 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white flex items-center justify-center transition-colors"
        @click="
          b.showSidebar = true;
          b.openChatSearch();
        "
      >
        <i class="ph ph-magnifying-glass text-base"></i>
      </button>

      <div class="w-6 h-px bg-white/10 my-1.5"></div>

      <button
        v-if="b.settings.enable_mcp"
        :title="b.showMcpPanel ? t('chat:page.sidebar.mcp_on') : t('chat:page.sidebar.mcp')"
        :aria-pressed="b.showMcpPanel ? 'true' : 'false'"
        class="relative w-9 h-9 rounded-lg flex items-center justify-center transition-colors"
        :class="
          b.showMcpPanel
            ? 'bg-white/[0.08] text-blue-300'
            : 'text-slate-400 hover:bg-white/10 hover:text-white'
        "
        @click="
          b.currentView = 'chat';
          b.togglePanel('mcp');
        "
      >
        <i class="ph ph-plug text-lg"></i>
        <span
          v-if="b.showMcpPanel"
          class="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-blue-400"
        ></span>
      </button>
      <button
        v-if="b.settings.enable_editor"
        data-precharge="editeur"
        :title="b.showEditor ? t('chat:page.sidebar.sandbox_open') : t('chat:page.sidebar.sandbox')"
        :aria-pressed="b.showEditor ? 'true' : 'false'"
        class="relative w-9 h-9 rounded-lg flex items-center justify-center transition-colors"
        :class="
          b.showEditor ? 'bg-white/[0.08] text-blue-300' : 'text-slate-400 hover:bg-white/10 hover:text-white'
        "
        @click="
          b.currentView = 'chat';
          b.toggleEditor();
        "
      >
        <i class="ph ph-cube text-lg"></i>
        <span v-if="b.showEditor" class="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-blue-400"></span>
      </button>
      <button
        :title="t('chat:page.sidebar.routines')"
        data-precharge="routines"
        class="w-9 h-9 rounded-lg flex items-center justify-center transition-colors"
        :class="
          b.currentView === 'routines'
            ? 'bg-blue-600/20 text-blue-300'
            : 'text-slate-400 hover:bg-white/10 hover:text-white'
        "
        @click="b.openRoutinesPage"
      >
        <i class="ph ph-clock-countdown text-lg"></i>
      </button>
      <button
        v-if="p"
        :title="t('projects:title')"
        data-precharge="projects"
        class="w-9 h-9 rounded-lg flex items-center justify-center transition-colors"
        :class="
          b.currentView === 'projects'
            ? 'bg-blue-600/20 text-blue-300'
            : 'text-slate-400 hover:bg-white/10 hover:text-white'
        "
        @click="p.openProjectsPage()"
      >
        <i class="ph ph-folders text-lg"></i>
      </button>
      <MorePagesMenu :compact="true" />
      <div class="mt-auto flex flex-col items-center gap-1">
        <div class="w-6 h-px bg-white/10 my-0.5"></div>
        <AccountMenu :compact="true" />
        <NotificationsBell :compact="true" :active="!expanded" />
        <button
          :title="t('chat:page.sidebar.settings')"
          data-precharge="settings"
          class="w-9 h-9 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white flex items-center justify-center transition-colors"
          @click="b.openSettings"
        >
          <i class="ph ph-gear text-lg"></i>
        </button>
        <!-- Privilege green restored (user reports): text-emerald-400 is
                           remapped by the rail to --rail-ok (olive on elpis, green elsewhere). -->
        <button
          v-if="b.user.is_admin || b.user.role === 'moderator'"
          :title="t('chat:page.sidebar.admin')"
          class="w-9 h-9 rounded-lg hover:bg-white/10 text-emerald-400 hover:text-emerald-300 flex items-center justify-center transition-colors"
          @click="b.goToAdmin"
        >
          <i class="ph ph-shield-check text-lg"></i>
        </button>
      </div>
    </div>

    <!-- ============================================================ -->
    <!--  EXPANDED VIEW (260px)                                         -->
    <!-- ============================================================ -->
    <Transition name="volet" :css="reducedMotion()" v-bind="brackets">
      <div v-show="b.showSidebar" class="w-[260px] flex flex-col flex-1 min-h-0">
        <!-- Header: BRAND (assistant) and panel collapse; search lives
                   in the "Conversations" section. The user account is
                   in the footer (product pattern: app at the top, account at the bottom). -->
        <div class="pl-3.5 pr-2.5 h-14 flex justify-between items-center shrink-0">
          <div class="elpis-kiki-hote flex items-center gap-2.5 min-w-0">
            <span
              v-if="b.currentSkin.mascot === 'kiki' && b.appLogo === ELPIS_LOGO"
              class="elpis-kiki-logo"
              aria-hidden="true"
            >
              <span class="socle-mascotte elpis-kiki-repos" data-perso="kiki" data-etat="repos"></span>
              <span class="socle-mascotte elpis-kiki-marche" data-perso="kiki" data-etat="running"></span>
            </span>
            <img v-else :src="b.appLogo" alt="" class="w-8 h-8 rounded-lg object-cover shadow-sm shrink-0" />
            <span class="font-semibold text-[15px] text-white tracking-tight truncate">{{
              b.brandName
            }}</span>
          </div>
          <button
            :title="t('chat:page.sidebar.collapse_panel')"
            class="w-[30px] h-[30px] rounded-lg hover:bg-white/10 flex items-center justify-center text-slate-400 hover:text-white transition-colors shrink-0"
            @click="b.showSidebar = false"
          >
            <i class="ph ph-caret-double-left"></i>
          </button>
        </div>

        <!-- Primary action + vertical MENU (stacked items, claude.ai style).
                   "New chat" = the only solid blue item (main action).
                   Then MCP / Sandbox (toggles), Routines and Projects as lines of full
                   width, same visual language, tight rhythm; "More" groups the
                   Studio and Agents in a submenu (MorePagesMenu.vue).
                   MCP/Editor toggle currentView -> 'chat' so as not to open
                   the panel hidden behind a full-page view. -->
        <div class="px-2 pt-0.5 shrink-0">
          <!-- Original button, unchanged: px-1 gives it back its 12 px inset. -->
          <div class="px-1">
            <button
              :title="t('chat:page.sidebar.new_chat_title')"
              class="w-full px-3 py-2 mb-2 rounded-lg bg-blue-700 hover:bg-blue-600 active:scale-[0.99] ring-1 ring-inset ring-white/10 text-white text-sm font-semibold flex items-center justify-center gap-2 shadow-sm shadow-blue-950/50 transition-all"
              @click="b.startNewChat"
            >
              <i class="ph ph-plus text-base"></i>
              <span>{{ t("chat:page.sidebar.new_chat") }}</span>
            </button>
          </div>

          <div class="flex flex-col gap-px">
            <button
              v-if="b.settings.enable_mcp"
              :title="b.showMcpPanel ? t('chat:page.sidebar.mcp_on') : t('chat:page.sidebar.mcp')"
              :aria-pressed="b.showMcpPanel ? 'true' : 'false'"
              class="w-full text-left px-3 h-8 rounded-lg flex items-center gap-2.5 text-[13.5px] font-medium transition-colors group"
              :class="
                b.showMcpPanel
                  ? 'bg-white/[0.08] text-white'
                  : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
              "
              @click="
                b.currentView = 'chat';
                b.togglePanel('mcp');
              "
            >
              <i
                class="ph ph-plug text-base shrink-0 transition-colors"
                :class="b.showMcpPanel ? 'text-blue-300' : 'text-slate-400 group-hover:text-slate-200'"
              ></i>
              <span class="flex-1 truncate">{{ t("chat:page.sidebar.mcp") }}</span>
              <span v-if="b.showMcpPanel" class="w-1.5 h-1.5 rounded-full shrink-0 bg-blue-400"></span>
            </button>

            <button
              v-if="b.settings.enable_editor"
              data-precharge="editeur"
              :title="b.showEditor ? t('chat:page.sidebar.sandbox_open') : t('chat:page.sidebar.sandbox')"
              :aria-pressed="b.showEditor ? 'true' : 'false'"
              class="w-full text-left px-3 h-8 rounded-lg flex items-center gap-2.5 text-[13.5px] font-medium transition-colors group"
              :class="
                b.showEditor
                  ? 'bg-white/[0.08] text-white'
                  : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
              "
              @click="
                b.currentView = 'chat';
                b.toggleEditor();
              "
            >
              <i
                class="ph ph-cube text-base shrink-0 transition-colors"
                :class="b.showEditor ? 'text-blue-300' : 'text-slate-400 group-hover:text-slate-200'"
              ></i>
              <span class="flex-1 truncate">{{ t("chat:page.sidebar.sandbox") }}</span>
              <span v-if="b.showEditor" class="w-1.5 h-1.5 rounded-full shrink-0 bg-blue-400"></span>
            </button>

            <button
              :title="t('chat:page.sidebar.routines')"
              data-precharge="routines"
              class="w-full text-left px-3 h-8 rounded-lg flex items-center gap-2.5 text-[13.5px] font-medium transition-colors group"
              :class="
                b.currentView === 'routines'
                  ? 'bg-blue-600/20 text-white'
                  : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
              "
              @click="b.openRoutinesPage"
            >
              <i
                class="ph ph-clock-countdown text-base shrink-0 transition-colors"
                :class="
                  b.currentView === 'routines' ? 'text-blue-300' : 'text-slate-400 group-hover:text-slate-200'
                "
              ></i>
              <span class="flex-1 truncate">{{ t("chat:page.sidebar.routines") }}</span>
            </button>

            <button
              v-if="p"
              :title="t('projects:subtitle')"
              data-precharge="projects"
              class="w-full text-left px-3 h-8 rounded-lg flex items-center gap-2.5 text-[13.5px] font-medium transition-colors group"
              :class="
                b.currentView === 'projects'
                  ? 'bg-blue-600/20 text-white'
                  : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
              "
              data-menu-projects
              @click="p.openProjectsPage()"
            >
              <i
                class="ph ph-folders text-base shrink-0 transition-colors"
                :class="
                  b.currentView === 'projects' ? 'text-blue-300' : 'text-slate-400 group-hover:text-slate-200'
                "
              ></i>
              <span class="flex-1 truncate">{{ t("projects:title") }}</span>
              <BetaBadge />
            </button>
            <MorePagesMenu :compact="false" />
          </div>
        </div>

        <!-- "Conversations" section: rule under the menu, title (or number of chats
                   checked in selection mode), search icon and multiple selection as icons. -->
        <div
          class="mx-2 mt-3.5 pt-2.5 pl-3 pr-1 border-t border-white/[0.06] flex items-center gap-0.5 shrink-0"
        >
          <span class="flex-1 truncate text-xs font-semibold text-white">{{
            b.chatSelectMode
              ? t("chat:page.sidebar.selected", { count: b.chatSelected.length })
              : t("chat:page.sidebar.chats")
          }}</span>
          <button
            :title="t('chat:page.sidebar.search_chats')"
            :aria-pressed="b.searchOpen ? 'true' : 'false'"
            class="w-[26px] h-[26px] rounded-md flex items-center justify-center transition-colors"
            :class="
              b.searchOpen
                ? 'bg-white/[0.08] text-white'
                : 'text-slate-400 hover:bg-white/10 hover:text-white'
            "
            @click="b.searchOpen ? b.closeChatSearch() : b.openChatSearch()"
          >
            <i class="ph ph-magnifying-glass text-sm"></i>
          </button>
          <button
            v-if="!b.chatSearch && b.groupedHistory.length > 0"
            :title="b.chatSelectMode ? t('chat:page.sidebar.end_selection') : t('chat:page.sidebar.select')"
            :aria-pressed="b.chatSelectMode ? 'true' : 'false'"
            class="w-[26px] h-[26px] rounded-md flex items-center justify-center transition-colors"
            :class="
              b.chatSelectMode
                ? 'bg-white/[0.08] text-white'
                : 'text-slate-400 hover:bg-white/10 hover:text-white'
            "
            @click="b.toggleChatSelectMode()"
          >
            <i class="ph text-sm" :class="b.chatSelectMode ? 'ph-x' : 'ph-check-square'"></i>
          </button>
        </div>

        <!-- Search: triggered by the section's search icon (or by the
                   collapsed rail). No permanent bar above the chats — the
                   field appears ONLY when searchOpen. State: src/features/chat/history/search.ts. -->
        <div v-show="b.searchOpen" class="px-2 pt-2 pb-1 shrink-0">
          <div class="relative">
            <!-- Server query in progress: the search icon becomes a wheel, the results stay in place. -->
            <span
              class="absolute left-3 top-1/2 -translate-y-1/2 flex text-blue-400 text-base"
              aria-hidden="true"
            >
              <i
                class="ph"
                :class="b.isSearchingChats ? 'ph-spinner animate-spin' : 'ph-magnifying-glass'"
              ></i>
            </span>
            <input
              :ref="(el) => (b.chatSearchRef = el as HTMLInputElement | null)"
              v-model="b.chatSearch"
              :placeholder="t('chat:page.sidebar.search_placeholder')"
              class="w-full bg-white/[0.06] border border-white/10 text-white text-sm rounded-lg pl-9 pr-8 py-2 outline-none focus:bg-white/10 focus:border-blue-500/60 transition-colors placeholder:text-slate-400"
              @keydown.escape="b.closeChatSearch"
            />
            <button
              :title="t('chat:page.sidebar.search_close')"
              class="absolute right-2 top-1/2 -translate-y-1/2 w-5 h-5 rounded flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
              @click="b.closeChatSearch"
            >
              <i class="ph ph-x text-xs"></i>
            </button>
          </div>
        </div>

        <!-- History: central content (flex-1, scroll), text the lighter.
                   `chat-history-scroll` = top/bottom gradient mask (fade of
                   scroll); the fade-top/fade-bottom classes are set by
                   features/chat/page/scroll-fade.ts by position. -->
        <div v-scroll-fade class="chat-history-scroll flex-1 overflow-y-auto px-2 pt-1 pb-2 min-h-0">
          <div v-if="b.chatSearch" class="mb-2 space-y-px">
            <div class="text-[11px] font-semibold tracking-[0.02em] text-slate-400 px-3 pt-1.5 pb-1.5">
              {{ t("chat:page.sidebar.results") }}
            </div>
            <div v-if="results.length === 0" class="text-center py-3 text-xs text-slate-400 font-medium">
              {{ b.isSearchingChats ? t("chat:page.sidebar.searching") : t("chat:page.sidebar.no_results") }}
            </div>
            <button
              v-for="chat in results"
              :key="'s' + chat.id"
              type="button"
              data-chat-row
              :aria-current="isCurrent(String(chat.id)) ? 'page' : undefined"
              class="w-full text-left px-3 h-[30px] text-slate-300 hover:bg-white/[0.05] hover:text-white rounded-lg cursor-pointer truncate flex items-center transition-colors select-none"
              @pointerdown="rowPress($event, String(chat.id), b)"
              @pointerleave="forgetPreload"
              @pointercancel="forgetPreload"
              @dragstart="forgetPreload"
              @click="b.loadChat(String(chat.id))"
            >
              <span class="truncate flex-1 text-[13.5px]">{{ chat.title }}</span>
            </button>
          </div>

          <div v-else class="min-h-full flex flex-col">
            <!-- Centered empty state: no chat (new account or all
                           archived). It points to the "New chat" button. -->
            <div
              v-if="b.groupedHistory.length === 0"
              class="flex-1 flex flex-col items-center justify-center text-center px-5 pb-6"
            >
              <div
                class="w-12 h-12 rounded-xl bg-white/[0.06] ring-1 ring-inset ring-white/10 flex items-center justify-center"
              >
                <i class="ph ph-chat-circle-dots text-2xl text-slate-400"></i>
              </div>
              <p class="text-[13px] text-slate-300 mt-3 leading-relaxed">
                <i18next :translation="t('chat:page.sidebar.empty')">
                  <template #br><br /></template>
                  <template #new-chat>
                    <span class="font-semibold text-white">{{ t("chat:page.sidebar.new_chat") }}</span>
                  </template>
                </i18next>
              </p>
            </div>

            <!-- History grouped by date (slice title then rows). -->
            <HistoryList />
          </div>
        </div>

        <!-- Bulk action bar: visible when at least one chat is selected. -->
        <div
          v-if="b.chatSelectMode && b.chatSelected.length"
          class="elpis-rail-foot px-3 py-2 border-t border-white/[0.07] shrink-0 flex items-center gap-2"
        >
          <button
            class="flex-1 flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-xs font-medium bg-white/[0.06] text-slate-200 hover:bg-white/[0.12] transition-colors"
            @click="b.bulkArchiveChats()"
          >
            <i class="ph ph-archive text-sm"></i>
            {{ t("chat:page.sidebar.archive_count", { count: b.chatSelected.length }) }}
          </button>
          <button
            class="flex-1 flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-xs font-medium bg-red-600/15 text-red-300 hover:bg-red-600/25 transition-colors"
            @click="b.bulkDeleteChats()"
          >
            <i class="ph ph-trash text-sm"></i> {{ t("chat:page.sidebar.delete") }}
          </button>
        </div>

        <!-- Anchored footer: user account + settings / admin / sign out.
                   Background one step darker; --sb-ring-offset adapts the ring of
                   focus to this background. -->
        <div
          class="elpis-rail-foot px-3 py-2.5 border-t border-white/[0.07] flex items-center gap-2 shrink-0"
        >
          <AccountMenu />
          <div class="flex items-center gap-0.5 shrink-0">
            <NotificationsBell :active="expanded" />

            <button
              :title="t('chat:page.sidebar.settings')"
              data-precharge="settings"
              class="w-8 h-8 rounded-md hover:bg-white/10 text-slate-400 hover:text-white transition-colors flex items-center justify-center"
              @click="b.openSettings"
            >
              <i class="ph ph-gear text-base"></i>
            </button>
            <button
              v-if="b.user.is_admin || b.user.role === 'moderator'"
              :title="t('chat:page.sidebar.admin')"
              class="w-8 h-8 rounded-md hover:bg-white/10 text-emerald-400 hover:text-emerald-300 transition-colors flex items-center justify-center"
              @click="b.goToAdmin"
            >
              <i class="ph ph-shield-check text-base"></i>
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </aside>
</template>
