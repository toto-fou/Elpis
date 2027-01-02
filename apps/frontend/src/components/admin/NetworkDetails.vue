<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/NetworkDetails.vue — settings of the element chosen on the drawing of a network profile: a group and its addresses, the profile and its accounts, Elpis (ports, DNS, test), the Git repositories, the other destinations. -->
<script setup lang="ts">
import type { CompteProfilReseau } from "@elpis/contracts";
import { computed, useTemplateRef } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { groupRows, isFallback, PROTECTIONS } from "../../features/admin/network-view";
import type { EditedNetworkProfile, Part, TestVerdict } from "../../features/admin/network-view";
import { formatList } from "../../platform/format";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import ChoiceList from "./ChoiceList.vue";
import ConsoleSwitch from "./ConsoleSwitch.vue";
import NetworkShortList from "./NetworkShortList.vue";
import NetworkTest from "./NetworkTest.vue";
import NetworkValues from "./NetworkValues.vue";

const props = defineProps<{ part: Part }>();
const profile = defineModel<EditedNetworkProfile>("profile", { required: true });
const asked = defineModel<string>("asked", { required: true });
const verdict = defineModel<TestVerdict | null>("verdict", { required: true });
const emit = defineEmits<{ close: []; removed: [text: string, restore: () => void] }>();
const adm = useAdminDomain();

const group = computed(() => adm.execConfig.network_groups.find((g) => `g:${g.id}` === props.part));
const fallback = computed(() => isFallback(profile.value));
const row = computed(() => group.value && groupRows(profile.value, [group.value], adm.machineRanges)[0]);
/** What carries a name of its own. */
const named = computed(() => group.value ?? (props.part === "profile" ? profile.value : undefined));
const heading = computed(() =>
  props.part === "git"
    ? t("admin:network.git.title")
    : props.part === "others"
      ? t("admin:network.others.title")
      : "Elpis",
);

const root = useTemplateRef<HTMLElement>("root");
const nameField = useTemplateRef<HTMLInputElement>("nameField");
/** An empty name is not kept: the former one comes back when the field is left. */
function rename(name: string): void {
  if (named.value && name.trim()) named.value.name = name;
}
defineExpose({
  /** The name of a new element, ready to be typed over. */
  selectName(): void {
    nameField.value?.focus();
    nameField.value?.select();
  },
  /** Brings the settings to the screen when they stand under the drawing. */
  show(behavior: ScrollBehavior): void {
    const el = root.value;
    const drawing = el?.previousElementSibling;
    if (el && drawing instanceof HTMLElement && el.offsetTop > drawing.offsetTop)
      el.scrollIntoView({ block: "nearest", behavior });
  },
});

/** Whom a group serves: what is changed here is changed for all of them. */
const users = computed(() =>
  adm.execConfig.network_profiles
    .filter((p) => group.value && p.groups.includes(group.value.id))
    .map((p) => p.name),
);
const usedBy = computed(() =>
  users.value.length > 2
    ? t("admin:network.groups.used_by_count", { count: users.value.length })
    : users.value.length
      ? t("admin:network.groups.used_by", { profiles: formatList(users.value) })
      : t("admin:network.groups.unused"),
);

const ORIGINS: readonly { origin: CompteProfilReseau["origin"]; label: TextKey; help?: TextKey }[] = [
  { origin: "forced", label: "admin:network.accounts.forced" },
  { origin: "chosen", label: "admin:network.accounts.chosen" },
  { origin: "default", label: "admin:network.accounts.default" },
  { origin: "gone", label: "admin:network.accounts.gone", help: "admin:network.accounts.gone_help" },
];
const accounts = computed(() => {
  const all = adm.networkAccounts === null ? [] : adm.profileAccounts(profile.value);
  return ORIGINS.map(({ origin, label, help }) => ({
    label: t(label),
    help: help && t(help),
    names: all.filter((c) => c.origin === origin).map((c) => c.username),
  })).filter(({ names }) => names.length);
});

const gitChoices = computed(() => [
  { value: "all", text: t("admin:network.git.all") },
  { value: "servers", text: t("admin:network.git.servers") },
  { value: "accounts", text: t("admin:network.git.accounts") },
]);

/** The host machine and cloud metadata have local addresses: without the local network, they are refused too. */
function allow(field: (typeof PROTECTIONS)[number]["field"], on: boolean): void {
  profile.value[field] = !on;
  if (field === "block_lan" && !on) profile.value.block_host = profile.value.block_metadata = true;
}
function removeGroup(): void {
  if (!group.value) return;
  const text = t("admin:network.removed", { name: group.value.name });
  emit("removed", text, adm.removeNetworkGroup(group.value));
}
function removeProfile(): void {
  const { name } = profile.value;
  const count = adm.profileAccounts(profile.value).length;
  const text = count
    ? t("admin:network.profiles.removed", { name, count })
    : t("admin:network.removed", { name });
  emit("removed", text, adm.removeNetworkProfile(profile.value));
}
</script>

