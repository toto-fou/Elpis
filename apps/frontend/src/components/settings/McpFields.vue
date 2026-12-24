<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/McpFields.vue — fields of the MCP server being edited, in the order of the work: address, name, scope, authentication, headers, then its switches. -->
<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";

import { useSettingsDomain } from "../../features/settings/domain";
import { mcpTypeLabel } from "../../features/settings/mcp";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";

const settings = useSettingsDomain();
const f = computed(() => settings.mcpForm);
const admin = computed(() => settings.user?.role === "admin");
const local = computed(() => f.value?.type === "stdio");
const fresh = computed(() => !!f.value && !f.value.id);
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
const SECRET_HINTS = {
  bearer: "settings:mcp.fields.hint_bearer",
  basic: "settings:mcp.fields.hint_basic",
  header: "settings:mcp.fields.hint_header",
  raw: "settings:mcp.fields.hint_raw",
} as const satisfies Record<string, TextKey>;
const secretHint = computed(() => {
  const mode = f.value?.auth_mode as keyof typeof SECRET_HINTS | undefined;
  if (f.value?.has_auth) return t("settings:mcp.fields.unchanged");
  return mode && mode in SECRET_HINTS ? t(SECRET_HINTS[mode]) : "";
});
const listKey = computed<"headers" | "env">(() => (local.value ? "env" : "headers"));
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
const placeholderLeft = computed(
  () => !!settings.mcpPlaceholder && !!f.value?.url.includes(settings.mcpPlaceholder),
);
// A failed test is read under the field it points to: a refusal under the authentication, anything else under the address.
const test = computed(() => settings.mcpTests[f.value?.id || "new"]);
const refused = computed(() => test.value?.ok === false && /\b40[13]\b/.test(test.value.msg));
const testFailure = computed(() => (test.value?.ok === false && !refused.value ? test.value.msg : ""));
const otherType = computed(() => (f.value?.type === "sse" ? "http" : "sse"));
const typeNote = computed(() =>
  settings.mcpAuto.type
    ? t("settings:mcp.fields.type_detected", { type: mcpTypeLabel(f.value?.type ?? "") })
    : mcpTypeLabel(f.value?.type ?? ""),
);
const pinned = computed(() => !!f.value?.id && settings.mcpIsPinned(f.value.scope, f.value.id));

// Headers stay folded until asked for, unless the server already has some.
const pairsOpen = ref(false);
watch(
  () => f.value?.id,
  () => {
    pairsOpen.value = false;
  },
);
const pairsShown = computed(() => pairsOpen.value || !!f.value?.[listKey.value].length);
const root = ref<HTMLElement | null>(null);
async function openPairs(): Promise<void> {
  pairsOpen.value = true;
  if (!f.value?.[listKey.value].length) settings.mcpAddPair(f.value, listKey.value);
  await nextTick();
  root.value?.querySelector<HTMLInputElement>("[data-mcp-pair] input")?.focus();
}
const value = (e: Event): string => (e.target as HTMLInputElement).value;
</script>

