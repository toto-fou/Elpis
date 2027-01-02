<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/NetworkShortList.vue — ports or DNS servers of a network profile, written in one field. -->
<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { readValue } from "../../features/admin/network-view";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";

const values = defineModel<(string | number)[]>({ required: true });
const props = defineProps<{ list: "ports" | "dns" }>();
const adm = useAdminDomain();

const TEXTS = {
  ports: {
    label: "admin:network.ports.label",
    none: "admin:network.ports.none",
    help: "admin:network.ports.help",
  },
  dns: { label: "admin:network.dns.label", none: "admin:network.dns.none", help: "admin:network.dns.help" },
} as const satisfies Record<typeof props.list, Record<string, TextKey>>;

/** Text being typed; `null`: the values as they are kept. */
const typed = ref<string | null>(null);
const problem = ref("");
/** Values the typing started from. */
let before = values.value;

const read = (text: string) =>
  text
    .split(/[\s,;]+/)
    .filter(Boolean)
    .map((part) => readValue(props.list, part));
/** The values follow the text while all of it reads; else they are those from before: an emptied field would be every port. */
function type(text: string): void {
  if (typed.value === null) before = values.value;
  typed.value = text;
  problem.value = "";
  const parts = read(text);
  const good = parts.flatMap((part) => ("value" in part ? [part.value] : []));
  values.value = good.length === parts.length ? [...new Set(good)] : before;
}
function leave(): void {
  const wrong = read(typed.value ?? "").find((part) => "problem" in part);
  if (wrong) problem.value = wrong.problem;
  else typed.value = null;
}
// Read again (changes cancelled): what was refused goes with them.
watch(
  () => adm.execConfig,
  () => {
    typed.value = null;
    problem.value = "";
  },
);
onBeforeUnmount(() => {
  if (problem.value && typed.value) adm.networkValuesLeft(typed.value, problem.value);
});
</script>

<template>
  <label class="nw-field">
    <span>{{ t(TEXTS[list].label) }}</span>
    <input
      type="text"
      class="set-input"
      :value="typed ?? values.join(', ')"
      :placeholder="t(TEXTS[list].none)"
      :aria-invalid="problem !== '' || undefined"
      autocomplete="off"
      spellcheck="false"
      @input="type(($event.target as HTMLInputElement).value)"
      @change="leave"
    />
    <small :class="{ 'is-wrong': problem }" role="status">{{ problem || t(TEXTS[list].help) }}</small>
  </label>
</template>
