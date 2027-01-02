<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/NetworkPage.vue — Sandbox › Network: the drawing of a profile (profiles, Elpis, destinations) and, beside it, the settings of the element chosen on it. -->
<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { isFallback } from "../../features/admin/network-view";
import type { Part, TestVerdict } from "../../features/admin/network-view";
import { reducedMotion } from "../../platform/motion";
import { t } from "../../platform/i18n";
import AlertList from "./AlertList.vue";
import NetworkDetails from "./NetworkDetails.vue";
import NetworkDrawing from "./NetworkDrawing.vue";
import SandboxAlerts from "./SandboxAlerts.vue";

const adm = useAdminDomain();
const chosen = ref("");
/** Profile on screen: the one chosen, else the first one that has settings of its own. */
const profile = computed(() => {
  const list = adm.execConfig.network_profiles;
  return list.find((p) => p.id === chosen.value) ?? list.find((p) => !isFallback(p)) ?? list[0];
});
/** Settings on screen: those of the profile as long as nothing else is chosen. */
const opened = ref<Part>("profile");
const asked = ref("");
const verdict = ref<TestVerdict | null>(null);
/** Item just taken out: what is said of it, and the way back. */
const removed = ref<{ readonly text: string; readonly restore: () => void } | null>(null);
/** Git access of the profiles whose switch was turned off here: it comes back with it. */
const gitBefore = new Map<string, string>();
const card = useTemplateRef<HTMLElement>("card");
const details = useTemplateRef<InstanceType<typeof NetworkDetails>>("details");

/** Under the drawing in a narrow window, the settings are brought to the screen. */
async function open(part: Part): Promise<void> {
  opened.value = part;
  removed.value = null;
  await nextTick();
  details.value?.show(reducedMotion() ? "auto" : "smooth");
}
/** Back to the profile: the keyboard goes to the element the settings were opened from. */
function close(): void {
  const opener = card.value?.querySelector<HTMLElement>(".nw-drawing [aria-expanded=true]");
  opened.value = "profile";
  removed.value = null;
  opener?.focus({ preventScroll: true });
}
function choose(id: string): void {
  chosen.value = id;
  void open("profile");
}
async function openNew(part: Part): Promise<void> {
  await open(part);
  details.value?.selectName();
}
function newProfile(): void {
  chosen.value = adm.addNetworkProfile().id;
  void openNew("profile");
}
/** Address refused for want of a group: the new one takes it. */
const homeless = computed(() =>
  verdict.value?.fix && "address" in verdict.value.fix ? verdict.value.fix.address : "",
);
function newGroup(): void {
  if (!profile.value) return;
  void openNew(`g:${adm.addNetworkGroup(profile.value, homeless.value ? [homeless.value] : []).id}`);
}
function addTo(id: string): void {
  const group = adm.execConfig.network_groups.find((g) => g.id === id);
  if (!group || !profile.value || !homeless.value) return;
  group.addresses = [...new Set([...group.addresses, homeless.value])];
  adm.linkGroup(profile.value, id, true);
}
function link(part: Part, on: boolean): void {
  const p = profile.value;
  if (!p) return;
  if (part === "others") p.mode = on ? "bridge" : "none";
  else if (part !== "git") adm.linkGroup(p, part.slice(2), on);
  else if (on) p.git_access = gitBefore.get(p.id) ?? (p.git_servers.length ? "servers" : "all");
  else {
    gitBefore.set(p.id, p.git_access);
    p.git_access = "none";
  }
}
/** Gives the keyboard an element of the card, once it is drawn. */
async function focusOn(selector: string): Promise<void> {
  await nextTick();
  card.value?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
}
function takenOut(text: string, restore: () => void): void {
  opened.value = "profile";
  removed.value = { text, restore };
  void focusOn(".nw-removed button");
}
function putBack(): void {
  removed.value?.restore();
  removed.value = null;
  void focusOn(".nw-profile.is-chosen");
}

// Read again (changes cancelled): what was taken out is back, what was new is gone with its settings.
watch(
  () => adm.execConfig,
  ({ network_groups, network_profiles }) => {
    removed.value = null;
    if (!network_profiles.some((p) => p.id === chosen.value)) chosen.value = "";
    if (opened.value.startsWith("g:") && !network_groups.some((g) => `g:${g.id}` === opened.value))
      opened.value = "profile";
  },
);
</script>

<template>
  <div class="sv-page">
    <SandboxAlerts />
    <AlertList
      v-if="adm.networkStateFailed && !adm.machineRanges.length"
      :alerts="[
        {
          id: 'machine',
          level: 'warn',
          title: t('admin:network.machine_unknown'),
          detail: t('admin:network.machine_unknown_help'),
        },
      ]"
    />
    <section v-if="profile" ref="card" class="adm-card nw" @keydown.esc="opened !== 'profile' && close()">
      <div class="nw-in">
        <NetworkDrawing
          :profile="profile"
          :opened="opened"
          :verdict="verdict"
          :adding="homeless !== ''"
          @choose="choose"
          @open="opened === $event ? close() : open($event)"
          @link="link"
          @add="addTo"
          @new-profile="newProfile"
          @new-group="newGroup"
        />
        <NetworkDetails
          ref="details"
          :key="opened + profile.id"
          v-model:asked="asked"
          v-model:verdict="verdict"
          :profile="profile"
          :part="opened"
          @close="close"
          @removed="takenOut"
        >
          <p v-if="removed" class="nw-removed" role="status">
            {{ removed.text }}
            <button type="button" class="adm-link" @click="putBack">{{ t("admin:network.restore") }}</button>
          </p>
          <p v-if="adm.execConfig.network_profiles.every(isFallback)" class="nw-help">
            {{ t("admin:network.first_profile") }}
          </p>
        </NetworkDetails>
      </div>
    </section>
  </div>
</template>
