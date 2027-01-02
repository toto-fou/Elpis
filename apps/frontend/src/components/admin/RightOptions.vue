<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/RightOptions.vue — what a holder (everyone, a group, an account) can be given of a right, as the entries of a menu: what it inherits, the whole values, then the names one by one. -->
<script setup lang="ts">
import { covers, EVERYONE } from "@elpis/contracts";
import type { Right } from "@elpis/contracts";
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { rightNames, rightValues } from "../../features/admin/settings";
import { same } from "../../features/admin/settings/values";
import { t } from "../../platform/i18n";
import MenuBox from "../common/MenuBox.vue";

const props = defineProps<{ holder: string; right: Right }>();
const adm = useAdminDomain();

const rule = computed(() => adm.ruleOf(props.holder, props.right));
const applied = computed(() => adm.rightOf(props.holder, props.right));
const inherited = computed(() => {
  if (props.holder === EVERYONE) return [];
  const { value, source } = adm.inheritedRight(props.holder, props.right);
  const said = { value: adm.rightSaid(props.right, value) };
  const text = source === "group" ? t("admin:rights.as_groups", said) : t("admin:rights.as_everyone", said);
  return [{ value: undefined as unknown, text }];
});
const values = computed(() => [
  ...inherited.value,
  ...rightValues(props.right, adm.rightsOptions, applied.value).map((value) => ({
    value,
    text: adm.rightSaid(props.right, value),
  })),
]);
const names = computed(() => rightNames(props.right, adm.rightsOptions));
const holds = (name: string): boolean => covers(applied.value as readonly string[], name);

/** Gives or takes one name; all of them ticked is not everything: what is added later stays to be given. */
function toggle(name: string): void {
  const kept = names.value.map((o) => o.value).filter((value) => holds(value) !== (value === name));
  adm.setRule(props.holder, props.right, kept);
}
</script>

<template>
  <button
    v-for="o in values"
    :key="JSON.stringify(o.value) ?? ''"
    type="button"
    role="menuitemradio"
    class="adm-menu__item"
    :aria-checked="same(o.value, rule)"
    @click="adm.setRule(holder, right, o.value)"
  >
    <span>{{ o.text }}</span><i v-if="same(o.value, rule)" class="ph ph-check" aria-hidden="true"></i>
  </button>
  <button
    v-if="right === 'disk'"
    type="button"
    role="menuitem"
    class="adm-menu__item"
    @click="adm.startSize(holder, Number(applied))"
  >
    <span>{{ t("admin:settings.other") }}</span>
  </button>
  <template v-if="names.length">
    <div class="adm-menu__sep" role="separator"></div>
    <button
      v-for="o in names"
      :key="o.value"
      type="button"
      role="menuitemcheckbox"
      class="adm-menu__item"
      :aria-checked="holds(o.value)"
      @click="toggle(o.value)"
    >
      <MenuBox :checked="holds(o.value)" /><span>{{ o.text }}</span>
    </button>
  </template>
</template>
