<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/tabs/SandboxTab.vue — Settings › Sandbox tab: state, network access, disk space, snapshots, restart and empty. -->
<script setup lang="ts">
import { computed, ref } from "vue";

import TabHelp from "../TabHelp.vue";
import { formatBytes } from "../../../features/editor/sandbox-import";
import { useSettingsDomain } from "../../../features/settings/domain";
import { accessSummary } from "../../../features/settings/network-access";
import { formatDateTime } from "../../../platform/format";
import { t } from "../../../platform/i18n";
import { profileName } from "../../../utils/network-profile";
import { snapshotName } from "../../../utils/snapshot-name";
import TransitionMenu from "../../common/TransitionMenu.vue";

const settings = useSettingsDomain();
const SITES_SHOWN = 5;
const SNAPSHOTS_SHOWN = 3;
const allSites = ref(false);
const allSnapshots = ref(false);

const access = computed(() => settings.activeNetAccess);
const shownSites = computed(() => {
  const sites = access.value?.sites ?? [];
  return allSites.value ? sites : sites.slice(0, SITES_SHOWN);
});
const hiddenSites = computed(() => (access.value?.sites.length ?? 0) - SITES_SHOWN);
const shownSnapshots = computed(() => {
  const list = settings.sandboxSnapshots ?? [];
  return allSnapshots.value ? list : list.slice(0, SNAPSHOTS_SHOWN);
});
const hiddenSnapshots = computed(() => (settings.sandboxSnapshots?.length ?? 0) - SNAPSHOTS_SHOWN);
const space = computed(() => {
  const q = settings.sandboxSpace;
  if (!q) return null;
  const pct = Math.min(100, Math.round(q.pct));
  return {
    used: formatBytes(q.used_bytes),
    total: q.quota_bytes ? formatBytes(q.quota_bytes) : "",
    free: q.remaining_bytes === null ? "" : formatBytes(q.remaining_bytes),
    pct,
    full: q.quota_bytes > 0 && pct >= 90,
  };
});

const capitalized = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const snapshotDate = (ts: number): string =>
  formatDateTime(ts * 1000, { dateStyle: "short", timeStyle: "short" });

/** Empties the working folder, then rereads the space it freed. */
async function emptyFolder(): Promise<void> {
  await settings.clearSandbox();
  await settings.loadSpaceAndSnapshots();
}
</script>

