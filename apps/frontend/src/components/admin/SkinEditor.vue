<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/SkinEditor.vue — a skin being created or changed: what it is called, its colours in each mode, its own styles, and what it gives beside them. -->
<script setup lang="ts">
import { computed, onMounted, ref } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { t } from "../../platform/i18n";
import { skinLabel } from "../../utils/look-names";
import { slugOf } from "../../utils/pure-utils";
import ChoiceList from "./ChoiceList.vue";
import ConsoleRow from "./ConsoleRow.vue";

const ID_MAX = 32;
/** The product name of the preview, in its three inks. */
const WORD = ["EL", "P", "IS"] as const;
const MODES = [
  { value: "light" as const, text: t("admin:shell.mode.light") },
  { value: "dark" as const, text: t("admin:shell.mode.dark") },
];
const SWATCHES = [
  "admin:appearance.editor.swatch_rail",
  "admin:appearance.editor.swatch_background",
  "admin:appearance.editor.swatch_accent",
] as const;
const SHEETS = [
  {
    key: "css",
    label: "admin:appearance.editor.advanced_css",
    hint: "admin:appearance.editor.css_help",
    example: ".elpis-skin-self .elpis-compose-card { box-shadow: none; }",
  },
  {
    key: "editeurCss",
    label: "admin:appearance.editor.editor_css",
    hint: "admin:appearance.editor.editor_css_help",
    example: ".elpis-skin-self .ed2--encre { --ed-code-bg: #1b1815; --ed-plan: #1b1815; }",
  },
] as const;

const adm = useAdminDomain();
const ed = computed(() => adm.skinEd!);
const tokens = computed(() => ed.value.tokens[ed.value.view]);
const creating = computed(() => ed.value.mode === "create");
const product = computed(() => ed.value.brand || adm.configForm?.app_info.name || "Elpis");
/** Typed by hand, the identifier no longer follows the name. */
const idTyped = ref(false);
function rename(name: string): void {
  ed.value.label = name;
  if (creating.value && !idTyped.value) ed.value.id = slugOf(name, ID_MAX);
}
const typed = (event: Event): string => (event.target as HTMLInputElement).value;

onMounted(() => globalThis.document.getElementById("skin-name")?.focus());
</script>

