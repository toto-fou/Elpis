<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/NetworkDrawing.vue — drawing of a network profile: the profiles, Elpis, the destinations; a wire is an access allowed, a switch allows or refuses it, and every element opens its settings. -->
<script setup lang="ts">
import { computed, ref, useTemplateRef } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { groupRows, isFallback, portsText, usualRows } from "../../features/admin/network-view";
import type { Destination, EditedNetworkProfile, Part, TestVerdict } from "../../features/admin/network-view";
import { trackNarrow } from "../../features/common/width";
import { t } from "../../platform/i18n";
import ConsoleSwitch from "./ConsoleSwitch.vue";

/** `adding`: an address waits for its group, which a click on it gives. */
const props = defineProps<{
  profile: EditedNetworkProfile;
  opened: Part;
  verdict: TestVerdict | null;
  adding: boolean;
}>();
const emit = defineEmits<{
  choose: [id: string];
  open: [part: Part];
  link: [part: Part, on: boolean];
  add: [group: string];
  newProfile: [];
  newGroup: [];
}>();
const adm = useAdminDomain();

/** One grid for both sides, in pixels: headings, a row, what the name of Elpis takes under it. */
const HEAD = 60;
const ROW = 48;
const NAME = 60;
/** Elpis stands on a row, the fourth at most: a long list does not carry it away. */
const GATE_ROW = 3;
/** Columns, in pixels: end of the profiles, start and width of Elpis, start of the destinations. */
const WIDE = { from: 184, gate: 240, size: 64, to: 384 };
const TIGHT = { from: 148, gate: 180, size: 48, to: 268 };

const root = useTemplateRef<HTMLElement>("root");
const card = computed(() => root.value?.closest<HTMLElement>(".nw") ?? null);
const tight = trackNarrow(card, 1066);

const groups = computed(() => groupRows(props.profile, adm.execConfig.network_groups, adm.machineRanges));
const usual = computed(() => usualRows(props.profile));

/** `at`: where a wire turns, from 0 to 1; away from Elpis, whose name is under it. */
const bend = (x1: number, y1: number, x2: number, y2: number, at: number): string => {
  const x = x1 + (x2 - x1) * at;
  return `C${x} ${y1} ${x} ${y2} ${x2} ${y2}`;
};
const axis = (row: number): number => HEAD + (row + 0.5) * ROW;
/** Where everything stands: a profile faces a destination, row for row. */
const plan = computed(() => {
  const at = tight.value ? TIGHT : WIDE;
  const profiles = adm.execConfig.network_profiles;
  const rows = [...groups.value, ...usual.value];
  const middle = axis(Math.min(Math.ceil(rows.length / 2) - 1, GATE_ROW));
  const right = at.gate + at.size;
  return {
    at,
    middle,
    height: Math.max(HEAD + Math.max(rows.length, profiles.length) * ROW, middle + at.size / 2 + NAME),
    from: profiles.map((p, i) => {
      return { id: p.id, d: `M${at.from} ${axis(i)}${bend(at.from, axis(i), at.gate, middle, 0.25)}` };
    }),
    to: rows.map((row, i) => ({ row, d: bend(right, middle, at.to + 2, axis(i), 0.75) })),
    right,
  };
});
/** Way of the address tested: up to its destination, or to Elpis that refuses it. */
const way = computed(() => {
  const { from, to, right, middle } = plan.value;
  const first = from.find((wire) => wire.id === props.profile.id)?.d ?? "";
  const last = props.verdict?.allowed ? to.find((wire) => wire.row.key === props.verdict?.at)?.d : undefined;
  return `path("${first}${last ? `L${right} ${middle}${last}` : ""}")`;
});

const hovered = ref<Part | null>(null);
const tested = (part: Part): string =>
  props.verdict?.at !== part ? "" : props.verdict.allowed ? "is-allowed" : "is-refused";
const press = (row: Destination): void =>
  props.adding && row.key.startsWith("g:") ? emit("add", row.key.slice(2)) : emit("open", row.key);
</script>