<template>
  <fieldset v-if="f" ref="root" class="flex flex-col gap-6 min-w-0" :disabled="settings.mcpBusy">
    <legend class="sr-only">{{ t("settings:mcp.fields.connection") }}</legend>
    <p v-if="local" class="flex items-center gap-1.5 text-xs text-amber-700" role="status">
      <i class="ph ph-warning" aria-hidden="true"></i>{{ LOCAL_NOTICE }}
    </p>
    <p v-if="secretError" class="flex items-center gap-1.5 text-xs text-amber-700" role="status">
      <i class="ph ph-warning" aria-hidden="true"></i>{{ secretError }}
    </p>

    <div class="flex flex-col gap-3">
      <div class="grid sm:grid-cols-[120px_minmax(0,1fr)] items-start gap-x-4 gap-y-1.5">
        <label :for="local ? 'mcp-command' : 'mcp-url'" class="text-[13px] text-slate-500 sm:pt-1.5">{{
          local ? t("settings:mcp.fields.command") : t("settings:mcp.fields.address")
        }}</label>
        <div class="flex flex-col gap-1.5 min-w-0">
          <input
            v-if="local"
            id="mcp-command"
            :value="f.command"
            readonly
            class="elpis-mcp-champ font-mono"
            :placeholder="t('settings:mcp.fields.command_placeholder')"
          />
          <input
            v-else
            id="mcp-url"
            :value="f.url"
            class="elpis-mcp-champ font-mono"
            :placeholder="t('settings:mcp.fields.address_placeholder')"
            autocomplete="off"
            :aria-invalid="settings.mcpErrors.url || placeholderLeft || testFailure ? 'true' : undefined"
            :aria-describedby="local ? undefined : 'mcp-url-note'"
            @input="settings.mcpSetUrl(value($event))"
          />
          <p
            v-if="settings.mcpErrors.url || settings.mcpErrors.command"
            id="mcp-url-note"
            class="text-xs text-red-600"
          >
            {{ settings.mcpErrors.url || settings.mcpErrors.command }}
          </p>
          <p
            v-else-if="placeholderLeft"
            id="mcp-url-note"
            class="flex items-center gap-1.5 text-xs font-medium text-amber-700"
          >
            <i class="ph ph-pencil-simple" aria-hidden="true"></i
            >{{ t("settings:mcp.errors.replace_placeholder", { token: settings.mcpPlaceholder }) }}
          </p>
          <p v-else-if="!local" id="mcp-url-note" class="text-xs text-slate-500">
            <template v-if="f.url">
              {{ typeNote }} ·
              <button
                type="button"
                class="font-medium text-blue-600 hover:underline"
                @click="settings.mcpSetType(otherType)"
              >
                {{ t("settings:mcp.fields.type_switch", { type: mcpTypeLabel(otherType) }) }}
              </button>
            </template>
            <template v-else>{{ t("settings:mcp.fields.address_hint") }}</template>
          </p>
          <p v-if="testFailure" class="flex items-start gap-1.5 text-[12.5px] text-red-600" role="alert">
            <i class="ph ph-warning-circle mt-0.5" aria-hidden="true"></i
            >{{ t("settings:mcp.detail.test_failed", { message: testFailure }) }}
          </p>
        </div>
      </div>

      <div class="grid sm:grid-cols-[120px_minmax(0,1fr)] items-start gap-x-4 gap-y-1.5">
        <label for="mcp-name" class="text-[13px] text-slate-500 sm:pt-1.5">{{
          t("settings:mcp.fields.name")
        }}</label>
        <div class="flex flex-col gap-1.5 min-w-0">
          <input
            id="mcp-name"
            :value="f.name"
            :readonly="local"
            class="elpis-mcp-champ"
            :placeholder="t('settings:mcp.fields.name_placeholder')"
            :aria-invalid="settings.mcpErrors.name ? 'true' : undefined"
            :aria-describedby="settings.mcpErrors.name ? 'mcp-name-error' : undefined"
            @input="settings.mcpSetName(value($event))"
          />
          <p v-if="settings.mcpErrors.name" id="mcp-name-error" class="text-xs text-red-600">
            {{ settings.mcpErrors.name }}
          </p>
          <p v-else-if="settings.mcpAuto.name && f.name" class="text-xs text-slate-500">
            {{ t("settings:mcp.fields.name_suggested") }}
          </p>
        </div>
      </div>

      <div
        v-if="fresh && admin"
        class="grid sm:grid-cols-[120px_minmax(0,1fr)] items-center gap-x-4 gap-y-1.5"
      >
        <span id="mcp-scope-label" class="text-[13px] text-slate-500">{{
          t("settings:mcp.fields.scope")
        }}</span>
        <div class="adm-seg adm-seg--sm w-fit" role="group" aria-labelledby="mcp-scope-label">
          <button
            v-for="s in ['personal', 'shared'] as const"
            :key="s"
            type="button"
            class="adm-seg__btn"
            :class="{ 'is-active': f.scope === s }"
            :aria-pressed="f.scope === s"
            :title="s === 'shared' ? t('settings:mcp.fields.scope_all_title') : undefined"
            @click="settings.mcpSetScope(s)"
          >
            {{ s === "shared" ? t("settings:mcp.fields.scope_all") : t("settings:mcp.fields.scope_me") }}
          </button>
        </div>
      </div>
    </div>

    <div v-if="!local" class="grid sm:grid-cols-[120px_minmax(0,1fr)] items-start gap-x-4 gap-y-1.5">
      <label for="mcp-auth" class="text-[13px] text-slate-500 sm:pt-1.5">{{
        t("settings:mcp.fields.auth")
      }}</label>
      <div class="flex flex-col gap-2 min-w-0">
        <select id="mcp-auth" v-model="f.auth_mode" class="elpis-mcp-champ w-auto max-w-full self-start pr-7">
          <option v-for="a in AUTHS" :key="a.v" :value="a.v">{{ a.l }}</option>
        </select>
        <div
          v-if="f.auth_mode"
          class="grid gap-2"
          :class="
            f.auth_mode === 'basic' || f.auth_mode === 'header'
              ? 'grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]'
              : ''
          "
        >
          <input
            v-if="f.auth_mode === 'basic' || f.auth_mode === 'header'"
            v-model="f.auth_user"
            class="elpis-mcp-champ font-mono"
            :placeholder="f.auth_mode === 'basic' ? t('settings:mcp.fields.user') : 'X-API-Key'"
            :aria-label="
              f.auth_mode === 'basic' ? t('settings:mcp.fields.user') : t('settings:mcp.fields.header_name')
            "
          />
          <input
            v-model="f.auth_secret"
            type="password"
            autocomplete="new-password"
            class="elpis-mcp-champ font-mono"
            :aria-label="t('settings:mcp.fields.secret')"
            :placeholder="secretHint"
            :aria-invalid="refused ? 'true' : undefined"
          />
        </div>
        <p v-if="refused" class="flex items-start gap-1.5 text-[12.5px] text-red-600" role="alert">
          <i class="ph ph-warning-circle mt-0.5" aria-hidden="true"></i
          >{{ t("settings:mcp.detail.check_secret", { message: test?.msg }) }}
        </p>
      </div>
    </div>

    <div v-if="pairsShown" class="grid sm:grid-cols-[120px_minmax(0,1fr)] items-start gap-x-4 gap-y-1.5">
      <span class="text-[13px] text-slate-500 sm:pt-1.5">{{
        local ? t("settings:mcp.fields.variables") : t("settings:mcp.fields.headers")
      }}</span>
      <div class="flex flex-col gap-2 min-w-0">
        <div
          v-for="(p, i) in f[listKey]"
          :key="listKey + i"
          data-mcp-pair
          class="grid grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_2rem] gap-2 items-center"
        >
          <input
            v-model="p.name"
            :readonly="local"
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
            :readonly="local"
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
            :disabled="local"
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
          v-if="!local"
          type="button"
          class="inline-flex items-center gap-1 w-fit h-7 px-1.5 -ml-1.5 rounded-md text-[13px] font-medium text-blue-600 hover:bg-blue-50"
          @click="settings.mcpAddPair(f, listKey)"
        >
          <i class="ph ph-plus" aria-hidden="true"></i>
          {{ t("settings:mcp.fields.add_header") }}
        </button>
      </div>
    </div>

    <div class="flex flex-col items-start gap-2.5 sm:pl-[136px]">
      <label v-if="f.id" class="inline-flex items-center gap-2.5 cursor-pointer text-[13px] text-slate-700">
        <span class="relative inline-flex items-center">
          <input type="checkbox" class="sr-only peer" :checked="pinned" @change="settings.mcpTogglePanel()" />
          <span class="set-switch-track block peer-checked:bg-blue-600 peer-checked:border-blue-600"></span>
        </span>
        {{ t("settings:mcp.detail.show_in_panel_label") }}
      </label>
      <label
        v-if="f.scope === 'shared' && admin"
        class="inline-flex items-center gap-2.5 cursor-pointer text-[13px] text-slate-700"
        :title="t('settings:mcp.fields.active_title')"
      >
        <span class="relative inline-flex items-center">
          <input v-model="f.enabled" type="checkbox" class="sr-only peer" />
          <span class="set-switch-track block peer-checked:bg-blue-600 peer-checked:border-blue-600"></span>
        </span>
        {{ t("settings:mcp.fields.active_label") }}
      </label>
      <button
        v-if="!pairsShown && !local"
        type="button"
        class="inline-flex items-center gap-1.5 h-7 px-1.5 -ml-1.5 rounded-md text-[13px] font-medium text-blue-600 hover:bg-blue-50"
        @click="openPairs()"
      >
        <i class="ph ph-caret-right" aria-hidden="true"></i>{{ t("settings:mcp.fields.headers") }}
      </button>
    </div>
  </fieldset>
</template>
