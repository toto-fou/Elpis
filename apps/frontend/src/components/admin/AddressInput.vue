<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/AddressInput.vue — address of a service, its test and, under it, what the test found; the slot adds the detail. -->
<script setup lang="ts">
import type { Probe } from "../../features/admin/state";
import { t } from "../../platform/i18n";

/** `known`: addresses offered as one is typed; `locked`: why it cannot be changed; `asked`: only tried by its button. */
const props = defineProps<{
  id: string;
  probe?: Probe | null;
  placeholder?: string;
  known?: readonly { value: string; label: string }[];
  locked?: string;
  asked?: boolean;
}>();
const emit = defineEmits<{ test: [] }>();
const value = defineModel<string>({ required: true });
const SIGNS: Readonly<Record<Probe["state"], string>> = {
  busy: "ph-spinner-gap animate-spin",
  ok: "ph-check-circle",
  warn: "ph-warning",
  down: "ph-x-circle",
};
function typed(): void {
  if (value.value.trim() && !props.asked) emit("test");
}
</script>

<template>
  <div class="sv-address">
    <div class="sv-address__line">
      <input
        :id="id"
        v-model="value"
        type="text"
        inputmode="url"
        class="set-input sv-code"
        :placeholder="placeholder"
        :disabled="!!locked"
        :title="locked || undefined"
        spellcheck="false"
        autocomplete="off"
        :list="known?.length ? `${id}-known` : undefined"
        @change="typed"
      />
      <datalist v-if="known?.length" :id="`${id}-known`">
        <option v-for="k in known" :key="k.value" :value="k.value">{{ k.label }}</option>
      </datalist>
      <button
        type="button"
        class="adm-btn adm-tool"
        :disabled="!value.trim() || probe?.state === 'busy'"
        @click="emit('test')"
      >
        {{ t("admin:probes.test") }}
      </button>
    </div>
    <div role="status">
      <p v-if="probe" class="sv-found" :data-state="probe.state">
        <i class="ph" :class="SIGNS[probe.state]" aria-hidden="true"></i>
        {{ probe.text || t("admin:probes.running") }}
      </p>
      <p v-for="note in probe?.notes" :key="note" class="sv-found" data-state="warn">
        <i class="ph ph-warning" aria-hidden="true"></i>{{ note }}
      </p>
      <slot></slot>
    </div>
  </div>
</template>
