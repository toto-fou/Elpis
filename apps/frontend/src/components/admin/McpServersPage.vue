<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/McpServersPage.vue — Assistant › MCP servers: the tools of the application, the servers of mcp.json and those shared with the accounts, the way to add one, and the configuration to paste elsewhere. -->
<script setup lang="ts">
import { computed, watch } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { FILE, OFF } from "../../features/admin/mcp-servers";
import type { ManifestServer } from "../../features/admin/mcp-tools";
import { ownToolsStatus } from "../../features/admin/services";
import { says } from "../../features/admin/status";
import type { Status } from "../../features/admin/status";
import { t } from "../../platform/i18n";
import AlertList from "./AlertList.vue";
import type { Alert } from "./AlertList.vue";
import ConsoleRow from "./ConsoleRow.vue";
import FoldRow from "./FoldRow.vue";
import McpServerRow from "./McpServerRow.vue";
import ServicePage from "./ServicePage.vue";
import StatusText from "./StatusText.vue";

const adm = useAdminDomain();
const TRANSPORTS = { http: "HTTP", sse: "SSE", stdio: "stdio" } as const;

const alerts = computed<Alert[]>(() => {
  const read = adm.mcpManifest;
  if (!read) return [];
  const said = (level: Alert["level"]) => (detail: string) => ({ id: detail, level, title: FILE, detail });
  return [...read.errors.map(said("danger")), ...read.warnings.map(said("warn"))];
});

/** Every way to reach a server of the application, one line each. */
function waysTo({ endpoints, type, url, command }: ManifestServer): string[] {
  if (!endpoints) return [`${type} · ${url || command}`];
  const { http, sse, stdio } = endpoints;
  return [
    ...(http ? [`http · ${http}`] : []),
    ...(sse ? [`sse · ${sse}`] : []),
    ...(stdio ? [`stdio · ${[stdio.command, ...stdio.args].join(" ")}`] : []),
  ];
}
function stateOf(s: ManifestServer): Status {
  if (!s.enabled) return says(t("admin:mcp.off"), "off");
  if (s.reachable === false)
    return says(t(s.fallback ? "admin:mcp.fallback" : "admin:mcp.unreachable"), "down");
  if (s.type !== "stdio" && !s.has_token) return says(t("admin:mcp.no_token"), "warn");
  return s.reachable ? says(t("admin:mcp.answers"), "ok") : says("");
}
const families = computed(() => adm.ownServers.flatMap((s) => s.families ?? []).join(", "));
const atStart = computed(() => adm.ownServers.flatMap((s) => s.default_on ?? []).join(", "));

/** Servers asked for their tools since the page is on screen: each is, once, as soon as it shows. */
const asked = new Set<string>();
watch(
  () => adm.serversInUse,
  (servers) => {
    for (const server of servers.filter((s) => !asked.has(s.key))) {
      asked.add(server.key);
      if (!server.probe) void adm.tryServer(server);
    }
  },
  { immediate: true },
);
</script>

<template>
  <ServicePage :heading="t('admin:mcp.servers')">
    <template #banner><AlertList v-if="alerts.length" :alerts="alerts" /></template>
    <template #first>
      <div class="sv-list sv-list--switched" :data-field="OFF">
        <FoldRow v-if="adm.ownServers.length" group="servers">
          <template #head>
            <b>{{ t("admin:mcp.own") }}</b>
            <code></code>
            <StatusText :status="ownToolsStatus(adm)" />
            <span></span>
          </template>
          <ConsoleRow v-for="s in adm.ownServers" :key="s.name" :label="s.name" :hint="s.description">
            <StatusText :status="stateOf(s)" />
            <code v-for="way in waysTo(s)" :key="way" class="sv-line sv-code">{{ way }}</code>
          </ConsoleRow>
          <ConsoleRow :label="t('admin:mcp.families')">
            <span>{{ families }}</span>
          </ConsoleRow>
          <ConsoleRow :label="t('admin:mcp.at_start')" :hint="t('admin:mcp.at_start_help')">
            <span>{{ atStart || t("admin:settings.none") }}</span>
          </ConsoleRow>
        </FoldRow>
        <McpServerRow v-for="s in adm.mcpServers" :key="s.key" :server="s" />
      </div>
      <div class="sv-foot">
        <button type="button" class="adm-btn adm-tool" @click="adm.addServer()">
          <i class="ph ph-plus" aria-hidden="true"></i>{{ t("admin:mcp.add") }}
        </button>
        <span class="sv-foot__end">
          <button
            type="button"
            class="adm-btn adm-btn--quiet"
            :disabled="adm.mcpManifestBusy"
            :title="t('admin:mcp.copy_help')"
            @click="adm.copyMcpExport()"
          >
            <i class="ph ph-copy" aria-hidden="true"></i>{{ t("admin:mcp.copy") }}
          </button>
          <select v-model="adm.mcpExportTransport" class="set-select" :aria-label="t('admin:mcp.transport')">
            <option v-for="(name, id) in TRANSPORTS" :key="id" :value="id">{{ name }}</option>
          </select>
          <label class="sv-check" :title="t('admin:mcp.with_token_help')">
            <input v-model="adm.mcpExportToken" type="checkbox" />{{ t("admin:mcp.with_token") }}
          </label>
          <button
            type="button"
            class="adm-btn adm-btn--quiet"
            :disabled="adm.mcpManifestBusy"
            @click="adm.reloadMcpManifest()"
          >
            <i class="ph ph-arrows-clockwise" aria-hidden="true"></i>{{ t("admin:mcp.reload") }}
          </button>
        </span>
      </div>
    </template>
  </ServicePage>
</template>
