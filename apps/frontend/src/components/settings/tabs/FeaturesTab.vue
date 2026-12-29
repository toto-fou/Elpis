<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/tabs/FeaturesTab.vue — "features" tab of Settings. -->
<script setup lang="ts">
import { computed } from "vue";

import SwitchRow from "../SwitchRow.vue";
import { useSettingsDomain } from "../../../features/settings/domain";
import { currentSection } from "../../../features/settings/sections";
import { t } from "../../../platform/i18n";

const settings = useSettingsDomain();
const section = computed(() => currentSection(settings, "features"));
const EDITOR_FONTS = ["JetBrains Mono", "Fira Code", "Cascadia Code", "Consolas", "Menlo", "Monaco"] as const;
const TAB_SIZES = [2, 4, 8] as const;

/** The Studio opens once Settings is closed (unsaved changes ask first). */
async function openStudio(): Promise<void> {
  await settings.closeSettings();
  if (!settings.showSettingsModal) settings.openStudio();
}
</script>

<template>
  <!-- eslint-disable vue/multiline-html-element-content-newline -->
  <h3 class="sr-only">{{ section ? t(section.label) : "" }}</h3>
  <div class="space-y-5 max-w-xl">
    <div v-if="section?.id === 'modules'">
      <div class="bg-slate-50 rounded-xl divide-y divide-slate-200/70">
        <SwitchRow
          v-model="settings.settings.enable_mcp"
          class="first:rounded-t-xl"
          icon="ph-plug"
          :label="t('settings:features.modules.mcp')"
          :help="t('settings:features.modules.mcp_help')"
        >
          <div
            v-if="!settings.settings.enable_mcp"
            class="text-xs text-amber-600 mt-1 flex items-start gap-1"
          >
            <i class="ph ph-warning-circle mt-px shrink-0" aria-hidden="true"></i>
            <span>{{ t("settings:features.modules.mcp_off") }}</span>
          </div>
        </SwitchRow>

        <SwitchRow
          v-if="settings.settings.image_ready"
          v-model="settings.settings.image_enabled"
          icon="ph-image"
          :label="t('settings:features.modules.images')"
          :help="t('settings:features.modules.images_help')"
          data-feat-image
        />

        <SwitchRow
          v-model="settings.settings.enable_editor"
          class="last:rounded-b-xl"
          icon="ph-cube"
          :label="t('settings:features.modules.sandbox')"
          :help="t('settings:features.modules.sandbox_help')"
        />
      </div>
    </div>

    <div v-if="section?.id === 'images' && settings.settings.image_prefs" data-feat-images>
      <div class="bg-slate-50 rounded-xl divide-y divide-slate-200/70">
        <SwitchRow
          v-if="!settings.imageStatus || settings.imageStatus.tool_enabled !== false"
          v-model="settings.settings.image_tool_enabled"
          class="first:rounded-t-xl"
          icon="ph-robot"
          :label="t('settings:features.images.by_model')"
          :title="t('settings:features.images.by_model_title')"
        />
        <div v-if="!settings.imageFixedSizes.length" class="set-row" data-pref-ratio>
          <i class="ph ph-crop text-slate-400 text-lg w-5"></i>
          <div class="flex-1 min-w-0 text-sm text-slate-800">{{ t("settings:features.images.format") }}</div>
          <div
            class="flex items-center gap-1 shrink-0"
            role="group"
            :aria-label="t('settings:features.images.format')"
          >
            <button
              v-for="r in settings.imageBaseRatios"
              :key="r"
              type="button"
              class="elpis-img-chip"
              :aria-pressed="
                settings.imageBaseRatio(settings.settings.image_prefs.ratio) === r ? 'true' : 'false'
              "
              :title="r === '1:1' ? t('settings:features.images.square') : r"
              @click="settings.setPrefRatio(r)"
            >
              <span
                class="elpis-img-ratio"
                :style="
                  settings.ratioBox(
                    settings.imageIsPortrait(settings.settings.image_prefs.ratio)
                      ? settings.imageFlipRatio(r)
                      : r,
                  )
                "
                aria-hidden="true"
              ></span>
            </button>
            <button
              type="button"
              class="elpis-img-chip elpis-img-chip--icon"
              :disabled="settings.settings.image_prefs.ratio === '1:1'"
              :aria-pressed="settings.imageIsPortrait(settings.settings.image_prefs.ratio) ? 'true' : 'false'"
              :title="t('settings:features.images.orientation')"
              :aria-label="t('settings:features.images.orientation_label')"
              @click="settings.flipPrefRatio()"
            >
              <i class="ph ph-arrows-left-right" aria-hidden="true"></i>
            </button>
          </div>
        </div>
        <div v-if="!settings.imageFixedSizes.length && settings.imageSides.length > 1" class="set-row">
          <i class="ph ph-arrows-out text-slate-400 text-lg w-5"></i>
          <div class="flex-1 min-w-0 text-sm text-slate-800">{{ t("settings:features.images.size") }}</div>
          <select
            v-model.number="settings.settings.image_prefs.side"
            class="set-select shrink-0 w-28 font-mono text-xs"
            :aria-label="t('settings:features.images.size')"
            :title="t('settings:features.images.longest_side')"
          >
            <option v-for="v in settings.imageSides" :key="v" :value="v">
              {{ t("settings:features.px", { value: v }) }}
            </option>
          </select>
        </div>
        <div v-if="settings.imageMaxN > 1" class="set-row">
          <i class="ph ph-squares-four text-slate-400 text-lg w-5"></i>
          <div class="flex-1 min-w-0 text-sm text-slate-800">{{ t("settings:features.images.count") }}</div>
          <select
            v-model.number="settings.settings.image_prefs.n"
            class="set-select shrink-0 w-28 font-mono text-xs"
            :aria-label="t('settings:features.images.count_label')"
          >
            <option v-for="k in settings.imageMaxN" :key="k" :value="k">×{{ k }}</option>
          </select>
        </div>
        <SwitchRow
          v-if="!settings.imageStatus || settings.imageStatus.enhance_enabled !== false"
          v-model="settings.settings.image_prefs.enhance"
          icon="ph-magic-wand"
          :label="t('settings:features.images.enhance')"
          :title="t('settings:features.images.enhance_title')"
        />
        <div
          v-if="settings.imageStatus && settings.imageStatus.keep_per_user"
          class="set-row last:rounded-b-xl"
          data-pref-stored
        >
          <i class="ph ph-images text-slate-400 text-lg w-5"></i>
          <div
            class="flex-1 min-w-0 text-sm text-slate-800"
            :title="t('settings:features.images.kept_title')"
          >
            {{ t("settings:features.images.kept") }}
          </div>
          <span class="text-xs text-slate-500 font-mono tabular-nums shrink-0"
            >{{ settings.imageStatus.stored || 0 }}/{{ settings.imageStatus.keep_per_user }}</span
          >
          <button type="button" class="elpis-img-chip shrink-0" data-pref-studio @click="openStudio()">
            <i class="ph ph-images-square" aria-hidden="true"></i
            ><span>{{ t("settings:features.images.studio") }}</span>
          </button>
        </div>
      </div>
    </div>

    <div v-if="section?.id === 'modules'">
      <div class="text-xs font-semibold text-slate-500 px-0.5 mb-1.5">
        {{ t("settings:features.routines.title") }}
      </div>
      <div class="bg-slate-50 rounded-xl divide-y divide-slate-200/70">
        <SwitchRow
          v-model="settings.settings.routine_tool_enabled"
          class="first:rounded-t-xl last:rounded-b-xl"
          icon="ph-clock-countdown"
          :label="t('settings:features.routines.create')"
          :title="t('settings:features.routines.create_title')"
        />
      </div>
    </div>

    <template v-if="section?.id === 'editeur'">
      <div data-feat-editor-display>
        <div class="text-xs font-semibold text-slate-500 px-0.5 mb-1.5">
          {{ t("settings:features.editor.display") }}
        </div>
        <div class="bg-slate-50 rounded-xl divide-y divide-slate-200/70">
          <div class="set-row">
            <i class="ph ph-text-aa text-slate-400 text-lg w-5"></i>
            <div class="flex-1 min-w-0 text-sm text-slate-800">
              {{ t("settings:features.editor.font_size") }}
            </div>
            <div class="shrink-0 flex items-center gap-2">
              <input
                v-model.number="settings.settings.editor_font_size"
                type="range"
                min="10"
                max="24"
                step="1"
                :aria-label="t('settings:features.editor.font_size_label')"
                class="set-range w-28"
              />
              <span
                class="text-xs font-mono tabular-nums text-blue-600 bg-white px-1.5 rounded border border-slate-200"
                >{{ t("settings:features.px", { value: settings.settings.editor_font_size || 14 }) }}</span
              >
            </div>
          </div>

          <div class="set-row">
            <i class="ph ph-text-t text-slate-400 text-lg w-5"></i>
            <div class="flex-1 min-w-0 text-sm text-slate-800">{{ t("settings:features.editor.font") }}</div>
            <select
              v-model="settings.settings.editor_font_family"
              :aria-label="t('settings:features.editor.font_label')"
              class="set-select set-control--sm shrink-0"
            >
              <option v-for="font in EDITOR_FONTS" :key="font" :value="font">{{ font }}</option>
              <option value="monospace">{{ t("settings:appearance.system") }}</option>
            </select>
          </div>

          <div class="set-row">
            <i class="ph ph-arrows-in-line-horizontal text-slate-400 text-lg w-5"></i>
            <div class="flex-1 min-w-0 text-sm text-slate-800">
              {{ t("settings:features.editor.word_wrap") }}
            </div>
            <select
              v-model="settings.settings.editor_word_wrap"
              :aria-label="t('settings:features.editor.word_wrap')"
              class="set-select set-control--sm shrink-0"
            >
              <option value="off">{{ t("settings:features.editor.wrap_off") }}</option>
              <option value="on">{{ t("settings:features.editor.wrap_on") }}</option>
              <option value="bounded">{{ t("settings:features.editor.wrap_bounded") }}</option>
            </select>
          </div>

          <div class="set-row">
            <i class="ph ph-arrow-bend-down-right text-slate-400 text-lg w-5"></i>
            <div class="flex-1 min-w-0 text-sm text-slate-800">
              {{ t("settings:features.editor.indentation") }}
            </div>
            <div class="shrink-0 flex items-center gap-1.5">
              <select
                v-model.number="settings.settings.editor_tab_size"
                :aria-label="t('settings:features.editor.indent_width')"
                class="set-select set-control--sm"
              >
                <option v-for="size in TAB_SIZES" :key="size" :value="size">{{ size }}</option>
              </select>
              <select
                v-model="settings.settings.editor_insert_spaces"
                :aria-label="t('settings:features.editor.indent_char')"
                class="set-select set-control--sm"
              >
                <option :value="true">{{ t("settings:features.editor.spaces") }}</option>
                <option :value="false">{{ t("settings:features.editor.tabs") }}</option>
              </select>
            </div>
          </div>

          <SwitchRow
            v-model="settings.settings.editor_minimap"
            icon="ph-map-trifold"
            :label="t('settings:features.editor.minimap')"
            :help="t('settings:features.editor.minimap_help')"
          />

          <SwitchRow
            v-model="settings.settings.editor_line_numbers"
            class="last:rounded-b-xl"
            icon="ph-list-numbers"
            :label="t('settings:features.editor.line_numbers')"
          />
        </div>
      </div>

      <div data-feat-editor-behavior>
        <div class="text-xs font-semibold text-slate-500 px-0.5 mb-1.5">
          {{ t("settings:features.editor.behavior") }}
        </div>
        <div class="bg-slate-50 rounded-xl divide-y divide-slate-200/70">
          <SwitchRow
            v-model="settings.settings.auto_open_editor_on_write"
            class="first:rounded-t-xl"
            icon="ph-magic-wand"
            :label="t('settings:features.editor.auto_open')"
            :help="t('settings:features.editor.auto_open_help')"
          />

          <SwitchRow
            v-model="settings.settings.enable_preview"
            icon="ph-eye"
            :label="t('settings:features.editor.preview')"
            :help="t('settings:features.editor.preview_help')"
          />

          <SwitchRow
            v-model="settings.settings.editor_edit_highlight"
            icon="ph-highlighter"
            :label="t('settings:features.editor.highlight')"
            :help="t('settings:features.editor.highlight_help')"
          />

          <div class="set-row">
            <i class="ph ph-floppy-disk text-slate-400 text-lg w-5"></i>
            <div class="flex-1 min-w-0 text-sm text-slate-800">
              {{ t("settings:features.editor.auto_save") }}
            </div>
            <select
              v-model="settings.settings.editor_auto_save"
              :aria-label="t('settings:features.editor.auto_save')"
              class="set-select set-control--sm shrink-0"
            >
              <option value="off">{{ t("settings:features.editor.save_off") }}</option>
              <option value="30s">{{ t("settings:features.editor.save_30s") }}</option>
              <option value="1min">{{ t("settings:features.editor.save_1min") }}</option>
              <option value="2min">{{ t("settings:features.editor.save_2min") }}</option>
              <option value="on_blur">{{ t("settings:features.editor.save_on_blur") }}</option>
            </select>
          </div>

          <SwitchRow
            v-model="settings.settings.editor_follow_active"
            icon="ph-crosshair"
            :label="t('settings:features.editor.follow')"
            :help="t('settings:features.editor.follow_help')"
          />

          <SwitchRow
            v-model="settings.settings.editor_persist_tabs"
            class="last:rounded-b-xl"
            icon="ph-browsers"
            :label="t('settings:features.editor.remember_tabs')"
            :help="t('settings:features.editor.remember_tabs_help')"
          />
        </div>
      </div>
    </template>

    <p v-if="section?.id === 'modules'" class="text-xs text-slate-500">
      <i class="ph ph-info text-slate-400 align-middle mr-1" aria-hidden="true"></i
      ><i18next :translation="t('settings:features.modules.note')">
        <template #memory>
          <button
            class="underline underline-offset-2 hover:text-slate-700 transition-colors"
            @click="
              settings.settingsTab = 'memory';
              settings.loadUserMemory();
            "
          >
            {{ t("settings:features.modules.memory_link") }}
          </button>
        </template>
        <template #agents>
          <button
            class="underline underline-offset-2 hover:text-slate-700 transition-colors"
            @click="settings.openSettingsTab('agents')"
          >
            {{ t("settings:features.modules.agents_link") }}
          </button>
        </template>
      </i18next>
    </p>
  </div>
</template>
