<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/tabs/PromptsTab.vue — "prompts" tab of Settings. -->
<script setup lang="ts">
import { useSettingsDomain } from "../../../features/settings/domain";
import { t } from "../../../platform/i18n";

const TEMPLATE_COMMAND = "/template";

const settings = useSettingsDomain();
</script>

<template>
  <!-- eslint-disable vue/multiline-html-element-content-newline -->
  <div class="space-y-4 max-w-2xl">
    <div class="flex items-center justify-between gap-3">
      <div class="min-w-0">
        <h3 class="text-base font-semibold text-slate-800 mb-0.5">{{ t("settings:rail.prompts.label") }}</h3>
        <p v-if="settings.promptsView === 'saved'" class="text-xs text-slate-500" data-prompt-count>
          <template v-if="settings.promptSearch.trim()">
            {{
              t("settings:prompts.filtered", {
                shown: settings.visiblePrompts.length,
                total: settings.savedPromptsList.length,
              })
            }}
          </template>
          <template v-else>
            {{ t("settings:prompts.saved_count", { count: settings.savedPromptsList.length }) }}
          </template>
        </p>
        <p v-else class="text-xs text-slate-500" data-template-count>
          <template v-if="settings.templateSearch.trim()">
            {{
              t("settings:prompts.filtered", {
                shown: settings.visibleTemplates.length,
                total: settings.templatesList.length,
              })
            }}
          </template>
          <template v-else>
            {{ t("settings:prompts.template_count", { count: settings.templatesList.length }) }} ·
            <span class="font-mono">{{ TEMPLATE_COMMAND }}</span>
          </template>
        </p>
      </div>
      <div class="shrink-0 flex items-center gap-2">
        <div
          role="tablist"
          :aria-label="t('settings:prompts.type_label')"
          class="inline-flex bg-slate-100 rounded-lg p-0.5"
          data-prompts-view
        >
          <button
            type="button"
            role="tab"
            :aria-selected="settings.promptsView === 'saved' ? 'true' : 'false'"
            data-prompts-view-saved
            :class="
              settings.promptsView === 'saved'
                ? 'bg-white text-slate-800 shadow-sm'
                : 'text-slate-500 hover:text-slate-700'
            "
            class="px-2.5 py-1 rounded-md text-xs font-medium transition-colors"
            @click="settings.promptsView = 'saved'"
          >
            {{ t("settings:prompts.saved") }}
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="settings.promptsView === 'templates' ? 'true' : 'false'"
            data-prompts-view-templates
            :class="
              settings.promptsView === 'templates'
                ? 'bg-white text-slate-800 shadow-sm'
                : 'text-slate-500 hover:text-slate-700'
            "
            class="px-2.5 py-1 rounded-md text-xs font-medium transition-colors"
            @click="
              settings.promptsView = 'templates';
              settings.loadPromptTemplates();
            "
          >
            {{ t("settings:prompts.templates") }}
          </button>
        </div>
        <button
          :aria-label="t('settings:prompts.refresh')"
          :title="t('settings:prompts.refresh')"
          class="text-xs text-slate-500 hover:text-slate-700 px-2 py-1 rounded-md hover:bg-slate-100 transition-colors flex items-center gap-1.5"
          @click="
            settings.promptsView === 'saved' ? settings.loadSavedPrompts() : settings.loadPromptTemplates()
          "
        >
          <i class="ph ph-arrow-clockwise" aria-hidden="true"></i>
        </button>
      </div>
    </div>

    <template v-if="settings.promptsView === 'saved'">
      <div v-if="settings.savedPromptsList.length" class="flex items-center gap-2">
        <div class="relative flex-1 min-w-0">
          <i
            class="ph ph-magnifying-glass absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 text-sm pointer-events-none"
            aria-hidden="true"
          ></i>
          <input
            v-model="settings.promptSearch"
            type="search"
            data-prompt-search
            :placeholder="t('settings:prompts.search_placeholder')"
            :aria-label="t('settings:prompts.search_label')"
            class="set-input set-control--sm pl-8"
          />
        </div>
        <select
          v-model="settings.promptSort"
          data-prompt-sort
          :aria-label="t('settings:prompts.sort_label')"
          class="set-select set-control--sm shrink-0"
        >
          <option value="recent">{{ t("settings:prompts.sort.newest") }}</option>
          <option value="ancien">{{ t("settings:prompts.sort.oldest") }}</option>
          <option value="titre">{{ t("settings:prompts.sort.title") }}</option>
        </select>
      </div>

      <div v-if="settings.savedPromptsList.length === 0" class="text-center p-10 bg-slate-50 rounded-xl">
        <i class="ph ph-bookmark-simple text-3xl text-slate-300 block mb-2"></i>
        <p class="text-sm text-slate-500">{{ t("settings:prompts.none_saved") }}</p>
      </div>
      <div
        v-else-if="settings.visiblePrompts.length === 0"
        class="text-center p-8 bg-slate-50 rounded-xl"
        data-prompt-empty
      >
        <i class="ph ph-magnifying-glass text-2xl text-slate-300 block mb-2"></i>
        <p class="text-sm text-slate-500">
          {{ t("settings:prompts.no_match", { query: settings.promptSearch.trim() }) }}
        </p>
      </div>

      <div v-else class="bg-slate-50 rounded-xl divide-y divide-slate-200/70 overflow-hidden">
        <div v-for="p in settings.visiblePrompts" :key="p.id" data-prompt-item>
          <div
            class="flex items-center gap-2.5 px-3 py-2.5 group cursor-pointer hover:bg-white/60 transition-colors"
            role="button"
            tabindex="0"
            :aria-expanded="settings.promptOpen[p.id] ? 'true' : 'false'"
            @click="settings.togglePrompt(p.id)"
            @keydown.enter.prevent="settings.togglePrompt(p.id)"
            @keydown.space.prevent="settings.togglePrompt(p.id)"
          >
            <i
              class="ph ph-caret-right text-slate-400 text-sm shrink-0 transition-transform"
              :class="settings.promptOpen[p.id] ? 'rotate-90' : ''"
              aria-hidden="true"
            ></i>
            <div class="flex-1 min-w-0">
              <div class="text-sm text-slate-800 truncate">{{ p.title }}</div>

              <div
                v-if="settings.promptExcerpt(p)"
                class="text-xs text-slate-500 font-mono truncate"
                data-prompt-excerpt
              >
                {{ settings.promptExcerpt(p) }}
              </div>
            </div>
            <span
              class="text-xs text-slate-400 tabular-nums shrink-0"
              data-prompt-date
              :title="settings.promptDateFull(p.created_at)"
              >{{ settings.promptDate(p.created_at) }}</span
            >

            <div
              class="flex gap-1 shrink-0 opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto transition-opacity"
            >
              <button
                :title="t('settings:prompts.insert')"
                class="px-2 py-1 text-xs font-medium bg-white border border-slate-200 hover:bg-blue-50 hover:border-blue-200 hover:text-blue-600 text-slate-600 rounded-md flex items-center gap-1 transition-colors"
                @click.stop="settings.usePrompt(p.content)"
              >
                <i class="ph ph-arrow-bend-up-left text-xs" aria-hidden="true"></i>
                {{ t("settings:prompts.insert") }}
              </button>

              <button
                :title="t('common:actions.copy')"
                :aria-label="t('settings:prompts.copy_label')"
                data-prompt-copy
                class="w-6 h-6 flex items-center justify-center bg-white border border-slate-200 hover:bg-blue-50 hover:border-blue-200 hover:text-blue-600 text-slate-500 rounded-md transition-colors"
                @click.stop="settings.copyPrompt(p.content)"
              >
                <i class="ph ph-copy text-xs" aria-hidden="true"></i>
              </button>
              <button
                :title="t('settings:prompts.to_template')"
                :aria-label="t('settings:prompts.to_template')"
                data-prompt-to-template
                class="w-6 h-6 flex items-center justify-center bg-white border border-slate-200 hover:bg-blue-50 hover:border-blue-200 hover:text-blue-600 text-slate-500 rounded-md transition-colors"
                @click.stop="settings.templateFromPrompt(p)"
              >
                <i class="ph ph-brackets-curly text-xs" aria-hidden="true"></i>
              </button>
              <button
                :title="t('settings:prompts.share')"
                :aria-label="t('settings:prompts.share_label')"
                class="w-6 h-6 flex items-center justify-center bg-white border border-slate-200 hover:bg-blue-50 hover:border-blue-200 hover:text-blue-600 text-slate-500 rounded-md transition-colors"
                @click.stop.prevent="settings.openShareModal(p)"
              >
                <i class="ph ph-share-network text-xs" aria-hidden="true"></i>
              </button>
              <button
                :title="t('common:actions.delete')"
                :aria-label="t('settings:prompts.delete_label')"
                class="w-6 h-6 flex items-center justify-center bg-white border border-slate-200 hover:bg-red-50 hover:border-red-200 hover:text-red-600 text-slate-500 rounded-md transition-colors"
                @click.stop="settings.deleteSavedPrompt(p.id, p.title)"
              >
                <i class="ph ph-trash text-xs" aria-hidden="true"></i>
              </button>
            </div>
          </div>

          <div v-if="settings.promptOpen[p.id]" class="px-3 pb-3 pl-9" data-prompt-body>
            <pre
              class="m-0 bg-white border border-slate-200 rounded-lg p-2.5 text-[12px] leading-relaxed text-slate-700 font-mono whitespace-pre-wrap break-words max-h-72 overflow-y-auto custom-scrollbar"
              >{{ p.content }}</pre>
          </div>
        </div>
      </div>
    </template>

    <template v-else>
      <div class="flex items-center gap-2">
        <div v-if="settings.templatesList.length" class="relative flex-1 min-w-0">
          <i
            class="ph ph-magnifying-glass absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 text-sm pointer-events-none"
            aria-hidden="true"
          ></i>
          <input
            v-model="settings.templateSearch"
            type="search"
            data-template-search
            :placeholder="t('settings:prompts.template_search_placeholder')"
            :aria-label="t('settings:prompts.template_search_label')"
            class="set-input set-control--sm pl-8"
          />
        </div>
        <button
          v-if="!settings.templateForm"
          type="button"
          data-template-new
          class="ml-auto shrink-0 px-2.5 py-1.5 bg-blue-600 hover:bg-blue-700 rounded-md text-xs font-medium text-white transition-colors inline-flex items-center gap-1.5"
          @click="settings.startNewTemplate()"
        >
          <i class="ph ph-plus" aria-hidden="true"></i> {{ t("settings:prompts.new") }}
        </button>
      </div>

      <div v-if="settings.templateForm" class="bg-slate-50 rounded-xl p-3 space-y-2.5" data-template-form>
        <div class="flex gap-2">
          <div class="w-40 shrink-0">
            <label for="tpl-name" class="text-xs font-medium text-slate-500 block mb-1">{{
              t("settings:prompts.form.shortcut")
            }}</label>
            <div class="relative">
              <span
                class="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 text-xs font-mono pointer-events-none"
                aria-hidden="true"
                >/</span
              >
              <input
                id="tpl-name"
                v-model="settings.templateForm.name"
                data-template-name
                :placeholder="t('settings:prompts.form.shortcut_placeholder')"
                maxlength="40"
                autocomplete="off"
                spellcheck="false"
                class="set-input set-control--sm font-mono pl-6"
              />
            </div>
          </div>
          <div class="flex-1 min-w-0">
            <label for="tpl-title" class="text-xs font-medium text-slate-500 block mb-1">{{
              t("settings:prompts.form.title")
            }}</label>
            <input
              id="tpl-title"
              v-model="settings.templateForm.title"
              data-template-title
              :placeholder="t('settings:prompts.form.title_placeholder')"
              maxlength="120"
              class="set-input set-control--sm"
              @blur="settings.templateTitleBlur()"
            />
          </div>
        </div>
        <div>
          <div class="flex items-center justify-between mb-1">
            <label for="tpl-content" class="text-xs font-medium text-slate-500">{{
              t("settings:prompts.form.content")
            }}</label>
            <i
              class="ph ph-question text-slate-400 text-sm cursor-default"
              :title="settings.templateSyntaxHelp"
              role="img"
              :aria-label="t('settings:prompts.form.syntax_label')"
              data-template-help
            ></i>
          </div>
          <textarea
            id="tpl-content"
            v-model="settings.templateForm.content"
            rows="7"
            data-template-content
            spellcheck="false"
            :placeholder="t('settings:prompts.form.content_placeholder', { open: '{{', close: '}}' })"
            class="set-textarea font-mono text-[12px] leading-relaxed"
          ></textarea>
        </div>
        <div class="flex items-center gap-1.5 flex-wrap text-xs" data-template-vars>
          <span class="text-slate-500">{{ t("settings:prompts.form.variables") }}</span>
          <span
            v-for="v in settings.templateFormVars.vars"
            :key="'v' + v.name"
            :title="v.required ? t('settings:prompts.form.var_required', { type: v.type }) : v.type"
            class="px-1.5 py-0.5 rounded bg-white border border-slate-200 font-mono text-slate-600"
            >{{ v.name }}</span
          >
          <span
            v-for="k in settings.templateFormVars.system"
            :key="'s' + k"
            :title="t('settings:prompts.form.auto_filled')"
            class="px-1.5 py-0.5 rounded bg-blue-50 text-blue-600 font-mono"
            >{{ k }}</span
          >
          <span
            v-if="!settings.templateFormVars.vars.length && !settings.templateFormVars.system.length"
            class="text-slate-400"
            >{{ t("settings:prompts.form.none") }}</span
          >
        </div>
        <p v-if="settings.templateFormError" class="text-xs text-red-600" role="alert" data-template-error>
          {{ settings.templateFormError }}
        </p>
        <div class="flex justify-end gap-2">
          <button
            type="button"
            :disabled="settings.templateSaving"
            data-template-cancel
            class="px-2.5 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 rounded-md text-xs font-medium text-slate-600 transition-colors"
            @click="settings.cancelTemplateEdit()"
          >
            {{ t("common:actions.cancel") }}
          </button>
          <button
            type="button"
            :disabled="settings.templateSaving"
            data-template-save
            class="px-2.5 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-md text-xs font-medium text-white transition-colors inline-flex items-center gap-1.5"
            @click="settings.saveTemplate()"
          >
            <i
              class="ph"
              :class="settings.templateSaving ? 'ph-spinner-gap animate-spin' : 'ph-check'"
              aria-hidden="true"
            ></i>
            {{ t("common:actions.save") }}
          </button>
        </div>
      </div>

      <div
        v-if="!settings.templatesList.length && !settings.templateForm"
        class="text-center p-10 bg-slate-50 rounded-xl"
        data-template-empty
      >
        <i class="ph ph-brackets-curly text-3xl text-slate-300 block mb-2" aria-hidden="true"></i>
        <p class="text-sm text-slate-500">{{ t("settings:prompts.none_templates") }}</p>
      </div>
      <div
        v-else-if="settings.templatesList.length && !settings.visibleTemplates.length"
        class="text-center p-8 bg-slate-50 rounded-xl"
      >
        <i class="ph ph-magnifying-glass text-2xl text-slate-300 block mb-2" aria-hidden="true"></i>
        <p class="text-sm text-slate-500">
          {{ t("settings:prompts.template_no_match", { query: settings.templateSearch.trim() }) }}
        </p>
      </div>
      <div
        v-else-if="settings.visibleTemplates.length"
        class="bg-slate-50 rounded-xl divide-y divide-slate-200/70 overflow-hidden"
      >
        <div v-for="tpl in settings.visibleTemplates" :key="tpl.id" data-template-item>
          <div
            class="flex items-center gap-2.5 px-3 py-2.5 group cursor-pointer hover:bg-white/60 transition-colors"
            role="button"
            tabindex="0"
            :aria-expanded="settings.templateOpen[tpl.id] ? 'true' : 'false'"
            @click="settings.toggleTemplate(tpl.id)"
            @keydown.enter.prevent="settings.toggleTemplate(tpl.id)"
            @keydown.space.prevent="settings.toggleTemplate(tpl.id)"
          >
            <i
              class="ph ph-caret-right text-slate-400 text-sm shrink-0 transition-transform"
              :class="settings.templateOpen[tpl.id] ? 'rotate-90' : ''"
              aria-hidden="true"
            ></i>
            <span class="font-mono text-xs text-blue-600 shrink-0">/{{ tpl.name }}</span>
            <span class="flex-1 min-w-0 text-sm text-slate-800 truncate">{{ tpl.title }}</span>
            <span
              v-if="settings.templateVarsOf(tpl).vars.length"
              class="text-xs text-slate-400 tabular-nums shrink-0"
              :title="
                settings
                  .templateVarsOf(tpl)
                  .vars.map((v) => v.name)
                  .join(', ')
              "
              >{{ t("settings:prompts.vars_count", { n: settings.templateVarsOf(tpl).vars.length }) }}</span
            >
            <div
              class="flex gap-1 shrink-0 opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto transition-opacity"
            >
              <button
                :title="t('settings:prompts.insert')"
                data-template-insert-row
                class="px-2 py-1 text-xs font-medium bg-white border border-slate-200 hover:bg-blue-50 hover:border-blue-200 hover:text-blue-600 text-slate-600 rounded-md flex items-center gap-1 transition-colors"
                @click.stop="settings.insertTemplate(tpl)"
              >
                <i class="ph ph-arrow-bend-up-left text-xs" aria-hidden="true"></i>
                {{ t("settings:prompts.insert") }}
              </button>
              <button
                :title="t('settings:prompts.edit')"
                :aria-label="t('settings:prompts.edit_label')"
                data-template-edit
                class="w-6 h-6 flex items-center justify-center bg-white border border-slate-200 hover:bg-blue-50 hover:border-blue-200 hover:text-blue-600 text-slate-500 rounded-md transition-colors"
                @click.stop="settings.editTemplate(tpl)"
              >
                <i class="ph ph-pencil-simple text-xs" aria-hidden="true"></i>
              </button>
              <button
                :title="t('common:actions.delete')"
                :aria-label="t('settings:prompts.delete_template_label')"
                data-template-delete
                class="w-6 h-6 flex items-center justify-center bg-white border border-slate-200 hover:bg-red-50 hover:border-red-200 hover:text-red-600 text-slate-500 rounded-md transition-colors"
                @click.stop="settings.deleteTemplate(tpl)"
              >
                <i class="ph ph-trash text-xs" aria-hidden="true"></i>
              </button>
            </div>
          </div>
          <div v-if="settings.templateOpen[tpl.id]" class="px-3 pb-3 pl-9" data-template-body>
            <pre
              class="m-0 bg-white border border-slate-200 rounded-lg p-2.5 text-[12px] leading-relaxed text-slate-700 font-mono whitespace-pre-wrap break-words max-h-72 overflow-y-auto custom-scrollbar"
              >{{ tpl.content }}</pre>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>