<template>
  <div class="sv-beside">
    <section class="adm-card sv-card">
      <h2>
        {{
          creating
            ? t("admin:appearance.editor.new")
            : t("admin:appearance.editor.edit_title", { name: ed.label })
        }}
      </h2>
      <div class="adm-rows">
        <p v-if="ed.error" class="sv-problem" role="alert">
          <i class="ph ph-warning" aria-hidden="true"></i>{{ ed.error }}
        </p>
        <ConsoleRow :label="t('admin:appearance.editor.name')" for="skin-name">
          <input
            id="skin-name"
            type="text"
            class="set-input sv-medium"
            maxlength="40"
            :value="ed.label"
            :placeholder="t('admin:appearance.editor.name_placeholder')"
            autocomplete="off"
            @input="rename(typed($event))"
          />
        </ConsoleRow>
        <ConsoleRow
          v-if="creating"
          :label="t('admin:appearance.editor.id')"
          :hint="t('admin:appearance.editor.id_help')"
          for="skin-id"
        >
          <input
            id="skin-id"
            v-model.trim="ed.id"
            type="text"
            class="set-input sv-medium sv-code"
            :maxlength="ID_MAX"
            :placeholder="t('admin:appearance.editor.id_placeholder')"
            spellcheck="false"
            autocomplete="off"
            @input="idTyped = true"
          />
        </ConsoleRow>
        <ConsoleRow :label="t('admin:appearance.editor.description')" for="skin-description">
          <input
            id="skin-description"
            v-model="ed.description"
            type="text"
            class="set-input sv-medium"
            maxlength="200"
          />
        </ConsoleRow>
        <ConsoleRow
          v-if="creating"
          :label="t('admin:appearance.editor.base')"
          :hint="t('admin:appearance.editor.base_help')"
          for="skin-base"
        >
          <select id="skin-base" class="set-select" :value="ed.base" @change="adm.skinEdBase(typed($event))">
            <option v-for="s in adm.skinAdm.list" :key="s.id" :value="s.id">{{ skinLabel(s) }}</option>
          </select>
        </ConsoleRow>
        <ConsoleRow
          :label="t('admin:appearance.editor.brand')"
          :hint="t('admin:appearance.editor.brand_help')"
          for="skin-brand"
        >
          <input
            id="skin-brand"
            v-model="ed.brand"
            type="text"
            class="set-input sv-medium"
            maxlength="40"
            :placeholder="product"
          />
        </ConsoleRow>
        <ConsoleRow
          :label="t('admin:appearance.editor.swatches')"
          :hint="t('admin:appearance.editor.swatches_help')"
        >
          <input
            v-for="(name, i) in SWATCHES"
            :key="name"
            type="color"
            class="sv-color"
            :value="adm.skinHex(ed.swatch[i])"
            :title="t(name)"
            :aria-label="t(name)"
            @input="ed.swatch[i] = typed($event)"
          />
          <label class="sv-check" :title="t('admin:appearance.editor.dark_base_title')">
            <input v-model="ed.darkBase" type="checkbox" />{{ t("admin:appearance.editor.dark_base") }}
          </label>
        </ConsoleRow>
        <ConsoleRow :label="t('admin:appearance.editor.tokens')" for="skin-mode">
          <ChoiceList id="skin-mode" v-model="ed.view" :options="MODES" />
          <span
            v-if="adm.skinEdExtraCount"
            class="adm-unit"
            :title="t('admin:appearance.editor.extra_tokens_title')"
            >{{ t("admin:appearance.editor.extra_tokens", { value: adm.skinEdExtraCount }) }}</span
          >
        </ConsoleRow>
        <div class="skn-toks">
          <div v-for="token in adm.SKIN_TOKENS" :key="token.k" class="skn-tok">
            <label :for="`skin${token.k}`" :title="token.k">{{ t(token.l) }}</label>
            <input
              v-if="token.color !== false"
              type="color"
              class="sv-color"
              :value="adm.skinHex(tokens[token.k])"
              :aria-label="t('admin:appearance.editor.token_color_aria', { name: t(token.l) })"
              @input="tokens[token.k] = typed($event)"
            />
            <input
              :id="`skin${token.k}`"
              v-model="tokens[token.k]"
              type="text"
              class="set-input sv-code"
              maxlength="200"
              spellcheck="false"
              autocomplete="off"
            />
          </div>
        </div>
        <details v-for="sheet in SHEETS" :key="sheet.key" class="sv-more">
          <summary :title="t(sheet.hint)">
            <i class="ph ph-caret-right" aria-hidden="true"></i>{{ t(sheet.label) }}
          </summary>
          <div>
            <textarea
              v-model="ed[sheet.key]"
              rows="8"
              class="set-textarea sv-text"
              :aria-label="t(sheet.label)"
              :placeholder="sheet.example"
              spellcheck="false"
            ></textarea>
          </div>
        </details>
      </div>
    </section>

    <aside class="sv-aside">
      <div
        class="skn-prev"
        :style="adm.skinPreviewStyle"
        role="img"
        :aria-label="t('admin:appearance.editor.preview_aria')"
      >
        <div class="skn-prev__rail">
          <span class="skn-prev__brand">{{ product }}</span>
          <span class="skn-prev__item skn-prev__item--on">{{ t("admin:appearance.preview.chat") }}</span>
          <span class="skn-prev__item">{{ t("admin:appearance.preview.sandbox") }}</span>
          <span class="skn-prev__item">{{ t("admin:appearance.preview.routines") }}</span>
        </div>
        <div class="skn-prev__main">
          <div class="skn-prev__word" aria-hidden="true">
            <span class="skn-prev__ink">{{ WORD[0] }}</span><span class="skn-prev__clay">{{ WORD[1] }}</span
            ><span class="skn-prev__ink">{{ WORD[2] }}</span>
            <span class="skn-prev__mute">{{ t("admin:appearance.preview.home") }}</span>
          </div>
          <div class="skn-prev__bubble">{{ t("admin:appearance.preview.bubble") }}</div>
          <div class="skn-prev__card">
            <div class="skn-prev__title">{{ t("admin:appearance.preview.reply") }}</div>
            <div class="skn-prev__sub">
              <i18next :translation="t('admin:appearance.preview.sub')">
                <template #link>
                  <span class="skn-prev__link">{{ t("admin:appearance.preview.link") }}</span>
                </template>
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
    </aside>
  </div>
</template>
