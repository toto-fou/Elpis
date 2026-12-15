<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/skills/SkillsTab.vue — Settings Skills tab: Global and Personal parts, tree list per scope, detail, form, import (zip, folder, SKILL.md) and file drop. -->
<script setup lang="ts">
import { computed, watch } from "vue";

import AssistantButton from "../common/AssistantButton.vue";
import TransitionMenu from "../common/TransitionMenu.vue";
import { useSettingsDomain } from "../../features/settings/domain";
import { currentSection } from "../../features/settings/sections";
import { SCOPES_OF_PART, partOfScope, scopeLabel } from "../../features/skills/tree";
import type { SkillsPart } from "../../features/skills/tree";
import { useSkillsDomain } from "../../features/skills/domain";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import SkillNode from "./SkillNode.vue";

const ks = useSkillsDomain();
const SLUG_EXAMPLE = "<slug>/SKILL.md";
const BODY_VIEWS = {
  rendered: "skills:tab.view.rendered",
  source: "skills:tab.view.source",
} as const satisfies Record<string, TextKey>;
const GROUP_TITLES = {
  user: "skills:group.user",
  learned: "skills:group.learned",
  global: "skills:group.global",
} as const satisfies Record<string, TextKey>;
const rg = useSettingsDomain();
const section = computed(() => currentSection(rg, "skills"));
const currentPart = computed<SkillsPart>(() => (section.value?.id === "perso" ? "perso" : "global"));
const otherPart = computed<SkillsPart>(() => (currentPart.value === "perso" ? "global" : "perso"));
const scopesOfPart = computed(() => SCOPES_OF_PART[currentPart.value]);
const groupCount = computed(() => scopesOfPart.value.filter((p) => ks.filteredByScope[p].length > 0).length);

const countIn = (p: SkillsPart): number =>
  SCOPES_OF_PART[p].reduce((n, scopeKey) => n + ks.filteredByScope[scopeKey].length, 0);
const totalPart = computed(() => countIn(currentPart.value));
const totalOther = computed(() => countIn(otherPart.value));

function showPart(p: SkillsPart): void {
  rg.settingsSections["skills"] = p;
}

// A skill opened, created or imported shows the part it is in.
watch(
  () => ks.shownScope,
  (m) => {
    if (m) showPart(partOfScope(m.scope));
  },
);

/** New skill: in Global, an admin starts on the instance scope. */
function newSkill(): void {
  ks.startCreate();
  if (currentPart.value === "global" && ks.editableScopes.includes("global")) ks.skillForm.scope = "global";
}

function setImportBtn(el: unknown): void {
  ks.importMenuBtn = (el as HTMLElement | null) ?? null;
}
</script>