<template>
  <aside ref="root" class="nw-side" :aria-label="named?.name ?? heading">
    <header>
      <label v-if="named" class="nw-name">
        <input
          ref="nameField"
          type="text"
          maxlength="60"
          :value="named.name"
          :aria-label="t(group ? 'admin:network.groups.name' : 'admin:network.profiles.name')"
          autocomplete="off"
          spellcheck="false"
          @input="rename(($event.target as HTMLInputElement).value)"
          @blur="($event.target as HTMLInputElement).value = named.name"
          @keydown.enter="root?.querySelector<HTMLInputElement>('.nw-add input')?.focus()"
        />
        <i class="ph ph-pencil-simple" aria-hidden="true"></i>
      </label>
      <h2 v-else>{{ heading }}</h2>
      <button
        v-if="part !== 'profile'"
        type="button"
        class="adm-btn adm-btn--icon"
        :title="t('common:actions.close')"
        :aria-label="t('common:actions.close')"
        @click="emit('close')"
      >
        <i class="ph ph-x" aria-hidden="true"></i>
      </button>
    </header>
    <slot></slot>

    <template v-if="group">
      <p class="nw-help nw-used" :title="formatList(users)">{{ usedBy }}</p>
      <p v-if="row?.mayNeedLink" class="nw-help">
        {{ t("admin:network.groups.included_help") }}
        <button type="button" class="adm-link" @click="adm.linkGroup(profile, group.id, true)">
          {{ t("admin:network.test.allow_group", { name: group.name }) }}
        </button>
      </p>
      <NetworkValues v-model="group.addresses" list="addresses" :group="group.id" />
      <footer>
        <button type="button" class="nw-remove" @click="removeGroup">
          <i class="ph ph-trash" aria-hidden="true"></i>{{ t("admin:network.groups.remove") }}
        </button>
      </footer>
    </template>

    <template v-else-if="part === 'profile'">
      <p v-if="fallback" class="nw-help">{{ t("admin:network.profiles.fallback") }}</p>
      <input
        v-model="profile.description"
        type="text"
        maxlength="200"
        class="set-input nw-description"
        :placeholder="t('admin:network.profiles.description')"
        :aria-label="t('admin:network.profiles.description')"
        autocomplete="off"
      />
      <div class="nw-accounts custom-scrollbar">
        <section v-for="{ label, help, names } in accounts" :key="label">
          <h3 :title="help">
            {{ label }} <span>{{ names.length }}</span>
          </h3>
          <ul>
            <li v-for="name in names" :key="name" :title="name">{{ name }}</li>
          </ul>
        </section>
        <p v-if="!accounts.length" class="nw-help">
          {{
            t(
              adm.networkAccounts
                ? "admin:network.accounts.none"
                : adm.networkStateFailed
                  ? "admin:network.accounts.unavailable"
                  : "common:states.loading",
            )
          }}
        </p>
      </div>
      <footer>
        <button type="button" class="adm-link" @click="adm.goAdminPage('accounts')">
          {{ t("admin:network.accounts.enforce") }}
        </button>
        <button v-if="!fallback" type="button" class="nw-remove" @click="removeProfile">
          <i class="ph ph-trash" aria-hidden="true"></i>{{ t("admin:network.profiles.remove") }}
        </button>
      </footer>
    </template>

    <template v-else-if="part === 'elpis'">
      <p class="nw-help">{{ t("admin:network.gate.checks") }}</p>
      <p v-if="fallback" class="nw-help">{{ t("admin:network.profiles.fallback") }}</p>
      <p v-else-if="profile.mode === 'bridge'" class="nw-help">
        {{ t("admin:network.gate.every_port_help") }}
      </p>
      <template v-else>
        <NetworkShortList v-model="profile.ports" list="ports" />
        <NetworkShortList v-model="profile.dns" list="dns" />
      </template>
      <NetworkTest v-model:asked="asked" v-model:verdict="verdict" :profile="profile" />
    </template>

    <template v-else-if="part === 'git'">
      <p class="nw-help">{{ t("admin:network.git.help") }}</p>
      <p v-if="profile.git_access === 'none'" class="nw-help">{{ t("admin:network.git.none") }}</p>
      <template v-else>
        <ChoiceList
          v-model="profile.git_access"
          class="nw-choice"
          :aria-label="heading"
          :options="gitChoices"
        />
        <NetworkValues
          v-if="profile.git_access === 'servers'"
          v-model="profile.git_servers"
          list="git_servers"
        />
        <p v-else class="nw-help">
          {{
            t(
              profile.git_access === "accounts"
                ? "admin:network.git.accounts_help"
                : "admin:network.git.all_help",
            )
          }}
        </p>
      </template>
    </template>

    <template v-else>
      <p class="nw-help">
        {{
          t(
            fallback
              ? "admin:network.profiles.fallback"
              : profile.mode === "bridge"
                ? "admin:network.others.open_help"
                : "admin:network.others.closed_help",
          )
        }}
      </p>
      <ul v-if="profile.mode === 'bridge'" class="nw-accesses">
        <li v-for="{ field, label, help, title } in PROTECTIONS" :key="field" :title="t(title)">
          <span
            ><b>{{ t(label) }}</b
            ><small>{{
              t(profile.block_lan && field !== "block_lan" ? "admin:network.others.needs_lan" : help)
            }}</small></span
          >
          <ConsoleSwitch
            :model-value="!profile[field]"
            text=""
            role="switch"
            :aria-label="t(label)"
            :disabled="profile.block_lan && profile[field] && field !== 'block_lan'"
            @update:model-value="allow(field, $event === true)"
          />
        </li>
      </ul>
      <p class="nw-help">{{ t("admin:network.others.never") }}</p>
      <p v-if="adm.remoteHosts" class="nw-help">{{ t("admin:network.others.remote") }}</p>
    </template>
  </aside>
</template>
