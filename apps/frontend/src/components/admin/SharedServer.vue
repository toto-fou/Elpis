<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/SharedServer.vue — settings of an MCP server shared with the accounts: its address, tried once typed, its name, and what it asks for to let them in. -->
<script setup lang="ts">
import { computed, onMounted, useId } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { NEW_ROW } from "../../features/admin/form-list";
import { serverField } from "../../features/admin/mcp-servers";
import type { McpServer } from "../../features/admin/mcp-servers";
import type { ServerForm } from "../../features/admin/state";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { mcpNameFromUrl } from "../../features/settings/mcp";
import AddressInput from "./AddressInput.vue";
import ConsoleRow from "./ConsoleRow.vue";
import SecretInput from "./SecretInput.vue";

const props = defineProps<{ server: McpServer }>();
const adm = useAdminDomain();
const id = props.server.key;
const dom = useId();
const HEADER_EXAMPLE = "X-API-Key";
const field = (key: keyof ServerForm) => serverField(id, key);
const edited = (key: "url" | "name" | "auth_mode" | "auth_user") =>
  computed<string>({
    get: () => String((adm.readField(field(key)) as string | undefined) ?? ""),
    set: (next) => adm.writeField(field(key), next),
  });
const address = edited("url");
const name = edited("name");
const mode = edited("auth_mode");
const user = edited("auth_user");

const WAYS_IN: readonly (readonly [mode: string, label: TextKey, hint?: TextKey])[] = [
  ["", "settings:mcp.auth.none"],
  ["bearer", "settings:mcp.auth.bearer", "settings:mcp.fields.hint_bearer"],
  ["basic", "settings:mcp.auth.basic", "settings:mcp.fields.hint_basic"],
  ["header", "settings:mcp.auth.api_key", "settings:mcp.fields.hint_header"],
  ["raw", "settings:mcp.auth.raw", "settings:mcp.fields.hint_raw"],
];
const secretHint = computed(() => WAYS_IN.find(([way]) => way === mode.value)?.[2]);
const userLabel = computed(() =>
  mode.value === "basic"
    ? t("admin:mcp.identity")
    : mode.value === "header"
      ? t("settings:mcp.fields.header_name")
      : "",
);

const headers = computed(() => (adm.readField(field("headers")) as ServerForm["headers"] | undefined) ?? []);
const writeHeaders = (next: ServerForm["headers"]): void => adm.writeField(field("headers"), next);
function writeHeader(at: number, key: "name" | "value", event: Event): void {
  const { value } = event.target as HTMLInputElement;
  writeHeaders(headers.value.map((h, i) => (i === at ? { ...h, [key]: value } : h)));
}
/** What it asks for was typed: it is tried again. */
const retry = (): void => void adm.tryServer(props.server, true);

onMounted(() => {
  if (id === NEW_ROW) globalThis.document.getElementById(`${dom}-url`)?.focus();
});
</script>

<template>
  <ConsoleRow
    :label="t('admin:settings.address')"
    :hint="t('admin:mcp.address_help')"
    :for="`${dom}-url`"
    :data-field="field('url')"
  >
    <AddressInput
      :id="`${dom}-url`"
      v-model="address"
      :probe="server.probe"
      :placeholder="t('admin:mcp.address_example')"
      @test="retry()"
    />
  </ConsoleRow>
  <ConsoleRow :label="t('admin:engines.name')" :for="`${dom}-name`" :data-field="field('name')">
    <input
      :id="`${dom}-name`"
      v-model="name"
      type="text"
      class="set-input sv-medium"
      :placeholder="mcpNameFromUrl(address)"
      autocomplete="off"
    />
  </ConsoleRow>
  <ConsoleRow :label="t('settings:mcp.fields.auth')" :for="`${dom}-mode`" :data-field="field('auth_mode')">
    <select :id="`${dom}-mode`" v-model="mode" class="set-select">
      <option v-for="[way, label] in WAYS_IN" :key="way" :value="way">{{ t(label) }}</option>
    </select>
  </ConsoleRow>
  <ConsoleRow v-if="userLabel" :label="userLabel" :for="`${dom}-user`" :data-field="field('auth_user')">
    <input
      :id="`${dom}-user`"
      v-model="user"
      type="text"
      class="set-input sv-medium sv-code"
      :placeholder="mode === 'header' ? HEADER_EXAMPLE : undefined"
      autocomplete="off"
      spellcheck="false"
      @change="retry()"
    />
  </ConsoleRow>
  <ConsoleRow
    v-if="mode"
    :label="t('settings:mcp.fields.secret')"
    :hint="secretHint && t(secretHint)"
    :for="`${dom}-secret`"
    :data-field="field('auth_secret')"
    @change="retry()"
  >
    <SecretInput
      :id="`${dom}-secret`"
      :secret="adm.secretOf(field('auth_secret'))"
      needed
      @write="adm.writeSecret(field('auth_secret'), $event)"
    />
    <p v-if="adm.serverSecretProblem(id)" class="sv-problem">
      <i class="ph ph-warning" aria-hidden="true"></i>{{ adm.serverSecretProblem(id) }}
    </p>
  </ConsoleRow>
  <ConsoleRow :label="t('settings:mcp.fields.headers')" :data-field="field('headers')">
    <div v-for="(h, i) in headers" :key="i" class="sv-pair" @change="retry()">
      <input
        type="text"
        class="set-input sv-code"
        :value="h.name"
        :placeholder="HEADER_EXAMPLE"
        :aria-label="t('settings:mcp.fields.header_name_n', { n: i + 1 })"
        autocomplete="off"
        spellcheck="false"
        @input="writeHeader(i, 'name', $event)"
      />
      <input
        type="password"
        class="set-input sv-code"
        :value="h.value"
        :placeholder="t(h.has_value ? 'admin:secret.saved' : 'settings:mcp.fields.value')"
        :aria-label="t('settings:mcp.fields.header_value', { n: i + 1 })"
        autocomplete="new-password"
        @input="writeHeader(i, 'value', $event)"
      />
      <button
        type="button"
        class="adm-btn adm-btn--icon"
        :title="t('settings:mcp.fields.remove_header')"
        :aria-label="t('settings:mcp.fields.remove_header')"
        @click="writeHeaders(headers.filter((_, at) => at !== i))"
      >
        <i class="ph ph-trash" aria-hidden="true"></i>
      </button>
    </div>
    <button
      type="button"
      class="adm-btn adm-tool"
      @click="writeHeaders([...headers, { name: '', value: '' }])"
    >
      <i class="ph ph-plus" aria-hidden="true"></i>{{ t("settings:mcp.fields.add_header") }}
    </button>
  </ConsoleRow>
</template>
