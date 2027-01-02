<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/SettingsModal.vue — template migrated from includes/modals/settings.html. -->
<script setup lang="ts">
import { computed, watchEffect } from "vue";

import { useSettingsDomain } from "../../features/settings/domain";
import { LEGACY_TABS } from "../../features/settings/rail";
import { currentSection, sectionLock } from "../../features/settings/sections";
import ImageCropper from "../common/ImageCropper.vue";
import SkillsTab from "../skills/SkillsTab.vue";
import AppearanceTab from "./tabs/AppearanceTab.vue";
import LanguageTab from "./tabs/LanguageTab.vue";
import ApprovalsTab from "./tabs/ApprovalsTab.vue";
import ArchivesTab from "./tabs/ArchivesTab.vue";
import ChatTab from "./tabs/ChatTab.vue";
import CompactionTab from "./tabs/CompactionTab.vue";
import ConnectorsTab from "./tabs/ConnectorsTab.vue";
import ConnectionsTab from "./tabs/ConnectionsTab.vue";
import FeaturesTab from "./tabs/FeaturesTab.vue";
import MemoryTab from "./tabs/MemoryTab.vue";
import ModelsTab from "./tabs/ModelsTab.vue";
import ProfileTab from "./tabs/ProfileTab.vue";
import PromptsTab from "./tabs/PromptsTab.vue";
import SandboxTab from "./tabs/SandboxTab.vue";
import SecretsTab from "./tabs/SecretsTab.vue";
import UsageTab from "./tabs/UsageTab.vue";
import SettingsRail from "./SettingsRail.vue";
import SettingsSubmenu from "./SettingsSubmenu.vue";
import { t } from "../../platform/i18n";

const settings = useSettingsDomain();
const section = computed(() => currentSection(settings, settings.settingsTab));
const lock = computed(() => section.value && sectionLock(settings, settings.settingsTab, section.value.id));

// A legacy tab id set directly leads to its new section.
watchEffect(() => {
  const previous = LEGACY_TABS[settings.settingsTab];
  if (!previous) return;
  settings.settingsTab = previous.tab;
  settings.settingsSections[previous.tab] = previous.section;
  void settings.loadTab(previous.tab);
});
</script>

<template>
  <!-- eslint-disable vue/multiline-html-element-content-newline -->
  <Transition name="modal">
    <div
      v-if="settings.showSettingsModal"
      data-a11y-modal
      role="dialog"
      aria-modal="true"
      :aria-label="t('settings:modal.title')"
      class="fixed inset-0 z-[5000] flex items-center justify-center bg-slate-900/80 p-4"
      @click.self="settings.closeSettings()"
    >
      <div
        :ref="
          (el) => {
            settings.settingsDialogEl = el as typeof settings.settingsDialogEl;
          }
        "
        tabindex="-1"
        class="bg-white rounded-2xl shadow-2xl ring-1 ring-slate-200 w-full max-w-4xl overflow-hidden flex flex-col h-[85vh] max-h-[780px] focus:outline-none"
      >
        <div class="px-5 py-4 border-b border-slate-100 flex justify-between items-center shrink-0">
          <div class="flex items-center gap-2.5">
            <span
              class="w-7 h-7 rounded-lg bg-slate-100 flex items-center justify-center text-slate-600"
              aria-hidden="true"
            >
              <i class="ph ph-sliders text-base" aria-hidden="true"></i>
            </span>
            <h2 class="text-base font-semibold text-slate-800">{{ t("settings:modal.title") }}</h2>
          </div>
          <div class="flex items-center gap-3 min-w-0">
            <span role="status" class="text-xs text-slate-500 flex items-center gap-1.5" data-etat-parametres>
              <template v-if="settings.settingsDirty || settings.memoryDirty">
                <span class="w-1.5 h-1.5 rounded-full shrink-0 bg-amber-500" aria-hidden="true"></span>
                {{ t("settings:unsaved_changes") }}
              </template>
            </span>
            <button
              type="button"
              :aria-label="t('settings:modal.close')"
              :title="t('common:actions.close')"
              class="w-8 h-8 shrink-0 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-700 transition-colors flex items-center justify-center"
              @click="settings.closeSettings()"
            >
              <i class="ph ph-x text-lg" aria-hidden="true"></i>
            </button>
          </div>
        </div>

        <div class="flex flex-1 min-h-0 overflow-hidden flex-col md:flex-row">
          <SettingsRail />

          <div class="elpis-reglages-corps">
            <SettingsSubmenu />

            <div
              class="flex-1 min-h-0 min-w-0 bg-white"
              :class="
                settings.settingsTab === 'skills'
                  ? 'overflow-hidden flex flex-col'
                  : 'overflow-y-auto custom-scrollbar p-6'
              "
            >
              <SkillsTab />

              <div v-if="lock" class="max-w-xl">
                <h3 class="sr-only">{{ section ? t(section.label) : "" }}</h3>
                <div role="status" class="flex flex-wrap items-center gap-3 bg-slate-50 rounded-lg p-3.5">
                  <i class="ph ph-lock-simple text-base text-slate-500" aria-hidden="true"></i>
                  <p class="flex-1 min-w-0 text-sm text-slate-700">{{ lock.reason }}</p>
                  <button
                    v-if="lock.moduleOff"
                    type="button"
                    class="text-sm text-blue-600 hover:underline"
                    @click="settings.settingsSections['features'] = 'modules'"
                  >
                    {{ t("settings:modal.view_modules") }}
                  </button>
                </div>
              </div>

              <template v-else>
                <MemoryTab v-if="settings.settingsTab === 'memory'" />

                <ConnectionsTab v-if="settings.settingsTab === 'secrets' && section?.id === 'jetons'" />

                <ConnectorsTab v-if="settings.settingsTab === 'secrets' && section?.id === 'git'" />

                <SecretsTab
                  v-if="
                    settings.settingsTab === 'secrets' && section?.id !== 'jetons' && section?.id !== 'git'
                  "
                />

                <ModelsTab v-if="settings.settingsTab === 'ai_models'" />

                <ProfileTab v-if="settings.settingsTab === 'profile'" />

                <UsageTab v-if="settings.settingsTab === 'usage'" />

                <ChatTab v-if="settings.settingsTab === 'chat'" />

                <CompactionTab v-if="settings.settingsTab === 'compaction'" />

                <AppearanceTab v-if="settings.settingsTab === 'appearance'" />
                <LanguageTab v-if="settings.settingsTab === 'language'" />

                <FeaturesTab v-if="settings.settingsTab === 'features'" />

                <PromptsTab v-if="settings.settingsTab === 'prompts'" />

                <ArchivesTab v-if="settings.settingsTab === 'archives'" />

                <ApprovalsTab v-if="settings.settingsTab === 'approvals'" />

                <SandboxTab v-if="settings.settingsTab === 'sandbox'" />
              </template>
            </div>
          </div>
        </div>
      </div>
    </div>
  </Transition>
  <ImageCropper
    :file="settings.avatarToCrop"
    :heading="t('settings:profile.avatar.crop_heading')"
    shape="round"
    file-name="avatar"
    @confirm="settings.saveAvatar"
    @cancel="settings.cancelAvatarCrop()"
    @error="settings.avatarCropError"
  />
</template>
