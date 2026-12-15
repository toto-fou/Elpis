<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/agents/PermissionsPanel.vue — Permissions tab of the detail view: files, thinking and, for an agent with web tools, browser session; the effect of the chosen value is written under each group, values enforced by the administrator respected. -->
<script setup lang="ts">
import { computed } from "vue";

import { THINKING_CHOICES } from "../../features/settings/agents";
import { useSettingsDomain } from "../../features/settings/domain";
import { t } from "../../platform/i18n";
import ChoiceButton from "./ChoiceButton.vue";

const props = defineProps<{ browser: boolean }>();

const rg = useSettingsDomain();
const choice = computed(() => rg.agentFormChoices);
const filesDefault = computed(() =>
  t(
    choice.value.readOnly.defaultValue
      ? "agents:permissions.files.read_only"
      : "agents:permissions.files.write",
  ).toLowerCase(),
);
const thinkingDefault = computed(() => {
  const key = THINKING_CHOICES.find((c) => c.value === choice.value.thinking.defaultValue)?.label;
  return key ? t(key).toLowerCase() : "";
});
const filesEffect = computed(() =>
  t(
    choice.value.readOnly.value
      ? "agents:permissions.files.read_only_help"
      : "agents:permissions.files.write_help",
  ),
);
const thinkingEffect = computed(() => {
  const key = THINKING_CHOICES.find((c) => c.value === choice.value.thinking.value)?.help;
  return key ? t(key) : "";
});
const browserEffect = computed(() =>
  t(
    choice.value.sessionWeb.value
      ? "agents:permissions.browser.account_help"
      : "agents:permissions.browser.private_help",
  ),
);
const withBrowser = computed(() => props.browser);
</script>

<template>
  <div v-if="rg.agentForm" class="flex flex-col gap-5">
    <div class="flex flex-col gap-2">
      <div class="flex items-center gap-2">
        <span id="agent-droits-fichiers" class="text-[13px] font-semibold text-slate-800">{{
          t("agents:permissions.files.title")
        }}</span>
        <span
          v-if="choice.readOnly.forced"
          class="inline-flex items-center gap-1 text-xs text-slate-600"
          :title="t('agents:permissions.enforced_hint')"
          data-agent-ro-impose
        >
          <i class="ph ph-lock-simple" aria-hidden="true"></i> {{ t("agents:permissions.enforced") }}
        </span>
        <button
          v-else-if="choice.readOnly.isSet"
          type="button"
          class="min-h-7 px-1 text-xs underline text-blue-700 hover:text-blue-800 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          :title="t('agents:permissions.default_hint', { value: filesDefault })"
          data-agent-ro-defaut
          @click="rg.revertReadOnlyDefault()"
        >
          {{ t("agents:permissions.default") }}
        </button>
      </div>
      <div
        class="flex flex-wrap gap-2.5"
        role="group"
        aria-labelledby="agent-droits-fichiers"
        aria-describedby="agent-droits-fichiers-effet"
        data-agent-fichiers
      >
        <ChoiceButton
          :label="t('agents:permissions.files.write')"
          :active="!choice.readOnly.value"
          :disabled="choice.readOnly.forced"
          data-agent-ro="rw"
          @choose="rg.chooseReadOnly(false)"
        />
        <ChoiceButton
          :label="t('agents:permissions.files.read_only')"
          :active="choice.readOnly.value"
          :disabled="choice.readOnly.forced"
          data-agent-ro="ro"
          @choose="rg.chooseReadOnly(true)"
        />
      </div>
      <p id="agent-droits-fichiers-effet" class="text-xs text-slate-600" data-agent-ro-effet>
        {{ filesEffect }}
      </p>
    </div>
    <div class="flex flex-col gap-2">
      <div class="flex items-center gap-2">
        <span id="agent-droits-reflexion" class="text-[13px] font-semibold text-slate-800">{{
          t("agents:permissions.thinking")
        }}</span>
        <button
          v-if="choice.thinking.isSet"
          type="button"
          class="min-h-7 px-1 text-xs underline text-blue-700 hover:text-blue-800 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          :title="t('agents:permissions.default_hint', { value: thinkingDefault })"
          data-agent-refl-defaut
          @click="rg.revertThinkingDefault()"
        >
          {{ t("agents:permissions.default") }}
        </button>
      </div>
      <div
        class="flex flex-wrap gap-2.5"
        role="group"
        aria-labelledby="agent-droits-reflexion"
        aria-describedby="agent-droits-reflexion-effet"
        data-agent-reflexion
      >
        <ChoiceButton
          v-for="c in THINKING_CHOICES"
          :key="c.value"
          :label="t(c.label)"
          :active="choice.thinking.value === c.value"
          :data-agent-refl="c.value"
          @choose="rg.chooseThinking(c.value)"
        />
      </div>
      <p id="agent-droits-reflexion-effet" class="text-xs text-slate-600" data-agent-refl-effet>
        {{ thinkingEffect }}
      </p>
    </div>
    <div class="flex flex-col gap-2">
      <div class="flex items-center gap-2">
        <span id="agent-droits-navigateur" class="text-[13px] font-semibold text-slate-800">{{
          t("agents:permissions.browser.title")
        }}</span>
        <span
          v-if="withBrowser && !choice.sessionWeb.allowed"
          class="inline-flex items-center gap-1 text-xs text-slate-600"
          :title="t('agents:permissions.browser.forbidden_hint')"
          data-agent-session-interdite
        >
          <i class="ph ph-lock-simple" aria-hidden="true"></i> {{ t("agents:permissions.browser.forbidden") }}
        </span>
      </div>
      <template v-if="withBrowser">
        <div
          class="flex flex-wrap gap-2.5"
          role="group"
          aria-labelledby="agent-droits-navigateur"
          aria-describedby="agent-droits-navigateur-effet"
          data-agent-navigateur
        >
          <ChoiceButton
            :label="t('agents:permissions.browser.private')"
            :active="!choice.sessionWeb.value"
            data-agent-session="privee"
            @choose="rg.chooseWebSession(false)"
          />
          <ChoiceButton
            :label="t('agents:permissions.browser.account')"
            :active="choice.sessionWeb.value"
            :disabled="!choice.sessionWeb.allowed"
            data-agent-session="compte"
            @choose="rg.chooseWebSession(true)"
          />
        </div>
        <p id="agent-droits-navigateur-effet" class="text-xs text-slate-600" data-agent-session-effet>
          {{ browserEffect }}
        </p>
      </template>
      <p v-else class="text-xs text-slate-600" data-agent-sans-web>
        {{ t("agents:permissions.browser.not_applicable") }}
      </p>
    </div>
  </div>
</template>
