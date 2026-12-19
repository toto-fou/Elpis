<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/MorePagesMenu.vue — "More" entry of the side panel (collapsed rail or expanded view) and its submenu to the right of the panel: Library (image gallery), Agents; shown only when one of them is; arrows, Escape via the root cascade, outside click, focus return. -->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useTemplateRef, watch } from "vue";

import { BAR_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { menuEntries, navigateMenu } from "../../../features/chat/page/menu-keyboard";
import {
  listenForClose,
  isFocusLost,
  activeMorePage,
  morePages,
  placeMoreMenu,
} from "../../../features/chat/page/more-pages-menu";
import type { MorePage } from "../../../features/chat/page/more-pages-menu";
import { t } from "../../../platform/i18n";
import TransitionMenu from "../../common/TransitionMenu.vue";

const props = defineProps<{ compact: boolean }>();
const b = useDomain(BAR_DOMAIN_KEY);
const trigger = useTemplateRef<HTMLButtonElement>("trigger");
const menu = useTemplateRef<HTMLElement>("menu");
const position = ref({ left: 0, top: 0 });
const idMenu = props.compact ? "elpis-menu-plus-rail" : "elpis-menu-plus";

const pages = computed(() =>
  morePages({
    images: b.imageAvailable,
    agents: !!b.features.agents,
  }),
);
const active = computed(() => activeMorePage(b.currentView, pages.value));
// Both panel views stay mounted: only the one shown opens its submenu.
const isOpen = computed(() => b.pagesMenuOpen && props.compact === !b.showSidebar);
const title = computed(() =>
  t("chat:page.more_menu.title", { pages: pages.value.map((p) => t(p.label)).join(", ") }),
);
const openPage: Record<MorePage["view"], () => unknown> = {
  bibliotheque: () => b.openImageGallery("all"),
  agents: () => b.openAgentsPage(),
};

/** Right or down arrow on the trigger: opens the submenu. */
function onTrigger(e: KeyboardEvent): void {
  if ((e.key !== "ArrowRight" && e.key !== "ArrowDown") || isOpen.value) return;
  e.preventDefault();
  b.pagesMenuOpen = true;
}

/** Arrows, Home and End between pages; left arrow and Tab close. */
function onKeyboard(e: KeyboardEvent): void {
  if (menu.value && navigateMenu(e, menu.value)) return;
  if (e.key === "ArrowLeft" || e.key === "Tab") {
    if (e.key === "ArrowLeft") e.preventDefault();
    b.pagesMenuOpen = false;
  }
}

/** Opens the chosen page and closes the submenu; focus goes to the trigger, where the gallery will return it. */
function choose(p: MorePage): void {
  b.pagesMenuOpen = false;
  trigger.value?.focus();
  void openPage[p.view]();
}

/** Press outside the trigger and the submenu: closes. */
function outside(e: Event): void {
  const target = e.target as Node;
  if (!trigger.value?.contains(target) && !menu.value?.contains(target)) b.pagesMenuOpen = false;
}

/** Window resized: the anchored submenu closes rather than floating. */
function close(): void {
  b.pagesMenuOpen = false;
}

/** Places the submenu to the right of the panel, at the trigger's height. */
function placer(): void {
  if (trigger.value) position.value = placeMoreMenu(trigger.value, menu.value?.offsetHeight ?? 0);
}

let remove: (() => void) | null = null;
// Open: listeners set, focus on the page shown or the first; closed by keyboard: focus returned to the trigger.
watch(isOpen, async (o) => {
  remove?.();
  remove = null;
  if (!o) {
    await nextTick();
    if (isFocusLost()) trigger.value?.focus();
    return;
  }
  remove = listenForClose(outside, close);
  placer();
  await nextTick();
  placer();
  const m = menu.value;
  (m?.querySelector<HTMLElement>('[aria-current="page"]') ?? (m && menuEntries(m)[0]))?.focus();
});
// Panel collapsed, expanded or hidden by the editor full screen: the submenu has no anchor anymore.
watch([() => b.showSidebar, () => b.editorFullscreen], () => {
  if (b.pagesMenuOpen) b.pagesMenuOpen = false;
});
onBeforeUnmount(() => remove?.());
</script>

<template>
  <template v-if="pages.length">
    <button
      v-if="props.compact"
      ref="trigger"
      type="button"
      data-menu-plus
      :title="
        active
          ? t('chat:page.more_menu.title_open', {
              pages: pages.map((p) => t(p.label)).join(', '),
              page: t(active.label),
            })
          : title
      "
      :aria-label="t('chat:page.more_menu.label')"
      aria-haspopup="menu"
      :aria-expanded="isOpen ? 'true' : 'false'"
      :aria-controls="isOpen ? idMenu : undefined"
      class="relative w-9 h-9 rounded-lg flex items-center justify-center transition-colors"
      :class="
        isOpen
          ? 'bg-white/[0.08] text-white'
          : active
            ? 'bg-blue-600/20 text-blue-300'
            : 'text-slate-400 hover:bg-white/10 hover:text-white'
      "
      @click="b.pagesMenuOpen = !isOpen"
      @keydown="onTrigger"
    >
      <i class="ph ph-dots-three-circle text-lg"></i>
    </button>
    <button
      v-else
      ref="trigger"
      type="button"
      data-menu-plus
      :title="title"
      :aria-label="t('chat:page.more_menu.label')"
      aria-haspopup="menu"
      :aria-expanded="isOpen ? 'true' : 'false'"
      :aria-controls="isOpen ? idMenu : undefined"
      class="w-full text-left px-3 h-8 rounded-lg flex items-center gap-2.5 text-[13.5px] font-medium transition-colors group"
      :class="
        isOpen
          ? 'bg-white/[0.08] text-white'
          : active
            ? 'bg-blue-600/20 text-white'
            : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
      "
      @click="b.pagesMenuOpen = !isOpen"
      @keydown="onTrigger"
    >
      <i
        class="ph ph-dots-three-circle text-base shrink-0 transition-colors"
        :class="active || isOpen ? 'text-blue-300' : 'text-slate-400 group-hover:text-slate-200'"
      ></i>
      <span class="flex-1 truncate">{{ t("chat:page.more_menu.label") }}</span>
      <span v-if="active" data-menu-plus-actif class="text-xs font-normal text-slate-400 truncate">{{
        t(active.label)
      }}</span>
      <i class="ph ph-caret-right text-xs shrink-0 text-slate-400"></i>
    </button>
    <TransitionMenu>
      <div
        v-if="isOpen"
        :id="idMenu"
        ref="menu"
        role="menu"
        :aria-label="t('chat:page.more_menu.label')"
        class="menu-ancre-gauche elpis-rail-flyout fixed z-[100] w-52 p-1 rounded-xl border shadow-2xl flex flex-col gap-0.5"
        :style="{ left: position.left + 'px', top: position.top + 'px' }"
        @keydown="onKeyboard"
      >
        <button
          v-for="p in pages"
          :key="p.view"
          type="button"
          role="menuitem"
          :title="t(p.title)"
          :data-precharge="p.view"
          :aria-current="p.view === b.currentView ? 'page' : undefined"
          class="w-full text-left px-3 h-8 rounded-lg flex items-center gap-2.5 text-[13.5px] font-medium transition-colors group"
          :class="
            p.view === b.currentView
              ? 'bg-blue-600/20 text-white'
              : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
          "
          @click="choose(p)"
        >
          <i
            class="ph text-base shrink-0 transition-colors"
            :class="[
              p.icon,
              p.view === b.currentView ? 'text-blue-300' : 'text-slate-400 group-hover:text-slate-200',
            ]"
          ></i>
          <span class="flex-1 truncate">{{ t(p.label) }}</span>
        </button>
      </div>
    </TransitionMenu>
  </template>
</template>
