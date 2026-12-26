<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/tabs/ConnectionsTab.vue — Settings › Secrets › MCP tokens: tool tokens and authorized apps. -->
<script setup lang="ts">
import { computed } from "vue";

import { useSettingsDomain } from "../../../features/settings/domain";
import { t } from "../../../platform/i18n";
import { categoryLabel } from "../../../utils/tool-categories";

const settings = useSettingsDomain();
const tokens = computed(() => settings.cnxState.tokens);
const reveal = computed(() => settings.cnxState.reveal);
const form = computed(() => settings.cnxState.form);
/** Creation allowed: tool tokens permitted by the administrator; nothing is treated as closed before the list has arrived. */
const creatable = computed(() => !settings.cnxState.policy || settings.cnxState.policy.tools_enabled);
</script>

<template>
  <!-- eslint-disable vue/multiline-html-element-content-newline -->
  <div class="space-y-5 max-w-2xl" data-jetons>
    <p class="text-xs text-slate-500 leading-snug" data-protection>
      {{ t("settings:tokens.protection") }}
    </p>
    <div
      v-if="reveal"
      class="border rounded-xl p-4 space-y-3"
      :class="reveal.token ? 'border-amber-300 bg-amber-50/60' : 'border-slate-200'"
      data-jeton-montre
    >
      <div class="flex items-center gap-2">
        <i class="ph ph-key text-slate-500" aria-hidden="true"></i>
        <div class="text-sm font-medium text-slate-800 flex-1 truncate">
          {{ reveal.item.name }}
        </div>
        <button
          :aria-label="t('common:actions.close')"
          class="w-7 h-7 rounded-md text-slate-500 hover:bg-slate-100 flex items-center justify-center"
          @click="settings.cnxCloseReveal()"
        >
          <i class="ph ph-x" aria-hidden="true"></i>
        </button>
      </div>
      <template v-if="reveal.token">
        <p class="text-xs text-amber-700">{{ t("settings:tokens.copy_now") }}</p>
        <div class="flex items-center gap-2">
          <code
            class="flex-1 min-w-0 truncate font-mono text-xs bg-white border border-slate-200 rounded-md px-2.5 py-1.5 select-all"
            >{{ reveal.token }}</code
          >
          <button
            class="px-2.5 py-1.5 text-xs rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50 shrink-0"
            @click="settings.cnxCopy(reveal.token)"
          >
            {{ t("common:actions.copy") }}
          </button>
        </div>
      </template>
      <p v-else class="text-xs text-slate-500">
        <i18next :translation="t('settings:tokens.replace_placeholder')">
          <template #token
            ><code class="font-mono">{{ t("settings:tokens.config.placeholder") }}</code></template
          >
        </i18next>
      </p>
      <div class="flex flex-wrap gap-1" role="tablist">
        <button
          v-for="b in settings.cnxBlocks()"
          :key="b.id"
          role="tab"
          :aria-selected="settings.cnxState.tab === b.id ? 'true' : 'false'"
          class="h-7 px-2.5 rounded-md text-xs transition-colors"
          :class="
            settings.cnxState.tab === b.id
              ? 'bg-blue-50 text-blue-700 font-semibold'
              : 'text-slate-600 hover:bg-slate-100'
          "
          @click="settings.cnxState.tab = b.id"
        >
          {{ b.label }}
        </button>
      </div>
      <template v-for="b in settings.cnxBlocks()" :key="'blk' + b.id">
        <div v-if="settings.cnxState.tab === b.id" class="relative">
          <pre
            class="font-mono text-xs leading-relaxed bg-slate-50 border border-slate-200 rounded-lg p-3 max-h-64 overflow-auto custom-scrollbar whitespace-pre"
            >{{ b.text }}</pre>
          <button
            class="absolute top-2 right-2 px-2 py-1 text-xs rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
            @click="settings.cnxCopy(b.text)"
          >
            {{ t("common:actions.copy") }}
          </button>
        </div>
      </template>
      <div
        v-if="reveal.item.kind === 'tools'"
        class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500"
      >
        <span>{{ t("settings:tokens.schemas") }}</span>
        <template v-for="f in reveal.item.families" :key="'sch' + f">
          <a
            :href="settings.cnxSchemaHref(f)"
            target="_blank"
            rel="noopener"
            class="text-blue-600 hover:underline"
            >{{ t("settings:tokens.schema_link", { name: f }) }}</a
          >
        </template>
      </div>
    </div>

    <div v-if="tokens.length" class="space-y-2">
      <div
        v-for="tok in tokens"
        :key="tok.id"
        class="border border-slate-200 rounded-xl p-3.5 flex items-center gap-3"
        data-jeton
      >
        <i class="ph ph-key text-lg text-slate-400 shrink-0" aria-hidden="true"></i>
        <div class="flex-1 min-w-0">
          <div class="text-sm font-medium text-slate-800 truncate">
            {{ tok.name }}
            <span class="text-slate-400 font-normal font-mono text-xs">…{{ tok.hint }}</span>
          </div>
          <div class="text-xs text-slate-500 truncate">
            <template v-if="tok.families.length">{{ tok.families.join(", ") }} · </template
            >{{ t("settings:tokens.created", { date: settings.cnxDate(tok.created_at) }) }} ·
            {{
              tok.last_used_at
                ? t("settings:tokens.used", { date: settings.cnxDate(tok.last_used_at) })
                : t("settings:tokens.never_used")
            }}
            <template v-if="tok.expires_at">
              · {{ t("settings:tokens.expires", { date: settings.cnxDate(tok.expires_at) }) }}</template
            >
          </div>
        </div>
        <button
          :title="t('settings:tokens.client_config')"
          :aria-label="t('settings:tokens.client_config')"
          class="w-7 h-7 rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-700 flex items-center justify-center shrink-0"
          @click="settings.cnxShowConfig(tok)"
        >
          <i class="ph ph-brackets-curly" aria-hidden="true"></i>
        </button>
        <button
          :disabled="settings.cnxState.busy || !creatable"
          :title="t('settings:tokens.regenerate')"
          :aria-label="t('settings:tokens.regenerate_label')"
          class="w-7 h-7 rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-700 flex items-center justify-center shrink-0"
          @click="settings.cnxRegenerate(tok)"
        >
          <i class="ph ph-arrows-clockwise" aria-hidden="true"></i>
        </button>
        <button
          :title="t('settings:tokens.revoke')"
          :aria-label="t('settings:tokens.revoke_label')"
          class="w-7 h-7 rounded-md text-slate-500 hover:bg-red-50 hover:text-red-600 flex items-center justify-center shrink-0"
          @click="settings.cnxRevoke(tok)"
        >
          <i class="ph ph-trash" aria-hidden="true"></i>
        </button>
      </div>
    </div>
    <p v-else-if="!form" class="text-sm text-slate-500 py-4 text-center">
      {{ t("settings:tokens.none") }}
    </p>

    <div v-if="form" class="border border-blue-200 bg-blue-50/40 rounded-xl p-4 space-y-2.5">
      <div class="text-sm font-medium text-slate-700">{{ t("settings:tokens.new") }}</div>
      <div>
        <label for="cnx-name" class="text-xs font-medium text-slate-500">{{
          t("settings:tokens.form.name")
        }}</label>
        <input
          id="cnx-name"
          v-model="form.name"
          maxlength="80"
          :placeholder="t('settings:tokens.form.name_placeholder')"
          class="set-input mt-0.5"
          data-nom-jeton
        />
      </div>
      <template v-if="settings.cnxState.policy">
        <div>
          <div class="text-xs font-medium text-slate-500 mb-1">{{ t("settings:tokens.form.families") }}</div>
          <div class="flex flex-wrap gap-x-4 gap-y-1.5">
            <label
              v-for="f in settings.cnxState.policy.families"
              :key="'cf' + f.name"
              class="inline-flex items-center gap-1.5 text-sm text-slate-700 cursor-pointer"
            >
              <input v-model="form.families[f.name]" type="checkbox" class="rounded border-slate-300" />
              {{ categoryLabel(f) }} <span class="font-mono text-xs text-slate-400">{{ f.name }}</span>
            </label>
          </div>
          <p v-if="form.families.desktop" class="text-xs text-amber-700 mt-1">
            {{ t("settings:tokens.form.desktop_warning") }}
          </p>
        </div>
        <div>
          <label for="cnx-days" class="text-xs font-medium text-slate-500">{{
            t("settings:tokens.form.validity")
          }}</label>
          <div class="flex items-center gap-2 mt-0.5">
            <input
              id="cnx-days"
              v-model.number="form.days"
              type="number"
              min="0"
              :max="settings.cnxState.policy.max_days || 3650"
              class="set-input w-28"
            />
            <span class="text-xs text-slate-500">{{
              settings.cnxState.policy.max_days
                ? t("settings:tokens.form.days_max", { max: settings.cnxState.policy.max_days })
                : t("settings:tokens.form.days_unlimited")
            }}</span>
          </div>
        </div>
      </template>
      <p v-if="settings.cnxState.error" class="text-xs text-red-600" role="alert">
        {{ settings.cnxState.error }}
      </p>
      <div class="flex items-center gap-2 pt-1">
        <button
          :disabled="settings.cnxState.busy"
          class="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
          @click="settings.cnxCreate()"
        >
          {{ t("common:actions.create") }}
        </button>
        <button
          class="px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
          @click="settings.cnxCancel()"
        >
          {{ t("common:actions.cancel") }}
        </button>
      </div>
    </div>
    <button
      v-if="!form"
      :disabled="!creatable"
      data-nouveau-jeton
      class="w-full px-3 py-2 border border-dashed border-slate-300 rounded-lg text-sm text-slate-500 hover:border-blue-300 hover:text-blue-600 transition-colors flex items-center justify-center gap-1.5 disabled:opacity-50"
      @click="settings.cnxNew()"
    >
      <i class="ph ph-plus" aria-hidden="true"></i> {{ t("settings:tokens.new") }}
    </button>
    <p v-if="settings.cnxState.loaded && !creatable" class="text-xs text-slate-500" data-desactive>
      {{ t("settings:tokens.disabled") }}
    </p>

    <div v-if="settings.cnxState.oauthEnabled || settings.cnxState.grants.length" class="pt-2 space-y-2">
      <div class="text-sm font-medium text-slate-700">{{ t("settings:tokens.apps") }}</div>
      <p class="text-xs text-slate-500">
        <i18next :translation="t('settings:tokens.apps_help')">
          <template #url
            ><span class="font-mono">{{ settings.cnxState.bridgeUrl || "/api/mcp-bridge" }}</span></template
          >
        </i18next>
      </p>
      <div
        v-for="g in settings.cnxState.grants"
        :key="g.grant_id"
        class="border border-slate-200 rounded-xl p-3.5 flex items-center gap-3"
      >
        <i class="ph ph-plugs-connected text-lg text-slate-400 shrink-0" aria-hidden="true"></i>
        <div class="flex-1 min-w-0">
          <div class="text-sm font-medium text-slate-800 truncate" :title="g.client_id">
            {{ g.client_name }}
          </div>
          <div class="text-xs text-slate-500 truncate">
            {{ g.families.join(", ") }}
            · {{ t("settings:tokens.authorized", { date: settings.cnxDate(g.created_at) }) }} ·
            {{
              g.last_used_at
                ? t("settings:tokens.used", { date: settings.cnxDate(g.last_used_at) })
                : t("settings:tokens.never_used")
            }}
          </div>
        </div>
        <button
          :title="t('settings:tokens.remove_access')"
          :aria-label="t('settings:tokens.remove_access')"
          class="w-7 h-7 rounded-md text-slate-500 hover:bg-red-50 hover:text-red-600 flex items-center justify-center shrink-0"
          @click="settings.cnxRevokeGrant(g)"
        >
          <i class="ph ph-trash" aria-hidden="true"></i>
        </button>
      </div>
      <p v-if="!settings.cnxState.grants.length" class="text-sm text-slate-500 py-2 text-center">
        {{ t("settings:tokens.no_apps") }}
      </p>
    </div>
  </div>
</template>