<!-- eslint-disable vue/no-v-html -- skill Markdown, rendered by the chat engine (sanitised by DOMPurify). -->
<template>
  <div
    v-if="ks.settingsTab === 'skills'"
    role="region"
    :aria-label="t('skills:tab.region')"
    class="flex-1 min-h-0 flex flex-col relative bg-white"
    @dragenter="ks.onSkillsDragEnter"
    @dragover.prevent="ks.onSkillsDragOver"
    @dragleave="ks.onSkillsDragLeave"
    @drop.prevent="ks.onSkillsDrop"
  >
    <!-- Drag-and-drop overlay — plain v-if (reduced-motion-proof), SCOPED to the tab -->
    <div
      v-if="ks.skillsDragOver"
      class="absolute inset-0 z-10 pointer-events-none flex items-center justify-center"
      style="
        background: color-mix(
          in srgb,
          var(--surface) 62%,
          color-mix(in srgb, var(--accent) 30%, transparent)
        );
      "
    >
      <div class="bg-white border-2 border-dashed border-blue-500 rounded-xl px-8 py-6 text-center shadow-xl">
        <i class="ph ph-download-simple text-3xl text-blue-600 block mb-2"></i>
        <p class="text-sm font-semibold text-slate-800">{{ t("skills:tab.drop_title") }}</p>
        <p class="text-xs text-slate-500 mt-1">{{ t("skills:tab.drop_hint") }}</p>
      </div>
    </div>

    <!-- ============ LIST VIEW (drill-down level 1) ============ v-show: the list stays mounted while the detail is open → -->
    <div v-show="!ks.skillEditMode" class="flex-1 min-h-0 flex flex-col">
      <!-- Bar: filter and actions; title and explanation are in the parts banner. -->
      <div class="elpis-skills-barre" data-skills-barre>
        <h3 class="sr-only">{{ section ? t(section.label) : "" }}</h3>
        <div class="elpis-skills-filtre">
          <i
            class="ph ph-magnifying-glass absolute left-3 top-2.5 text-slate-400 text-sm"
            aria-hidden="true"
          ></i>
          <input
            v-model="ks.skillsFilter"
            :placeholder="t('skills:tab.filter_placeholder')"
            :aria-label="t('skills:tab.filter_label')"
            class="w-full bg-slate-50 border border-slate-200 text-sm rounded-lg pl-9 pr-8 py-1.5 outline-none focus:ring-1 focus:ring-blue-500"
            @keydown.escape="ks.skillsFilter = ''"
          />
          <button
            v-if="ks.skillsFilter"
            :aria-label="t('skills:tab.filter_clear')"
            :title="t('skills:tab.filter_clear')"
            class="absolute right-1.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded flex items-center justify-center text-slate-400 hover:text-slate-700"
            @click="ks.skillsFilter = ''"
          >
            <i class="ph ph-x text-xs" aria-hidden="true"></i>
          </button>
        </div>
        <div class="flex items-center gap-1.5 shrink-0 ml-auto">
          <!-- Guided creation: opens a pre-configured chat (skill "create-a-skill" pinned + skill/fs tools) where the LLM -->
          <AssistantButton
            :title="t('skills:tab.assistant_title')"
            button-class="skl-btn skl-btn--secondary"
            @click="ks.openAssistant('skill')"
          />
          <button class="skl-btn bg-blue-600 text-white hover:bg-blue-700" @click="newSkill">
            <i class="ph ph-plus"></i> {{ t("skills:tab.new") }}
          </button>
          <!-- Import: menu with 3 sources -->
          <div class="relative" @keydown.escape="ks.closeSkillImportMenu">
            <button
              :ref="setImportBtn"
              :disabled="!!ks.skillsImporting"
              :aria-busy="ks.skillsImporting ? 'true' : 'false'"
              :aria-expanded="ks.showSkillImportMenu ? 'true' : 'false'"
              aria-haspopup="menu"
              :title="t('skills:tab.import_title')"
              class="skl-btn skl-btn--secondary"
              :class="ks.showSkillImportMenu && 'bg-slate-200'"
              @click="ks.showSkillImportMenu = !ks.showSkillImportMenu"
            >
              <i class="ph" :class="ks.skillsImporting ? 'ph-spinner animate-spin' : 'ph-upload-simple'"></i>
              {{ t("skills:tab.import") }}
              <i class="ph ph-caret-down text-[10px] text-slate-400"></i>
            </button>
            <div
              v-if="ks.showSkillImportMenu"
              class="fixed inset-0 z-40"
              @click="ks.closeSkillImportMenu"
            ></div>
            <TransitionMenu>
              <div
                v-if="ks.showSkillImportMenu"
                role="menu"
                :aria-label="t('skills:tab.import_sources')"
                class="menu-ancre-droite absolute right-0 top-full mt-1 z-50 w-72 bg-white border border-slate-200 rounded-lg shadow-xl py-1"
              >
                <label
                  role="menuitem"
                  class="skl-menu-item w-full flex items-start gap-2.5 px-3 py-2 cursor-pointer"
                >
                  <i class="ph ph-file-zip text-slate-400 text-base mt-0.5 shrink-0"></i>
                  <span class="min-w-0">
                    <span class="block text-xs font-medium text-slate-700">{{
                      t("skills:tab.import_zip")
                    }}</span>
                    <span class="block text-[11px] text-slate-500">{{
                      t("skills:tab.import_zip_hint")
                    }}</span>
                  </span>
                  <input
                    type="file"
                    accept=".zip,application/zip"
                    class="sr-only"
                    :aria-label="t('skills:tab.import_zip_label')"
                    @change="
                      ks.showSkillImportMenu = false;
                      ks.importSkillZip($event, 'user');
                    "
                  />
                </label>
                <label
                  role="menuitem"
                  class="skl-menu-item w-full flex items-start gap-2.5 px-3 py-2 cursor-pointer"
                >
                  <i class="ph ph-folder-open text-slate-400 text-base mt-0.5 shrink-0"></i>
                  <span class="min-w-0">
                    <span class="block text-xs font-medium text-slate-700">{{
                      t("skills:tab.import_folder")
                    }}</span>
                    <span class="block text-[11px] text-slate-500">{{
                      t("skills:tab.import_folder_hint")
                    }}</span>
                  </span>
                  <input
                    type="file"
                    webkitdirectory
                    class="sr-only"
                    :aria-label="t('skills:tab.import_folder_label')"
                    @change="
                      ks.showSkillImportMenu = false;
                      ks.importSkillFolder($event, 'user');
                    "
                  />
                </label>
                <label
                  role="menuitem"
                  class="skl-menu-item w-full flex items-start gap-2.5 px-3 py-2 cursor-pointer"
                >
                  <i class="ph ph-file-md text-slate-400 text-base mt-0.5 shrink-0"></i>
                  <span class="min-w-0">
                    <span class="block text-xs font-medium text-slate-700">{{
                      t("skills:tab.import_md")
                    }}</span>
                    <span class="block text-[11px] text-slate-500">{{ t("skills:tab.import_md_hint") }}</span>
                  </span>
                  <input
                    type="file"
                    accept=".md,.markdown,text/markdown"
                    class="sr-only"
                    :aria-label="t('skills:tab.import_md_label')"
                    @change="
                      ks.showSkillImportMenu = false;
                      ks.importSkillMd($event, 'user');
                    "
                  />
                </label>
              </div>
            </TransitionMenu>
          </div>
          <button
            :title="t('skills:tab.refresh')"
            class="skl-btn skl-btn--ghost skl-btn--icon"
            @click="ks.loadAllSkills()"
          >
            <i class="ph ph-arrow-clockwise" :class="ks.skillsLoading && 'animate-spin'"></i>
          </button>
        </div>
      </div>

      <div class="flex-1 overflow-y-auto px-6 pb-4 custom-scrollbar">
        <p
          v-if="ks.skillsFilter.trim() && totalPart > 0"
          aria-live="polite"
          class="text-[11px] text-slate-500 px-1 mb-2"
        >
          {{ t("skills:tab.results", { count: totalPart }) }}
        </p>
        <!-- Personal part empty: the state that TEACHES the 3 entry points -->
        <div
          v-if="
            currentPart === 'perso' &&
            ks.noPersonalSkills &&
            !ks.skillsLoading &&
            !ks.skillsError &&
            !ks.skillsFilter.trim()
          "
          class="text-center py-6 px-2"
        >
          <i class="ph ph-graduation-cap text-slate-300 text-3xl block mb-2"></i>
          <p class="text-sm font-medium text-slate-600 mb-1">{{ t("skills:tab.empty_personal") }}</p>
          <p class="text-xs text-slate-500 mb-3">{{ t("skills:tab.empty_personal_hint") }}</p>
          <div class="flex items-center justify-center gap-2">
            <button class="skl-btn bg-blue-600 text-white hover:bg-blue-700" @click="ks.startCreate">
              {{ t("skills:tab.create_skill") }}
            </button>
            <AssistantButton button-class="skl-btn skl-btn--secondary" @click="ks.openAssistant('skill')" />
            <button class="skl-btn skl-btn--secondary" @click="ks.showSkillImportMenu = true">
              {{ t("skills:tab.import_ellipsis") }}
            </button>
          </div>
        </div>
        <!-- first load: STATIC skeleton (calm register, reduced-motion-proof) -->
        <div v-if="ks.skillsLoading && ks.totalSkillsCount === 0" aria-busy="true" class="pt-1 space-y-5">
          <span class="sr-only">{{ t("skills:tab.loading") }}</span>
          <div v-for="g in 2" :key="g" aria-hidden="true">
            <div class="skl-skeleton h-3 w-16 mb-2"></div>
            <div class="space-y-1.5">
              <div v-for="i in 4" :key="i" class="skl-skeleton h-8 w-full"></div>
            </div>
          </div>
        </div>
        <!-- error -->
        <div v-else-if="ks.skillsError" class="text-center py-10">
          <i class="ph ph-warning text-amber-500 text-2xl block mb-2"></i>
          <p class="text-sm text-slate-500">{{ ks.skillsError }}</p>
          <button class="skl-btn skl-btn--secondary mt-3" @click="ks.loadAllSkills()">
            {{ t("common:actions.retry") }}
          </button>
        </div>
        <!-- filter with no match (distinct from empty: icon + hint) -->
        <div v-else-if="ks.skillsFilter.trim() && totalPart === 0" class="text-center py-10 px-2">
          <i class="ph ph-magnifying-glass text-slate-300 text-3xl block mb-2"></i>
          <p class="text-sm font-medium text-slate-600 mb-1">
            {{ t("skills:tab.no_match", { filter: ks.skillsFilter.trim() }) }}
          </p>
          <p class="text-xs text-slate-500 mb-3">{{ t("skills:tab.no_match_hint") }}</p>
          <div class="flex items-center justify-center gap-2">
            <button
              v-if="totalOther > 0"
              class="skl-btn skl-btn--secondary"
              data-skills-autre-partie
              @click="showPart(otherPart)"
            >
              {{
                t("skills:tab.in_other_part", {
                  count: totalOther,
                  part: t(otherPart === "perso" ? "skills:group.user" : "skills:group.global"),
                })
              }}
            </button>
            <button class="skl-btn skl-btn--secondary" @click="ks.skillsFilter = ''">
              {{ t("skills:tab.filter_clear") }}
            </button>
          </div>
        </div>
        <p
          v-else-if="currentPart === 'global' && totalPart === 0"
          class="text-center text-sm text-slate-500 py-10 px-2"
        >
          {{ t("skills:tab.none_global") }}
        </p>

        <!-- grouped: real tree (active search → flat list of matches) -->
        <template v-else>
          <div v-for="scope in scopesOfPart" :key="scope">
            <div v-if="ks.filteredByScope[scope] && ks.filteredByScope[scope].length" class="mt-3 first:mt-0">
              <div
                v-if="groupCount > 1"
                class="text-[11px] font-semibold text-slate-500 px-1 mb-1.5 flex items-center gap-1.5"
              >
                {{ t(GROUP_TITLES[scope]) }}
                <span class="text-slate-400 font-normal">({{ ks.filteredByScope[scope].length }})</span>
              </div>
              <!-- Search: matches flat (the tree would hide children of unmatched parents) -->
              <div v-if="ks.skillsFilter.trim()">
                <button
                  v-for="sk in ks.filteredByScope[scope]"
                  :key="scope + '/' + (sk.id || sk.name)"
                  class="w-full min-w-0 text-left px-2.5 py-2 rounded-lg mb-1 transition-colors group"
                  :class="
                    ks.skillDetail &&
                    (ks.skillDetail.id || ks.skillDetail.name) === (sk.id || sk.name) &&
                    (ks.skillDetail.source || 'user') === scope
                      ? 'bg-blue-50 ring-1 ring-blue-200'
                      : 'hover:bg-slate-50'
                  "
                  @click="ks.viewSkill(sk)"
                >
                  <div class="flex items-center gap-2">
                    <span class="font-mono text-sm font-medium text-slate-800 truncate flex-1">
                      <span v-if="sk.parent_id" class="text-slate-400 font-normal">{{ sk.parent_id }}/</span
                      >{{ sk.name }}
                    </span>
                    <i
                      v-if="sk.is_folder && (sk.files || []).length"
                      :title="t('skills:agent_skill')"
                      class="ph ph-paperclip text-[11px] text-slate-400 shrink-0"
                    ></i>
                    <span
                      v-if="sk.domain && (sk.depth || 0) === 0"
                      class="text-[10px] text-slate-400 font-mono shrink-0"
                      >{{ sk.domain }}</span
                    >
                  </div>
                  <p class="text-[11px] text-slate-500 mt-0.5 truncate">
                    {{ sk.description || t("skills:no_description") }}
                  </p>
                </button>
              </div>
              <!-- Tree: domains → skills → sub-skills → files/scripts -->
              <ul
                v-else
                role="tree"
                :aria-label="t('skills:tab.tree_label', { scope: scopeLabel(scope) })"
                class="space-y-0.5"
              >
                <SkillNode
                  v-for="n in ks.skillsTreeByScope[scope]"
                  :key="n.key"
                  :node="n"
                  :selected-key="ks.selectedNodeKey"
                  :active-file-key="ks.activeFileNodeKey"
                  :collapsed="ks.collapsedSkills"
                  @select-skill="ks.viewSkill"
                  @open-file="ks.onTreeOpenFile"
                  @toggle="ks.toggleCollapse"
                ></SkillNode>
              </ul>
            </div>
          </div>
        </template>
      </div>
    </div>

    <!-- ======== DETAIL / FORM VIEW (drill-down level 2) == full frame, plain v-if -->
    <div v-if="ks.skillEditMode" class="flex-1 min-h-0 flex flex-col">
      <!-- Back bar (aligns px-5 with the detail content) -->
      <div class="shrink-0 px-5 pt-4 pb-1">
        <button
          :aria-label="t('skills:tab.back_label')"
          class="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 px-1.5 py-1 -ml-1.5 rounded-md hover:bg-slate-100 transition-colors"
          @click="ks.backToSkillsList"
        >
          <i class="ph ph-arrow-left text-base"></i> {{ t("skills:tab.back") }}
        </button>
      </div>

      <!-- VIEW detail -->
      <div v-if="ks.skillEditMode === 'view' && ks.skillDetail" class="flex-1 flex flex-col min-h-0">
        <div class="p-5 overflow-y-auto custom-scrollbar flex-1 max-w-3xl w-full mx-auto">
          <div class="flex items-start justify-between gap-2 mb-3">
            <div class="min-w-0">
              <!-- Sub-skill breadcrumb: clickable ancestors (back up to the package) -->
              <div
                v-if="ks.skillBreadcrumb.length"
                class="flex items-center gap-1 text-[11px] font-mono text-slate-400 mb-0.5 flex-wrap"
              >
                <template v-for="p in ks.skillBreadcrumb" :key="p.id || p.name">
                  <button class="hover:text-blue-600 hover:underline" @click="ks.viewSkill(p)">
                    {{ p.name }}
                  </button>
                  <i class="ph ph-caret-right text-[9px]"></i>
                </template>
                <span class="text-slate-500">{{ ks.skillDetail.name }}</span>
              </div>
              <div class="flex items-center gap-2 flex-wrap">
                <h4 class="font-mono font-semibold text-slate-900 truncate">{{ ks.skillDetail.name }}</h4>
                <span class="skl-badge" :class="ks.skillDetail.source === 'learned' && 'skl-badge--learned'">
                  {{ ks.scopeLabel(ks.skillDetail.source || "user") }}
                </span>
                <span v-if="ks.skillDetail.origin === 'shipped'" class="skl-badge">{{
                  t("skills:tab.origin_shipped")
                }}</span>
                <span v-else-if="ks.skillDetail.origin === 'modified'" class="skl-badge">{{
                  t("skills:tab.origin_modified")
                }}</span>
              </div>
              <p class="text-xs text-slate-500 mt-1">
                {{ ks.skillDetail.description || t("skills:no_description") }}
              </p>
            </div>
          </div>

          <div class="flex flex-wrap gap-1.5 mb-3">
            <span
              v-if="ks.skillDetail.domain"
              class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-500"
              >{{ t("skills:tab.domain_chip", { domain: ks.skillDetail.domain }) }}</span
            >
            <span
              v-for="tag in ks.skillDetail.tags || []"
              :key="tag"
              class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-500"
              >#{{ tag }}</span
            >
          </div>

          <!-- Sous-skills (enfants directs) → navigation -->
          <div v-if="ks.childSkills(ks.skillDetail).length" class="mb-3">
            <div class="text-[11px] font-semibold text-slate-500 mb-1 flex items-center gap-1">
              <i class="ph ph-tree-structure text-[11px]"></i>
              {{ t("skills:tab.subskills", { count: ks.childSkills(ks.skillDetail).length }) }}
            </div>
            <div class="flex flex-wrap gap-1.5">
              <button
                v-for="c in ks.childSkills(ks.skillDetail)"
                :key="c.id || c.name"
                class="text-[11px] font-mono px-2 py-1 rounded-md bg-slate-100 text-slate-700 hover:bg-slate-200 transition-colors flex items-center gap-1"
                @click="ks.viewSkill(c)"
              >
                <i class="ph ph-arrow-bend-down-right text-[10px]"></i> {{ c.name }}
              </button>
            </div>
          </div>

          <!-- Grouped files/scripts → clickable (read) -->
          <div v-if="ks.skillDetail.is_folder && (ks.skillDetail.files || []).length" class="mb-3">
            <div class="text-[11px] font-semibold text-slate-500 mb-1 flex items-center gap-1">
              <i class="ph ph-paperclip text-[11px]"></i>
              {{ t("skills:tab.files", { count: ks.skillDetail.files.length }) }}
            </div>
            <div
              class="bg-slate-50 border border-slate-200 rounded-lg p-1.5 max-h-44 overflow-y-auto custom-scrollbar"
            >
              <button
                v-for="f in ks.skillDetail.files"
                :key="f"
                class="w-full text-left text-[11px] font-mono px-2 py-1 rounded hover:bg-white text-slate-600 truncate flex items-center gap-1.5"
                :class="
                  ks.skillFileView && ks.skillFileView.path === f
                    ? 'bg-white ring-1 ring-blue-200 text-blue-700'
                    : ''
                "
                @click="ks.openSkillFile(ks.skillDetail, f)"
              >
                <i class="ph ph-file-code text-[11px] shrink-0 text-slate-400"></i> {{ f }}
              </button>
            </div>
          </div>

          <!-- File reader (read-only) OR body of SKILL.md -->
          <div v-if="ks.skillFileView" class="mb-2">
            <div class="flex items-center gap-2 mb-1">
              <button
                class="text-[11px] text-blue-600 hover:underline flex items-center gap-1"
                @click="ks.closeSkillFile"
              >
                <i class="ph ph-arrow-left text-[10px]"></i> {{ t("skills:tab.back_to_skill") }}
              </button>
              <span class="text-[11px] font-mono text-slate-500 truncate flex-1">{{
                ks.skillFileView.path
              }}</span>
              <div
                v-if="ks.skillFileIsMd"
                class="inline-flex rounded-md border border-slate-200 overflow-hidden shrink-0"
                role="group"
                :aria-label="t('skills:tab.file_view')"
              >
                <button
                  v-for="(label, vue, i) in BODY_VIEWS"
                  :key="vue"
                  class="text-[11px] px-2 py-0.5 transition-colors"
                  :class="[
                    i ? 'border-l border-slate-200' : '',
                    ks.skillBodyView === vue
                      ? 'bg-slate-100 text-slate-800 font-medium'
                      : 'bg-white text-slate-500 hover:bg-slate-50',
                  ]"
                  @click="ks.skillBodyView = vue"
                >
                  {{ t(label) }}
                </button>
              </div>
            </div>
            <div
              v-if="ks.skillFileIsMd && ks.skillBodyView === 'rendered' && !ks.skillFileView.loading"
              class="markdown-body skl-md text-sm p-3 bg-slate-50 border border-slate-200 rounded-lg max-h-[60vh] overflow-y-auto custom-scrollbar"
              @click="ks.handleMarkdownClick"
              v-html="ks.renderMarkdown(ks.skillFileView.content)"
            ></div>
            <pre
              v-else
              class="p-3 bg-slate-900 text-slate-100 border border-slate-700 rounded-lg text-[11px] font-mono whitespace-pre-wrap break-words max-h-[60vh] overflow-y-auto custom-scrollbar"
              >{{ ks.skillFileView.loading ? "…" : ks.skillFileView.content }}</pre>
          </div>
          <div v-else>
            <div class="flex items-center justify-between mb-1">
              <span class="text-[11px] font-semibold text-slate-500 flex items-center gap-1"
                ><i class="ph ph-book-open-text text-[11px]"></i> {{ t("skills:tab.body") }}</span
              >
              <div
                class="inline-flex rounded-md border border-slate-200 overflow-hidden"
                role="group"
                :aria-label="t('skills:tab.body_view')"
              >
                <button
                  v-for="(label, vue, i) in BODY_VIEWS"
                  :key="vue"
                  class="text-[11px] px-2 py-0.5 transition-colors"
                  :class="[
                    i ? 'border-l border-slate-200' : '',
                    ks.skillBodyView === vue
                      ? 'bg-slate-100 text-slate-800 font-medium'
                      : 'bg-white text-slate-500 hover:bg-slate-50',
                  ]"
                  @click="ks.skillBodyView = vue"
                >
                  {{ t(label) }}
                </button>
              </div>
            </div>
            <div
              v-if="ks.skillBodyView === 'rendered' && (ks.skillDetail.body || '').trim()"
              class="markdown-body skl-md text-sm p-3 bg-slate-50 border border-slate-200 rounded-lg"
              @click="ks.handleMarkdownClick"
              v-html="ks.renderMarkdown(ks.skillDetail.body ?? '')"
            ></div>
            <pre
              v-else
              class="p-3 bg-slate-50 border border-slate-200 rounded-lg text-[11px] text-slate-700 font-mono whitespace-pre-wrap break-words"
              >{{ ks.skillDetail.body || t("skills:tab.body_empty") }}</pre>
          </div>
        </div>

        <!-- action bar (control height h-8, like the toolbar) -->
        <div class="border-t border-slate-200 p-3 flex items-center gap-2 shrink-0">
          <button
            :title="t('skills:tab.export_title')"
            class="skl-btn skl-btn--secondary"
            @click="ks.exportSkillZip(ks.skillDetail)"
          >
            <i class="ph ph-download-simple"></i> {{ t("skills:tab.export") }}
          </button>
          <button
            v-if="ks.canEditScope(ks.skillDetail.source || 'user')"
            class="skl-btn skl-btn--secondary"
            @click="ks.startEdit(ks.skillDetail)"
          >
            <i class="ph ph-pencil-simple"></i> {{ t("skills:tab.edit") }}
          </button>
          <button
            v-if="ks.skillDetail.source === 'learned' && ks.isSkillAdmin"
            :disabled="ks.skillsBusy"
            class="skl-btn skl-btn--secondary"
            @click="ks.promoteSkill(ks.skillDetail)"
          >
            <i class="ph ph-arrow-up"></i> {{ t("skills:tab.promote") }}
          </button>
          <button
            v-if="ks.canEditScope(ks.skillDetail.source || 'user')"
            :disabled="ks.skillsBusy"
            class="skl-btn skl-btn--danger ml-auto"
            @click="ks.deleteSkill(ks.skillDetail)"
          >
            <i class="ph ph-trash"></i> {{ t("common:actions.delete") }}
          </button>
        </div>
      </div>

      <!-- CREATE / EDIT form (.set-* kit: tokenised neutrals, blue focus) -->
      <div v-else class="flex-1 flex flex-col min-h-0">
        <div class="p-5 overflow-y-auto custom-scrollbar flex-1 space-y-2.5 max-w-3xl w-full mx-auto">
          <h4 class="font-semibold text-sm text-slate-800">
            {{ ks.skillEditMode === "edit" ? t("skills:form.edit_title") : t("skills:form.new_title") }}
          </h4>

          <!-- scope selector (only meaningful when >1 scope editable) -->
          <div>
            <label class="text-[11px] font-medium text-slate-500 block mb-1">{{
              t("skills:form.scope")
            }}</label>
            <select
              v-model="ks.skillForm.scope"
              :disabled="ks.skillEditMode === 'edit'"
              class="set-select w-full disabled:opacity-60"
            >
              <option v-for="sc in ks.editableScopes" :key="sc" :value="sc">{{ scopeLabel(sc) }}</option>
            </select>
            <p v-if="!ks.isSkillAdmin" class="text-[10px] text-slate-500 mt-1">
              {{ t("skills:form.admin_note") }}
            </p>
          </div>

          <div class="grid grid-cols-2 gap-2">
            <div>
              <label class="text-[11px] font-medium text-slate-500 block mb-1">{{
                t("skills:form.name")
              }}</label>
              <input
                v-model="ks.skillForm.name"
                :disabled="ks.skillEditMode === 'edit'"
                :placeholder="t('skills:form.name_placeholder')"
                class="set-input font-mono disabled:opacity-60"
              />
              <p v-if="ks.skillEditMode === 'create'" class="text-[10px] text-slate-500 mt-1">
                <i18next :translation="t('skills:form.slug_note')">
                  <template #slug>
                    <span class="font-mono">{{ SLUG_EXAMPLE }}</span>
                  </template>
                </i18next>
              </p>
            </div>
            <div>
              <label class="text-[11px] font-medium text-slate-500 block mb-1">{{
                t("skills:form.domain")
              }}</label>
              <input
                v-model="ks.skillForm.domain"
                :placeholder="t('skills:form.domain_placeholder')"
                :disabled="ks.skillForm._depth > 0"
                class="set-input disabled:opacity-60"
              />
              <p v-if="ks.skillForm._depth > 0" class="text-[10px] text-slate-500 mt-1">
                {{ t("skills:form.domain_inherited") }}
              </p>
            </div>
          </div>

          <div>
            <label class="text-[11px] font-medium text-slate-500 block mb-1"
              >{{ t("skills:form.description") }}
              <span class="text-slate-400">{{ t("skills:form.description_hint") }}</span></label
            >
            <input
              v-model="ks.skillForm.description"
              :placeholder="t('skills:form.description_placeholder')"
              class="set-input"
            />
          </div>

          <div>
            <label class="text-[11px] font-medium text-slate-500 block mb-1"
              >{{ t("skills:form.tags") }}
              <span class="text-slate-400">{{ t("skills:form.tags_hint") }}</span></label
            >
            <input
              v-model="ks.skillForm.tags"
              :placeholder="t('skills:form.tags_placeholder')"
              class="set-input"
            />
          </div>

          <div>
            <label class="text-[11px] font-medium text-slate-500 block mb-1">{{
              t("skills:form.body")
            }}</label>
            <textarea
              v-model="ks.skillForm.body"
              rows="14"
              :placeholder="t('skills:form.body_placeholder')"
              class="set-textarea font-mono"
            ></textarea>
          </div>
        </div>

        <!-- action bar (control height h-8, like the toolbar) -->
        <div class="border-t border-slate-200 p-3 flex items-center justify-end gap-2 shrink-0">
          <button class="skl-btn skl-btn--secondary" @click="ks.cancelEdit">
            {{ t("common:actions.cancel") }}
          </button>
          <button
            :disabled="ks.skillsBusy"
            class="skl-btn bg-blue-600 text-white hover:bg-blue-700"
            @click="ks.saveSkill"
          >
            <i class="ph" :class="ks.skillsBusy ? 'ph-spinner animate-spin' : 'ph-floppy-disk'"></i>
            {{ ks.skillEditMode === "edit" ? t("common:actions.save") : t("common:actions.create") }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
