<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/PasswordRule.vue — rows of what a new password must hold, as a ready-made rule or point by point. -->
<script setup lang="ts">
import { computed, ref } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { PASSWORD_RULES, passwordRule, RULE_NAMES } from "../../features/admin/password-rules";
import type { SettingOf } from "../../features/admin/settings";
import { t } from "../../platform/i18n";
import CheckMenu from "./CheckMenu.vue";
import ChoiceList from "./ChoiceList.vue";
import ConsoleRow from "./ConsoleRow.vue";
import SettingNumber from "./SettingNumber.vue";

const adm = useAdminDomain();
const policy = computed(() => adm.configForm!.security.password_policy);
/** Kept open once asked for, even while what is typed is a ready-made rule. */
const byPoint = ref(false);
const rule = computed({
  get: () => (byPoint.value ? "own" : passwordRule(policy.value)),
  set: (name) => {
    byPoint.value = name === "own";
    if (name !== "own") Object.assign(policy.value, PASSWORD_RULES[name]);
  },
});
const RULES = Object.entries(RULE_NAMES).map(([value, text]) => ({
  value: value as keyof typeof RULE_NAMES,
  text: t(text),
}));
const LENGTH: SettingOf<"number"> = {
  field: "config:security.password_policy.min_length",
  label: "admin:settings.passwords.length",
  kind: "number",
  min: 0,
  max: 128,
  unit: { text: "admin:passwords.characters" },
};
const REQUIRED = [
  { value: "require_uppercase", text: t("admin:settings.passwords.upper") },
  { value: "require_lowercase", text: t("admin:settings.passwords.lower") },
  { value: "require_numbers", text: t("admin:settings.passwords.digit") },
  { value: "require_special", text: t("admin:settings.passwords.symbol") },
] as const;
</script>

<template>
  <ConsoleRow
    :label="t('admin:passwords.rule')"
    :hint="t('admin:passwords.help')"
    for="password-rule"
    data-field="config:security.password_policy"
  >
    <ChoiceList id="password-rule" v-model="rule" :options="RULES" />
    <span v-if="rule === 'strict'" class="adm-unit">{{ t("admin:passwords.strict_help") }}</span>
  </ConsoleRow>
  <template v-if="rule === 'own'">
    <ConsoleRow :label="t('admin:settings.passwords.length')" for="password-length">
      <SettingNumber id="password-length" v-model="policy.min_length" :setting="LENGTH" />
    </ConsoleRow>
    <ConsoleRow :label="t('admin:passwords.required')">
      <CheckMenu
        :label="t('admin:passwords.required')"
        :options="REQUIRED"
        :chosen="REQUIRED.map((o) => o.value).filter((part) => policy[part])"
        @toggle="policy[$event] = !policy[$event]"
      />
    </ConsoleRow>
  </template>
</template>