<template>
  <!-- eslint-disable vue/multiline-html-element-content-newline -->
  <div class="max-w-2xl">
    <div class="mb-4">
      <TabHelp :title="t('settings:rail.sandbox.label')">{{ t("settings:sandbox.help") }}</TabHelp>
    </div>

    <div v-if="settings.transitionState.active" class="set-block">
      <div class="flex items-center gap-3 mb-2.5">
        <div
          v-if="!settings.transitionState.error"
          class="w-4 h-4 border-2 border-blue-500 border-t-transparent rounded-full animate-spin motion-reduce:animate-none shrink-0"
          aria-hidden="true"
        ></div>
        <i v-else class="ph ph-warning-circle text-red-500 text-lg shrink-0" aria-hidden="true"></i>
        <div class="flex-1 min-w-0 text-sm font-medium text-slate-800 truncate">
          {{ settings.transitionState.label }}
        </div>
      </div>
      <div
        class="h-1.5 bg-white rounded-full overflow-hidden"
        role="progressbar"
        :aria-valuenow="Math.round(settings.transitionState.progress)"
        aria-valuemin="0"
        aria-valuemax="100"
      >
        <div
          :class="[
            'h-full w-full rounded-full transition-transform duration-500 motion-reduce:transition-none',
            settings.transitionState.error ? 'bg-red-400' : 'bg-blue-500',
          ]"
          :style="{
            transformOrigin: 'left',
            transform: 'scaleX(' + settings.transitionState.progress / 100 + ')',
          }"
        ></div>
      </div>
      <p
        v-if="settings.transitionState.error"
        role="alert"
        class="mt-2.5 text-xs text-red-700 flex items-start gap-1.5"
      >
        <i class="ph ph-warning-circle mt-0.5 shrink-0" aria-hidden="true"></i>
        <span>{{ settings.transitionState.error }}</span>
      </p>
    </div>

    <div v-else class="space-y-2">
      <div class="set-block set-block--flush divide-y divide-slate-100">
        <div class="set-row items-start">
          <div
            v-if="settings.sandboxStatus.tone === 'busy'"
            class="w-2.5 h-2.5 mt-1.5 border-2 border-blue-500 border-t-transparent rounded-full animate-spin motion-reduce:animate-none shrink-0"
            aria-hidden="true"
          ></div>
          <span
            v-else
            :class="['w-2.5 h-2.5 mt-1.5 rounded-full shrink-0', settings.sandboxDot]"
            aria-hidden="true"
          ></span>

          <div class="flex-1 min-w-0">
            <div class="text-sm font-medium text-slate-800">{{ settings.sandboxStatus.label }}</div>
            <div v-if="settings.sandboxStatus.detail" class="text-xs text-slate-500">
              {{ settings.sandboxStatus.detail }}
            </div>
          </div>

          <button
            v-if="settings.sandboxStatus.action"
            :disabled="settings.sandboxBusy"
            class="shrink-0 -mt-0.5 px-3 py-1.5 bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5"
            @click="
              settings.sandboxStatus.action === 'start'
                ? settings.restartSandboxContainer('start')
                : settings.changeSandboxMode('docker')
            "
          >
            <i class="ph ph-play" aria-hidden="true"></i> {{ t("settings:sandbox.start") }}
          </button>
          <button
            v-if="settings.sandboxStatus.tone === 'danger'"
            :disabled="settings.sandboxBusy"
            class="shrink-0 -mt-0.5 px-3 py-1.5 bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 disabled:opacity-50 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5"
            @click="settings.loadSandboxTab()"
          >
            <i class="ph ph-arrow-clockwise" aria-hidden="true"></i> {{ t("common:actions.retry") }}
          </button>
        </div>

        <div
          v-if="settings.activeNetProfile"
          class="set-row"
          data-net-menu
          @keydown="settings.onNetMenuKeydown"
        >
          <span class="w-2.5 shrink-0" aria-hidden="true"></span>
          <span id="sandbox-net-label" class="text-sm text-slate-800 flex-1 min-w-0">
            {{ t("settings:sandbox.network") }}
            <span
              v-if="settings.sandboxState.network_profile_locked"
              class="ml-1.5 inline-flex items-center gap-1 text-xs text-slate-500 align-middle"
              :title="t('settings:sandbox.network_locked_title')"
            >
              <i class="ph ph-lock-simple" aria-hidden="true"></i> {{ t("settings:sandbox.network_locked") }}
            </span>
          </span>
          <div v-if="(settings.sandboxState.network_profiles ?? []).length > 1" class="relative shrink-0">
            <button
              id="sandbox-net-profile"
              type="button"
              :disabled="settings.sandboxBusy || settings.sandboxState.network_profile_locked"
              aria-haspopup="listbox"
              aria-labelledby="sandbox-net-label"
              :aria-expanded="settings.netMenuOpen ? 'true' : 'false'"
              class="flex items-center gap-2 w-56 px-3 py-2 rounded-lg border border-slate-200 bg-white text-sm text-slate-700 hover:border-slate-300 disabled:opacity-60 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 transition-colors"
              @click="settings.toggleNetMenu()"
            >
              <span class="flex-1 text-left truncate">{{
                settings.activeNetProfile ? profileName(settings.activeNetProfile) : "—"
              }}</span>
              <span class="text-xs text-slate-500 shrink-0">{{
                settings.netProfileMode(settings.activeNetProfile)
              }}</span>
              <i
                class="ph ph-caret-down text-slate-400 shrink-0 transition-transform motion-reduce:transition-none"
                :class="settings.netMenuOpen && 'rotate-180'"
                aria-hidden="true"
              ></i>
            </button>
            <TransitionMenu>
              <div
                v-if="settings.netMenuOpen"
                role="listbox"
                aria-labelledby="sandbox-net-label"
                class="menu-ancre-droite absolute right-0 top-full mt-2 w-80 max-h-64 overflow-y-auto custom-scrollbar bg-white rounded-xl shadow-2xl border border-slate-200 z-[200]"
              >
                <div
                  v-for="prof in settings.sandboxState.network_profiles"
                  :key="prof.id"
                  role="option"
                  tabindex="0"
                  :aria-selected="prof.id === settings.sandboxState.network_profile_id ? 'true' : 'false'"
                  class="px-3 py-2.5 cursor-pointer border-b border-slate-50 last:border-b-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 transition-colors"
                  :class="
                    prof.id === settings.sandboxState.network_profile_id ? 'bg-blue-50' : 'hover:bg-slate-50'
                  "
                  @click="settings.pickNetProfile(prof.id)"
                  @keydown.enter.prevent="settings.pickNetProfile(prof.id)"
                  @keydown.space.prevent="settings.pickNetProfile(prof.id)"
                >
                  <div class="flex items-center gap-2">
                    <span
                      class="w-1.5 h-1.5 rounded-full shrink-0"
                      :class="
                        prof.id === settings.sandboxState.network_profile_id
                          ? 'bg-blue-500'
                          : 'bg-transparent'
                      "
                      aria-hidden="true"
                    ></span>
                    <span
                      class="text-sm truncate"
                      :class="
                        prof.id === settings.sandboxState.network_profile_id
                          ? 'text-blue-700 font-medium'
                          : 'text-slate-700'
                      "
                      >{{ profileName(prof) }}</span
                    >
                    <span class="ml-auto text-xs text-slate-500 shrink-0">{{
                      settings.netProfileMode(prof)
                    }}</span>
                  </div>
                  <div class="text-xs text-slate-500 mt-0.5 pl-3.5">
                    {{ accessSummary(prof) }}
                  </div>
                </div>
              </div>
            </TransitionMenu>
          </div>
          <span v-else class="text-sm text-slate-700 shrink-0">{{
            profileName(settings.activeNetProfile)
          }}</span>
        </div>

        <div v-if="access" class="set-row--sub !border-t-0 pt-0 text-sm text-slate-700">
          <ul :class="access.sites.length + access.addresses.length > 3 && 'sm:columns-2 sm:gap-x-6'">
            <li v-if="access.kind === 'all'" class="flex items-center gap-2 mb-1 break-inside-avoid">
              <i class="ph ph-check text-emerald-600 shrink-0" aria-hidden="true"></i
              >{{ t("settings:sandbox.all_internet") }}
            </li>
            <li
              v-for="a in access.addresses"
              :key="a"
              class="flex items-center gap-2 mb-1 break-inside-avoid"
              :title="access.ips.join(', ')"
            >
              <i class="ph ph-check text-emerald-600 shrink-0" aria-hidden="true"></i>{{ a }}
            </li>
            <li
              v-for="site in shownSites"
              :key="site"
              class="flex items-center gap-2 mb-1 break-inside-avoid"
            >
              <i class="ph ph-check text-emerald-600 shrink-0" aria-hidden="true"></i>
              <span class="truncate">{{ site }}</span>
            </li>
            <li v-if="hiddenSites > 0" class="pl-6 mb-1 break-inside-avoid">
              <button
                type="button"
                class="text-xs font-medium text-blue-600 hover:text-blue-700"
                :aria-expanded="allSites ? 'true' : 'false'"
                @click="allSites = !allSites"
              >
                {{
                  allSites
                    ? t("settings:sandbox.collapse")
                    : t("settings:sandbox.more_sites", { count: hiddenSites })
                }}
              </button>
            </li>
          </ul>
          <ul>
            <li v-for="b in access.blocked" :key="b" class="flex items-center gap-2 mb-1 text-slate-500">
              <i class="ph ph-prohibit shrink-0" aria-hidden="true"></i>{{ capitalized(b) }}
            </li>
          </ul>
          <p class="flex items-center gap-2">
            <i class="ph ph-git-branch text-slate-500 shrink-0" aria-hidden="true"></i>
            <span class="min-w-0">{{ t("settings:sandbox.git", { value: access.git }) }}</span>
            <span v-if="access.ports.length" class="ml-auto text-xs text-slate-500 shrink-0">{{
              t("settings:sandbox.ports_only", { ports: access.ports.join(", ") })
            }}</span>
          </p>
        </div>

        <div v-if="space" class="set-row items-start">
          <span class="w-2.5 shrink-0" aria-hidden="true"></span>
          <div class="flex-1 min-w-0">
            <div class="flex items-baseline justify-between gap-3 text-sm">
              <span class="text-slate-800">{{ t("settings:sandbox.space") }}</span>
              <span class="text-slate-700 tabular-nums"
                >{{ space.used
                }}<span v-if="space.total" class="text-slate-500">
                  {{ t("settings:sandbox.of_total", { total: space.total }) }}</span
                ><span v-if="space.free" :class="space.full && 'text-amber-700'">
                  ·
                  {{
                    t(space.full ? "settings:sandbox.almost_full_free" : "settings:sandbox.free", {
                      free: space.free,
                    })
                  }}</span
                ></span
              >
            </div>
            <div
              v-if="space.total"
              class="mt-2 h-4 rounded bg-white border border-slate-200 overflow-hidden"
              role="meter"
              :aria-label="t('settings:sandbox.space_used_label', { used: space.used, total: space.total })"
              :aria-valuenow="space.pct"
              aria-valuemin="0"
              aria-valuemax="100"
            >
              <div
                class="h-full"
                :class="space.full ? 'bg-amber-500' : 'bg-blue-500'"
                :style="{ width: space.pct + '%' }"
              ></div>
            </div>
          </div>
        </div>

        <div v-if="settings.sandboxSnapshots" class="set-row items-start">
          <span class="w-2.5 shrink-0" aria-hidden="true"></span>
          <div class="flex-1 min-w-0">
            <div class="flex items-baseline justify-between gap-3 text-sm">
              <span class="text-slate-800">{{ t("settings:sandbox.snapshots") }}</span>
              <span class="text-xs text-slate-500 tabular-nums"
                >{{ settings.sandboxSnapshots.length
                }}<template v-if="settings.sandboxSnapshotsMax">
                  {{ t("settings:sandbox.of_total", { total: settings.sandboxSnapshotsMax }) }}</template
                ></span
              >
            </div>
            <p v-if="!settings.sandboxSnapshots.length" class="mt-1 text-xs text-slate-500">
              {{ t("settings:sandbox.no_snapshot") }}
            </p>
            <ul v-else class="mt-1 divide-y divide-slate-100">
              <li v-for="snap in shownSnapshots" :key="snap.id" class="flex items-center gap-2.5 py-0.5">
                <i class="ph ph-camera text-slate-400 shrink-0" aria-hidden="true"></i>
                <span class="flex-1 min-w-0 text-sm text-slate-700 truncate">{{ snapshotName(snap) }}</span>
                <span class="shrink-0 text-xs text-slate-500 tabular-nums"
                  >{{ snapshotDate(snap.ts) }} · {{ formatBytes(snap.archive_bytes) }}</span
                >
                <button
                  type="button"
                  class="shrink-0 w-6 h-6 rounded-lg text-slate-400 hover:text-red-600 hover:bg-white flex items-center justify-center transition-colors"
                  :title="t('common:actions.delete')"
                  :aria-label="t('settings:sandbox.delete_snapshot', { name: snapshotName(snap) })"
                  @click="settings.deleteSandboxSnapshot(snap)"
                >
                  <i class="ph ph-trash" aria-hidden="true"></i>
                </button>
              </li>
            </ul>
            <button
              v-if="hiddenSnapshots > 0"
              type="button"
              class="mt-1 text-xs font-medium text-blue-600 hover:text-blue-700"
              :aria-expanded="allSnapshots ? 'true' : 'false'"
              @click="allSnapshots = !allSnapshots"
            >
              {{
                allSnapshots
                  ? t("settings:sandbox.collapse")
                  : t("settings:sandbox.see_others", { count: hiddenSnapshots })
              }}
            </button>
          </div>
        </div>
      </div>
    </div>

    <div class="set-block set-block--flush divide-y divide-slate-100 mt-4">
      <div class="set-row">
        <i class="ph ph-arrows-clockwise text-slate-400 text-lg w-5 shrink-0" aria-hidden="true"></i>
        <div class="flex-1 min-w-0">
          <div class="text-sm text-slate-800">{{ t("settings:sandbox.restart.title") }}</div>
          <div class="text-xs text-slate-500">{{ t("settings:sandbox.restart.help") }}</div>
        </div>
        <button
          :disabled="settings.sandboxBusy || settings.sandboxStatus.tone !== 'ok'"
          class="shrink-0 px-3 py-1.5 bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 disabled:opacity-50 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5"
          @click="settings.restartSandboxContainer('restart')"
        >
          <i class="ph ph-arrows-clockwise" aria-hidden="true"></i> {{ t("settings:sandbox.restart.button") }}
        </button>
      </div>
      <div class="set-row">
        <i class="ph ph-broom text-slate-400 text-lg w-5 shrink-0" aria-hidden="true"></i>
        <div class="flex-1 min-w-0">
          <div class="text-sm text-slate-800">{{ t("settings:sandbox.empty.title") }}</div>
          <div class="text-xs text-slate-500">{{ t("settings:sandbox.empty.help") }}</div>
        </div>
        <button
          class="shrink-0 px-3 py-1.5 bg-white text-red-600 border border-red-200 hover:bg-red-50 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5"
          @click="emptyFolder"
        >
          <i class="ph ph-trash" aria-hidden="true"></i> {{ t("settings:sandbox.empty.button") }}
        </button>
      </div>
    </div>
  </div>
</template>
