<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/GeneralPage.vue — pages Instance (identity, language, welcome, sign-in, application), Welcome screen and Vision. -->
<script setup lang="ts">
import { BETA_FEATURE_IDS } from "@elpis/contracts";
import { LANGUAGES } from "@elpis/i18n";
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { LOGIN_COLORS, LOGIN_COLOR_KEYS } from "../../features/common/login-colors";
import { PRODUCT_VERSION } from "../../platform/version";
import ImageCropper from "../common/ImageCropper.vue";
import ConsoleCardHead from "./ConsoleCardHead.vue";
import ConsoleRow from "./ConsoleRow.vue";
import ConsoleSwitch from "./ConsoleSwitch.vue";
import { t } from "../../platform/i18n";
import { mascotLabel } from "../../utils/look-names";

const adm = useAdminDomain();
/** Languages an instance can take as its own (not the pseudo-languages). */
const INSTANCE_LANGUAGES = LANGUAGES.filter((l) => l.status !== "pseudo");
const IN_PROGRESS = LANGUAGES.some((l) => l.status === "preview");
const ENGINE_PLACEHOLDER = "llama.cpp";
/** On: no color chosen, the sign-in page takes those of the skin. */
const skinColors = computed({
  get: () => LOGIN_COLOR_KEYS.every((k) => !adm.configForm?.login_page[k]),
  set: (on) => {
    for (const k of LOGIN_COLOR_KEYS) adm.configForm!.login_page[k] = on ? "" : LOGIN_COLORS[k];
  },
});
</script>

