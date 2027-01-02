<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/MachinesPage.vue — Assistant › Driven machines: the machines and their agent, how their screen is read, and what was learnt of each site. -->
<script setup lang="ts">
import { computed, ref } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { t } from "../../platform/i18n";
import ChoiceList from "./ChoiceList.vue";
import ConsoleRow from "./ConsoleRow.vue";
import CopyText from "./CopyText.vue";
import FoldRow from "./FoldRow.vue";
import ScreenMemory from "./ScreenMemory.vue";
import ServicePage from "./ServicePage.vue";
import SettingSecret from "./SettingSecret.vue";

const adm = useAdminDomain();
const machines = computed(() => adm.configForm?.desktop.targets ?? []);
/** Rank of the unfolded machine; `-1`: none. */
const opened = ref(-1);
const SYSTEMS = [
  { value: "win", text: t("admin:accounts.machines.windows") },
  { value: "linux", text: t("admin:accounts.machines.linux") },
];
/** The rights are given machine by machine once it has a name. */
const RIGHT = "rights:everyone.machines";

function show(i: number, open: boolean): void {
  if (open) opened.value = i;
  else if (opened.value === i) opened.value = -1;
}
function add(): void {
  adm.addDesktopTarget();
  opened.value = machines.value.length - 1;
}
function remove(i: number): void {
  adm.removeDesktopTarget(i);
  opened.value = -1;
}
</script>

<template>
  <ServicePage>
    <template #first>
      <div class="sv-list" data-field="config:desktop.targets">
        <FoldRow
          v-for="(m, i) in machines"
          :key="i"
          group="machines"
          :open="opened === i"
          @update:open="show(i, $event)"
        >
          <template #head>
            <b
              >{{ m.name || t("admin:machines.new")
              }}<span v-if="m.default" class="adm-pill" :title="t('admin:machines.default_help')">{{
                t("admin:settings.default")
              }}</span></b
            >
            <code>{{ m.agent_url }}</code>
            <span class="adm-unit">{{ adm.whoHas("machines", m.name) }}</span>
          </template>
          <ConsoleRow :label="t('admin:settings.address')" :for="`machine-${i}-address`">
            <input
              :id="`machine-${i}-address`"
              v-model="m.agent_url"
              type="text"
              inputmode="url"
              class="set-input sv-medium sv-code"
              :placeholder="t('admin:machines.address_example')"
              spellcheck="false"
              autocomplete="off"
            />
          </ConsoleRow>
          <ConsoleRow :label="t('admin:machines.name')" :for="`machine-${i}-name`">
            <input
              :id="`machine-${i}-name`"
              v-model="m.name"
              type="text"
              class="set-input sv-medium"
              :placeholder="t('admin:machines.name_example')"
              autocomplete="off"
            />
          </ConsoleRow>
          <ConsoleRow
            :label="t('admin:machines.token')"
            :hint="t('admin:machines.token_help')"
            :for="`machine-${i}-token`"
          >
            <SettingSecret :id="`machine-${i}-token`" :field="`config:desktop.targets.${i}.agent_token`" />
          </ConsoleRow>
          <ConsoleRow :label="t('admin:machines.system')" :for="`machine-${i}-system`">
            <ChoiceList :id="`machine-${i}-system`" v-model="m.os" :options="SYSTEMS" />
          </ConsoleRow>
          <ConsoleRow :label="t('admin:settings.access')" :hint="t('admin:rights.machines.help')">
            <span class="sv-value">{{ adm.whoHas("machines", m.name) }}</span>
            <button type="button" class="adm-link" @click="adm.goSetting('rights', RIGHT)">
              {{ t("common:actions.edit") }}
            </button>
          </ConsoleRow>
          <div class="sv-foot">
            <button v-if="!m.default" type="button" class="adm-btn adm-tool" @click="adm.setDefaultTarget(i)">
              {{ t("admin:settings.make_default") }}
            </button>
            <button type="button" class="adm-btn adm-btn--quiet adm-btn--danger-quiet" @click="remove(i)">
              <i class="ph ph-trash" aria-hidden="true"></i>{{ t("common:actions.remove") }}
            </button>
          </div>
        </FoldRow>
      </div>
      <div class="sv-foot">
        <button type="button" class="adm-btn adm-tool" @click="add()">
          <i class="ph ph-plus" aria-hidden="true"></i>{{ t("admin:machines.add") }}
        </button>
      </div>
    </template>
    <template #last>
      <details class="sv-more">
        <summary :title="t('admin:machines.install_help')">
          <i class="ph ph-caret-right" aria-hidden="true"></i>{{ t("admin:machines.install") }}
        </summary>
        <div>
          <ConsoleRow :label="t('admin:accounts.machines.linux')">
            <CopyText :text="adm.installShCmd" />
          </ConsoleRow>
          <ConsoleRow :label="t('admin:accounts.machines.windows')">
            <CopyText :text="adm.installPs1Cmd" />
          </ConsoleRow>
          <ConsoleRow :label="t('admin:machines.by_hand')">
            <button type="button" class="adm-btn adm-tool" @click="adm.downloadAgentBundle()">
              <i class="ph ph-download-simple" aria-hidden="true"></i>{{ t("admin:machines.download") }}
            </button>
          </ConsoleRow>
        </div>
      </details>
      <ScreenMemory />
    </template>
  </ServicePage>
</template>
