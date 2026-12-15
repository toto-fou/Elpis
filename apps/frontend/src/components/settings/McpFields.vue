<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/McpFields.vue — fields of the MCP server being edited (personal or published): one block (name, scope, type, address, auth, headers or variables). -->
<script setup lang="ts">
import { computed } from "vue";

import { useSettingsDomain } from "../../features/settings/domain";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";

const settings = useSettingsDomain();
const f = computed(() => settings.mcpForm);
const admin = computed(() => settings.user?.role === "admin");
// A saved "Local" server stays visible, read-only; none is offered when adding.
const TYPES = computed(() => [
  { v: "http", l: "HTTP" },
  { v: "sse", l: "SSE" },
  ...(f.value?.type === "stdio" ? [{ v: "stdio", l: t("settings:mcp.type.local") }] : []),
]);
const LOCAL_NOTICE = computed(() =>
  t(admin.value ? "settings:mcp.fields.local_notice_admin" : "settings:mcp.fields.local_notice_user"),
);
const AUTHS = computed(() => [
  { v: "", l: t("settings:mcp.auth.none") },
  { v: "bearer", l: t("settings:mcp.auth.bearer") },
  { v: "basic", l: t("settings:mcp.auth.basic") },
  { v: "header", l: t("settings:mcp.auth.api_key") },
  { v: "raw", l: t("settings:mcp.auth.raw") },
]);
const listKey = computed<"headers" | "env">(() => (f.value?.type === "stdio" ? "env" : "headers"));
const secretHint = (ph: string): string => (f.value?.has_auth ? t("settings:mcp.fields.unchanged") : ph);
const SECRET_ERRORS = {
  undecryptable: "settings:mcp.fields.secret_error.undecryptable",
  missing: "settings:mcp.fields.secret_error.missing",
  not_migrated: "settings:mcp.fields.secret_error.not_migrated",
} as const satisfies Record<string, TextKey>;
// Vault key missing: re-entering would fail too; only an administrator can restore it.
const secretError = computed(() => {
  const code = f.value?.secret_error;
  if (!code) return "";
  if (code === "key_unavailable")
    return t(
      admin.value ? "settings:mcp.fields.key_unavailable_admin" : "settings:mcp.fields.key_unavailable_user",
    );
  return t(
    code in SECRET_ERRORS
      ? SECRET_ERRORS[code as keyof typeof SECRET_ERRORS]
      : "settings:mcp.fields.secret_reenter",
  );
});
</script>

