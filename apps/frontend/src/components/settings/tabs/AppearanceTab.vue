<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/tabs/AppearanceTab.vue — Settings › Appearance: theme, animations, editor, mascot. -->
<script setup lang="ts">
import { computed, onMounted } from "vue";

import AssistantButton from "../../common/AssistantButton.vue";
import EditorChoice from "../EditorChoice.vue";
import { useSettingsDomain } from "../../../features/settings/domain";
import { currentSection } from "../../../features/settings/sections";
import { readMotionChoice } from "../../../platform/motion";
import type { MotionChoice } from "../../../platform/motion";
import { t } from "../../../platform/i18n";
import type { TextKey } from "../../../platform/i18n";
import {
  mascotLabel,
  paletteDescription,
  paletteLabel,
  skinDescription,
  skinLabel,
} from "../../../utils/look-names";

const settings = useSettingsDomain();
const section = computed(() => currentSection(settings, "appearance"));
/** A single skin offered (the one the administrator enforces) is no choice. */
const skinChoice = computed(() => settings.APP_SKINS.length > 1);
const motion = computed(() => readMotionChoice(settings.settings.ui_motion));
const MOTIONS: readonly { v: MotionChoice; l: TextKey }[] = [
  { v: "system", l: "settings:appearance.system" },
  { v: "full", l: "settings:appearance.motion.full" },
  { v: "reduced", l: "settings:appearance.motion.reduced" },
];
const MODES = [
  { v: "system", l: "settings:appearance.system" },
  { v: "light", l: "settings:appearance.mode.light" },
  { v: "dark", l: "settings:appearance.mode.dark" },
] as const satisfies readonly { v: string; l: TextKey }[];
onMounted(() => void settings.loadPersonalSkins());
</script>

