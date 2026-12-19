<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/PlusCatalog.vue — composer "+" as a catalogue: attach, received shares, insert (skills, prompts, templates in submenus), conversation (attached secrets in a submenu, plan mode, compaction), command "/" as a shortcut. -->
<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from "vue";

import { COMPOSER_DOMAIN_KEY, PAGE_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { publishElement } from "../../../features/chat/page/element";
import {
  containsFocus,
  activeElement,
  focusFirst,
  navigateMenu,
} from "../../../features/chat/page/menu-keyboard";
import type { TemplateCatalog, PromptCatalog, SkillCatalog } from "../../../features/chat/page/types";
import { secretSummary } from "../../../features/secrets/format";
import { t } from "../../../platform/i18n";
import type { TextKey } from "../../../platform/i18n";
import TransitionMenu from "../../common/TransitionMenu.vue";
import ReceivedShares from "./ReceivedShares.vue";

type SubMenu = "skills" | "prompts" | "templates" | "secrets";
type SubEntry = { id: SubMenu; label: TextKey; icon: string; command: string };

const emit = defineEmits<{ anchor: [el: HTMLDivElement | null] }>();
const comp = useDomain(COMPOSER_DOMAIN_KEY);
const p = useDomain(PAGE_DOMAIN_KEY);
publishElement(useTemplateRef<HTMLDivElement>("anchor"), (el) => emit("anchor", el));
const btn = useTemplateRef<HTMLButtonElement>("button");
const menu = useTemplateRef<HTMLDivElement>("menu");
const subMenu: { el: HTMLDivElement | null } = { el: null };
const submenu = ref<SubMenu | null>(null);

// Secrets stay attached to the conversation, not the message: filed under "Conversation", before plan mode.
const SECTIONS: readonly { title: TextKey; entries: readonly SubEntry[] }[] = [
  {
    title: "chat:page.catalog.insert",
    entries: [
      { id: "skills", label: "chat:page.catalog.skills", icon: "ph-graduation-cap", command: "/skills" },
      {
        id: "prompts",
        label: "chat:page.catalog.prompts",
        icon: "ph-bookmark-simple",
        command: "/prompt",
      },
      {
        id: "templates",
        label: "chat:page.catalog.templates",
        icon: "ph-brackets-curly",
        command: "/template",
      },
    ],
  },
  {
    title: "chat:page.catalog.chat",
    entries: [{ id: "secrets", label: "chat:page.catalog.secrets", icon: "ph-key", command: "/secret" }],
  },
];

const skills = computed(() => {
  const seen = new Set<string>();
  return (comp.catalogueSkills ?? []).filter((s) => s.name && !seen.has(s.name) && seen.add(s.name));
});
const prompts = computed(() => (comp.cataloguePrompts ?? []).filter((pr) => !pr.shared));
const templates = computed(() => comp.templatesAll ?? []);
const secrets = computed(() => comp.secretsMenu ?? []);
// List never read: skeleton rows instead of a false "None …".
const known = computed<Record<SubMenu, boolean>>(() => ({
  skills: comp.catalogueSkills !== null,
  prompts: comp.cataloguePrompts !== null,
  templates: comp.templatesAll !== null,
  secrets: comp.secretsMenu !== null,
}));
const SKELETON = ["w-40", "w-32", "w-24"] as const;
const pinned = computed(() => new Set(comp.pinnedSkills.map((s) => s.name)));
const attached = computed(() => new Set(comp.secretsAttaches.map((s) => s.id)));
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

function openSub(id: SubMenu, keyboard: boolean): void {
  submenu.value = submenu.value === id && !keyboard ? null : id;
  if (submenu.value === "secrets") comp.openSecretsMenu();
  else if (submenu.value) comp.preloadCatalogue();
  if (keyboard) void nextTick(() => focusFirst(subMenu.el));
}

function onKeyMenu(e: KeyboardEvent): void {
  if (!menu.value || navigateMenu(e, menu.value)) return;
  const id = activeElement()?.dataset.sous as SubMenu | undefined;
  if (id && (e.key === "ArrowRight" || e.key === "Enter" || e.key === " ")) {
    e.preventDefault();
    openSub(id, true);
  }
}

function onKeySub(e: KeyboardEvent): void {
  e.stopPropagation();
  if (subMenu.el && navigateMenu(e, subMenu.el)) return;
  if (e.key === "ArrowLeft") {
    e.preventDefault();
    const id = submenu.value;
    submenu.value = null;
    void nextTick(() => menu.value?.querySelector<HTMLElement>(`[data-sous="${id}"]`)?.focus());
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

function toggleSkill(s: SkillCatalog): void {
  if (pinned.value.has(s.name)) comp.removePinnedSkill(s.name);
  else comp.pinnedSkills = [...comp.pinnedSkills, { name: s.name, description: s.description ?? "" }];
}

// The prompt is added to the draft (never sent): the user rereads, then decides.
function insertPrompt(pr: PromptCatalog): void {
  close();
  const draft = p.inputMessage.replace(/\s+$/, "");
  p.inputMessage = draft ? `${draft}\n\n${pr.content}` : pr.content;
  void nextTick(() => {
    const zone = p.inputRef instanceof HTMLTextAreaElement ? p.inputRef : null;
    zone?.focus();
    zone?.setSelectionRange(zone.value.length, zone.value.length);
    void p.handleInputInput();
  });
}

function insertTemplate(template: TemplateCatalog): void {
  close();
  comp.openTemplate(template);
}

function newTemplate(): void {
  close();
  comp.newTemplate();
}

function togglePlan(): void {
  if (!comp.isStreaming) comp.setPlanMode(!comp.planMode);
}

function compact(): void {
  if (!canCompact.value) return;
  close();
  comp.manualCompress();
}

const ITEM =
  "w-full text-left px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-100 focus:bg-slate-100 focus:outline-none rounded-lg flex items-center gap-2.5 transition-colors disabled:opacity-50 aria-disabled:opacity-50";
const SHORTCUT = "ml-auto font-mono text-[11px] text-slate-500";
const PLAN_COMMAND = "/plan";
const COMPACT_COMMAND = "/compact";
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

        <template v-for="section in SECTIONS" :key="section.title">
          <div class="h-px bg-slate-100 my-1" role="separator"></div>
          <div class="px-3 pt-0.5 pb-0.5 text-xs font-semibold text-slate-500" aria-hidden="true">
            {{ t(section.title) }}
          </div>
          <div v-for="it in section.entries" :key="it.id" class="relative">
            <button
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              :aria-expanded="submenu === it.id ? 'true' : 'false'"
              :data-sous="it.id"
              :class="[ITEM, submenu === it.id ? 'bg-slate-100' : '']"
              @click.stop="openSub(it.id, false)"
            >
              <i class="ph text-slate-500 text-base" :class="it.icon" aria-hidden="true"></i>
              <span class="flex-1">{{ t(it.label) }}</span>
              <kbd :class="SHORTCUT">{{ it.command }}</kbd>
              <i class="ph ph-caret-right text-[11px] text-slate-500" aria-hidden="true"></i>
            </button>
            <TransitionMenu up>
              <div
                v-if="submenu === it.id"
                :ref="(el) => (subMenu.el = el as HTMLDivElement | null)"
                role="menu"
                :aria-label="t(it.label)"
                class="menu-ancre-gauche absolute left-full bottom-0 ml-1 w-60 max-w-[70vw] max-h-72 overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-xl z-[60] p-1.5 space-y-0.5"
                :data-sous-menu="it.id"
                @keydown="onKeySub"
              >
                <template v-if="!known[it.id]">
                  <span class="sr-only" role="status">{{ t("common:states.loading") }}</span>
                  <div v-for="l in SKELETON" :key="l" class="px-3 py-2" aria-hidden="true">
                    <span class="block h-3 rounded bg-slate-100" :class="l"></span>
                  </div>
                </template>
                <template v-else-if="it.id === 'skills'">
                  <button
                    v-for="s in skills"
                    :key="s.name"
                    type="button"
                    role="menuitemcheckbox"
                    :aria-checked="pinned.has(s.name) ? 'true' : 'false'"
                    :title="s.description"
                    :class="ITEM"
                    @click.stop="toggleSkill(s)"
                  >
                    <span
                      class="w-4 h-4 rounded border flex items-center justify-center shrink-0"
                      :class="pinned.has(s.name) ? 'bg-blue-600 border-blue-600' : 'border-slate-300'"
                      aria-hidden="true"
                    >
                      <i v-if="pinned.has(s.name)" class="ph ph-check text-white text-[10px]"></i>
                    </span>
                    <span class="font-mono text-xs truncate">{{ s.name }}</span>
                  </button>
                  <div v-if="!skills.length" class="px-3 py-2 text-xs text-slate-500">
                    {{ t("chat:page.catalog.no_skills") }}
                  </div>
                </template>
                <template v-else-if="it.id === 'prompts'">
                  <button
                    v-for="pr in prompts"
                    :key="pr.id"
                    type="button"
                    role="menuitem"
                    :title="pr.content"
                    :class="ITEM"
                    @click.stop="insertPrompt(pr)"
                  >
                    <span class="truncate">{{ pr.title || pr.content }}</span>
                  </button>
                  <div v-if="!prompts.length" class="px-3 py-2 text-xs text-slate-500">
                    {{ t("chat:page.catalog.no_prompts") }}
                  </div>
                </template>
                <template v-else-if="it.id === 'secrets'">
                  <button
                    v-for="s in secrets"
                    :key="s.id"
                    type="button"
                    role="menuitemcheckbox"
                    :aria-checked="attached.has(s.id) ? 'true' : 'false'"
                    :title="secretSummary(s)"
                    :class="ITEM"
                    @click.stop="comp.toggleSecret(s)"
                  >
                    <span
                      class="w-4 h-4 rounded border flex items-center justify-center shrink-0"
                      :class="attached.has(s.id) ? 'bg-blue-600 border-blue-600' : 'border-slate-300'"
                      aria-hidden="true"
                    >
                      <i v-if="attached.has(s.id)" class="ph ph-check text-white text-[10px]"></i>
                    </span>
                    <span class="font-mono text-xs truncate">{{ s.name }}</span>
                  </button>
                  <div v-if="!secrets.length" class="px-3 py-2 text-xs text-slate-500">
                    {{ t("chat:page.catalog.no_secrets") }}
                  </div>
                </template>
                <template v-else>
                  <button
                    v-for="template in templates"
                    :key="template.name"
                    type="button"
                    role="menuitem"
                    :title="template.name"
                    :class="ITEM"
                    @click.stop="insertTemplate(template)"
                  >
                    <span class="truncate">{{ template.title || template.name }}</span>
                  </button>
                  <button type="button" role="menuitem" :class="ITEM" @click.stop="newTemplate">
                    <i class="ph ph-plus text-slate-500" aria-hidden="true"></i>
                    {{ t("chat:composer.slash.template.new") }}
                  </button>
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
          <span
            class="w-4 h-4 rounded border flex items-center justify-center shrink-0"
            :class="comp.planMode ? 'bg-blue-600 border-blue-600' : 'border-slate-300'"
            aria-hidden="true"
          >
            <i v-if="comp.planMode" class="ph ph-check text-white text-[10px]"></i>
          </span>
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
      </div>
    </TransitionMenu>

    <ReceivedShares />
  </div>
</template>
