<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/AccountMenu.vue — panel account button and its menu opening upward: name and role, Help, Information, Sign out; avatar alone on the collapsed rail. -->
<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef } from "vue";

import { roleLabel, accountMenuPosition } from "../../../features/chat/page/account";
import { BAR_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { focusFirst, navigateMenu } from "../../../features/chat/page/menu-keyboard";
import { t } from "../../../platform/i18n";
import TransitionMenu from "../../common/TransitionMenu.vue";

const props = defineProps<{ compact?: boolean }>();
const b = useDomain(BAR_DOMAIN_KEY);
const isOpen = ref(false);
const position = ref<Record<string, string>>({});
const button = useTemplateRef<HTMLButtonElement>("button");
const menu = useTemplateRef<HTMLDivElement>("menu");
const initials = computed(() => b.user.username.substring(0, 2).toUpperCase());
const role = computed(() => roleLabel(b.user));

function openMenu(): void {
  const el = button.value;
  if (el) position.value = accountMenuPosition(el.getBoundingClientRect(), !!props.compact);
  isOpen.value = true;
  void nextTick(() => focusFirst(menu.value));
}

function close(returnFocus: boolean): void {
  isOpen.value = false;
  if (returnFocus) void nextTick(() => button.value?.focus());
}

function pick(action: "aide" | "infos" | "sortie"): void {
  close(action !== "sortie");
  if (action === "aide") b.openHelp();
  else if (action === "infos") b.showInfoModal = true;
  else b.logout();
}

function onKey(e: KeyboardEvent): void {
  if (e.key === "Escape" || e.key === "Tab") {
    if (e.key === "Escape") e.stopPropagation();
    close(e.key === "Escape");
  } else if (menu.value) navigateMenu(e, menu.value);
}

const ITEM =
  "w-full text-left px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-100 focus:bg-slate-100 focus:outline-none rounded-lg flex items-center gap-2.5 transition-colors";
</script>

<template>
  <div class="min-w-0" :class="props.compact ? '' : 'flex-1'">
    <button
      ref="button"
      type="button"
      aria-haspopup="menu"
      :aria-expanded="isOpen ? 'true' : 'false'"
      :aria-label="t('chat:page.account_menu.button', { name: b.user.username })"
      :title="props.compact ? b.user.username : undefined"
      class="flex items-center gap-2.5 min-w-0 rounded-lg transition-colors hover:bg-white/10"
      :class="props.compact ? 'w-9 h-9 justify-center shrink-0' : 'w-full px-1.5 py-1 -ml-1.5'"
      data-menu-compte
      @click="isOpen ? close(false) : openMenu()"
    >
      <img
        v-if="b.user.avatar"
        :src="'/avatars/' + b.user.avatar"
        alt=""
        class="w-8 h-8 rounded-full object-cover shadow-sm ring-1 ring-white/10 shrink-0"
      />
      <span
        v-else
        class="w-8 h-8 rounded-full bg-blue-600 flex items-center justify-center text-white text-[11px] font-bold shadow-sm ring-1 ring-white/10 shrink-0"
        aria-hidden="true"
        >{{ initials }}</span
      >
      <template v-if="!props.compact">
        <span class="truncate text-sm font-medium text-slate-200 min-w-0 flex-1 text-left">{{
          b.user.username
        }}</span>
        <i class="ph ph-caret-up text-[11px] text-slate-400 shrink-0" aria-hidden="true"></i>
      </template>
    </button>

    <div v-if="isOpen" class="fixed inset-0 z-[90]" @click="close(false)"></div>
    <TransitionMenu up>
      <div
        v-if="isOpen"
        ref="menu"
        role="menu"
        :aria-label="t('chat:page.account_menu.label')"
        class="menu-ancre-gauche elpis-notif-pop fixed w-56 bg-white border border-slate-200 rounded-xl shadow-2xl z-[100] p-1.5 space-y-0.5"
        :style="position"
        @keydown="onKey"
      >
        <div class="px-3 pt-1 pb-1.5 flex flex-col min-w-0" data-compte-identite>
          <span class="text-sm font-semibold text-slate-800 truncate">{{ b.user.username }}</span>
          <span class="text-xs text-slate-500">{{ role }}</span>
        </div>
        <div class="h-px bg-slate-100 my-1" role="separator"></div>
        <button type="button" role="menuitem" :class="ITEM" @click="pick('aide')">
          <i class="ph ph-question text-slate-500" aria-hidden="true"></i>
          {{ t("chat:page.account_menu.help") }}
        </button>
        <button type="button" role="menuitem" :class="ITEM" @click="pick('infos')">
          <i class="ph ph-info text-slate-500" aria-hidden="true"></i> {{ t("chat:page.account_menu.about") }}
        </button>
        <div class="h-px bg-slate-100 my-1" role="separator"></div>
        <button type="button" role="menuitem" :class="ITEM" data-compte-sortie @click="pick('sortie')">
          <i class="ph ph-sign-out text-slate-500" aria-hidden="true"></i>
          {{ t("chat:page.account_menu.sign_out") }}
        </button>
      </div>
    </TransitionMenu>
  </div>
</template>
