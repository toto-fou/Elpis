<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/AppearancePage.vue — System › Appearance page. -->
<script setup lang="ts">
import { useAdminDomain } from "../../features/admin/domain";
import ConsoleSwitch from "./ConsoleSwitch.vue";
import { t } from "../../platform/i18n";
import { skinDescription, skinLabel } from "../../utils/look-names";

const adm = useAdminDomain();
/** The product name cut in the three spans of the skin preview. */
const PREVIEW_WORD = ["EL", "P", "IS"] as const;
const CSS_EXAMPLE = ".elpis-skin-self .elpis-compose-card { box-shadow: none; }";
const EDITOR_CSS_EXAMPLE = ".elpis-skin-self .ed2--encre { --ed-code-bg: #1b1815; --ed-plan: #1b1815; }";
</script>

<template>
  <!-- eslint-disable vue/multiline-html-element-content-newline -->
  <div v-if="adm.adminTab === 'appearance'" class="animate-[fadeIn_0.2s] space-y-6 min-w-0">
    <section id="skins" class="adm-card">
      <header class="adm-card__head">
        <i class="ph ph-palette adm-card__icon" aria-hidden="true"></i>
        <div>
          <h3 class="adm-card__title">{{ t("admin:appearance.skins.title") }}</h3>
          <span class="sr-only">{{ t("admin:appearance.skins.help") }}</span>
        </div>
        <div class="adm-card__actions">
          <input
            :ref="
              (el) => {
                adm.skinImportInput = el as typeof adm.skinImportInput;
              }
            "
            type="file"
            accept=".zip,application/zip"
            class="hidden"
            @change="adm.skinImportFile"
          />
          <button
            type="button"
            class="adm-btn adm-tool adm-btn--sm"
            :disabled="adm.skinAdmBusy === '__import'"
            :title="t('admin:appearance.skins.import_title')"
            @click="adm.skinImportPick"
          >
            <i
              class="ph"
              :class="adm.skinAdmBusy === '__import' ? 'ph-spinner-gap animate-spin' : 'ph-upload-simple'"
              aria-hidden="true"
            ></i
            >{{ t("admin:appearance.skins.import") }}
          </button>
          <button
            type="button"
            class="adm-btn adm-btn--primary adm-btn--sm"
            :disabled="!!adm.skinEd"
            @click="adm.skinNew"
          >
            <i class="ph ph-plus" aria-hidden="true"></i>{{ t("common:actions.create") }}
          </button>
        </div>
      </header>

      <p v-if="adm.skinImportErr" class="adm-empty adm-empty--error px-5" role="alert">
        <i class="ph ph-warning" aria-hidden="true"></i> {{ adm.skinImportErr }}
      </p>

      <div v-if="adm.skinAdm.loading && !adm.skinAdm.loaded" class="adm-rows">
        <div v-for="n in 4" :key="'sks' + n" class="adm-row">
          <div class="adm-skeleton w-32"></div>
          <div class="adm-skeleton w-full"></div>
        </div>
      </div>
      <p v-else-if="adm.skinAdm.error" class="adm-empty adm-empty--error px-5">{{ adm.skinAdm.error }}</p>

      <div v-else-if="adm.skinAdm.loaded" class="adm-rows">
        <div class="adm-row">
          <div>
            <label
              class="adm-row__label"
              :title="t('admin:appearance.skins.enforce_help')"
              for="skins-enforced"
              >{{ t("admin:appearance.skins.enforce") }}</label
            >
            <span class="sr-only">{{ t("admin:appearance.skins.enforce_help") }}</span>
          </div>
          <ConsoleSwitch
            id="skins-enforced"
            :model-value="adm.skinAdm.enforced"
            :disabled="adm.skinAdmBusy === '__enforced'"
            @update:model-value="adm.skinEnforce"
          />
        </div>
      </div>

      <table v-if="adm.skinAdm.loaded && !adm.skinAdm.error" class="adm-table">
        <thead>
          <tr>
            <th scope="col">{{ t("admin:appearance.skins.col_skin") }}</th>
            <th scope="col">{{ t("admin:appearance.skins.col_source") }}</th>
            <th scope="col">{{ t("admin:appearance.skins.col_active") }}</th>
            <th scope="col">{{ t("admin:appearance.skins.default") }}</th>
            <th scope="col">
              <span class="sr-only">{{ t("admin:appearance.skins.col_actions") }}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="sk in adm.skinAdm.list" :key="'skn-' + (sk.id || 'ardoise')">
            <td>
              <div class="flex items-center gap-2.5 min-w-0" :title="skinDescription(sk)">
                <span
                  class="adm-swatch"
                  aria-hidden="true"
                  :style="{ '--sw-rail': sk.sw[0], '--sw-bg': sk.sw[1], '--sw-acc': sk.sw[2] }"
                ></span>
                <span class="font-medium truncate">{{ skinLabel(sk) }}</span>
                <span
                  v-if="sk.brand"
                  class="adm-tag adm-tag--soft"
                  :title="t('admin:appearance.skins.brand_title')"
                  >{{ sk.brand.name }}</span
                >
              </div>
            </td>
            <td>
              <span
                class="adm-tag adm-tag--soft"
                :title="
                  sk.source === 'plugin'
                    ? [sk.version, sk.author, sk.license].filter(Boolean).join(' · ')
                    : t('admin:appearance.skins.built_in_title')
                "
                >{{
                  sk.source === "plugin"
                    ? t("admin:appearance.skins.imported")
                    : t("admin:appearance.skins.built_in")
                }}</span
              >
            </td>
            <td>
              <label
                class="relative inline-flex items-center cursor-pointer w-fit"
                :class="sk.locked || adm.skinAdm.enforced ? 'opacity-50 cursor-not-allowed' : ''"
                :title="
                  adm.skinAdm.enforced
                    ? t('admin:appearance.skins.no_effect')
                    : sk.locked
                      ? sk.id === ''
                        ? t('admin:appearance.skins.always_available', { name: skinLabel(sk) })
                        : t('admin:appearance.skins.default_stays_active')
                      : sk.enabled
                        ? t('admin:appearance.skins.offered')
                        : t('admin:appearance.skins.hidden')
                "
              >
                <input
                  type="checkbox"
                  class="sr-only peer"
                  :checked="sk.enabled"
                  :disabled="sk.locked || adm.skinAdm.enforced || adm.skinAdmBusy === sk.id"
                  :aria-label="t('admin:appearance.skins.enable_aria', { name: skinLabel(sk) })"
                  @change="adm.skinToggle(sk)"
                />
                <span
                  class="set-switch-track block peer-checked:bg-blue-600 peer-checked:border-blue-600"
                ></span>
              </label>
            </td>
            <td>
              <span
                v-if="sk.is_default"
                class="adm-tag"
                :title="
                  adm.skinAdm.enforced
                    ? t('admin:appearance.skins.enforce_help')
                    : t('admin:appearance.skins.default_title')
                "
                >{{
                  adm.skinAdm.enforced
                    ? t("admin:appearance.skins.enforced")
                    : t("admin:appearance.skins.default")
                }}</span
              >
              <button
                v-else
                type="button"
                class="adm-btn adm-btn--quiet adm-btn--sm"
                :title="t('admin:appearance.skins.set_default_title', { name: skinLabel(sk) })"
                :disabled="adm.skinAdmBusy === sk.id"
                @click="adm.skinSetDefault(sk)"
              >
                {{ t("admin:appearance.skins.set_default") }}
              </button>
            </td>
            <td class="text-right whitespace-nowrap">
              <button
                v-if="sk.source === 'plugin'"
                type="button"
                class="adm-btn adm-btn--icon"
                :title="t('common:actions.edit')"
                :aria-label="t('admin:appearance.skins.edit_aria', { name: skinLabel(sk) })"
                :disabled="!!adm.skinEd"
                @click="adm.skinEdit(sk)"
              >
                <i class="ph ph-pencil-simple" aria-hidden="true"></i>
              </button>
              <button
                v-if="sk.id !== ''"
                type="button"
                class="adm-btn adm-btn--icon"
                :title="t('admin:appearance.skins.export_title')"
                :aria-label="t('admin:appearance.skins.export_aria', { name: skinLabel(sk) })"
                @click="adm.skinExport(sk)"
              >
                <i class="ph ph-download-simple" aria-hidden="true"></i>
              </button>
              <button
                v-if="sk.source === 'plugin'"
                type="button"
                class="adm-btn adm-btn--icon adm-btn--icon-danger"
                :title="t('common:actions.delete')"
                :aria-label="t('admin:appearance.skins.delete_aria', { name: skinLabel(sk) })"
                :disabled="sk.is_default || adm.skinAdmBusy === sk.id"
                @click="adm.skinDelete(sk)"
              >
                <i class="ph ph-trash" aria-hidden="true"></i>
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </section>

    <section id="skins-perso" class="adm-card">
      <header class="adm-card__head">
        <i class="ph ph-user-circle adm-card__icon" aria-hidden="true"></i>
        <div>
          <h3 class="adm-card__title">{{ t("admin:appearance.personal.title") }}</h3>
          <span class="sr-only">{{ t("admin:appearance.personal.help") }}</span>
        </div>
      </header>
      <div
        v-if="adm.configForm && adm.configForm.skins"
        class="adm-rows"
        :class="adm.skinAdm.enforced ? 'opacity-50' : ''"
        :title="adm.skinAdm.enforced ? t('admin:appearance.skins.no_effect') : undefined"
      >
        <div class="adm-row">
          <div>
            <label
              class="adm-row__label"
              :title="t('admin:appearance.personal.allow_help')"
              for="cfg-skins-user-custom"
              >{{ t("admin:appearance.personal.allow") }}</label
            >
            <span class="sr-only">{{ t("admin:appearance.personal.allow_help") }}</span>
          </div>
          <ConsoleSwitch
            id="cfg-skins-user-custom"
            v-model="adm.configForm.skins.user_custom"
            data-field="config:skins.user_custom"
            :disabled="adm.skinAdm.enforced"
          />
        </div>
        <div class="adm-row">
          <div>
            <label
              class="adm-row__label"
              :title="t('admin:appearance.personal.cap_help')"
              for="cfg-skins-user-max"
              >{{ t("admin:appearance.personal.cap") }}</label
            >
            <span class="sr-only">{{ t("admin:appearance.personal.cap_help") }}</span>
          </div>
          <input
            id="cfg-skins-user-max"
            v-model.number="adm.configForm.skins.user_max"
            data-field="config:skins.user_max"
            type="number"
            min="0"
            max="100"
            class="set-input adm-num"
            :disabled="adm.skinAdm.enforced"
          />
        </div>
      </div>
    </section>

    <section v-if="adm.skinEd" id="skin-editor" class="adm-card">
      <header class="adm-card__head">
        <i class="ph ph-paint-brush adm-card__icon" aria-hidden="true"></i>
        <div>
          <h3 class="adm-card__title">
            {{
              adm.skinEd.mode === "edit"
                ? t("admin:appearance.editor.edit_title", { name: adm.skinEd.label })
                : t("admin:appearance.editor.new")
            }}
          </h3>
        </div>
        <div class="adm-card__actions">
          <button
            type="button"
            class="adm-btn adm-btn--quiet adm-btn--sm"
            :disabled="adm.skinEd.saving"
            @click="adm.skinEdClose"
          >
            {{ t("common:actions.cancel") }}
          </button>
          <button
            type="button"
            class="adm-btn adm-btn--primary adm-btn--sm"
            :disabled="adm.skinEd.saving"
            @click="adm.skinEdSave"
          >
            <i
              class="ph"
              :class="adm.skinEd.saving ? 'ph-spinner-gap animate-spin' : 'ph-floppy-disk'"
              aria-hidden="true"
            ></i
            >{{ t("common:actions.save") }}
          </button>
        </div>
      </header>

      <div class="skn-ed">
        <div class="space-y-4 min-w-0">
          <div class="skn-form">
            <label class="skn-form__lbl" for="skn-id" :title="t('admin:appearance.editor.id_help')">{{
              t("admin:appearance.editor.id")
            }}</label>
            <input
              id="skn-id"
              v-model.trim="adm.skinEd.id"
              class="set-input"
              :disabled="adm.skinEd.mode === 'edit'"
              maxlength="32"
              :placeholder="t('admin:appearance.editor.id_placeholder')"
              spellcheck="false"
              autocomplete="off"
            />
            <label class="skn-form__lbl" for="skn-label">{{ t("admin:appearance.editor.name") }}</label>
            <input
              id="skn-label"
              v-model="adm.skinEd.label"
              class="set-input"
              maxlength="40"
              :placeholder="t('admin:appearance.editor.name_placeholder')"
            />
            <label class="skn-form__lbl" for="skn-desc">{{ t("admin:appearance.editor.description") }}</label>
            <input id="skn-desc" v-model="adm.skinEd.description" class="set-input" maxlength="200" />
            <template v-if="adm.skinEd.mode === 'create'">
              <label class="skn-form__lbl" for="skn-base" :title="t('admin:appearance.editor.base_help')">{{
                t("admin:appearance.editor.base")
              }}</label>
              <select
                id="skn-base"
                class="set-select"
                :value="adm.skinEd.base"
                @change="adm.skinEdBase(($event.target as HTMLInputElement).value)"
              >
                <option v-for="b in adm.skinBases" :key="'skb-' + (b.id || 'ardoise')" :value="b.id">
                  {{ skinLabel(b) }}
                </option>
              </select>
            </template>
            <label class="skn-form__lbl" for="skn-brand" :title="t('admin:appearance.editor.brand_help')">{{
              t("admin:appearance.editor.brand")
            }}</label>
            <input
              id="skn-brand"
              v-model="adm.skinEd.brand"
              class="set-input"
              maxlength="40"
              placeholder="Elpis"
            />
            <span class="skn-form__lbl">{{ t("admin:appearance.editor.swatches") }}</span>
            <div class="flex items-center gap-2">
              <input
                v-for="(c, i) in adm.skinEd.swatch"
                :key="'sw' + i"
                type="color"
                class="skn-color"
                :value="adm.skinHex(c)"
                :aria-label="
                  [
                    t('admin:appearance.editor.swatch_rail_aria'),
                    t('admin:appearance.editor.swatch_background_aria'),
                    t('admin:appearance.editor.swatch_accent_aria'),
                  ][i]
                "
                :title="
                  [
                    t('admin:appearance.editor.swatch_rail'),
                    t('admin:appearance.editor.swatch_background'),
                    t('admin:appearance.editor.swatch_accent'),
                  ][i]
                "
                @input="adm.skinEd.swatch[i] = ($event.target as HTMLInputElement).value"
              />
              <label
                class="inline-flex items-center gap-1.5 text-xs text-slate-600 ml-2 cursor-pointer"
                :title="t('admin:appearance.editor.dark_base_title')"
              >
                <input
                  v-model="adm.skinEd.darkBase"
                  type="checkbox"
                  class="rounded border-slate-300 text-blue-600"
                />{{ t("admin:appearance.editor.dark_base") }}
              </label>
            </div>
          </div>

          <div>
            <div class="flex items-center gap-3 mb-2">
              <span class="text-xs font-medium text-slate-600">{{
                t("admin:appearance.editor.tokens")
              }}</span>
              <div
                class="adm-seg adm-seg--sm"
                role="radiogroup"
                :aria-label="t('admin:appearance.editor.mode_edited_aria')"
              >
                <button
                  v-for="m in [
                    { value: 'light', label: t('admin:shell.mode.light') },
                    { value: 'dark', label: t('admin:shell.mode.dark') },
                  ]"
                  :key="'skm-' + m.value"
                  type="button"
                  role="radio"
                  :aria-checked="adm.skinEd.view === m.value ? 'true' : 'false'"
                  class="adm-seg__btn"
                  :class="adm.skinEd.view === m.value ? 'is-active' : ''"
                  @click="adm.skinEd.view = m.value"
                >
                  {{ m.label }}
                </button>
              </div>
              <span
                v-if="adm.skinEdExtraCount"
                class="text-[11px] text-slate-400"
                :title="t('admin:appearance.editor.extra_tokens_title')"
                >{{ t("admin:appearance.editor.extra_tokens", { value: adm.skinEdExtraCount }) }}</span
              >
            </div>
            <div class="skn-toks">
              <div v-for="token in adm.SKIN_TOKENS" :key="'skt-' + token.k" class="skn-tok">
                <label class="skn-tok__lbl" :for="'skt-' + token.k" :title="token.k">{{ t(token.l) }}</label>
                <input
                  v-if="token.color !== false"
                  type="color"
                  class="skn-color"
                  :value="adm.skinHex(adm.skinEd.tokens[adm.skinEd.view][token.k])"
                  :aria-label="t('admin:appearance.editor.token_color_aria', { name: t(token.l) })"
                  @input="
                    adm.skinEd.tokens[adm.skinEd.view][token.k] = ($event.target as HTMLInputElement).value
                  "
                />
                <input
                  :id="'skt-' + token.k"
                  v-model="adm.skinEd.tokens[adm.skinEd.view][token.k]"
                  class="set-input skn-tok__val"
                  spellcheck="false"
                  autocomplete="off"
                  maxlength="200"
                />
              </div>
            </div>
          </div>

          <details class="skn-css">
            <summary class="text-xs font-medium text-slate-600 cursor-pointer">
              {{ t("admin:appearance.editor.advanced_css") }}
            </summary>
            <textarea
              v-model="adm.skinEd.css"
              rows="8"
              class="set-textarea font-mono text-xs mt-2"
              spellcheck="false"
              :placeholder="CSS_EXAMPLE"
              :title="t('admin:appearance.editor.css_help')"
            ></textarea>
          </details>

          <details class="skn-css">
            <summary class="text-xs font-medium text-slate-600 cursor-pointer">
              {{ t("admin:appearance.editor.editor_css") }}
            </summary>
            <textarea
              v-model="adm.skinEd.editeurCss"
              rows="8"
              class="set-textarea font-mono text-xs mt-2"
              spellcheck="false"
              :placeholder="EDITOR_CSS_EXAMPLE"
              :title="t('admin:appearance.editor.editor_css_help')"
            ></textarea>
          </details>

          <p v-if="adm.skinEd.error" class="adm-empty adm-empty--error" role="alert">
            <i class="ph ph-warning" aria-hidden="true"></i> {{ adm.skinEd.error }}
          </p>
        </div>

        <div class="skn-ed__side">
          <div
            class="skn-prev"
            :style="adm.skinPreviewStyle"
            role="img"
            :aria-label="t('admin:appearance.editor.preview_aria')"
          >
            <div class="skn-prev__rail">
              <span class="skn-prev__brand">{{ adm.skinEd.brand || "Elpis" }}</span>
              <span class="skn-prev__item skn-prev__item--on">{{ t("admin:appearance.preview.chat") }}</span>
              <span class="skn-prev__item">{{ t("admin:appearance.preview.sandbox") }}</span>
              <span class="skn-prev__item">{{ t("admin:appearance.preview.routines") }}</span>
            </div>
            <div class="skn-prev__main">
              <div class="skn-prev__word" aria-hidden="true">
                <span class="skn-prev__ink">{{ PREVIEW_WORD[0] }}</span><span class="skn-prev__clay">{{
                  PREVIEW_WORD[1]
                }}</span
                ><span class="skn-prev__ink">{{ PREVIEW_WORD[2] }}</span>
                <span class="skn-prev__mute">{{ t("admin:appearance.preview.home") }}</span>
              </div>
              <div class="skn-prev__bubble">{{ t("admin:appearance.preview.bubble") }}</div>
              <div class="skn-prev__card">
                <div class="skn-prev__title">{{ t("admin:appearance.preview.reply") }}</div>
                <div class="skn-prev__sub">
                  <i18next :translation="t('admin:appearance.preview.sub')">
                    <template #link
                      ><span class="skn-prev__link">{{ t("admin:appearance.preview.link") }}</span></template
                    >
                  </i18next>
                </div>
                <div class="skn-prev__muted">{{ t("admin:appearance.preview.muted") }}</div>
              </div>
              <div class="skn-prev__chips">
                <span class="skn-prev__chip skn-prev__chip--ok">{{ t("admin:appearance.preview.ok") }}</span>
                <span class="skn-prev__chip skn-prev__chip--warn">{{
                  t("admin:appearance.preview.warning")
                }}</span>
                <span class="skn-prev__chip skn-prev__chip--danger">{{
                  t("admin:appearance.preview.error")
                }}</span>
              </div>
              <span class="skn-prev__btn">{{ t("admin:appearance.preview.send") }}</span>
            </div>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>