<template>
  <div
    ref="root"
    class="nw-drawing"
    :style="{
      height: `${plan.height}px`,
      '--nw-from': `${plan.at.from}px`,
      '--nw-gate': `${plan.at.gate}px`,
      '--nw-size': `${plan.at.size}px`,
      '--nw-to': `${plan.at.to}px`,
      '--nw-row': `${ROW}px`,
    }"
  >
    <svg :width="plan.at.to" :height="plan.height" aria-hidden="true">
      <path
        v-for="wire in plan.from"
        :key="wire.id"
        class="nw-wire"
        :class="{ 'is-on': wire.id === profile.id }"
        pathLength="100"
        :d="wire.d"
      />
      <path
        v-for="{ row, d } in plan.to"
        :key="row.key"
        class="nw-wire"
        :class="[
          {
            'is-on': row.on,
            'is-sensitive': row.sensitive,
            'is-thick': row.key === opened || row.key === hovered,
          },
          verdict?.allowed && tested(row.key),
        ]"
        pathLength="100"
        :d="`M${plan.right} ${plan.middle}${d}`"
      />
    </svg>
    <span
      v-if="verdict"
      :key="way + verdict.reason"
      class="nw-dot"
      :class="{ 'is-refused': !verdict.allowed }"
      :style="{ offsetPath: way }"
    ></span>

    <div class="nw-profiles" data-field="exec:network_profiles">
      <header>
        <h2>{{ t("admin:network.profiles.title") }}</h2>
        <button
          type="button"
          class="nw-new"
          :title="t('admin:network.profiles.new')"
          :aria-label="t('admin:network.profiles.new')"
          @click="emit('newProfile')"
        >
          <i class="ph ph-plus" aria-hidden="true"></i>{{ t("admin:network.new") }}
        </button>
      </header>
      <button
        v-for="p in adm.execConfig.network_profiles"
        :key="p.id"
        type="button"
        class="nw-profile"
        :class="{ 'is-chosen': p.id === profile.id }"
        :aria-pressed="p.id === profile.id"
        :aria-expanded="p.id === profile.id && opened === 'profile'"
        :title="p.name"
        @click="emit('choose', p.id)"
      >
        <b>{{ p.name }}</b>
        <span v-if="adm.networkAccounts">{{
          t("admin:network.accounts.count", { count: adm.profileAccounts(p).length })
        }}</span>
      </button>
    </div>

    <button
      type="button"
      class="nw-gate"
      :class="[{ 'is-open': opened === 'elpis' }, tested('elpis')]"
      :style="{ top: `${plan.middle - plan.at.size / 2}px` }"
      :aria-expanded="opened === 'elpis'"
      @click="emit('open', 'elpis')"
    >
      <span><i class="ph ph-shield-check" aria-hidden="true"></i></span>
      <b>Elpis</b>
      <small>{{ portsText(profile, tight ? 2 : 3) }}</small>
    </button>

    <div class="nw-destinations" data-field="exec:network_groups">
      <header>
        <h2>{{ t("admin:network.destinations") }}</h2>
        <button
          type="button"
          class="nw-new"
          :title="t('admin:network.groups.new')"
          :aria-label="t('admin:network.groups.new')"
          @click="emit('newGroup')"
        >
          <i class="ph ph-plus" aria-hidden="true"></i>{{ t("admin:network.new") }}
        </button>
      </header>
      <ul>
        <template v-for="(rows, part) in { groups, usual }" :key="part">
          <li
            v-for="row in rows"
            :key="row.key"
            class="nw-row"
            :class="[
              {
                'is-on': row.on || row.included,
                'is-sensitive': row.sensitive,
                'is-open': row.key === opened,
              },
              tested(row.key),
            ]"
            :data-part="row.key"
            @mouseenter="hovered = row.key"
            @mouseleave="hovered = null"
          >
            <i v-if="row.included" class="ph ph-check nw-included" aria-hidden="true"></i>
            <ConsoleSwitch
              v-else
              :model-value="row.on"
              text=""
              role="switch"
              :aria-label="t('admin:network.link', { name: row.name, profile: profile.name })"
              :disabled="isFallback(profile) && row.key !== 'git'"
              @update:model-value="emit('link', row.key, $event === true)"
            />
            <button
              type="button"
              :title="row.name"
              :aria-expanded="adding && part === 'groups' ? undefined : row.key === opened"
              @click="press(row)"
            >
              <b>{{ row.name }}</b>
              <span v-if="adding && part === 'groups'" class="nw-take"
                ><i class="ph ph-plus" aria-hidden="true"></i>{{ t("admin:network.values.add") }}</span
              >
              <template v-else>
                <span>{{ row.detail }}</span>
                <i class="ph ph-caret-right" aria-hidden="true"></i>
              </template>
            </button>
          </li>
        </template>
      </ul>
    </div>
  </div>
</template>