<template>
  <fieldset v-if="f" class="space-y-2.5 max-w-[600px] min-w-0" :disabled="settings.mcpBusy">
    <legend class="text-xs font-semibold text-slate-500 pb-1.5">
      {{ t("settings:mcp.fields.connection") }}
    </legend>
    <p v-if="f.type === 'stdio'" class="flex items-center gap-1.5 text-xs text-amber-700" role="status">
      <i class="ph ph-warning" aria-hidden="true"></i>{{ LOCAL_NOTICE }}
    </p>
    <p v-if="secretError" class="flex items-center gap-1.5 text-xs text-amber-700" role="status">
      <i class="ph ph-warning" aria-hidden="true"></i>{{ secretError }}
    </p>
    <div class="grid grid-cols-[88px_minmax(0,1fr)] items-start gap-x-3">
      <label for="mcp-nom" class="text-[13px] text-slate-500 pt-1.5">{{
        t("settings:mcp.fields.name")
      }}</label>
      <div>
        <input
          id="mcp-nom"
          v-model="f.name"
          :readonly="f.type === 'stdio'"
          class="elpis-mcp-champ"
          :placeholder="t('settings:mcp.fields.name_placeholder')"
          :aria-invalid="settings.mcpErrors.name ? 'true' : undefined"
          :aria-describedby="settings.mcpErrors.name ? 'mcp-err-nom' : undefined"
          @input="settings.mcpClearError('name')"
        />
        <p v-if="settings.mcpErrors.name" id="mcp-err-nom" class="mt-1 text-xs text-red-600">
          {{ settings.mcpErrors.name }}
        </p>
      </div>
    </div>
    <div v-if="!f.id && admin" class="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-x-3">
      <span id="mcp-portee-lbl" class="text-[13px] text-slate-500">{{ t("settings:mcp.fields.scope") }}</span>
      <div class="adm-seg adm-seg--sm w-fit" role="group" aria-labelledby="mcp-portee-lbl">
        <button
          type="button"
          class="adm-seg__btn"
          :class="{ 'is-active': f.scope === 'perso' }"
          :aria-pressed="f.scope === 'perso'"
          @click="settings.mcpSetScope('perso')"
        >
          {{ t("settings:mcp.fields.scope_me") }}
        </button>
        <button
          type="button"
          class="adm-seg__btn"
          :class="{ 'is-active': f.scope === 'partage' }"
          :aria-pressed="f.scope === 'partage'"
          :title="t('settings:mcp.fields.scope_all_title')"
          @click="settings.mcpSetScope('partage')"
        >
          {{ t("settings:mcp.fields.scope_all") }}
        </button>
      </div>
    </div>
    <div class="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-x-3">
      <span id="mcp-type-lbl" class="text-[13px] text-slate-500">{{ t("settings:mcp.fields.type") }}</span>
      <div class="adm-seg adm-seg--sm w-fit" role="group" aria-labelledby="mcp-type-lbl">
        <button
          v-for="kind in TYPES"
          :key="kind.v"
          type="button"
          class="adm-seg__btn disabled:opacity-50 disabled:cursor-not-allowed"
          :class="{ 'is-active': f.type === kind.v }"
          :aria-pressed="f.type === kind.v"
          :disabled="kind.v === 'stdio'"
          @click="settings.mcpSetType(kind.v)"
        >
          {{ kind.l }}
        </button>
      </div>
    </div>
    <div class="grid grid-cols-[88px_minmax(0,1fr)] items-start gap-x-3">
      <label
        :for="f.type === 'stdio' ? 'mcp-commande' : 'mcp-adresse'"
        class="text-[13px] text-slate-500 pt-1.5"
        >{{ f.type === "stdio" ? t("settings:mcp.fields.command") : t("settings:mcp.fields.address") }}</label
      >
      <div>
        <input
          v-if="f.type === 'stdio'"
          id="mcp-commande"
          v-model="f.command"
          readonly
          class="elpis-mcp-champ font-mono"
          :placeholder="t('settings:mcp.fields.command_placeholder')"
          :aria-invalid="settings.mcpErrors.command ? 'true' : undefined"
          :aria-describedby="settings.mcpErrors.command ? 'mcp-err-adresse' : undefined"
          @input="settings.mcpClearError('command')"
        />
        <input
          v-else
          id="mcp-adresse"
          v-model="f.url"
          class="elpis-mcp-champ font-mono"
          :placeholder="f.type === 'http' ? 'http://…:4445/mcp' : 'https://…/mcp-server/sse'"
          :aria-invalid="settings.mcpErrors.url ? 'true' : undefined"
          :aria-describedby="settings.mcpErrors.url ? 'mcp-err-adresse' : undefined"
          @input="settings.mcpClearError('url')"
        />
        <p
          v-if="settings.mcpErrors.url || settings.mcpErrors.command"
          id="mcp-err-adresse"
          class="mt-1 text-xs text-red-600"
        >
          {{ settings.mcpErrors.url || settings.mcpErrors.command }}
        </p>
      </div>
    </div>
    <label
      v-if="f.scope === 'partage' && admin"
      class="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-x-3 cursor-pointer"
      :title="t('settings:mcp.fields.active_title')"
    >
      <span class="text-[13px] text-slate-500">{{ t("settings:mcp.fields.active") }}</span>
      <span class="relative inline-flex items-center">
        <input
          v-model="f.enabled"
          type="checkbox"
          class="sr-only peer"
          :aria-label="t('settings:mcp.fields.active_label')"
        />
        <span class="set-switch-track block peer-checked:bg-blue-600 peer-checked:border-blue-600"></span>
      </span>
    </label>
    <div v-if="f.type !== 'stdio'" class="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-x-3">
      <label for="mcp-auth" class="text-[13px] text-slate-500">{{ t("settings:mcp.fields.auth") }}</label>
      <div class="flex flex-wrap gap-2">
        <select id="mcp-auth" v-model="f.auth_mode" class="elpis-mcp-champ w-auto min-w-[150px]">
          <option v-for="a in AUTHS" :key="a.v" :value="a.v">{{ a.l }}</option>
        </select>
        <input
          v-if="f.auth_mode === 'basic' || f.auth_mode === 'header'"
          v-model="f.auth_user"
          class="elpis-mcp-champ font-mono flex-1 min-w-[120px]"
          :placeholder="f.auth_mode === 'basic' ? 'username' : 'X-API-Key'"
          :aria-label="
            f.auth_mode === 'basic' ? t('settings:mcp.fields.user') : t('settings:mcp.fields.header_name')
          "
        />
        <input
          v-if="f.auth_mode"
          v-model="f.auth_secret"
          type="password"
          autocomplete="new-password"
          class="elpis-mcp-champ font-mono flex-[2_1_160px]"
          :aria-label="t('settings:mcp.fields.secret')"
          :placeholder="
            f.auth_mode === 'bearer'
              ? secretHint(t('settings:mcp.fields.hint_bearer'))
              : f.auth_mode === 'basic'
                ? secretHint(t('settings:mcp.fields.hint_basic'))
                : f.auth_mode === 'header'
                  ? secretHint(t('settings:mcp.fields.hint_header'))
                  : secretHint(t('settings:mcp.fields.hint_raw'))
          "
        />
      </div>
    </div>
    <div class="grid grid-cols-[88px_minmax(0,1fr)] items-start gap-x-3">
      <span class="text-[13px] text-slate-500 pt-1.5">{{
        f.type === "stdio" ? t("settings:mcp.fields.variables") : t("settings:mcp.fields.headers")
      }}</span>
      <div class="space-y-1.5">
        <div
          v-for="(p, i) in f[listKey]"
          :key="listKey + i"
          class="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_2rem] gap-1.5 items-center"
        >
          <input
            v-model="p.name"
            :readonly="f.type === 'stdio'"
            class="elpis-mcp-champ font-mono"
            :placeholder="listKey === 'env' ? 'WIKIJS_TOKEN' : 'X-API-Key'"
            :aria-label="
              t(
                listKey === 'env' ? 'settings:mcp.fields.variable_name' : 'settings:mcp.fields.header_name_n',
                {
                  n: i + 1,
                },
              )
            "
          />
          <input
            v-model="p.value"
            :readonly="f.type === 'stdio'"
            type="password"
            autocomplete="new-password"
            class="elpis-mcp-champ font-mono"
            :placeholder="p.has_value ? t('settings:mcp.fields.unchanged') : t('settings:mcp.fields.value')"
            :aria-label="
              t(
                listKey === 'env' ? 'settings:mcp.fields.variable_value' : 'settings:mcp.fields.header_value',
                {
                  n: i + 1,
                },
              )
            "
          />
          <button
            type="button"
            class="adm-btn adm-btn--icon adm-btn--icon-danger"
            :title="t('settings:mcp.fields.remove')"
            :disabled="f.type === 'stdio'"
            :aria-label="
              p.name
                ? t('settings:mcp.fields.remove_named', { name: p.name })
                : t(
                    listKey === 'env'
                      ? 'settings:mcp.fields.remove_variable'
                      : 'settings:mcp.fields.remove_header',
                  )
            "
            @click="settings.mcpRemovePair(f, listKey, i)"
          >
            <i class="ph ph-minus-circle" aria-hidden="true"></i>
          </button>
        </div>
        <button
          v-if="f.type !== 'stdio'"
          type="button"
          class="inline-flex items-center gap-1 h-7 px-1.5 -ml-1.5 rounded-md text-[13px] font-medium text-blue-600 hover:bg-blue-50"
          @click="settings.mcpAddPair(f, listKey)"
        >
          <i class="ph ph-plus" aria-hidden="true"></i>
          {{
            listKey === "env" ? t("settings:mcp.fields.add_variable") : t("settings:mcp.fields.add_header")
          }}
        </button>
      </div>
    </div>
  </fieldset>
</template>
