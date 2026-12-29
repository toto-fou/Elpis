<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/PlusCatalog.vue — composer "+" as a catalogue: attach, received shares, insert (skills, prompts, templates in submenus), conversation (attached secrets in a submenu, plan mode, compaction), all the "/" commands. -->
<script setup lang="ts">
import { computed, nextTick, shallowRef, useTemplateRef, watch } from "vue";

import type { SlashCommand, SlashRow } from "../../../features/chat/composer/slash-commands";
import { COMPOSER_DOMAIN_KEY, PAGE_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { publishElement } from "../../../features/chat/page/element";
import { containsFocus, focusFirst, navigateMenu } from "../../../features/chat/page/menu-keyboard";
import { t } from "../../../platform/i18n";
import { activeElement } from "../../../utils/focus";
import MenuBox from "../../common/MenuBox.vue";
import TransitionMenu from "../../common/TransitionMenu.vue";
import ReceivedShares from "./ReceivedShares.vue";

const emit = defineEmits<{ anchor: [el: HTMLDivElement | null] }>();
const comp = useDomain(COMPOSER_DOMAIN_KEY);
const p = useDomain(PAGE_DOMAIN_KEY);
publishElement(useTemplateRef<HTMLDivElement>("anchor"), (el) => emit("anchor", el));
const btn = useTemplateRef<HTMLButtonElement>("button");
const menu = useTemplateRef<HTMLDivElement>("menu");
const subMenu: { el: HTMLDivElement | null } = { el: null };
const submenu = shallowRef<SlashCommand | null>(null);

// The "/" commands whose list opens here too; secrets stay attached to the conversation, not the message.
const SECTIONS = [["skills", "prompt", "template"], ["secret"]].map((names) =>
  names.flatMap((name) => comp.slashCommand(name) ?? []),
);
/** `null` for a list never read: skeleton rows instead of a false "None …". */
const rows = computed(() => submenu.value?.rows?.("")?.filter((row) => !row.slashOnly) ?? null);
const SKELETON = ["w-40", "w-32", "w-24"] as const;
const canCompact = computed(() => !!comp.currentChatId && !comp.isStreaming);

let byChoice = false;
// Closed by a choice: focus goes where the action puts it (input, window), not to the "+".
function close(): void {
  byChoice = true;
  comp.showComposerPlus = false;
}

function toggle(): void {
  comp.showComposerPlus = !comp.showComposerPlus;
  if (!comp.showComposerPlus) return;
  comp.refreshInboxCount();
  // In-memory lists shown at once, re-read behind: a skill learned on the server emits no event.
  comp.preloadCatalogue(true);
  void nextTick(() => focusFirst(menu.value));
}

// Closed by Escape or an outside click while focus was in it: it returns to the "+".
watch(
  () => comp.showComposerPlus,
  (open) => {
    const choice = byChoice;
    byChoice = false;
    if (open) return;
    const hadFocus = containsFocus(menu.value);
    submenu.value = null;
    if (hadFocus && !choice) void nextTick(() => btn.value?.focus());
  },
);

function openSub(command: SlashCommand, keyboard: boolean): void {
  submenu.value = submenu.value === command && !keyboard ? null : command;
  if (submenu.value) void (command.open ?? comp.preloadCatalogue)();
  if (keyboard) void nextTick(() => focusFirst(subMenu.el));
}

function onKeyMenu(e: KeyboardEvent): void {
  if (!menu.value || navigateMenu(e, menu.value)) return;
  const command = comp.slashCommand(activeElement()?.dataset.sous ?? "");
  if (command && (e.key === "ArrowRight" || e.key === "Enter" || e.key === " ")) {
    e.preventDefault();
    openSub(command, true);
  }
}

function onKeySub(e: KeyboardEvent): void {
  e.stopPropagation();
  if (subMenu.el && navigateMenu(e, subMenu.el)) return;
  if (e.key === "ArrowLeft") {
    e.preventDefault();
    const name = submenu.value?.name;
    submenu.value = null;
    void nextTick(() => menu.value?.querySelector<HTMLElement>(`[data-sous="${name}"]`)?.focus());
  }
}

function attach(): void {
  close();
  comp.triggerFileUpload();
}

function shares(): void {
  close();
  comp.showSharedPrompts = true;
  comp.loadSharedPrompts();
  comp.refreshInboxCount();
}

/** A box leaves the menu open; a text is added to the draft (never sent): the user rereads, then decides. */
function choose(row: SlashRow): void {
  if (row.checked === undefined) close();
  if (row.text === undefined) return void row.run?.();
  const draft = p.inputMessage.replace(/\s+$/, "");
  p.inputMessage = draft ? `${draft}\n\n${row.text}` : row.text;
  void nextTick(() => {
    const zone = p.inputRef instanceof HTMLTextAreaElement ? p.inputRef : null;
    zone?.focus();
    zone?.setSelectionRange(zone.value.length, zone.value.length);
    void p.handleInputInput();
  });
}

function togglePlan(): void {
  if (!comp.isStreaming) comp.setPlanMode(!comp.planMode);
}

function compact(): void {
  if (!canCompact.value) return;
  close();
  comp.manualCompress();
}

/** In an answer to the assistant's questions, "/" is a plain text. */
const isAnswering = computed(() => !!comp.askUserPanel?.open);
function allCommands(): void {
  close();
  comp.slashOpen();
}

const ITEM =
  "w-full text-left px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-100 focus:bg-slate-100 focus:outline-none rounded-lg flex items-center gap-2.5 transition-colors disabled:opacity-50 aria-disabled:opacity-50";
const SHORTCUT = "ml-auto font-mono text-[11px] text-slate-500";
const PLAN_COMMAND = "/plan";
const COMPACT_COMMAND = "/compact";
const ALL_COMMANDS = "/";
</script>

<template>
  <div ref="anchor" class="relative flex items-center">
    <button
      ref="button"
      type="button"
      class="w-8 h-8 flex items-center justify-center text-slate-500 hover:text-blue-600 hover:bg-slate-100 rounded-lg transition-colors relative"
      :class="comp.inboxCount > 0 || comp.showComposerPlus ? 'text-blue-600' : ''"
      :title="t('chat:page.catalog.more_actions')"
      :aria-label="t('chat:page.catalog.more_actions')"
      aria-haspopup="menu"
      :aria-expanded="comp.showComposerPlus ? 'true' : 'false'"
      data-catalogue-plus
      @click.prevent="toggle"
    >
      <i class="ph ph-plus text-lg" aria-hidden="true"></i>
      <span
        v-if="comp.inboxCount > 0 && !comp.showComposerPlus"
        class="absolute -top-1 -right-1 min-w-[16px] h-4 bg-red-500 text-white text-[10px] font-bold rounded-full flex items-center justify-center px-1 leading-none shadow-sm"
        :aria-label="t('chat:page.catalog.shares_count', { count: comp.inboxCount })"
        >{{ comp.inboxCount > 99 ? "99+" : comp.inboxCount }}</span
      >
    </button>

    <TransitionMenu up>
      <div
        v-if="comp.showComposerPlus && !comp.showSharedPrompts"
        ref="menu"
        role="menu"
        :aria-label="t('chat:page.catalog.more_actions')"
        class="menu-ancre-gauche absolute bottom-full left-0 mb-2 w-64 bg-white border border-slate-200 rounded-xl shadow-xl z-50 p-1.5 space-y-0.5"
        @keydown="onKeyMenu"
      >
        <button type="button" role="menuitem" :class="ITEM" @click.stop="attach">
          <i class="ph ph-paperclip text-slate-500 text-base" aria-hidden="true"></i>
          <span class="flex-1">{{ t("chat:page.catalog.attach") }}</span>
        </button>
        <button type="button" role="menuitem" :class="ITEM" @click.stop="shares">
          <i class="ph ph-tray text-slate-500 text-base" aria-hidden="true"></i>
          <span class="flex-1">{{ t("chat:page.received_shares.title") }}</span>
          <span
            v-if="comp.inboxCount > 0"
            class="ml-auto bg-red-500 text-white text-[10px] font-bold rounded-full px-1.5 leading-[14px] min-w-[16px] text-center"
            >{{ comp.inboxCount > 99 ? "99+" : comp.inboxCount }}</span
          >
        </button>

        <template v-for="(section, i) in SECTIONS" :key="i">
          <div class="h-px bg-slate-100 my-1" role="separator"></div>
          <div class="px-3 pt-0.5 pb-0.5 text-xs font-semibold text-slate-500" aria-hidden="true">
            {{ section[0] && t(section[0].group) }}
          </div>
          <div v-for="it in section" :key="it.name" class="relative">
            <button
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              :aria-expanded="submenu === it ? 'true' : 'false'"
              :data-sous="it.name"
              :class="[ITEM, submenu === it ? 'bg-slate-100' : '']"
              @click.stop="openSub(it, false)"
            >
              <i class="ph text-slate-500 text-base" :class="it.icon" aria-hidden="true"></i>
              <span class="flex-1">{{ t(it.label) }}</span>
              <kbd :class="SHORTCUT">/{{ it.name }}</kbd>
              <i class="ph ph-caret-right text-[11px] text-slate-500" aria-hidden="true"></i>
            </button>
            <TransitionMenu up>
              <div
                v-if="submenu === it"
                :ref="(el) => (subMenu.el = el as HTMLDivElement | null)"
                role="menu"
                :aria-label="t(it.label)"
                class="menu-ancre-gauche absolute left-full bottom-0 ml-1 w-60 max-w-[70vw] max-h-72 overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-xl z-[60] p-1.5 space-y-0.5"
                :data-sous-menu="it.name"
                @keydown="onKeySub"
              >
                <template v-if="!rows">
                  <span class="sr-only" role="status">{{ t("common:states.loading") }}</span>
                  <div v-for="l in SKELETON" :key="l" class="px-3 py-2" aria-hidden="true">
                    <span class="block h-3 rounded bg-slate-100" :class="l"></span>
                  </div>
                </template>
                <template v-else>
                  <button
                    v-for="row in rows"
                    :key="row.key"
                    type="button"
                    :role="row.checked === undefined ? 'menuitem' : 'menuitemcheckbox'"
                    :aria-checked="row.checked"
                    :title="row.tip ?? row.detail ?? row.short"
                    :class="ITEM"
                    @click.stop="choose(row)"
                  >
                    <MenuBox v-if="row.checked !== undefined" :checked="row.checked" />
                    <i
                      v-else-if="row.listOnly"
                      class="ph text-slate-500"
                      :class="row.icon"
                      aria-hidden="true"
                    ></i>
                    <span class="truncate" :class="row.mono ? 'font-mono text-xs' : ''">{{ row.title }}</span>
                  </button>
                  <div v-if="!rows.length && it.empty" class="px-3 py-2 text-xs text-slate-500">
                    {{ it.empty("") }}
                  </div>
                </template>
              </div>
            </TransitionMenu>
          </div>
        </template>
        <button
          type="button"
          role="menuitemcheckbox"
          :aria-checked="comp.planMode ? 'true' : 'false'"
          :aria-disabled="comp.isStreaming ? 'true' : undefined"
          :title="
            comp.isStreaming ? t('chat:page.catalog.plan_unavailable') : t('chat:page.catalog.plan_title')
          "
          :class="ITEM"
          data-catalogue-plan
          @click.stop="togglePlan"
        >
          <MenuBox :checked="comp.planMode" />
          <span class="flex-1">{{ t("chat:page.catalog.plan") }}</span>
          <kbd :class="SHORTCUT">{{ PLAN_COMMAND }}</kbd>
        </button>
        <button
          type="button"
          role="menuitem"
          :aria-disabled="canCompact ? undefined : 'true'"
          :title="
            canCompact ? t('chat:page.catalog.compact_title') : t('chat:page.catalog.compact_unavailable')
          "
          :class="ITEM"
          data-catalogue-compacter
          @click.stop="compact"
        >
          <i class="ph ph-arrows-in-simple text-slate-500 text-base" aria-hidden="true"></i>
          <span class="flex-1">{{ t("chat:page.catalog.compact") }}</span>
          <kbd :class="SHORTCUT">{{ COMPACT_COMMAND }}</kbd>
        </button>
        <div v-if="!isAnswering" class="h-px bg-slate-100 my-1" role="separator"></div>
        <button
          v-if="!isAnswering"
          type="button"
          role="menuitem"
          :class="ITEM"
          data-catalogue-commandes
          @click.stop="allCommands"
        >
          <i class="ph ph-terminal text-slate-500 text-base" aria-hidden="true"></i>
          <span class="flex-1">{{ t("chat:page.catalog.all_commands") }}</span>
          <kbd :class="SHORTCUT">{{ ALL_COMMANDS }}</kbd>
        </button>
      </div>
    </TransitionMenu>

    <ReceivedShares />
  </div>
</template>
