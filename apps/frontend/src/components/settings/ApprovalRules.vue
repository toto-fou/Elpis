<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/ApprovalRules.vue — the account's own approval rules (command type, command, file, tool), and the unfolded form that adds one and tests a command; a row leaves after a second press on the same button. -->
<script setup lang="ts">
import { approvalRuleActionSchema, COMMAND_TYPES } from "@elpis/contracts";
import type { ApprovalCustomRule, ApprovalRuleAction, CommandType } from "@elpis/contracts";
import { computed, ref } from "vue";

import SegmentedChoice from "../common/SegmentedChoice.vue";
import { usePressTwice } from "../../features/settings/press-twice";
import { approvalLabel, ruleName } from "../../features/common/approval-label";
import {
  closes,
  KIND_LABELS,
  KIND_PLACEHOLDERS,
  MODE_LABELS,
  RULE_KINDS,
  tryCommand,
} from "../../features/settings/approval-rules";
import type { RuleKind } from "../../features/settings/approval-rules";
import { useSettingsDomain } from "../../features/settings/domain";
import { t } from "../../platform/i18n";

const rg = useSettingsDomain();
const ACTIONS = approvalRuleActionSchema.options;
const ICONS: Readonly<Record<RuleKind, string>> = {
  type: "ph-stack",
  command: "ph-terminal-window",
  path: "ph-file",
  tool: "ph-wrench",
};
const kind = ref<RuleKind>("command");
const type = ref<CommandType>("delete");
const pattern = ref("");
const action = ref<ApprovalRuleAction>("ask");
const command = ref("");
const adding = ref(false);

const rule = computed<ApprovalCustomRule>(() =>
  kind.value === "type"
    ? { kind: "type", type: type.value, action: action.value }
    : { kind: kind.value, pattern: pattern.value.trim(), action: action.value },
);
const complete = computed(() => rule.value.kind === "type" || rule.value.pattern !== "");
const outcomeText = computed(() => {
  if (command.value.trim() === "") return "";
  const o = tryCommand(command.value, rg.customRules(), rg.sensitivePaths(), rg.ruleMode("sensitive"));
  if (o === null) return t("settings:approvals.own.try_none");
  return t("settings:approvals.own.try_result", { action: t(MODE_LABELS[o.action]), rule: o.rule });
});

function add(): void {
  if (!complete.value) return;
  rg.addRule(rule.value);
  pattern.value = "";
}

const { armed, press } = usePressTwice();
</script>

<template>
  <section data-approval-own>
    <div class="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">
      {{ t("settings:approvals.own.title") }}
    </div>
    <div class="bg-slate-50 rounded-xl divide-y divide-slate-200/70">
      <div v-for="(r, i) in rg.customRules()" :key="i" class="set-row">
        <i
          class="ph text-slate-400 text-lg w-5"
          :class="ICONS[r.kind]"
          role="img"
          :title="t(KIND_LABELS[r.kind])"
          :aria-label="t(KIND_LABELS[r.kind])"
        ></i>
        <div class="flex-1 min-w-0">
          <div
            :id="`set-approval-own-${i}`"
            class="truncate text-sm text-slate-800"
            :class="{ 'font-mono': r.kind !== 'type' }"
            :title="ruleName(r)"
          >
            {{ ruleName(r) }}
          </div>
          <p v-if="closes(r)" class="text-xs text-slate-500">
            {{ t("settings:approvals.own.closes", { path: closes(r) }) }}
          </p>
        </div>
        <SegmentedChoice
          :labelledby="`set-approval-own-${i}`"
          :options="ACTIONS"
          :label="(m) => t(MODE_LABELS[m])"
          :model-value="r.action"
          @update:model-value="(m) => rg.setRuleAction(i, m)"
        />
        <button
          type="button"
          class="adm-btn adm-btn--sm"
          :class="armed === `${i}` ? 'adm-btn--danger bg-red-50' : 'adm-btn--quiet'"
          :aria-label="
            armed === `${i}` ? undefined : t('settings:approvals.own.remove_of', { rule: ruleName(r) })
          "
          @click="press(`${i}`, () => rg.removeRule(i))"
        >
          {{ armed === `${i}` ? t("common:actions.confirm") : t("common:actions.remove") }}
        </button>
      </div>
      <p v-if="!rg.customRules().length" class="px-3.5 py-2.5 text-xs text-slate-500">
        {{ t("settings:approvals.own.none") }}
      </p>
      <div>
        <div class="set-row">
          <button
            type="button"
            class="text-sm text-blue-600 hover:underline"
            :aria-expanded="adding ? 'true' : 'false'"
            @click="adding = !adding"
          >
            {{ t(adding ? "common:actions.close" : "settings:approvals.own.open") }}
          </button>
        </div>
        <div class="elpis-approval-fold" :class="{ 'is-closed': !adding }" :inert="!adding">
          <div>
            <form class="elpis-approval-row" @submit.prevent="add">
              <select v-model="kind" class="set-input" :aria-label="t('settings:approvals.own.kind')">
                <option v-for="k in RULE_KINDS" :key="k" :value="k">{{ t(KIND_LABELS[k]) }}</option>
              </select>
              <select
                v-if="kind === 'type'"
                v-model="type"
                class="set-input"
                :aria-label="t('settings:approvals.own.value')"
              >
                <option v-for="c in COMMAND_TYPES" :key="c" :value="c">
                  {{ approvalLabel(`type:${c}`).name }}
                </option>
              </select>
              <input
                v-else
                v-model="pattern"
                class="set-input font-mono"
                maxlength="200"
                spellcheck="false"
                :placeholder="t(KIND_PLACEHOLDERS[kind])"
                :aria-label="t('settings:approvals.own.value')"
              />
              <select v-model="action" class="set-input" :aria-label="t('settings:approvals.own.action')">
                <option v-for="a in ACTIONS" :key="a" :value="a">{{ t(MODE_LABELS[a]) }}</option>
              </select>
              <button type="submit" class="adm-btn adm-btn--sm justify-center" :disabled="!complete">
                {{ t("common:actions.add") }}
              </button>
            </form>
            <div class="px-3.5 pb-3 text-xs text-slate-500">
              <p>
                {{
                  closes(rule)
                    ? t("settings:approvals.own.closes", { path: closes(rule) })
                    : t("settings:approvals.own.hint")
                }}
              </p>
              <label class="block mt-3">
                {{ t("settings:approvals.own.try") }}
                <input
                  v-model="command"
                  class="set-input font-mono mt-1"
                  spellcheck="false"
                  :placeholder="t('settings:approvals.example.tried')"
                  data-approval-try
                />
              </label>
              <p class="mt-1 min-h-4 text-slate-800" role="status">{{ outcomeText }}</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>
