<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/ApprovalModeChip.vue — chip of the composer row showing the chat's approval mode (Manual, Standard, Auto), and the menu above it: the mode, and what this chat keeps allowed. -->
<script setup lang="ts">
import { APPROVAL_CHAT_MODES } from "@elpis/contracts";
import type { ApprovalChatMode } from "@elpis/contracts";
import { computed, nextTick, useTemplateRef, watch } from "vue";

import { approvalLabel } from "../../../features/common/approval-label";
import {
  APPROVAL_MODE_HINTS,
  APPROVAL_MODE_ICONS,
  APPROVAL_MODE_LABELS,
} from "../../../features/common/approval-mode";
import { PAGE_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { focusFirst, navigateMenu } from "../../../features/chat/page/menu-keyboard";
import { t } from "../../../platform/i18n";
import TransitionMenu from "../../common/TransitionMenu.vue";

// `narrow`: row under 420 px, the label is left out (the accessible name stays whole).
const props = defineProps<{ narrow?: boolean }>();
const p = useDomain(PAGE_DOMAIN_KEY);
const chip = useTemplateRef<HTMLButtonElement>("chip");
const menu = useTemplateRef<HTMLDivElement>("menu");

const grants = computed(() => p.approvalGrants.map((key) => ({ key, ...approvalLabel(key) })));
const ITEM =
  "w-full text-left px-2.5 py-2 hover:bg-slate-100 focus:bg-slate-100 focus:outline-none rounded-lg flex items-start gap-2.5 transition-colors";

// The menu takes the focus on the chosen mode when it opens, by the chip.
watch(
  () => p.showApprovalMenu,
  (open) => {
    if (!open) return;
    void nextTick(() => {
      const chosen = menu.value?.querySelector<HTMLElement>('[aria-checked="true"]');
      if (chosen) chosen.focus();
      else focusFirst(menu.value);
    });
  },
);

function close(giveFocus: boolean): void {
  p.showApprovalMenu = false;
  if (giveFocus) void nextTick(() => chip.value?.focus());
}

function choose(mode: ApprovalChatMode): void {
  close(true);
  void p.setApprovalMode(mode);
}

function revoke(key: string): void {
  // The row goes with the focus it holds: the menu keeps it, and the keys.
  menu.value?.focus();
  void p.revokeChatApproval(key);
}

function openSettings(): void {
  close(false);
  void p.openSettingsTab("approvals");
}

function onKeydown(e: KeyboardEvent): void {
  if (e.key === "Escape" || e.key === "Tab") {
    if (e.key === "Escape") e.stopPropagation();
    close(e.key === "Escape");
  } else if (menu.value) navigateMenu(e, menu.value);
}
</script>

<template>
  <div v-if="p.approvalsOn" class="relative" data-approval-menu>
    <button
      ref="chip"
      type="button"
      class="inline-flex items-center gap-1 h-7 px-1.5 rounded-lg text-xs font-medium text-slate-500 hover:text-slate-700 hover:bg-slate-100 transition-colors"
      :class="p.showApprovalMenu ? 'bg-slate-100' : ''"
      :title="t(APPROVAL_MODE_HINTS[p.chatApprovalMode])"
      :aria-label="t('chat:approval.mode.chip', { mode: t(APPROVAL_MODE_LABELS[p.chatApprovalMode]) })"
      aria-haspopup="menu"
      :aria-expanded="p.showApprovalMenu ? 'true' : 'false'"
      data-approval-chip
      @click="p.showApprovalMenu = !p.showApprovalMenu"
    >
      <i class="ph text-sm" :class="APPROVAL_MODE_ICONS[p.chatApprovalMode]" aria-hidden="true"></i>
      <span v-if="!props.narrow">{{ t(APPROVAL_MODE_LABELS[p.chatApprovalMode]) }}</span>
      <i class="ph ph-caret-down text-[11px]" aria-hidden="true"></i>
    </button>
    <TransitionMenu up>
      <div
        v-if="p.showApprovalMenu"
        ref="menu"
        role="menu"
        tabindex="-1"
        :aria-label="t('chat:approval.mode.title')"
        class="menu-ancre-gauche absolute bottom-full left-0 mb-2 w-80 max-w-[calc(100vw-2rem)] bg-white border border-slate-200 rounded-xl shadow-2xl z-[100] overflow-hidden focus:outline-none"
        @keydown="onKeydown"
      >
        <div class="px-3 py-2 border-b border-slate-100 text-xs font-semibold text-slate-500">
          {{ t("chat:approval.mode.title") }}
        </div>
        <div class="p-1">
          <button
            v-for="m in APPROVAL_CHAT_MODES"
            :key="m"
            type="button"
            role="menuitemradio"
            :aria-checked="p.chatApprovalMode === m ? 'true' : 'false'"
            :class="ITEM"
            :data-approval-mode="m"
            @click="choose(m)"
          >
            <i
              class="ph text-base mt-0.5 shrink-0 text-slate-500"
              :class="APPROVAL_MODE_ICONS[m]"
              aria-hidden="true"
            ></i>
            <span class="min-w-0 flex-1">
              <span class="block text-sm font-medium text-slate-800">{{ t(APPROVAL_MODE_LABELS[m]) }}</span>
              <span class="block text-xs text-slate-500">{{ t(APPROVAL_MODE_HINTS[m]) }}</span>
            </span>
            <i
              v-if="p.chatApprovalMode === m"
              class="ph ph-check text-blue-600 mt-0.5 shrink-0"
              aria-hidden="true"
            ></i>
          </button>
        </div>
        <div v-if="grants.length" class="px-3 py-2 border-t border-slate-100 text-xs" data-approval-grants>
          <div class="font-semibold text-slate-500 mb-1">{{ t("chat:approval.granted") }}</div>
          <div class="max-h-36 overflow-y-auto">
            <div v-for="g in grants" :key="g.key" class="elpis-approval-grant">
              <span class="flex-1 min-w-0 truncate text-slate-800" :title="g.name">{{ g.name }}</span>
              <span class="shrink-0 text-slate-500">{{ g.kind }}</span>
              <button
                type="button"
                role="menuitem"
                :title="t('common:approval_action.revoke')"
                :aria-label="t('common:approval_action.revoke_of', { what: g.name })"
                @click="revoke(g.key)"
              >
                <i class="ph ph-x" aria-hidden="true"></i>
              </button>
            </div>
          </div>
        </div>
        <div class="px-3 py-2 border-t border-slate-100 bg-slate-50 text-xs">
          <button type="button" role="menuitem" class="text-blue-600 hover:underline" @click="openSettings">
            {{ t("chat:approval.mode.settings") }}
          </button>
        </div>
      </div>
    </TransitionMenu>
  </div>
</template>
