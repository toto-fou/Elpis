<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/tabs/ConnectorsTab.vue — Settings › Secrets › Git accounts: accounts set by a server, organization or repository URL, write-only token. -->
<script setup lang="ts">
import { nextTick, ref } from "vue";

import { gitTypeName } from "../../../features/settings/git-connectors";
import { useSettingsDomain } from "../../../features/settings/domain";
import { t } from "../../../platform/i18n";
import { accountTarget } from "../../../utils/git-scope";

const settings = useSettingsDomain();
const levels = ref<HTMLElement | null>(null);

/** Arrow keys in « Use this account for »: the neighbouring level is chosen and takes the focus. */
function neighborLevel(step: number): void {
  const f = settings.gitConnForm;
  if (!f?.levels.length) return;
  const i = f.levels.indexOf(f.scope);
  f.scope = f.levels[i < 0 ? 0 : (i + step + f.levels.length) % f.levels.length] ?? f.scope;
  void nextTick(() => levels.value?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus());
}
</script>

<template>
  <!-- eslint-disable vue/multiline-html-element-content-newline -->
  <div class="space-y-5 max-w-xl" data-onglet-git>
    <p class="text-xs text-slate-500 leading-snug" data-regle>
      {{ t("settings:git.intro") }}
    </p>
    <div v-if="settings.gitConnectors.length" class="space-y-2">
      <div v-for="c in settings.gitConnectors" :key="c.id" class="border border-slate-200 rounded-xl p-3.5">
        <div class="flex items-center gap-3">
          <i class="ph ph-git-branch text-lg text-slate-400 shrink-0"></i>
          <div class="flex-1 min-w-0">
            <div class="text-sm font-medium text-slate-800 truncate" data-portee-compte>
              {{ accountTarget(c)
              }}<span v-if="c.label" class="text-slate-500 font-normal"> · {{ c.label }}</span>
              <span
                v-if="c.path === null"
                class="ml-1.5 text-xs font-normal text-amber-600"
                :title="t('settings:git.inactive_title')"
                data-sans-portee
                >{{ t("settings:git.inactive") }}</span
              >
              <span
                v-if="c.to_verify"
                class="ml-1.5 text-xs font-normal text-amber-600"
                :title="t('settings:git.to_verify_title')"
                data-a-verifier
                >{{ t("settings:git.to_verify") }}</span
              >
            </div>
            <div class="text-xs text-slate-500">
              {{ gitTypeName(c.provider_type) }}<span v-if="c.username"> · {{ c.username }}</span>
            </div>
          </div>
          <span
            v-if="settings.gitConnTest[c.id]"
            class="text-xs shrink-0"
            :class="
              settings.gitConnTest[c.id]?.testing
                ? 'text-slate-500'
                : settings.gitConnTest[c.id]?.ok
                  ? 'text-green-600'
                  : 'text-red-500'
            "
          >
            {{
              settings.gitConnTest[c.id]?.testing
                ? "…"
                : settings.gitConnTest[c.id]?.ok
                  ? "✓ " + (settings.gitConnTest[c.id]?.login || "OK")
                  : "✗ " + (settings.gitConnTest[c.id]?.error || t("settings:git.failed"))
            }}
          </span>
          <button
            :title="t('settings:test_connection')"
            class="px-2 py-1 text-xs rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50 shrink-0"
            @click="settings.testGitConnector(c)"
          >
            {{ t("settings:test") }}
          </button>
          <button
            :title="t('common:actions.edit')"
            :aria-label="t('settings:git.edit_account')"
            class="w-7 h-7 rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-700 flex items-center justify-center shrink-0"
            @click="settings.editGitConnector(c)"
          >
            <i class="ph ph-pencil-simple" aria-hidden="true"></i>
          </button>
          <button
            :title="t('common:actions.delete')"
            :aria-label="t('settings:git.delete_account')"
            class="w-7 h-7 rounded-md text-slate-500 hover:bg-red-50 hover:text-red-600 flex items-center justify-center shrink-0"
            @click="settings.deleteGitConnector(c)"
          >
            <i class="ph ph-trash" aria-hidden="true"></i>
          </button>
        </div>
        <p
          v-if="
            settings.gitConnTest[c.id] && settings.gitConnTest[c.id]?.hint && !settings.gitConnTest[c.id]?.ok
          "
          class="text-xs text-amber-600 mt-2 leading-snug"
        >
          {{ settings.gitConnTest[c.id]?.hint }}
        </p>
      </div>
    </div>
    <p v-else-if="!settings.gitConnForm" class="text-sm text-slate-500 py-4 text-center">
      {{ t("settings:git.none") }}
    </p>

    <div v-if="settings.gitConnForm" class="border border-blue-200 bg-blue-50/40 rounded-xl p-4 space-y-2.5">
      <div class="text-sm font-medium text-slate-700">
        {{ settings.gitConnForm.id ? t("settings:git.form.edit") : t("settings:git.form.new") }}
      </div>

      <div>
        <label for="git-url" class="text-xs font-medium text-slate-500">{{
          t("settings:git.form.url")
        }}</label>
        <input
          id="git-url"
          v-model="settings.gitConnForm.repo_url"
          :placeholder="t('settings:git.form.url_placeholder')"
          autocomplete="off"
          spellcheck="false"
          aria-describedby="git-url-aide"
          class="set-input mt-0.5 font-mono"
          data-url
          @input="settings.readGitConnUrl()"
          @change="settings.parseGitRepoUrl()"
        />
        <p id="git-url-aide" class="text-xs text-slate-500 mt-1 leading-snug">
          {{ t("settings:git.form.url_help") }}
        </p>
      </div>

      <div v-if="settings.gitConnForm.levels.length">
        <div id="git-portee-lbl" class="text-xs font-medium text-slate-500">
          {{ t("settings:git.form.scope") }}
        </div>
        <div
          ref="levels"
          class="flex flex-wrap gap-1.5 mt-1"
          role="radiogroup"
          aria-labelledby="git-portee-lbl"
          @keydown.left.prevent="neighborLevel(-1)"
          @keydown.up.prevent="neighborLevel(-1)"
          @keydown.right.prevent="neighborLevel(1)"
          @keydown.down.prevent="neighborLevel(1)"
        >
          <button
            v-for="(n, i) in settings.gitConnForm.levels"
            :key="n"
            type="button"
            role="radio"
            class="px-2 py-0.5 text-xs rounded-md border transition-colors"
            :class="
              settings.gitConnForm.scope === n
                ? 'border-blue-300 bg-blue-50 text-blue-700'
                : 'border-slate-200 text-slate-600 hover:bg-slate-50'
            "
            :aria-checked="settings.gitConnForm.scope === n ? 'true' : 'false'"
            :tabindex="
              settings.gitConnForm.scope === n ||
              (i === 0 && !settings.gitConnForm.levels.includes(settings.gitConnForm.scope))
                ? 0
                : -1
            "
            data-niveau
            @click="settings.gitConnForm.scope = n"
          >
            <span class="font-mono">{{ n }}</span><template v-if="i === 0">
              · {{ t("settings:git.form.whole_server") }}</template
            >
          </button>
        </div>
      </div>

      <div>
        <label for="git-type" class="text-xs font-medium text-slate-500">{{
          t("settings:git.form.server_type")
        }}</label>
        <select
          id="git-type"
          v-model="settings.gitConnForm.provider_type"
          class="set-select w-full mt-0.5"
          @change="settings.retypeGitConn()"
        >
          <option v-for="kind in settings.gitConnTypes" :key="kind" :value="kind">
            {{ gitTypeName(kind) }}
          </option>
        </select>
      </div>

      <div class="grid grid-cols-2 gap-2.5">
        <div>
          <label for="git-identifiant" class="text-xs font-medium text-slate-500">{{
            t("settings:git.form.username")
          }}</label>
          <input
            id="git-identifiant"
            v-model="settings.gitConnForm.username"
            :placeholder="t('settings:git.form.username_placeholder')"
            autocomplete="off"
            class="set-input mt-0.5"
          />
        </div>
        <div>
          <label for="git-jeton" class="text-xs font-medium text-slate-500">{{
            settings.gitConnForm.provider_type === "github"
              ? t("settings:git.form.access_token")
              : t("settings:git.form.token_or_password")
          }}</label>
          <input
            id="git-jeton"
            v-model="settings.gitConnForm.token"
            type="password"
            autocomplete="off"
            :placeholder="
              settings.gitConnForm.id
                ? t('settings:git.form.token_unchanged')
                : settings.gitConnForm.provider_type === 'github'
                  ? 'ghp_…'
                  : ''
            "
            class="set-input mt-0.5"
          />
        </div>
      </div>
      <div>
        <label for="git-nom" class="text-xs font-medium text-slate-500">{{
          t("settings:git.form.name")
        }}</label>
        <input
          id="git-nom"
          v-model="settings.gitConnForm.label"
          :placeholder="t('settings:git.form.name_placeholder')"
          class="set-input mt-0.5"
        />
      </div>

      <button
        type="button"
        class="text-xs text-slate-500 hover:text-slate-700 flex items-center gap-1"
        @click="settings.gitConnAdvanced = !settings.gitConnAdvanced"
      >
        <i class="ph" :class="settings.gitConnAdvanced ? 'ph-minus' : 'ph-plus'"></i>
        {{ t("settings:git.form.advanced") }}
      </button>
      <div v-if="settings.gitConnAdvanced" class="space-y-2.5 pt-2 border-t border-blue-100">
        <div>
          <label for="git-api" class="text-xs font-medium text-slate-500">{{
            t("settings:git.form.api_url")
          }}</label>
          <input
            id="git-api"
            v-model="settings.gitConnForm.api_base"
            :placeholder="t('settings:git.form.api_placeholder')"
            aria-describedby="git-api-aide"
            class="set-input mt-0.5 font-mono"
          />
          <p id="git-api-aide" class="text-xs text-slate-500 mt-1 leading-snug">
            {{ t("settings:git.form.api_help") }}
          </p>
        </div>
      </div>
      <div class="flex items-center gap-2 pt-1">
        <button
          :disabled="settings.gitConnBusy"
          class="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
          @click="settings.saveGitConnector()"
        >
          {{ settings.gitConnForm.id ? t("common:actions.save") : t("common:actions.add") }}
        </button>
        <button
          class="px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
          @click="settings.cancelGitConnector()"
        >
          {{ t("common:actions.cancel") }}
        </button>
      </div>
    </div>
    <button
      v-if="!settings.gitConnForm"
      class="w-full px-3 py-2 border border-dashed border-slate-300 rounded-lg text-sm text-slate-500 hover:border-blue-300 hover:text-blue-600 transition-colors flex items-center justify-center gap-1.5"
      @click="settings.newGitConnector()"
    >
      <i class="ph ph-plus"></i> {{ t("settings:git.add") }}
    </button>
  </div>
</template>
