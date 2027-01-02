<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/tabs/ApprovalsTab.vue — Approvals tab of the Settings: default mode of the chats, Ask, Allow or Deny per rule (what leaves the sandbox, then the files and the memory), what the account keeps allowed, the own rules. -->
<script setup lang="ts">
import { APPROVAL_CHAT_MODES, approvalModeSchema } from "@elpis/contracts";
import { computed, ref } from "vue";

import TabHelp from "../TabHelp.vue";
import ApprovalRules from "../ApprovalRules.vue";
import SensitivePaths from "../SensitivePaths.vue";
import BetaBadge from "../../common/BetaBadge.vue";
import SegmentedChoice from "../../common/SegmentedChoice.vue";
import { approvalLabel } from "../../../features/common/approval-label";
import {
  APPROVAL_MODE_HINTS,
  APPROVAL_MODE_ICONS,
  APPROVAL_MODE_LABELS,
} from "../../../features/common/approval-mode";
import { MODE_LABELS, RULE_GROUPS, RULE_ROWS } from "../../../features/settings/approval-rules";
import { useSettingsDomain } from "../../../features/settings/domain";
import { t } from "../../../platform/i18n";

const rg = useSettingsDomain();
const active = computed(() => rg.isBetaOn("approvals"));
const MODES = approvalModeSchema.options;
const lasting = computed(() => rg.lastingApprovals().map((key) => ({ key, ...approvalLabel(key) })));
const editing = ref(false);
const SECTION = "text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2";
const ROWS = "bg-slate-50 rounded-xl divide-y divide-slate-200/70";
</script>

<template>
  <div class="elpis-approvals space-y-5 max-w-2xl">
    <TabHelp :title="t('settings:rail.approvals.label')">
      <template #badge><BetaBadge /></template>
      <template #actions>
        <span class="ml-auto">
          <label class="relative inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              class="sr-only peer"
              :checked="active"
              :disabled="!rg.isBetaAvailable('approvals')"
              :aria-label="t('common:beta.feature.approvals')"
              data-beta="approvals"
              @change="(e) => rg.setBeta('approvals', (e.target as HTMLInputElement).checked)"
            />
            <span class="set-switch-track block peer-checked:bg-blue-600 peer-checked:border-blue-600"></span>
            <span class="text-sm text-slate-700">{{
              active ? t("common:beta.on") : t("common:beta.off")
            }}</span>
          </label>
        </span>
      </template>
      {{ t("settings:approvals.inside") }} {{ t("settings:approvals.unattended") }}
    </TabHelp>
    <p v-if="!active" class="text-sm text-slate-500" role="status">
      {{ rg.isBetaAvailable("approvals") ? t("settings:approvals.off_hint") : t("common:beta.unavailable") }}
    </p>

    <div class="space-y-5 transition-opacity" :class="{ 'opacity-50': !active }" :inert="!active">
      <section>
        <div id="set-approval-default" :class="SECTION">{{ t("settings:approvals.default") }}</div>
        <div :class="ROWS" role="radiogroup" aria-labelledby="set-approval-default">
          <button
            v-for="m in APPROVAL_CHAT_MODES"
            :key="m"
            type="button"
            role="radio"
            class="set-row w-full text-left"
            :aria-checked="rg.approvalModeOfNewChats() === m ? 'true' : 'false'"
            :data-approval-default="m"
            @click="rg.chooseApprovalModeOfNewChats(m)"
          >
            <i class="ph text-slate-400 text-lg w-5" :class="APPROVAL_MODE_ICONS[m]" aria-hidden="true"></i>
            <span class="flex-1 min-w-0">
              <span class="block text-sm text-slate-800">{{ t(APPROVAL_MODE_LABELS[m]) }}</span>
              <span class="block text-xs text-slate-500">{{ t(APPROVAL_MODE_HINTS[m]) }}</span>
            </span>
            <i
              v-if="rg.approvalModeOfNewChats() === m"
              class="ph ph-check text-blue-600"
              aria-hidden="true"
            ></i>
          </button>
        </div>
      </section>

      <section v-for="(rules, title) in RULE_GROUPS" :key="title" data-approval-rules>
        <div :class="SECTION">{{ t(title) }}</div>
        <div :class="ROWS">
          <div v-for="r in rules" :key="r" :data-approval-rule="r">
            <div class="set-row">
              <i class="ph text-slate-400 text-lg w-5" :class="RULE_ROWS[r].icon" aria-hidden="true"></i>
              <div class="flex-1 min-w-0">
                <div :id="`set-approval-${r}`" class="text-sm text-slate-800">
                  {{ t(RULE_ROWS[r].name) }}
                </div>
                <div class="text-xs text-slate-500">
                  {{ t(RULE_ROWS[r].scope) }}
                  <template v-if="r === 'sensitive'">
                    ·
                    <button
                      type="button"
                      class="text-blue-600 hover:underline"
                      :aria-expanded="editing ? 'true' : 'false'"
                      @click="editing = !editing"
                    >
                      {{ t(editing ? "common:actions.close" : "common:actions.edit") }}
                    </button>
                  </template>
                </div>
              </div>
              <SegmentedChoice
                :labelledby="`set-approval-${r}`"
                :options="MODES"
                :label="(m) => t(MODE_LABELS[m])"
                :model-value="rg.ruleMode(r)"
                @update:model-value="(m) => rg.chooseRuleMode(r, m)"
              />
            </div>
            <SensitivePaths v-if="r === 'sensitive'" :open="editing" />
          </div>
        </div>
      </section>

      <section data-approval-lasting>
        <div :class="SECTION">{{ t("settings:approvals.lasting.title") }}</div>
        <div :class="ROWS">
          <div v-for="a in lasting" :key="a.key" class="set-row">
            <span class="flex-1 min-w-0 truncate text-sm text-slate-800" :title="a.name">{{ a.name }}</span>
            <span class="shrink-0 text-xs text-slate-500">{{ a.kind }}</span>
            <button
              type="button"
              class="adm-btn adm-btn--sm adm-btn--quiet"
              :aria-label="t('common:approval_action.revoke_of', { what: a.name })"
              @click="rg.revokeLasting(a.key)"
            >
              {{ t("common:approval_action.revoke") }}
            </button>
          </div>
          <p v-if="!lasting.length" class="px-3.5 py-2.5 text-xs text-slate-500">
            {{ t("settings:approvals.lasting.none") }}
          </p>
        </div>
      </section>

      <ApprovalRules />
    </div>
  </div>
</template>