<template>
  <!-- eslint-disable vue/multiline-html-element-content-newline -->
  <div v-if="['instance', 'rights'].includes(adm.adminTab)" class="animate-[fadeIn_0.2s]">
    <div v-if="!adm.configForm" class="space-y-4">
      <div v-for="n in 3" :key="'gsk' + n" class="adm-card">
        <div class="adm-card__head"><div class="adm-skeleton w-40"></div></div>
        <div class="adm-rows">
          <div v-for="m in 3" :key="'gsr' + m" class="adm-row">
            <div class="adm-skeleton w-32"></div>
            <div class="adm-skeleton w-full"></div>
          </div>
        </div>
      </div>
    </div>

    <div v-else class="space-y-6 min-w-0">
      <section v-if="adm.adminTab === 'instance'" id="app-info" class="adm-card scroll-mt-32">
        <ConsoleCardHead
          icon="ph-identification-badge"
          :title="t('admin:general.identity.title')"
          :hint="t('admin:general.identity.help')"
        />
        <div v-if="adm.configForm.app_info" class="adm-rows">
          <ConsoleRow
            :label="t('admin:general.identity.name')"
            :hint="t('admin:general.identity.name_help')"
            for="cfg-app-name"
          >
            <input
              id="cfg-app-name"
              v-model="adm.configForm.app_info.name"
              data-field="config:app_info.name"
              placeholder="Elpis"
              class="set-input"
            />
          </ConsoleRow>

          <ConsoleRow
            :label="t('admin:general.identity.version')"
            :hint="t('admin:general.identity.version_help')"
            for="cfg-app-version"
          >
            <input
              id="cfg-app-version"
              v-model="adm.configForm.app_info.version"
              data-field="config:app_info.version"
              :placeholder="PRODUCT_VERSION"
              class="set-input max-w-[12rem]"
            />
          </ConsoleRow>

          <ConsoleRow
            :label="t('admin:general.identity.team')"
            :hint="t('admin:general.identity.team_help')"
            for="cfg-app-team"
          >
            <input
              id="cfg-app-team"
              v-model="adm.configForm.app_info.team_name"
              data-field="config:app_info.team_name"
              :placeholder="t('admin:general.identity.team_placeholder')"
              class="set-input"
            />
          </ConsoleRow>

          <ConsoleRow
            :label="t('admin:general.identity.engine')"
            :hint="t('admin:general.identity.engine_help')"
            for="cfg-app-engine"
          >
            <input
              id="cfg-app-engine"
              v-model="adm.configForm.app_info.engine"
              data-field="config:app_info.engine"
              :placeholder="ENGINE_PLACEHOLDER"
              class="set-input"
            />
          </ConsoleRow>

          <ConsoleRow
            :label="t('admin:general.identity.description')"
            :hint="t('admin:general.identity.description_help')"
            for="cfg-app-desc"
          >
            <input
              id="cfg-app-desc"
              v-model="adm.configForm.app_info.description"
              data-field="config:app_info.description"
              :placeholder="t('admin:fields.optional')"
              class="set-input"
            />
          </ConsoleRow>

          <ConsoleRow
            :label="t('admin:general.identity.icon')"
            :hint="t('admin:general.identity.icon_help')"
            class="adm-row--top"
          >
            <div class="space-y-2">
              <div class="flex items-center gap-3 flex-wrap">
                <div
                  class="w-10 h-10 rounded-lg flex items-center justify-center shrink-0"
                  :style="'background:' + (adm.configForm.app_info.icon_bg || '#0f172a')"
                >
                  <i
                    class="ph text-xl"
                    :class="adm.configForm.app_info.icon || 'ph-robot'"
                    :style="'color:' + (adm.configForm.app_info.icon_color || '#ffffff')"
                    aria-hidden="true"
                  ></i>
                </div>
                <label class="text-xs font-medium text-slate-500 flex items-center gap-1.5"
                  >{{ t("admin:general.identity.icon_background") }}
                  <input
                    v-model="adm.configForm.app_info.icon_bg"
                    type="color"
                    data-field="config:app_info.icon_bg"
                    class="w-7 h-7 rounded-md border border-slate-200 cursor-pointer p-0.5"
                /></label>
                <label class="text-xs font-medium text-slate-500 flex items-center gap-1.5"
                  >{{ t("admin:general.identity.icon_stroke") }}
                  <input
                    v-model="adm.configForm.app_info.icon_color"
                    type="color"
                    data-field="config:app_info.icon_color"
                    class="w-7 h-7 rounded-md border border-slate-200 cursor-pointer p-0.5"
                /></label>
              </div>
              <div
                class="grid grid-cols-8 gap-1 max-h-28 overflow-y-auto custom-scrollbar bg-slate-50 rounded-lg p-1.5 border border-slate-200"
              >
                <button
                  v-for="ic in adm.appIconPresets"
                  :key="'ai_' + ic"
                  type="button"
                  :aria-pressed="adm.configForm.app_info.icon === ic ? 'true' : 'false'"
                  :class="
                    adm.configForm.app_info.icon === ic ? 'ring-2 ring-blue-500 bg-blue-50' : 'hover:bg-white'
                  "
                  class="w-7 h-7 flex items-center justify-center rounded-md transition-colors"
                  :title="ic"
                  @click="adm.configForm.app_info.icon = ic"
                >
                  <i
                    class="ph text-base"
                    :class="ic + (adm.configForm.app_info.icon === ic ? ' text-blue-600' : ' text-slate-400')"
                    aria-hidden="true"
                  ></i>
                </button>
              </div>
            </div>
          </ConsoleRow>

          <ConsoleRow :label="t('admin:general.identity.logo')" :hint="t('admin:general.identity.logo_help')">
            <div class="flex items-center gap-3">
              <img
                v-if="adm.configForm.app_info.logo_b64"
                :src="adm.configForm.app_info.logo_b64"
                alt=""
                data-logo-application
                class="w-10 h-10 rounded-lg object-contain border border-slate-200 bg-slate-50"
              />
              <label class="text-sm text-blue-600 hover:text-blue-700 cursor-pointer font-medium">
                <input type="file" accept="image/*" class="hidden" @change="adm.handleAppInfoLogoUpload" />
                {{
                  adm.configForm.app_info.logo_b64
                    ? t("admin:fields.replace")
                    : t("admin:fields.choose_image")
                }}
              </label>
              <button
                v-if="adm.configForm.app_info.logo_b64"
                type="button"
                class="adm-btn adm-btn--quiet adm-btn--danger-quiet adm-btn--sm"
                @click="adm.configForm.app_info.logo_b64 = ''"
              >
                {{ t("common:actions.remove") }}
              </button>
              <ImageCropper
                :file="adm.logoToCrop"
                :heading="t('admin:general.identity.crop_logo')"
                shape="round"
                file-name="logo"
                @confirm="adm.applyCroppedLogo"
                @cancel="adm.cancelLogoCrop()"
                @error="adm.logoCropError"
              />
            </div>
          </ConsoleRow>
        </div>
      </section>

      <section v-if="adm.adminTab === 'instance'" id="langue" class="adm-card scroll-mt-32">
        <ConsoleCardHead
          icon="ph-translate"
          :title="t('admin:general.language.title')"
          :hint="t('admin:general.language.help')"
        />
        <div v-if="adm.configForm.i18n" class="adm-rows">
          <ConsoleRow
            :label="t('admin:general.language.default')"
            :hint="t('admin:general.language.default_help')"
            for="cfg-langue-defaut"
          >
            <select
              id="cfg-langue-defaut"
              v-model="adm.configForm.i18n.default_language"
              data-field="config:i18n.default_language"
              class="set-select w-full max-w-xs"
            >
              <option v-for="l in INSTANCE_LANGUAGES" :key="l.code" :value="l.code" :lang="l.code">
                {{ l.name
                }}<template v-if="l.status === 'preview'">
                  {{ t("admin:general.language.in_progress") }}</template
                >
              </option>
            </select>
          </ConsoleRow>
          <ConsoleRow
            v-if="IN_PROGRESS"
            :label="t('admin:general.language.preview')"
            :hint="t('admin:general.language.preview_help')"
            for="cfg-langue-apercu"
          >
            <ConsoleSwitch
              id="cfg-langue-apercu"
              v-model="adm.configForm.i18n.preview"
              data-field="config:i18n.preview"
            />
          </ConsoleRow>
        </div>
      </section>

      <section v-if="adm.adminTab === 'instance'" id="welcome" class="adm-card scroll-mt-32">
        <ConsoleCardHead
          icon="ph-image"
          :title="t('admin:general.welcome.title')"
          :hint="t('admin:general.welcome.help')"
        />
        <div v-if="adm.configForm.welcome" class="adm-rows">
          <ConsoleRow
            :label="t('admin:general.welcome.type')"
            :hint="t('admin:general.welcome.type_help')"
            for="cfg-welcome-type"
          >
            <select
              id="cfg-welcome-type"
              v-model="adm.configForm.welcome.type"
              data-field="config:welcome.type"
              class="set-select w-full max-w-xs"
            >
              <option value="icon">{{ t("admin:general.identity.icon") }}</option>
              <option value="image">{{ t("admin:general.welcome.image") }}</option>
            </select>
          </ConsoleRow>

          <ConsoleRow
            v-if="adm.configForm.welcome.type === 'icon'"
            :label="t('admin:general.welcome.pictogram')"
            :hint="t('admin:general.welcome.pictogram_help')"
            class="adm-row--top"
          >
            <div class="space-y-3">
              <div
                class="grid grid-cols-7 gap-1.5 max-h-32 overflow-y-auto custom-scrollbar bg-slate-50 rounded-lg p-2 border border-slate-200"
              >
                <button
                  v-for="ic in adm.appIconPresets"
                  :key="'wl_' + ic"
                  type="button"
                  :aria-pressed="
                    (adm.configForm.welcome.icon || '').replace(/ .*/, '') === ic ? 'true' : 'false'
                  "
                  :class="
                    (adm.configForm.welcome.icon || '').replace(/ .*/, '') === ic
                      ? 'ring-2 ring-blue-500 bg-blue-50'
                      : 'hover:bg-white'
                  "
                  class="w-8 h-8 flex items-center justify-center rounded-md transition-colors"
                  :title="ic"
                  @click="adm.configForm.welcome.icon = ic"
                >
                  <i
                    class="ph text-lg"
                    :class="
                      ic +
                      ((adm.configForm.welcome.icon || '').replace(/ .*/, '') === ic
                        ? ' text-blue-600'
                        : ' text-slate-500')
                    "
                    aria-hidden="true"
                  ></i>
                </button>
              </div>
              <label class="flex items-center gap-2 text-xs font-medium text-slate-500"
                >{{ t("admin:general.welcome.size") }}
                <input
                  v-model.number="adm.configForm.welcome.width"
                  data-field="config:welcome.width"
                  type="number"
                  min="16"
                  max="2000"
                  class="set-input adm-num"
                />
                <span class="adm-unit">{{ t("admin:fields.unit_px") }}</span>
              </label>
            </div>
          </ConsoleRow>

          <template v-if="adm.configForm.welcome.type === 'image'">
            <ConsoleRow
              :label="t('admin:general.welcome.image')"
              :hint="t('admin:general.welcome.image_help')"
            >
              <div class="flex items-center gap-3">
                <img
                  v-if="adm.configForm.welcome.image_b64"
                  :src="adm.configForm.welcome.image_b64"
                  alt=""
                  class="w-16 h-12 rounded-lg object-contain border border-slate-200 bg-slate-50"
                />
                <label class="text-sm text-blue-600 hover:text-blue-700 cursor-pointer font-medium">
                  <input type="file" accept="image/*" class="hidden" @change="adm.handleAdminWelcomeUpload" />
                  {{
                    adm.configForm.welcome.image_b64
                      ? t("admin:fields.replace")
                      : t("admin:fields.choose_image")
                  }}
                </label>
                <button
                  v-if="adm.configForm.welcome.image_b64"
                  type="button"
                  class="adm-btn adm-btn--quiet adm-btn--danger-quiet adm-btn--sm"
                  @click="
                    adm.configForm.welcome.image_b64 = '';
                    adm.configForm.welcome.type = 'icon';
                  "
                >
                  {{ t("common:actions.remove") }}
                </button>
              </div>
            </ConsoleRow>
            <ConsoleRow
              :label="t('admin:general.welcome.dimensions')"
              :hint="t('admin:general.welcome.dimensions_help')"
            >
              <div class="flex items-center gap-2">
                <input
                  v-model.number="adm.configForm.welcome.width"
                  data-field="config:welcome.width"
                  type="number"
                  min="16"
                  max="2000"
                  :aria-label="t('admin:general.welcome.width')"
                  class="set-input adm-num"
                  :placeholder="t('admin:general.welcome.width')"
                />
                <span class="text-slate-400" aria-hidden="true">×</span>
                <input
                  v-model.number="adm.configForm.welcome.height"
                  data-field="config:welcome.height"
                  type="number"
                  min="16"
                  max="2000"
                  :aria-label="t('admin:general.welcome.height')"
                  class="set-input adm-num"
                  :placeholder="t('admin:general.welcome.height')"
                />
                <span class="adm-unit">{{ t("admin:fields.unit_px") }}</span>
              </div>
            </ConsoleRow>
          </template>

          <div v-if="adm.configForm.welcome.scene" class="adm-row adm-row--top">
            <div>
              <span class="adm-row__label" :title="t('admin:general.welcome.animated_title')">{{
                t("admin:general.welcome.animated")
              }}</span>
              <span class="sr-only">{{ t("admin:general.welcome.animated_help") }}</span>
            </div>
            <div class="space-y-3 w-full max-w-md">
              <label
                class="flex items-start gap-2.5 cursor-pointer rounded-lg bg-slate-50 border border-slate-200 px-3 py-2"
              >
                <input
                  type="checkbox"
                  class="mt-0.5 rounded border-slate-300 text-blue-600"
                  :checked="adm.configForm.welcome.scene.mascottes_on !== false"
                  @change="
                    adm.configForm.welcome.scene.mascottes_on = ($event.target as HTMLInputElement).checked
                  "
                />
                <span class="text-xs leading-snug">
                  <span class="font-medium text-slate-700">{{ t("admin:general.welcome.mascots_on") }}</span>
                  <span class="block text-[11px] text-slate-500 mt-0.5">
                    <i18next :translation="t('admin:general.welcome.mascots_help')">
                      <template #all
                        ><strong>{{ t("admin:general.welcome.mascots_help_all") }}</strong></template
                      >
                    </i18next>
                  </span>
                </span>
              </label>

              <div
                class="space-y-3"
                :class="
                  adm.configForm.welcome.scene.mascottes_on === false
                    ? 'opacity-40 pointer-events-none select-none'
                    : ''
                "
                :aria-hidden="adm.configForm.welcome.scene.mascottes_on === false ? 'true' : 'false'"
              >
                <div class="rounded-lg border border-slate-200 overflow-hidden">
                  <div
                    :ref="
                      (el) => {
                        adm.homePreview = el as typeof adm.homePreview;
                      }
                    "
                    class="accueil"
                    style="height: 170px"
                    role="img"
                    :aria-label="t('admin:general.welcome.preview_aria')"
                  ></div>
                </div>

                <div class="flex items-center gap-2">
                  <label class="text-xs font-medium text-slate-500 w-24 shrink-0" for="cfg-scene-motif">{{
                    t("admin:general.welcome.typography")
                  }}</label>
                  <select
                    id="cfg-scene-motif"
                    v-model="adm.configForm.welcome.scene.motif"
                    data-field="config:welcome.scene.motif"
                    class="set-select flex-1"
                  >
                    <option value="or">{{ t("admin:general.welcome.motif_gold") }}</option>
                    <option value="bloc">{{ t("admin:general.welcome.motif_block") }}</option>
                    <option value="arrondi">{{ t("admin:general.welcome.motif_rounded") }}</option>
                    <option value="pochoir">{{ t("admin:general.welcome.motif_stencil") }}</option>
                    <option value="neon_or">{{ t("admin:general.welcome.motif_neon_gold") }}</option>
                    <option value="neon">{{ t("admin:general.welcome.motif_neon") }}</option>
                    <option value="fin_or">{{ t("admin:general.welcome.motif_thin_gold") }}</option>
                    <option value="fin">{{ t("admin:general.welcome.motif_thin") }}</option>
                    <option value="epigraphe">{{ t("admin:general.welcome.motif_epigraph") }}</option>
                    <option value="grec">{{ t("admin:general.welcome.motif_greek") }}</option>
                  </select>
                </div>

                <div class="flex items-center gap-2">
                  <label class="text-xs font-medium text-slate-500 w-24 shrink-0" for="cfg-scene-mot">{{
                    t("admin:general.welcome.word_size")
                  }}</label>
                  <input
                    id="cfg-scene-mot"
                    v-model.number="adm.configForm.welcome.scene.word_scale"
                    type="range"
                    min="0.6"
                    max="1.4"
                    step="0.05"
                    data-field="config:welcome.scene.word_scale"
                    class="flex-1 accent-blue-600"
                  />
                  <span class="adm-unit w-12 text-right tabular-nums"
                    >{{ Math.round((adm.configForm.welcome.scene.word_scale || 1) * 100) }}&nbsp;%</span
                  >
                </div>

                <div class="flex items-center gap-2">
                  <label class="text-xs font-medium text-slate-500 w-24 shrink-0" for="cfg-scene-perso">{{
                    t("admin:general.welcome.mascot")
                  }}</label>
                  <input
                    id="cfg-scene-perso"
                    v-model.number="adm.configForm.welcome.scene.mascot_scale"
                    type="range"
                    min="0.4"
                    max="1.2"
                    step="0.02"
                    data-field="config:welcome.scene.mascot_scale"
                    class="flex-1 accent-blue-600"
                  />
                  <span class="adm-unit w-12 text-right tabular-nums"
                    >{{ Math.round((adm.configForm.welcome.scene.mascot_scale || 0.78) * 100) }}&nbsp;%</span
                  >
                </div>
                <p class="text-[11px] text-slate-400 leading-snug">
                  {{ t("admin:general.welcome.mascot_size_help") }}
                </p>

                <div class="pt-3 mt-1 border-t border-slate-200">
                  <div class="flex items-baseline justify-between mb-1.5">
                    <span class="text-xs font-medium text-slate-600">{{
                      t("admin:general.welcome.mascots_offered")
                    }}</span>
                    <span class="text-[11px] text-slate-400">{{
                      t("admin:general.welcome.mascots_hint")
                    }}</span>
                  </div>
                  <div class="grid grid-cols-2 gap-1">
                    <div
                      v-for="m in adm.ADMIN_MASCOTS"
                      :key="m.id"
                      class="flex items-center gap-2 px-1.5 py-1 rounded-lg"
                      :class="
                        adm.configForm.welcome.scene.mascotte_defaut === m.id
                          ? 'bg-blue-50 ring-1 ring-blue-400'
                          : ''
                      "
                    >
                      <input
                        type="checkbox"
                        :checked="adm.activeMascot(m.id)"
                        :aria-label="t('admin:general.welcome.offer_aria', { name: mascotLabel(m) })"
                        class="rounded border-slate-300 text-blue-600 shrink-0"
                        @change="adm.toggleMascot(m.id)"
                      />
                      <span
                        class="socle-mascotte shrink-0"
                        aria-hidden="true"
                        style="width: 28px; height: 28px"
                        :data-perso="m.id"
                      ></span>
                      <button
                        type="button"
                        :disabled="!adm.activeMascot(m.id)"
                        :aria-pressed="adm.configForm.welcome.scene.mascotte_defaut === m.id"
                        class="text-xs text-left truncate flex-1 disabled:text-slate-300"
                        :class="
                          adm.configForm.welcome.scene.mascotte_defaut === m.id
                            ? 'font-semibold text-blue-700'
                            : 'text-slate-600 hover:text-slate-900'
                        "
                        @click="
                          adm.activeMascot(m.id) && (adm.configForm.welcome.scene.mascotte_defaut = m.id)
                        "
                      >
                        {{ mascotLabel(m) }}
                      </button>
                    </div>
                  </div>
                  <p class="text-[11px] text-slate-400 mt-1.5 leading-snug">
                    {{ t("admin:general.welcome.home_help") }}
                  </p>
                </div>

                <div class="flex items-center gap-2">
                  <span class="text-xs font-medium text-slate-500 w-24 shrink-0">{{
                    t("admin:general.welcome.judge_on")
                  }}</span>
                  <div class="flex gap-1.5 flex-wrap">
                    <button
                      v-for="m in adm.MASCOT_PREVIEWS"
                      :key="m.id"
                      type="button"
                      :aria-pressed="adm.customPreview === m.id ? 'true' : 'false'"
                      :class="
                        adm.customPreview === m.id
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-white text-slate-500 border-slate-200 hover:border-slate-300'
                      "
                      class="px-2 py-1 rounded-md border text-xs font-medium transition-colors"
                      @click="adm.customPreview = m.id"
                    >
                      {{ mascotLabel(m) }}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section v-if="adm.adminTab === 'instance'" id="login-page" class="adm-card scroll-mt-32">
        <ConsoleCardHead
          icon="ph-sign-in"
          :title="t('admin:general.login.title')"
          :hint="t('admin:general.login.help')"
        />
        <div v-if="adm.configForm.login_page" class="adm-rows">
          <ConsoleRow
            :label="t('admin:general.login.heading')"
            :hint="t('admin:general.login.header_help')"
            for="cfg-login-title"
          >
            <input
              id="cfg-login-title"
              v-model="adm.configForm.login_page.title"
              data-field="config:login_page.title"
              :placeholder="t('admin:general.login.heading_placeholder')"
              class="set-input"
            />
          </ConsoleRow>

          <ConsoleRow
            :label="t('admin:general.login.subtitle')"
            :hint="t('admin:general.login.subtitle_help')"
            for="cfg-login-sub"
          >
            <input
              id="cfg-login-sub"
              v-model="adm.configForm.login_page.subtitle"
              data-field="config:login_page.subtitle"
              :placeholder="t('admin:fields.optional')"
              class="set-input"
            />
          </ConsoleRow>

          <ConsoleRow
            :label="t('admin:general.identity.icon')"
            :hint="t('admin:general.login.icon_help')"
            class="adm-row--top"
          >
            <div class="space-y-2">
              <div class="flex items-center gap-3 flex-wrap">
                <div
                  class="w-10 h-10 rounded-lg flex items-center justify-center shrink-0"
                  :style="'background:' + (adm.configForm.login_page.icon_bg || '#2563eb')"
                >
                  <i
                    class="ph text-xl"
                    :class="adm.configForm.login_page.icon || 'ph-robot'"
                    :style="'color:' + (adm.configForm.login_page.icon_color || '#ffffff')"
                    aria-hidden="true"
                  ></i>
                </div>
                <label class="text-xs font-medium text-slate-500 flex items-center gap-1.5"
                  >{{ t("admin:general.identity.icon_background") }}
                  <input
                    v-model="adm.configForm.login_page.icon_bg"
                    type="color"
                    data-field="config:login_page.icon_bg"
                    class="w-7 h-7 rounded-md border border-slate-200 cursor-pointer p-0.5"
                /></label>
                <label class="text-xs font-medium text-slate-500 flex items-center gap-1.5"
                  >{{ t("admin:general.identity.icon_stroke") }}
                  <input
                    v-model="adm.configForm.login_page.icon_color"
                    type="color"
                    data-field="config:login_page.icon_color"
                    class="w-7 h-7 rounded-md border border-slate-200 cursor-pointer p-0.5"
                /></label>
              </div>
              <div
                class="grid grid-cols-8 gap-1 max-h-24 overflow-y-auto custom-scrollbar bg-slate-50 rounded-lg p-1.5 border border-slate-200"
              >
                <button
                  v-for="ic in adm.appIconPresets"
                  :key="'lp_' + ic"
                  type="button"
                  :aria-pressed="adm.configForm.login_page.icon === ic ? 'true' : 'false'"
                  :class="
                    adm.configForm.login_page.icon === ic
                      ? 'ring-2 ring-blue-500 bg-blue-50'
                      : 'hover:bg-white'
                  "
                  class="w-7 h-7 flex items-center justify-center rounded-md transition-colors"
                  :title="ic"
                  @click="adm.configForm.login_page.icon = ic"
                >
                  <i
                    class="ph text-base"
                    :class="
                      ic + (adm.configForm.login_page.icon === ic ? ' text-blue-600' : ' text-slate-400')
                    "
                    aria-hidden="true"
                  ></i>
                </button>
              </div>
            </div>
          </ConsoleRow>

          <ConsoleRow :label="t('admin:general.identity.logo')" :hint="t('admin:general.login.logo_help')">
            <div class="flex items-center gap-3">
              <img
                v-if="adm.configForm.login_page.logo_b64"
                :src="adm.configForm.login_page.logo_b64"
                alt=""
                class="w-10 h-10 rounded-lg object-contain border border-slate-200 bg-slate-50"
              />
              <label
                class="text-sm text-blue-600 hover:text-blue-700 cursor-pointer font-medium"
                data-field="config:login_page.logo_b64"
              >
                <input type="file" accept="image/*" class="hidden" @change="adm.handleLoginLogoUpload" />
                {{
                  adm.configForm.login_page.logo_b64
                    ? t("admin:fields.replace")
                    : t("admin:fields.choose_image")
                }}
              </label>
              <button
                v-if="adm.configForm.login_page.logo_b64"
                type="button"
                class="adm-btn adm-btn--quiet adm-btn--danger-quiet adm-btn--sm"
                @click="
                  adm.configForm.login_page.logo_b64 = '';
                  adm.configForm.login_page.icon_type = 'phosphor';
                "
              >
                {{ t("common:actions.remove") }}
              </button>
            </div>
          </ConsoleRow>

          <ConsoleRow
            :label="t('admin:general.login.colors')"
            :hint="t('admin:general.login.colors_help')"
            class="adm-row--top"
          >
            <div class="space-y-3 w-full max-w-md">
              <ConsoleSwitch v-model="skinColors" :text="t('admin:general.login.skin_colors')" />
              <div v-if="!skinColors" class="grid grid-cols-4 gap-3">
                <label class="text-xs font-medium text-slate-500"
                  >{{ t("admin:general.identity.icon_background") }}
                  <input
                    v-model="adm.configForm.login_page.bg_color"
                    type="color"
                    data-field="config:login_page.bg_color"
                    class="mt-1 w-full h-8 rounded-md border border-slate-200 cursor-pointer p-0.5"
                /></label>
                <label class="text-xs font-medium text-slate-500"
                  >{{ t("admin:general.login.card") }}
                  <input
                    v-model="adm.configForm.login_page.card_color"
                    type="color"
                    data-field="config:login_page.card_color"
                    class="mt-1 w-full h-8 rounded-md border border-slate-200 cursor-pointer p-0.5"
                /></label>
                <label class="text-xs font-medium text-slate-500"
                  >{{ t("admin:general.login.text") }}
                  <input
                    v-model="adm.configForm.login_page.text_color"
                    type="color"
                    data-field="config:login_page.text_color"
                    class="mt-1 w-full h-8 rounded-md border border-slate-200 cursor-pointer p-0.5"
                /></label>
                <label class="text-xs font-medium text-slate-500"
                  >{{ t("admin:general.login.button") }}
                  <input
                    v-model="adm.configForm.login_page.btn_color"
                    type="color"
                    data-field="config:login_page.btn_color"
                    class="mt-1 w-full h-8 rounded-md border border-slate-200 cursor-pointer p-0.5"
                /></label>
              </div>
            </div>
          </ConsoleRow>
        </div>
      </section>

      <section v-if="adm.adminTab === 'instance'" id="app-runtime" class="adm-card scroll-mt-32">
        <ConsoleCardHead
          icon="ph-app-window"
          :title="t('admin:general.application.title')"
          :hint="t('admin:general.application.help')"
        />
        <div class="adm-rows">
          <template v-if="adm.configForm.app">
            <ConsoleRow
              :label="t('admin:general.application.recent')"
              :hint="t('admin:general.application.recent_help')"
              for="cfg-recent"
            >
              <input
                id="cfg-recent"
                v-model.number="adm.configForm.app.max_recent_chats"
                data-field="config:app.max_recent_chats"
                type="number"
                min="1"
                max="500"
                class="set-input adm-num"
              />
            </ConsoleRow>
          </template>
        </div>
      </section>

      <section v-if="adm.adminTab === 'rights'" id="features" class="adm-card scroll-mt-32">
        <ConsoleCardHead icon="ph-toggle-right" :title="t('admin:general.features.title')" />
        <div class="adm-rows">
          <ConsoleRow
            v-if="adm.configForm.features"
            :label="t('admin:general.features.office')"
            :hint="t('admin:general.features.office_help')"
            for="cfg-feat-office"
          >
            <ConsoleSwitch
              id="cfg-feat-office"
              v-model="adm.configForm.features.office_preview"
              data-field="config:features.office_preview"
            />
          </ConsoleRow>
        </div>
      </section>

      <section
        v-if="adm.adminTab === 'rights' && BETA_FEATURE_IDS.length > 0"
        id="beta-features"
        class="adm-card scroll-mt-32"
      >
        <ConsoleCardHead icon="ph-flask" :title="t('admin:general.beta.title')" />
        <div class="adm-rows">
          <!-- A feature in beta adds its row here, written out like the Office preview row (static data-field="config:features.<id>", a BetaBadge after its label): the console search indexes static fields only. -->
        </div>
      </section>
    </div>
  </div>
</template>
