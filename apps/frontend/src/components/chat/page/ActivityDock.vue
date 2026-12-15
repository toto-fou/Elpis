<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/ActivityDock.vue — activity dock at the top of the composer card, at the same level as the questionnaire: tab handle always in place (status dots, short label; it opens and collapses), fixed-height list of the turn's agents and commands (eye: agent window or command log; Stop), limit and wake-up under "…". -->
<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef } from "vue";

import { isJobActive } from "../../../features/chat/jobs/format";
import { useClock } from "../../../features/chat/jobs/clock";
import { dockEntries, isActive, dockMeta, dockSummary } from "../../../features/chat/page/dock";
import type { DockEntry, DockState } from "../../../features/chat/page/dock";
import { PAGE_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { t } from "../../../platform/i18n";
import type { TextKey } from "../../../platform/i18n";

const p = useDomain(PAGE_DOMAIN_KEY);
const id = useId();
const kindFilter = ref<"tout" | DockEntry["kind"]>("tout");
const options = ref(false);
const tab = useTemplateRef<HTMLButtonElement>("tab");

const entries = computed(() => dockEntries(p.messages, p.jobsChat, !!p.settings.enable_editor));
const visible = computed(() =>
  kindFilter.value === "tout" ? entries.value : entries.value.filter((e) => e.kind === kindFilter.value),
);
const active = computed(() => entries.value.filter(isActive));
const summary = computed(() => dockSummary(entries.value));
const now = useClock(() => p.jobsOpen && active.value.length > 0);
const agentCount = computed(() => entries.value.filter((e) => e.kind === "agent").length);
const FILTERS = [
  { id: "tout", label: "chat:page.dock.filter_all" },
  { id: "agent", label: "chat:page.dock.filter_agents" },
  { id: "commande", label: "chat:page.dock.filter_commands" },
] as const satisfies readonly { id: string; label: TextKey }[];
const account = (f: (typeof FILTERS)[number]["id"]): number =>
  f === "tout"
    ? entries.value.length
    : f === "agent"
      ? agentCount.value
      : entries.value.length - agentCount.value;
// The limit shown is that of commands: background sub-agents have their own cap.
const activeCommands = computed(() => p.jobsChat.filter((j) => isJobActive(j) && j.kind !== "agent").length);

const ICONS: Readonly<Record<DockState, string>> = {
  cours: "ph-spinner-gap animate-spin motion-reduce:animate-none text-blue-500",
  attente: "ph-hourglass-medium text-slate-400",
  fini: "ph-check text-emerald-600",
  partiel: "ph-warning-circle text-amber-600",
  erreur: "ph-x-circle text-red-500",
  arrete: "ph-stop-circle text-slate-400",
};
const POINTS: Readonly<Record<DockState, string>> = {
  cours: "bg-blue-500 animate-pulse",
  attente: "border border-slate-300",
  fini: "bg-emerald-500",
  partiel: "bg-amber-500",
  erreur: "bg-red-500",
  arrete: "bg-slate-300",
};
const STATES: Readonly<Record<DockState, TextKey>> = {
  cours: "chat:page.dock.state.running",
  attente: "chat:page.dock.state.waiting",
  fini: "chat:page.dock.state.done",
  partiel: "chat:page.dock.state.partial",
  erreur: "chat:page.dock.state.failed",
  arrete: "chat:page.dock.state.stopped",
};

// Open or collapsed by gesture: the tab stays in place, focus returns to it (Escape from the list).
async function toggle(open: boolean): Promise<void> {
  p.jobsToggle(open);
  options.value = false;
  await nextTick();
  tab.value?.focus();
}
function filter(f: (typeof FILTERS)[number]["id"]): void {
  kindFilter.value = f;
  options.value = false;
}
function onEscape(e: KeyboardEvent): void {
  if (!(e as KeyboardEvent & { _elpisEscapeTaken?: boolean })._elpisEscapeTaken) void toggle(false);
}
function see(e: DockEntry): void {
  if (e.kind === "agent") p.openTaskModal({ idx: e.idx, msg: p.messages[e.idx] }, e.ri);
  else p.jobsOpenLog(e.job);
}
function stop(e: DockEntry): void {
  if (e.kind === "agent") void p.cancelTaskRun(e.run);
  else void p.jobsStop(e.job.id);
}
// Background agents are background tasks: the conversation stops them with the commands.
function stopAll(): void {
  const agents = active.value.flatMap((e) => (e.kind === "agent" && !e.run.background ? [e.run] : []));
  void p.jobsStopAll(agents.length, () => agents.forEach((r) => void p.cancelTaskRun(r)));
}
</script>

<template>
  <template v-if="entries.length">
    <button
      ref="tab"
      type="button"
      class="elpis-dock-onglet inline-flex items-center gap-1.5 pl-2 pr-2.5 text-xs text-slate-500 hover:text-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      :aria-expanded="p.jobsOpen ? 'true' : 'false'"
      :aria-controls="id"
      :title="
        p.jobsOpen ? t('chat:page.dock.collapse') : t('chat:page.dock.expand', { summary: summary.phrase })
      "
      data-dock-onglet
      @click="toggle(!p.jobsOpen)"
    >
      <i class="ph ph-caret-up text-[11px]" aria-hidden="true"></i>
      <span class="inline-flex items-center gap-1" aria-hidden="true"
        ><i
          v-for="e in entries.slice(0, 8)"
          :key="e.key"
          class="block w-1.5 h-1.5 rounded-full"
          :class="POINTS[e.state]"
        ></i
        ><span v-if="entries.length > 8" class="ml-0.5 font-mono text-[11px]"
          >+{{ entries.length - 8 }}</span
        ></span
      >
      <span>{{ summary.short }}</span>
    </button>
    <Transition name="elpis-dock">
      <section
        v-if="p.jobsOpen"
        :id="id"
        class="elpis-dock flex flex-col"
        role="region"
        :aria-label="t('chat:page.dock.label')"
        data-dock
        @keydown.esc="onEscape"
      >
        <div class="flex items-center gap-2 h-11 shrink-0 pl-2 pr-2.5 border-b border-slate-100">
          <div
            role="tablist"
            :aria-label="t('chat:page.dock.filter_label')"
            class="flex min-w-0 gap-0.5 p-0.5 rounded-lg bg-slate-50"
          >
            <button
              v-for="f in FILTERS"
              :key="f.id"
              type="button"
              role="tab"
              :aria-selected="kindFilter === f.id ? 'true' : 'false'"
              class="h-[26px] px-2.5 rounded-md text-[12.5px] whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              :class="
                kindFilter === f.id
                  ? 'bg-white text-slate-900 font-semibold shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              "
              :data-dock-filtre="f.id"
              @click="filter(f.id)"
            >
              {{ t(f.label) + " "
              }}<span class="elpis-dock__long font-mono text-[11.5px] font-normal text-slate-500">{{
                account(f.id)
              }}</span>
            </button>
          </div>
          <span class="flex-1"></span>
          <button
            v-if="active.length"
            type="button"
            class="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs text-red-600 hover:bg-red-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            :aria-label="t('chat:page.dock.stop_all')"
            data-dock-tout-arreter
            @click="stopAll"
          >
            <i class="ph ph-stop" aria-hidden="true"></i
            ><span class="elpis-dock__long">{{ t("chat:page.dock.stop_all") }}</span>
          </button>
          <button
            type="button"
            class="shrink-0 w-6 h-6 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            :class="options ? 'bg-slate-100 text-slate-800' : ''"
            :aria-pressed="options ? 'true' : 'false'"
            :aria-label="t('chat:page.dock.limit_wake')"
            :title="t('chat:page.dock.limit_wake')"
            data-dock-options
            @click="options = !options"
          >
            <i class="ph ph-dots-three text-base" aria-hidden="true"></i>
          </button>
        </div>
        <div
          class="elpis-dock__corps custom-scrollbar p-1"
          tabindex="0"
          :aria-label="options ? t('chat:page.dock.limit_wake') : t('chat:page.dock.list_label')"
        >
          <div v-if="options" class="px-2 py-1.5 space-y-2 text-xs text-slate-600" data-dock-reglages>
            <p>
              {{ t("chat:page.dock.running_commands") }}
              <span class="font-mono tabular-nums">{{ activeCommands }} / {{ p.jobsLimits.chat }}</span>
            </p>
            <p v-if="p.jobsWakeInProgress.length || p.jobsWakeQueue.length">
              {{
                t("chat:page.dock.wakes", {
                  running: p.jobsWakeInProgress.length,
                  waiting: p.jobsWakeQueue.length,
                })
              }}
            </p>
            <label
              v-if="p.currentChatId"
              class="flex items-center gap-2 text-slate-700 cursor-pointer select-none"
            >
              <input
                type="checkbox"
                :checked="p.jobsWakeDisabled"
                data-dock-reveil
                @change="p.jobsToggleWake()"
              />
              {{ t("chat:page.dock.no_wake") }}
            </label>
          </div>
          <template v-else>
            <p v-if="!visible.length" class="py-12 text-center text-[13px] text-slate-500">
              {{ t("chat:page.dock.empty") }}
            </p>
            <div
              v-for="e in visible"
              :key="e.key"
              class="elpis-dock__ligne px-2 py-1"
              :data-dock-ligne="e.state"
              :data-dock-genre="e.kind"
            >
              <div class="flex items-center gap-2 h-[26px] min-w-0">
                <i
                  class="ph shrink-0 w-4 text-center text-[15px]"
                  :class="ICONS[e.state]"
                  role="img"
                  :aria-label="t(STATES[e.state])"
                ></i>
                <span class="flex flex-1 items-baseline gap-2 min-w-0 overflow-hidden whitespace-nowrap">
                  <i
                    class="ph self-center shrink-0 text-[14px] text-slate-500"
                    :class="e.kind === 'agent' ? 'ph-robot' : 'ph-terminal-window'"
                    aria-hidden="true"
                  ></i>
                  <b class="shrink-0 font-semibold text-[13px] text-slate-800">{{ e.name }}</b>
                  <span
                    class="min-w-0 truncate text-slate-600"
                    :class="e.kind === 'commande' ? 'font-mono text-[12px]' : 'text-[13px]'"
                    >{{ e.label }}</span
                  >
                </span>
                <span class="shrink-0 font-mono text-[12px] tabular-nums text-slate-600">{{
                  dockMeta(e, now)
                }}</span>
                <button
                  v-if="e.hasDetail"
                  type="button"
                  class="shrink-0 w-6 h-6 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                  :aria-label="
                    e.kind === 'agent'
                      ? t('chat:page.dock.view_agent_named', { name: e.name })
                      : t('chat:page.dock.view_command_named', { name: e.name })
                  "
                  :title="
                    e.kind === 'agent' ? t('chat:page.dock.view_agent') : t('chat:page.dock.view_command')
                  "
                  data-dock-oeil
                  @click="see(e)"
                >
                  <i class="ph ph-eye text-sm" aria-hidden="true"></i>
                </button>
                <button
                  v-if="isActive(e) && !(e.kind === 'agent' && e.run.cancelRequested)"
                  type="button"
                  class="shrink-0 w-6 h-6 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-red-50 hover:text-red-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                  :aria-label="t('chat:page.dock.stop_named', { name: e.name })"
                  :title="t('chat:page.dock.stop')"
                  data-dock-arreter
                  @click="stop(e)"
                >
                  <i class="ph ph-stop text-sm" aria-hidden="true"></i>
                </button>
              </div>
              <p
                class="pl-6 truncate text-[12px] leading-4"
                :class="[
                  e.kind === 'commande' ? 'font-mono' : '',
                  e.state === 'erreur'
                    ? 'text-red-600'
                    : e.state === 'partiel'
                      ? 'text-amber-700'
                      : 'text-slate-500',
                ]"
              >
                {{ e.line }}
              </p>
            </div>
          </template>
        </div>
      </section>
    </Transition>
    <span class="sr-only" role="status">{{ active.length ? "" : summary.short }}</span>
  </template>
</template>
