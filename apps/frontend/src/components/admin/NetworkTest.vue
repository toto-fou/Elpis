<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/NetworkTest.vue — a destination tried under the profile being edited: the answer of the host, and the gesture that would allow it. -->
<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { testVerdict } from "../../features/admin/network-view";
import type { EditedNetworkProfile, TestVerdict } from "../../features/admin/network-view";
import { t } from "../../platform/i18n";

const profile = defineModel<EditedNetworkProfile>("profile", { required: true });
const asked = defineModel<string>("asked", { required: true });
const verdict = defineModel<TestVerdict | null>("verdict", { required: true });
const adm = useAdminDomain();

/** Why there is no answer. */
const said = ref("");
const busy = ref(false);
const pause = (ms: number): Promise<void> => new Promise((done) => globalThis.setTimeout(done, ms));

const body = computed(() => JSON.stringify(adm.networkTestBody(profile.value, "")));
// The answer on screen is always the one of the profile on screen, asked again when it changes.
watch(
  [() => asked.value.trim(), body] as const,
  async ([destination], [before], onCleanup) => {
    let late = false;
    onCleanup(() => (late = true));
    if (destination !== before) {
      verdict.value = null;
      said.value = "";
      busy.value = false;
      // Typing goes on: only the whole destination is asked. (No value before: the panel opens again.)
      if (destination && before !== undefined) await pause(400);
    }
    if (late || !destination) return;
    busy.value = true;
    const answer = await adm.testNetwork(adm.networkTestBody(profile.value, destination));
    if (late) return;
    busy.value = false;
    said.value = typeof answer === "string" ? answer : "";
    verdict.value =
      typeof answer === "string" ? null : testVerdict(answer, profile.value, adm.execConfig.network_groups);
  },
  { immediate: true },
);
onBeforeUnmount(() => (verdict.value = null));

function allow(): void {
  const fix = verdict.value?.fix;
  if (!fix) return;
  if ("group" in fix) adm.linkGroup(profile.value, fix.group.id, true);
  else if ("port" in fix) profile.value.ports = [...profile.value.ports, fix.port];
}
</script>

<template>
  <label class="nw-field nw-field--test">
    <span>{{ t("admin:network.test.title") }}</span>
    <input
      v-model="asked"
      type="text"
      class="set-input"
      :placeholder="t('admin:network.test.example')"
      autocomplete="off"
      spellcheck="false"
    />
  </label>
  <div class="nw-answer" role="status" :aria-busy="busy || undefined">
    <p v-if="said">{{ said }}</p>
    <template v-else-if="verdict">
      <p :class="verdict.allowed ? 'is-allowed' : 'is-refused'">
        <i class="ph" :class="verdict.allowed ? 'ph-check-circle' : 'ph-x-circle'" aria-hidden="true"></i>
        <span
          ><b>{{ t(verdict.allowed ? "admin:network.test.allowed" : "admin:network.test.refused") }}</b>
          {{ verdict.reason }}</span
        >
      </p>
      <p v-if="verdict.browser" class="nw-help">{{ verdict.browser }}</p>
      <template v-if="verdict.fix">
        <p v-if="'address' in verdict.fix" class="nw-help">{{ t("admin:network.test.pick_group") }}</p>
        <button v-else type="button" class="adm-btn adm-btn--sm adm-tool" @click="allow">
          {{
            "group" in verdict.fix
              ? t("admin:network.test.allow_group", { name: verdict.fix.group.name })
              : t("admin:network.test.allow_port", { port: verdict.fix.port })
          }}
        </button>
      </template>
    </template>
  </div>
</template>
