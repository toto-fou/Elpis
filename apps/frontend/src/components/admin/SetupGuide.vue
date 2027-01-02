<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/SetupGuide.vue — first steps of a new instance, one at a time with the controls of their page; what is put off comes back on the home page. -->
<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { fieldsOf, MAIN_ENGINE } from "../../features/admin/engines";
import { whileBusy } from "../../features/admin/failure";
import type { SetupStep } from "../../features/admin/overview";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import CertificateRow from "./CertificateRow.vue";
import ConsoleRow from "./ConsoleRow.vue";
import PasswordRule from "./PasswordRule.vue";
import RemoteDestination from "./RemoteDestination.vue";
import SettingAddress from "./SettingAddress.vue";
import SettingSecret from "./SettingSecret.vue";

/** Name of each step, then what it brings. */
const TEXTS: Readonly<Record<SetupStep, readonly [name: TextKey, help: TextKey]>> = {
  engine: ["admin:setup.engine.name", "admin:setup.engine.help"],
  https: ["admin:setup.https.name", "admin:setup.https.help"],
  passwords: ["admin:setup.passwords.name", "admin:setup.passwords.help"],
  accounts: ["admin:setup.accounts.name", "admin:setup.accounts.help"],
  backup: ["admin:setup.backup.name", "admin:setup.backup.help"],
};
const MARKS = { done: "ph-check", later: "ph-clock", todo: "" } as const;
const OUTCOMES = { done: "admin:setup.done", later: "admin:setup.later" } as const;
/** Steps settled by a button of their own. */
const OWN_BUTTON: ReadonlySet<SetupStep> = new Set(["https", "accounts"]);

const adm = useAdminDomain();
const ENGINE = fieldsOf(MAIN_ENGINE);
const address = computed({
  get: () => String(adm.readField(ENGINE.address) ?? ""),
  set: (url) => adm.writeField(ENGINE.address, url),
});
const steps = computed(() =>
  (adm.setupSteps ?? []).map(({ id, state }) => {
    const [name, help] = TEXTS[id];
    return { id, state, name: t(name), said: t(state === "todo" ? help : OUTCOMES[state]) };
  }),
);
const done = computed(() => steps.value.filter(({ state }) => state === "done").length);
const current = computed(() => steps.value.find(({ state }) => state === "todo")?.id);

const busy = ref(false);
/** Saves the step, then asks the server whether it is settled: the next one opens by itself. */
const settle = (): Promise<unknown> =>
  whileBusy(busy, async () => {
    if (current.value === "engine") await adm.testEngines();
    if (current.value === "backup") adm.remoteForm.enabled = true;
    if (await adm.saveAdminPage()) await adm.loadOverview(true);
  });
// An account was created, or its window closed.
watch(
  () => !!adm.accountWindow,
  (open) => void (open || adm.loadOverview(true)),
);
onMounted(() => {
  void adm.loadAdminConfig();
  void adm.loadEngines();
  void adm.loadHttpsStatus();
  void adm.loadRemoteBackup();
});
</script>

<template>
  <section class="adm-card st-guide">
    <span class="st-gauge" aria-hidden="true"
      ><i :style="{ scale: `${done / Math.max(1, steps.length)} 1` }"></i
    ></span>
    <ol>
      <li
        v-for="(step, i) in steps"
        :key="step.id"
        :data-state="step.state"
        :aria-current="step.id === current ? 'step' : undefined"
      >
        <div class="st-head">
          <span class="st-mark">
            <i v-if="MARKS[step.state]" class="ph" :class="MARKS[step.state]" aria-hidden="true"></i>
            <template v-else>{{ i + 1 }}</template>
          </span>
          <h2>{{ step.name }}</h2>
          <span>{{ step.said }}</span>
        </div>
        <div v-if="step.id === current && adm.configForm" class="st-step">
          <template v-if="step.id === 'engine'">
            <ConsoleRow :label="t('admin:settings.address')" for="setup-engine">
              <SettingAddress id="setup-engine" v-model="address" :field="ENGINE.address" />
            </ConsoleRow>
            <ConsoleRow :label="t('admin:settings.key')" for="setup-engine-key">
              <SettingSecret id="setup-engine-key" :field="ENGINE.key!" />
            </ConsoleRow>
          </template>
          <CertificateRow v-else-if="step.id === 'https' && adm.httpsStatus" :status="adm.httpsStatus" />
          <PasswordRule v-else-if="step.id === 'passwords'" />
          <ConsoleRow v-else-if="step.id === 'accounts'" :label="t('admin:nav.pages.accounts.label')">
            <button type="button" class="adm-btn adm-btn--primary" @click="adm.startAccount()">
              <i class="ph ph-user-plus" aria-hidden="true"></i>{{ t("admin:setup.accounts.create") }}
            </button>
            <button type="button" class="adm-btn adm-tool" @click="adm.goAdminPage('oidc')">
              <i class="ph ph-identification-card" aria-hidden="true"></i
              >{{ t("admin:setup.accounts.organization") }}
            </button>
          </ConsoleRow>
          <RemoteDestination v-else-if="step.id === 'backup'" />
          <div class="sv-foot">
            <button
              v-if="!OWN_BUTTON.has(step.id)"
              type="button"
              class="adm-btn adm-btn--primary"
              :disabled="busy || (step.id !== 'engine' && !adm.adminDirtyCount)"
              @click="settle()"
            >
              {{ t("admin:setup.next") }}
            </button>
            <button type="button" class="adm-btn adm-btn--quiet" @click="adm.postponeStep(step.id)">
              {{ t("admin:setup.later") }}
            </button>
          </div>
        </div>
      </li>
    </ol>
  </section>
</template>
