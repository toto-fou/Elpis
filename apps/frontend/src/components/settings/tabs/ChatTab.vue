<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/tabs/ChatTab.vue — "chat" tab of Settings: conversation (prompt, width, terminal, wake-ups, notifications), chat display, voice. -->
<script setup lang="ts">
import { computed } from "vue";

import { readChatPreferences, DISPLAY_SETTINGS } from "../../../features/settings/chat-display";
import type { DisplaySetting } from "../../../features/settings/chat-display";
import { useSettingsDomain } from "../../../features/settings/domain";
import { currentSection } from "../../../features/settings/sections";
import { t } from "../../../platform/i18n";
import type { TextKey } from "../../../platform/i18n";

const settings = useSettingsDomain();
const section = computed(() => currentSection(settings, "chat"));
// Shown values: read normalized (defaults included); a choice writes the key, saved like the other settings.
const prefs = computed(() => readChatPreferences(settings.settings));
function choose(r: DisplaySetting, value: string): void {
  (settings.settings as Record<string, unknown>)[r.key] = value;
}
</script>

<template>
  <!-- eslint-disable vue/multiline-html-element-content-newline -->
  <h3 class="sr-only">{{ section ? t(section.label) : "" }}</h3>
  <div class="space-y-5 max-w-xl">
    <template v-if="section?.id === 'conversation'">
      <div>
        <label class="block text-xs font-medium text-slate-600 mb-1.5">{{
          t("settings:chat.system_prompt")
        }}</label>
        <textarea
          v-model="settings.settings.system_prompt"
          rows="4"
          :placeholder="t('settings:chat.system_prompt_placeholder')"
          class="set-textarea"
        ></textarea>
      </div>

      <div
        class="bg-slate-50 rounded-lg p-3.5"
        :class="settings.settings.skin === 'llamacpp' ? 'opacity-50' : ''"
      >
        <div class="flex justify-between items-center mb-2">
          <span class="text-sm text-slate-700">{{ t("settings:chat.width") }}</span>
          <span class="text-xs font-mono text-blue-600 bg-white px-2 py-0.5 rounded border border-slate-200"
            >{{ settings.settings.chat_width }}%</span
          >
        </div>
        <input
          v-model.number="settings.settings.chat_width"
          type="range"
          min="30"
          max="100"
          step="5"
          :disabled="settings.settings.skin === 'llamacpp'"
          class="set-range w-full"
        />
        <p v-if="settings.settings.skin === 'llamacpp'" class="text-xs text-slate-500 mt-1.5">
          {{ t("settings:chat.width_fixed") }}
        </p>
      </div>

      <div class="bg-slate-50 rounded-xl">
        <label class="set-row cursor-pointer hover:bg-white/60 transition-colors rounded-xl">
          <i class="ph ph-terminal-window text-slate-400 text-lg w-5"></i>
          <div class="flex-1 min-w-0">
            <div class="text-sm text-slate-800">{{ t("settings:chat.live_terminal.label") }}</div>
            <div class="text-xs text-slate-500">
              {{ t("settings:chat.live_terminal.help") }}
            </div>
          </div>
          <div class="relative inline-flex items-center shrink-0">
            <input
              v-model="settings.settings.live_shell_enabled"
              type="checkbox"
              class="sr-only peer"
              @change="settings.persistLiveShell"
            />
            <div class="set-switch-track peer-checked:bg-blue-600 peer-checked:border-blue-600"></div>
          </div>
        </label>
      </div>

      <div class="bg-slate-50 rounded-xl">
        <label class="set-row cursor-pointer hover:bg-white/60 transition-colors rounded-xl">
          <i class="ph ph-timer text-slate-400 text-lg w-5"></i>
          <div class="flex-1 min-w-0">
            <div class="text-sm text-slate-800">{{ t("settings:chat.wake.label") }}</div>
            <div class="text-xs text-slate-500">
              {{ t("settings:chat.wake.help") }}
            </div>
          </div>
          <div class="relative inline-flex items-center shrink-0">
            <input
              v-model="settings.settings.jobs_wake"
              type="checkbox"
              data-jobs-wake
              class="sr-only peer"
              @change="settings.persistJobsWake"
            />
            <div class="set-switch-track peer-checked:bg-blue-600 peer-checked:border-blue-600"></div>
          </div>
        </label>
      </div>

      <div class="bg-slate-50 rounded-xl">
        <label
          class="set-row transition-colors rounded-xl"
          :class="
            settings.notifyOSSupported && settings.notifyOSSecure
              ? 'cursor-pointer hover:bg-white/60'
              : 'opacity-50 cursor-not-allowed'
          "
        >
          <i class="ph ph-bell-ringing text-slate-400 text-lg w-5"></i>
          <div class="flex-1 min-w-0">
            <div class="text-sm text-slate-800">{{ t("settings:chat.os_notifications.label") }}</div>
            <div class="text-xs text-slate-500">
              {{ t("settings:chat.os_notifications.help") }}
              <span v-if="!settings.notifyOSSupported" class="text-amber-600">{{
                t("settings:chat.os_notifications.unsupported")
              }}</span>
              <span v-else-if="!settings.notifyOSSecure" class="text-amber-600">{{
                t("settings:chat.os_notifications.insecure")
              }}</span>
            </div>
          </div>
          <div class="relative inline-flex items-center shrink-0">
            <input
              type="checkbox"
              class="sr-only peer"
              :checked="settings.notifyOSEnabled"
              :disabled="!settings.notifyOSSupported || !settings.notifyOSSecure"
              @change="settings.toggleNotifyOS"
            />
            <div class="set-switch-track peer-checked:bg-blue-600 peer-checked:border-blue-600"></div>
          </div>
        </label>
      </div>

      <div class="bg-slate-50 rounded-xl px-3.5 py-3">
        <div class="flex items-center justify-between gap-3">
          <div class="text-xs min-w-0">
            <div class="font-medium text-slate-700">{{ t("settings:chat.clear.label") }}</div>
            <div class="text-xs text-slate-500">
              {{ t("settings:chat.clear.help") }}
            </div>
          </div>
          <button
            class="shrink-0 px-3 py-1.5 bg-white text-red-600 border border-red-200 hover:bg-red-50 rounded-md text-xs font-medium transition-colors flex items-center gap-1"
            @click="settings.clearAllChats"
          >
            <i class="ph ph-trash"></i> {{ t("settings:chat.clear.button") }}
          </button>
        </div>
      </div>
    </template>

    <template v-if="section?.id === 'affichage'">
      <div class="bg-slate-50 rounded-xl p-3.5 space-y-3" data-affichage-chat>
        <div class="text-xs font-semibold text-slate-500 uppercase tracking-wide">
          {{ t("settings:chat.display.title") }}
        </div>
        <div v-for="r in DISPLAY_SETTINGS" :key="r.key" class="space-y-1">
          <div class="flex items-center gap-3 flex-wrap">
            <i class="ph text-slate-400 text-lg w-5" :class="r.icon" aria-hidden="true"></i>
            <label :for="'affichage-' + r.key" class="text-sm text-slate-800 flex-1 min-w-[6rem]">{{
              t(r.label)
            }}</label>
            <select
              :id="'affichage-' + r.key"
              class="set-select set-control--sm w-full sm:w-60"
              :value="r.read(prefs)"
              :data-reglage="r.key"
              :aria-describedby="r.helps ? 'aide-affichage-' + r.key : undefined"
              @change="choose(r, ($event.target as HTMLSelectElement).value)"
            >
              <option v-for="c in r.choices" :key="c.value" :value="c.value">{{ t(c.label) }}</option>
            </select>
          </div>
          <p v-if="r.helps" :id="'aide-affichage-' + r.key" class="pl-8 text-xs text-slate-500">
            {{ t(r.helps[r.read(prefs)] as TextKey) }}
          </p>
        </div>
      </div>

      <div class="bg-slate-50 rounded-xl">
        <label class="set-row cursor-pointer hover:bg-white/60 transition-colors rounded-xl">
          <i class="ph ph-browser text-slate-400 text-lg w-5"></i>
          <div class="flex-1 min-w-0">
            <div class="text-sm text-slate-800">{{ t("settings:chat.screenshots.label") }}</div>
            <div class="text-xs text-slate-500">
              {{ t("settings:chat.screenshots.help") }}
            </div>
          </div>
          <div class="relative inline-flex items-center shrink-0">
            <input v-model="settings.settings.web_step_screenshots" type="checkbox" class="sr-only peer" />
            <div class="set-switch-track peer-checked:bg-blue-600 peer-checked:border-blue-600"></div>
          </div>
        </label>
      </div>
    </template>

    <template v-if="section?.id === 'voix'">
      <div
        v-if="settings.features.voice_stt || settings.features.voice_tts"
        class="bg-slate-50 rounded-xl overflow-hidden divide-y divide-slate-200/70"
      >
        <label
          v-if="settings.features.voice_stt"
          class="set-row cursor-pointer hover:bg-white/60 transition-colors"
        >
          <i class="ph ph-microphone text-slate-400 text-lg w-5"></i>
          <div class="flex-1 min-w-0">
            <div class="text-sm text-slate-800">{{ t("settings:chat.voice.dictation.label") }}</div>
            <div class="text-xs text-slate-500">
              {{ t("settings:chat.voice.dictation.help") }}
            </div>
          </div>
          <div class="relative inline-flex items-center shrink-0">
            <input
              v-model="settings.settings.voice_input_enabled"
              type="checkbox"
              :disabled="!settings.voiceMicSupported"
              class="sr-only peer"
              @change="settings.persistVoiceInput"
            />
            <div class="set-switch-track peer-checked:bg-blue-600 peer-checked:border-blue-600"></div>
          </div>
        </label>
        <label
          v-if="settings.features.voice_tts"
          class="set-row cursor-pointer hover:bg-white/60 transition-colors"
        >
          <i class="ph ph-speaker-high text-slate-400 text-lg w-5"></i>
          <div class="flex-1 min-w-0">
            <div class="text-sm text-slate-800">{{ t("settings:chat.voice.reply.label") }}</div>
            <div class="text-xs text-slate-500">
              {{ t("settings:chat.voice.reply.help") }}
            </div>
          </div>
          <div class="relative inline-flex items-center shrink-0">
            <input
              v-model="settings.settings.voice_reply_enabled"
              type="checkbox"
              :disabled="!settings.voiceReadSupported"
              class="sr-only peer"
              @change="settings.persistVoiceReply"
            />
            <div class="set-switch-track peer-checked:bg-blue-600 peer-checked:border-blue-600"></div>
          </div>
        </label>

        <label
          v-if="settings.features.voice_tts && settings.settings.voice_reply_enabled"
          class="set-row set-row--sub cursor-pointer hover:bg-white/60 transition-colors"
        >
          <i class="ph ph-wrench text-slate-400 text-lg w-5"></i>
          <div class="flex-1 min-w-0">
            <div class="text-sm text-slate-800">{{ t("settings:chat.voice.tools.label") }}</div>
            <div class="text-xs text-slate-500">
              {{ t("settings:chat.voice.tools.help") }}
            </div>
          </div>
          <div class="relative inline-flex items-center shrink-0">
            <input
              v-model="settings.settings.voice_reply_tools_enabled"
              type="checkbox"
              class="sr-only peer"
              @change="settings.persistVoiceReplyTools"
            />
            <div class="set-switch-track peer-checked:bg-blue-600 peer-checked:border-blue-600"></div>
          </div>
        </label>

        <p
          v-if="settings.features.voice_stt && !settings.voiceMicSupported"
          class="text-xs text-amber-700 bg-amber-50 border-t border-amber-200 px-3 py-2"
        >
          {{
            t("settings:chat.voice.mic_unavailable", { reason: settings.voiceCompatInfo.dictation.reason })
          }}
        </p>
        <p
          v-if="settings.features.voice_tts && !settings.voiceReadSupported"
          class="text-xs text-amber-700 bg-amber-50 border-t border-amber-200 px-3 py-2"
        >
          {{ settings.voiceCompatInfo.read.reason }}
        </p>
        <p
          v-if="
            settings.voiceCompatInfo.warning && (settings.voiceMicSupported || settings.voiceReadSupported)
          "
          class="text-xs text-slate-500 border-t border-slate-200 px-3 py-2"
        >
          {{ settings.voiceCompatInfo.warning }}
        </p>
      </div>
    </template>
  </div>
</template>
