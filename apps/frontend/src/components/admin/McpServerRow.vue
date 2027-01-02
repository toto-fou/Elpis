<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/McpServerRow.vue — an MCP server of the list: where it is, how it answers, whether it is on; unfolded, its tools and what is set of it. -->
<script setup lang="ts">
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { NEW_ROW } from "../../features/admin/form-list";
import { FILE, serverField } from "../../features/admin/mcp-servers";
import type { McpServer } from "../../features/admin/mcp-servers";
import { serverStatus } from "../../features/admin/services";
import { t } from "../../platform/i18n";
import ConsoleRow from "./ConsoleRow.vue";
import ConsoleSwitch from "./ConsoleSwitch.vue";
import FoldRow from "./FoldRow.vue";
import SharedServer from "./SharedServer.vue";
import StatusText from "./StatusText.vue";

const props = defineProps<{ server: McpServer }>();
const adm = useAdminDomain();
const status = computed(() => serverStatus(props.server));
/** One being added is on once saved; one turned off in mcp.json is turned on there. */
const switched = computed(() =>
  props.server.declared ? props.server.declared.enabled : props.server.key !== NEW_ROW,
);
const tools = computed(() => props.server.probe?.tools?.join(", "));
</script>

<template>
  <FoldRow
    group="servers"
    :open="adm.openedServer === server.key"
    :eager="!server.declared"
    @update:open="adm.showServer(server.key, $event)"
  >
    <template #head>
      <b
        ><span>{{ server.name }}</span
        ><span v-if="server.declared" class="adm-pill" :title="t('admin:mcp.declared_help')">{{
          FILE
        }}</span></b
      >
      <code>{{ server.address }}</code>
      <StatusText :status="status" :title="status.text" />
      <ConsoleSwitch
        v-if="switched"
        :model-value="server.on"
        text=""
        :data-field="server.declared ? undefined : serverField(server.key, 'enabled')"
        :aria-label="t('admin:mcp.switch', { name: server.name })"
        @update:model-value="adm.switchServer(server, $event === true)"
      />
      <span v-else></span>
    </template>
    <template v-if="server.declared">
      <ConsoleRow :label="t('settings:mcp.fields.connection')">
        <code class="sv-code">{{ `${server.declared.type} · ${server.address}` }}</code>
      </ConsoleRow>
      <ConsoleRow v-if="server.declared.description" :label="t('admin:mcp.description')">
        <span>{{ server.declared.description }}</span>
      </ConsoleRow>
      <ConsoleRow :label="t('admin:mcp.at_start')" :hint="t('admin:mcp.at_start_help')">
        <span>{{ t(server.declared.default_on_self ? "admin:settings.yes" : "admin:settings.no") }}</span>
      </ConsoleRow>
    </template>
    <SharedServer v-else :server="server" />
    <ConsoleRow v-if="tools" :label="t('admin:mcp.tools')">
      <span class="sv-names">{{ tools }}</span>
    </ConsoleRow>
    <div v-if="!server.declared" class="sv-foot">
      <button
        type="button"
        class="adm-btn adm-btn--quiet adm-btn--danger-quiet"
        @click="adm.removeServer(server.key)"
      >
        <i class="ph ph-trash" aria-hidden="true"></i>{{ t("admin:engines.remove") }}
      </button>
    </div>
  </FoldRow>
</template>
