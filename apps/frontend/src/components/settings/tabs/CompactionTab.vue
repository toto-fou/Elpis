<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/tabs/CompactionTab.vue — "compaction" tab of Settings. -->
<script setup lang="ts">
import SwitchRow from "../SwitchRow.vue";
import TabHelp from "../TabHelp.vue";
import { useSettingsDomain } from "../../../features/settings/domain";
import { t } from "../../../platform/i18n";

const COMPACT_COMMAND = "/compact";
const TOKENS_EXAMPLE = 80000;
const ROUNDS_EXAMPLE = 24;

const settings = useSettingsDomain();
</script>

<template>
  <!-- eslint-disable vue/multiline-html-element-content-newline -->
  <div class="space-y-5 max-w-xl">
    <TabHelp :title="t('settings:rail.compaction.label')">{{ t("settings:compaction.help") }}</TabHelp>

    <div class="bg-slate-50 rounded-xl">
      <SwitchRow
        v-model="settings.settings.compression_enabled"
        class="rounded-xl"
        icon="ph-arrows-in-line-horizontal"
        :label="t('settings:compaction.auto')"
        :help="t('settings:compaction.auto_help')"
        @change="settings.persistCompressionEnabled()"
      />
    </div>

    <div v-if="settings.settings.compression_enabled" class="bg-slate-50 rounded-lg p-3.5">
      <div class="flex justify-between items-center gap-3">
        <label for="set-compact-unit" class="text-sm text-slate-700">{{
          t("settings:compaction.threshold")
        }}</label>
        <select
          id="set-compact-unit"
          class="set-select set-control--sm shrink-0"
          :value="settings.compactionUnit"
          @change="settings.setCompactionUnit(($event.target as HTMLInputElement).value)"
        >
          <option value="auto">{{ t("settings:compaction.unit.auto") }}</option>
          <option value="pct">{{ t("settings:compaction.unit.percent") }}</option>
          <option value="tokens">{{ t("settings:compaction.unit.tokens") }}</option>
        </select>
      </div>

      <div v-if="settings.compactionUnit === 'pct'" class="mt-3">
        <div class="flex justify-between items-center mb-2">
          <span class="text-xs text-slate-500">{{ t("settings:compaction.window_share") }}</span>
          <span
            class="text-xs font-mono text-blue-600 bg-white px-2 py-0.5 rounded border border-slate-200"
            >{{ t("settings:compaction.percent", { value: settings.compactionPct }) }}</span
          >
        </div>
        <input
          type="range"
          min="30"
          max="95"
          step="5"
          :value="settings.compactionPct"
          class="set-range w-full"
          @input="settings.setCompactionPct(($event.target as HTMLInputElement).value)"
          @change="settings.persistCompactionThreshold()"
        />
      </div>

      <div v-else-if="settings.compactionUnit === 'tokens'" class="mt-3">
        <label for="set-compact-tokens" class="block text-xs text-slate-500 mb-2">{{
          t("settings:compaction.context_tokens")
        }}</label>
        <div class="flex items-center gap-2">
          <input
            id="set-compact-tokens"
            type="number"
            min="2048"
            max="4000000"
            step="1000"
            :placeholder="String(TOKENS_EXAMPLE)"
            :value="settings.settings.compression_threshold_tokens || ''"
            class="set-input max-w-[9rem]"
            @input="settings.setCompactionTokens(($event.target as HTMLInputElement).value)"
            @change="settings.persistCompactionThreshold()"
          />
          <span
            class="text-xs font-mono text-blue-600 bg-white px-2 py-0.5 rounded border border-slate-200"
            >{{ settings.compactionTokensLabel }}</span
          >
        </div>
      </div>

      <p class="text-xs text-slate-500 mt-2">{{ settings.compactionThresholdHint }}</p>
    </div>

    <div v-if="settings.settings.compression_enabled" class="bg-slate-50 rounded-lg p-3.5">
      <div class="flex justify-between items-center gap-3">
        <label for="set-compact-rounds" class="text-sm text-slate-700">{{
          t("settings:compaction.max_rounds")
        }}</label>
        <select
          id="set-compact-rounds"
          class="set-select set-control--sm shrink-0"
          :value="settings.compactionRoundsMode"
          @change="settings.setCompactionRoundsMode(($event.target as HTMLInputElement).value)"
        >
          <option value="auto">{{ t("settings:compaction.unit.auto") }}</option>
          <option value="custom">{{ t("settings:compaction.rounds.number") }}</option>
          <option value="unlimited">{{ t("settings:compaction.rounds.unlimited") }}</option>
        </select>
      </div>

      <div v-if="settings.compactionRoundsMode === 'custom'" class="mt-3">
        <label for="set-compact-rounds-n" class="block text-xs text-slate-500 mb-2">{{
          t("settings:compaction.rounds.per_chat")
        }}</label>
        <input
          id="set-compact-rounds-n"
          type="number"
          min="1"
          max="200"
          step="1"
          :placeholder="String(ROUNDS_EXAMPLE)"
          :value="
            (settings.settings.compression_max_rounds ?? 0) > 0
              ? settings.settings.compression_max_rounds
              : ''
          "
          class="set-input max-w-[6rem]"
          @input="settings.setCompactionRounds(($event.target as HTMLInputElement).value)"
          @change="settings.persistCompactionMaxRounds()"
        />
      </div>

      <p class="text-xs text-slate-500 mt-2">{{ settings.compactionRoundsHint }}</p>
    </div>

    <div class="bg-slate-50 rounded-lg px-3.5 py-3 space-y-2">
      <div v-if="settings.settings.compression_enabled" class="flex gap-2.5 text-xs text-slate-500">
        <i class="ph ph-infinity text-slate-400 text-base shrink-0"></i>
        <span>{{ t("settings:compaction.between_calls") }}</span>
      </div>
      <div class="flex gap-2.5 text-xs text-slate-500">
        <i class="ph ph-terminal text-slate-400 text-base shrink-0"></i>
        <i18next :translation="t('settings:compaction.command_note')">
          <template #command
            ><span class="font-mono">{{ COMPACT_COMMAND }}</span></template
          >
        </i18next>
      </div>
    </div>
  </div>
</template>