<template>
  <!-- eslint-disable vue/multiline-html-element-content-newline -->
  <h3 class="sr-only">{{ section ? t(section.label) : "" }}</h3>
  <div class="space-y-5 max-w-xl">
    <div
      v-if="section?.id === 'theme'"
      class="set-colonnes bg-slate-50 rounded-xl divide-y divide-slate-200/70"
    >
      <div class="set-row">
        <i class="ph ph-moon text-slate-400 text-lg w-5" aria-hidden="true"></i>
        <div class="flex-1 min-w-0">
          <div
            id="set-theme-mode-lbl"
            class="text-sm text-slate-800"
            :title="t('settings:appearance.mode.help')"
          >
            {{ t("settings:appearance.mode.label") }}
          </div>
        </div>
        <div class="adm-seg" role="radiogroup" aria-labelledby="set-theme-mode-lbl">
          <button
            v-for="m in MODES"
            :key="m.v"
            type="button"
            role="radio"
            :aria-checked="settings.themeMode === m.v ? 'true' : 'false'"
            class="adm-seg__btn"
            :class="settings.themeMode === m.v ? 'is-active' : ''"
            @click="settings.applyThemeMode(m.v)"
          >
            {{ t(m.l) }}
          </button>
        </div>
      </div>
      <div class="set-row">
        <i class="ph ph-wave-sine text-slate-400 text-lg w-5" aria-hidden="true"></i>
        <div class="flex-1 min-w-0">
          <div
            id="set-mouvement-lbl"
            class="text-sm text-slate-800"
            :title="t('settings:appearance.motion.help')"
          >
            {{ t("settings:appearance.motion.label") }}
          </div>
        </div>
        <div class="adm-seg" role="radiogroup" aria-labelledby="set-mouvement-lbl">
          <button
            v-for="m in MOTIONS"
            :key="m.v"
            type="button"
            role="radio"
            :aria-checked="motion === m.v ? 'true' : 'false'"
            class="adm-seg__btn"
            :class="motion === m.v ? 'is-active' : ''"
            @click="settings.settings.ui_motion = m.v"
          >
            {{ t(m.l) }}
          </button>
        </div>
      </div>
      <div v-if="!skinChoice" class="set-row" data-skin-enforced>
        <i class="ph ph-palette text-slate-400 text-lg w-5" aria-hidden="true"></i>
        <div class="flex-1 min-w-0">
          <div class="text-sm text-slate-800">{{ t("settings:appearance.skin.label") }}</div>
          <div class="text-xs text-slate-500">{{ t("settings:appearance.skin.set_by_admin") }}</div>
        </div>
        <span class="text-sm text-slate-600">{{ skinLabel(settings.currentSkin) }}</span>
      </div>
    </div>

    <div v-if="section?.id === 'theme' && skinChoice">
      <label class="block text-xs font-medium text-slate-600 mb-2" for="set-skin">{{
        t("settings:appearance.skin.label")
      }}</label>
      <select
        id="set-skin"
        class="set-select w-full"
        :value="settings.settings.skin || ''"
        @change="settings.chooseSkin(($event.target as HTMLSelectElement).value)"
      >
        <template v-if="settings.personalSkins.length">
          <optgroup :label="t('settings:appearance.skin.instance')">
            <option v-for="sk in settings.skinsInstance" :key="sk.id || 'defaut'" :value="sk.id">
              {{ skinLabel(sk) }}
            </option>
          </optgroup>
          <optgroup :label="t('settings:appearance.skin.mine')">
            <option v-for="sk in settings.personalSkins" :key="sk.id" :value="sk.id">{{ sk.label }}</option>
          </optgroup>
        </template>
        <template v-else>
          <option v-for="sk in settings.APP_SKINS" :key="sk.id || 'defaut'" :value="sk.id">
            {{ skinLabel(sk) }}
          </option>
        </template>
      </select>
      <p class="text-xs text-slate-500 mt-1.5 leading-snug">{{ skinDescription(settings.currentSkin) }}</p>
    </div>

    <div
      v-if="
        section?.id === 'theme' && settings.currentSkin.palettes && settings.currentSkin.palettes.length > 1
      "
    >
      <label class="block text-xs font-medium text-slate-600 mb-2" for="set-palette">{{
        t("settings:appearance.palette.label")
      }}</label>
      <select id="set-palette" v-model="settings.settings.skin_palette" class="set-select w-full">
        <option v-for="p in settings.currentSkin.palettes" :key="p.id || 'defaut'" :value="p.id">
          {{ paletteLabel(settings.currentSkin, p) }}
        </option>
      </select>
      <p
        v-if="settings.currentPalette && settings.currentPalette.desc"
        class="text-xs text-slate-500 mt-1.5 leading-snug"
      >
        {{ paletteDescription(settings.currentSkin, settings.currentPalette) }}
      </p>
    </div>

    <template v-if="section?.id === 'editeur'">
      <EditorChoice field-id="set-editeur" />
      <div class="bg-slate-50 rounded-xl">
        <label class="set-row rounded-xl cursor-pointer hover:bg-white/60 transition-colors">
          <i class="ph ph-paint-roller text-slate-400 text-lg w-5" aria-hidden="true"></i>
          <div class="flex-1 min-w-0">
            <div class="text-sm text-slate-800">{{ t("settings:appearance.editor.dark") }}</div>
            <div class="text-xs text-slate-500">{{ t("settings:appearance.editor.dark_help") }}</div>
          </div>
          <div class="relative inline-flex items-center shrink-0">
            <input v-model="settings.settings.editor_dark_mode" type="checkbox" class="sr-only peer" />
            <div class="set-switch-track peer-checked:bg-blue-600 peer-checked:border-blue-600"></div>
          </div>
        </label>
      </div>
    </template>

    <div v-if="section?.id === 'theme' && settings.personalAvailable" id="set-mes-habillages">
      <div class="flex items-center gap-2 mb-2">
        <span class="block text-xs font-medium text-slate-600 flex-1">
          {{
            t("settings:appearance.skin.mine_count", {
              n: settings.personalSkins.length,
              max: settings.personalMax,
            })
          }}
        </span>
        <AssistantButton
          :label="t('settings:appearance.skin.create_with_assistant')"
          @click="settings.openAssistant('apparence')"
        />
      </div>
      <p v-if="!settings.personalSkins.length" class="text-xs text-slate-500 leading-snug">
        {{ t("settings:appearance.skin.none") }}
      </p>
      <ul v-else class="space-y-1.5">
        <li
          v-for="sk in settings.personalSkins"
          :key="sk.id"
          class="flex items-center gap-2 bg-slate-50 rounded-lg px-3 py-2"
        >
          <span class="inline-flex gap-0.5" aria-hidden="true">
            <span
              v-for="(c, i) in sk.sw"
              :key="i"
              class="w-4 h-4 rounded-full border border-slate-300 inline-block"
              :style="{ backgroundColor: c }"
            ></span>
          </span>
          <span class="text-sm text-slate-800 flex-1 min-w-0 truncate">{{ sk.label }}</span>
          <button type="button" class="skl-btn skl-btn--secondary" @click="settings.previewSkin(sk)">
            {{ t("settings:skin_preview.preview") }}
          </button>
          <button type="button" class="skl-btn skl-btn--danger" @click="settings.deleteSkin(sk)">
            {{ t("common:actions.delete") }}
          </button>
        </li>
      </ul>
    </div>

    <div v-if="section?.id === 'mascotte'">
      <label class="block text-xs font-medium text-slate-600 mb-2" for="set-mascotte">{{
        t("settings:appearance.mascot.label")
      }}</label>
      <div class="flex items-start gap-3">
        <div class="flex-1 min-w-0">
          <select
            id="set-mascotte"
            class="set-select w-full"
            :value="settings.mascotId"
            @change="settings.chooseHome(($event.target as HTMLSelectElement).value)"
          >
            <option v-for="m in settings.homeChoices" :key="m.id || 'logo'" :value="m.id">
              {{ mascotLabel(m) }}
            </option>
          </select>

          <label v-if="settings.mascotId" class="flex items-start gap-2 mt-2.5 cursor-pointer">
            <input
              type="checkbox"
              :checked="settings.settings.welcome_mascot_anime !== false"
              class="mt-0.5 rounded border-slate-300 text-blue-600"
              @change="settings.settings.welcome_mascot_anime = ($event.target as HTMLInputElement).checked"
            />
            <span class="text-xs text-slate-500 leading-snug">
              {{ t("settings:appearance.mascot.animate") }}
              <span v-if="settings.motionReduced" class="text-slate-400">{{
                t("settings:appearance.mascot.reduced")
              }}</span>
              <span v-else class="text-slate-400">{{ t("settings:appearance.mascot.plays") }}</span>
            </span>
          </label>
        </div>

        <div
          class="w-24 h-24 shrink-0 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-center overflow-hidden"
        >
          <span
            v-if="settings.mascotId"
            class="socle-mascotte"
            aria-hidden="true"
            style="width: 96px; height: 96px"
            :data-perso="settings.mascotId"
            data-etat="repos"
          ></span>
          <img
            v-else-if="
              settings.welcomeConfig &&
              settings.welcomeConfig.type === 'image' &&
              settings.welcomeConfig.image_b64
            "
            :src="settings.welcomeConfig.image_b64"
            alt=""
            aria-hidden="true"
            class="w-16 h-16 object-contain"
          />
          <i
            v-else
            class="ph text-5xl text-blue-500"
            aria-hidden="true"
            :class="(settings.welcomeConfig && settings.welcomeConfig.icon) || 'ph-sparkle'"
          ></i>
        </div>
      </div>
    </div>
  </div>
</template>
