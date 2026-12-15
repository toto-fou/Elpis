<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/ModelMenu.vue — model menu: search, models grouped by server with capabilities and state, "⋯" actions per row, reasoning effort, generation parameters, engine cache. -->
<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef, watch } from "vue";

import { loadSummary } from "../../../features/chat/models/engine-load";
import { HEADER_DOMAIN_KEY, MODELS_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { containsFocus, focusFirst, navigateMenu } from "../../../features/chat/page/menu-keyboard";
import {
  buildGroups,
  filterGroups,
  STATE_LABELS,
  readableName,
  SEARCH_THRESHOLD,
} from "../../../features/chat/page/model-menu";
import type { ModelAction, ModelRow } from "../../../features/chat/page/model-menu";
import { changedKeys } from "../../../features/settings/sampling";
import { formatNumber } from "../../../platform/format";
import { t } from "../../../platform/i18n";
import { fmtTokenCount } from "../../../utils/pure-utils";
import TransitionMenu from "../../common/TransitionMenu.vue";

// `narrow`: composer row under 420 px, shorter name.
const props = defineProps<{ narrow?: boolean }>();
const mod = useDomain(MODELS_DOMAIN_KEY);
const ent = useDomain(HEADER_DOMAIN_KEY);
const listId = useId();
const btn = useTemplateRef<HTMLButtonElement>("button");
const pop = useTemplateRef<HTMLDivElement>("pop");
const field = useTemplateRef<HTMLInputElement>("field");
const menuActions = useTemplateRef<HTMLDivElement>("menuActions");
const menuEffort = useTemplateRef<HTMLDivElement>("menuEffort");
const effortButton = useTemplateRef<HTMLButtonElement>("effortButton");

const filter = ref("");
const active = ref("");
const actions = ref<{ row: ModelRow; top: number } | null>(null);
let actionsAnchor: HTMLElement | null = null;
const effortOpen = ref(false);

const groups = computed(() => buildGroups(mod));
const search = computed(() => groups.value.reduce((n, g) => n + g.rows.length, 0) > SEARCH_THRESHOLD);
const visible = computed(() => (search.value ? filterGroups(groups.value, filter.value) : groups.value));
const rows = computed(() => visible.value.flatMap((g) => g.rows));
const activeKey = computed(() => {
  const l = rows.value;
  return l.some((x) => x.key === active.value)
    ? active.value
    : (l.find((x) => x.chosen)?.key ?? l[0]?.key ?? "");
});

const label = computed(() => (mod.selectedModel ? readableName(mod.selectedModel) : mod.selectedModelLabel));
const title = computed(() =>
  mod.selectedConnector && mod.selectedEngineMeta?.label
    ? `${mod.selectedModelLabel} · ${mod.selectedEngineMeta.label}`
    : mod.selectedModelLabel,
);
// API values (low, medium, high, xhigh, max…), the names everyone knows.
const effortCurrent = computed(() => mod.samplingOverride.reasoning_effort || t("chat:page.model_menu.auto"));
const modifies = computed(() => changedKeys(mod.samplingOverride).length);

// Menu footer: engine with a shared KV pool (vLLM, SGLang) → context of the open conversation; otherwise the targeted engine cache.
const kvEngine = computed(() => {
  const kv = mod.selectedConnector
    ? mod.pickerConnState[mod.selectedConnector]?.kv
    : mod.builtinAllowed
      ? mod.llmHealth?.kv_cache
      : null;
  return kv && kv.total > 0 ? kv : null;
});
const kvIsWindow = computed(() => {
  if (!mod.selectedConnector) return mod.llmHealth?.kvIsWindow !== false;
  const st = mod.pickerConnState[mod.selectedConnector];
  return (st?.providerType || st?.engine?.type) === "llamacpp";
});
const conversation = computed(() => {
  const u = mod.ctxUsage;
  return kvEngine.value && !kvIsWindow.value && u && u.total > 0 ? u : null;
});
const gauge = computed(() => conversation.value ?? kvEngine.value);
const fmtNum = (n: number): string => formatNumber(n);
const cachedTitle = computed(() => {
  const load = loadSummary(
    mod.selectedConnector ? mod.pickerConnState[mod.selectedConnector]?.load : mod.llmHealth?.load,
  );
  const c = mod.cacheConversation;
  const reread = c ? t("chat:page.model_menu.cache_read", { pct: c.pct }) : "";
  const kv = kvEngine.value;
  const u = conversation.value;
  if (!u || !kv) {
    const engineText = load
      ? t("chat:page.model_menu.engine_memory_load", { load })
      : t("chat:page.model_menu.engine_memory");
    return reread && !kvIsWindow.value
      ? t("chat:page.model_menu.engine_with_chat", { engine: engineText, cache: reread })
      : engineText;
  }
  const ctxInfo = { used: fmtNum(u.used), total: fmtNum(u.total) };
  const engineKv = { used: fmtNum(kv.used), total: fmtNum(kv.total) };
  const rows = [
    reread
      ? t("chat:page.model_menu.chat_context_cache", { ...ctxInfo, cache: reread })
      : t("chat:page.model_menu.chat_context", ctxInfo),
  ];
  rows.push(
    load
      ? t("chat:page.model_menu.engine_all_load", { ...engineKv, load })
      : t("chat:page.model_menu.engine_all", engineKv),
  );
  return rows.join("\n");
});

function toggle(): void {
  mod.toggleModelMenu();
  if (!mod.showModelManager) return;
  filter.value = "";
  active.value = "";
  void nextTick(() => field.value?.focus());
}

// Closed (choice, Escape, outside click) while focus was in it: it returns to the button.
watch(
  () => mod.showModelManager,
  (open) => {
    if (open) return;
    const hadFocus = containsFocus(pop.value);
    actions.value = null;
    effortOpen.value = false;
    filter.value = "";
    if (hadFocus) void nextTick(() => btn.value?.focus());
  },
);

function pick(l: ModelRow): void {
  if (l.connector) mod.pickConnectorModel(l.connector, l.id);
  else mod.pickLocalModel(l.id);
}

const options = (): HTMLElement[] =>
  pop.value ? [...pop.value.querySelectorAll<HTMLElement>('[role="option"]')] : [];

function onKeyField(e: KeyboardEvent): void {
  if (e.key === "ArrowDown") {
    e.preventDefault();
    options()[0]?.focus();
  } else if (e.key === "Enter") {
    e.preventDefault();
    const first = rows.value[0];
    if (first) pick(first);
  }
}

function onKeyOption(e: KeyboardEvent, l: ModelRow): void {
  const opts = options();
  const i = opts.indexOf(e.currentTarget as HTMLElement);
  const go = (j: number): void => {
    e.preventDefault();
    opts[j]?.focus();
  };
  if (e.key === "ArrowDown") go((i + 1) % opts.length);
  else if (e.key === "ArrowUp" && i === 0 && field.value) {
    e.preventDefault();
    field.value.focus();
  } else if (e.key === "ArrowUp") go((i - 1 + opts.length) % opts.length);
  else if (e.key === "Home") go(0);
  else if (e.key === "End") go(opts.length - 1);
  else if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    pick(l);
  } else if (e.key === "ArrowRight" || e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
    e.preventDefault();
    const anchor = (e.currentTarget as HTMLElement).parentElement?.querySelector<HTMLElement>(
      "[data-actions]",
    );
    if (anchor && l.actions.length) openActions(l, anchor, true);
  }
}

function openActions(l: ModelRow, anchor: HTMLElement, keyboard: boolean): void {
  if (actions.value?.row.key === l.key && !keyboard) {
    actions.value = null;
    return;
  }
  effortOpen.value = false;
  actionsAnchor = anchor;
  const frame = pop.value?.getBoundingClientRect();
  // Menu still entering (scale): the measure is brought back to its final size.
  const scale = (frame && pop.value?.offsetHeight ? frame.height / pop.value.offsetHeight : 1) || 1;
  actions.value = {
    row: l,
    top: frame ? (anchor.getBoundingClientRect().bottom - frame.top) / scale + 2 : 0,
  };
  void nextTick(() => focusFirst(menuActions.value));
}

function closeActions(restoreFocus: boolean): void {
  actions.value = null;
  const anchor = actionsAnchor;
  if (restoreFocus && anchor) void nextTick(() => anchor.focus());
}

function onKeyActions(e: KeyboardEvent): void {
  if (menuActions.value && navigateMenu(e, menuActions.value)) return;
  if (e.key === "Escape" || e.key === "ArrowLeft") {
    e.preventDefault();
    e.stopPropagation();
    closeActions(true);
  } else if (e.key === "Tab") closeActions(false);
}

// Focus returns to the row before the action: a window opened afterward will return it there.
function act(l: ModelRow, a: ModelAction): void {
  if (a.id !== "fiche" && mod.isLoadingModel) return;
  closeActions(true);
  void nextTick(() => {
    const engineName = l.connector ? "conn:" + l.connector.id : undefined;
    if (a.id === "fiche") void mod.fetchModelProps(l.id, engineName);
    else if (l.connector) void mod.toggleConnModel(l.connector, l.id);
    else void mod.toggleLlmModel(l.id);
  });
}

function toggleEffort(keyboard: boolean): void {
  effortOpen.value = !effortOpen.value;
  actions.value = null;
  if (effortOpen.value && keyboard)
    void nextTick(() => {
      const checked = menuEffort.value?.querySelector<HTMLElement>('[aria-checked="true"]');
      if (checked) checked.focus();
      else focusFirst(menuEffort.value);
    });
}

function openEffort(): void {
  if (!effortOpen.value) toggleEffort(true);
}

function closeEffort(): void {
  effortOpen.value = false;
  void nextTick(() => effortButton.value?.focus());
}

function chooseEffort(v: string | null): void {
  mod.pickReasoningEffort(v);
  closeEffort();
}

function onKeyEffort(e: KeyboardEvent): void {
  if (menuEffort.value && navigateMenu(e, menuEffort.value)) return;
  if (e.key === "Escape" || e.key === "ArrowLeft") {
    e.preventDefault();
    e.stopPropagation();
    closeEffort();
  } else if (e.key === "Tab") effortOpen.value = false;
}

// Escape with a submenu open by mouse: it closes, the model menu stays.
function onKeyPop(e: KeyboardEvent): void {
  if (e.key !== "Escape" || (!actions.value && !effortOpen.value)) return;
  e.preventDefault();
  actions.value = null;
  effortOpen.value = false;
}

function onClick(e: MouseEvent): void {
  const target = e.target instanceof Element ? e.target : null;
  if (actions.value && !target?.closest("[data-menu-actions],[data-actions]")) actions.value = null;
  if (effortOpen.value && !target?.closest("[data-effort-menu]")) effortOpen.value = false;
}

function openSettings(): void {
  mod.showModelManager = false;
  if (!ent.showSamplingPanel) ent.togglePanel("sampling");
}

function refresh(): void {
  void mod.loadAvailableModels();
  for (const c of mod.pickerConnectors) mod.retryConnModels(c.id);
}

const LINE =
  "w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs text-slate-700 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500";
const ITEM =
  "w-full text-left px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-100 focus:bg-slate-100 focus:outline-none rounded-lg flex items-center gap-2 aria-disabled:opacity-50";
</script>

<template>
  <div v-show="!mod.imageMode" class="relative shrink-0 min-w-0" data-model-manager data-menu-modele>
    <button
      ref="button"
      type="button"
      aria-haspopup="dialog"
      :aria-expanded="mod.showModelManager ? 'true' : 'false'"
      :title="title"
      class="flex items-center gap-1 px-1.5 py-1 rounded-lg text-xs font-medium transition-colors text-slate-500 hover:text-slate-700 hover:bg-slate-100"
      :class="mod.showModelManager ? 'bg-slate-100 text-slate-700' : ''"
      @click="toggle"
    >
      <span class="truncate" :class="props.narrow ? 'max-w-[96px]' : 'max-w-[170px]'">{{ label }}</span>
      <i
        class="ph ph-caret-down text-[10px] transition-transform"
        :class="mod.showModelManager && 'rotate-180'"
        aria-hidden="true"
      ></i>
    </button>

    <TransitionMenu up>
      <div
        v-if="mod.showModelManager"
        ref="pop"
        role="dialog"
        :aria-label="t('chat:page.model_menu.label')"
        class="menu-ancre-droite absolute bottom-full right-0 mb-2 w-[330px] max-w-[calc(100vw-2rem)] bg-white rounded-xl shadow-2xl border border-slate-200 z-[200] flex flex-col"
        @click.stop="onClick"
        @keydown="onKeyPop"
      >
        <div v-if="search" class="px-2 pt-2 pb-1">
          <div class="relative">
            <i
              class="ph ph-magnifying-glass absolute left-2 top-1/2 -translate-y-1/2 text-sm text-slate-400"
              aria-hidden="true"
            ></i>
            <input
              ref="field"
              v-model="filter"
              type="search"
              autocomplete="off"
              :placeholder="t('chat:page.model_menu.search')"
              :aria-label="t('chat:page.model_menu.search')"
              :aria-controls="listId"
              class="w-full h-8 pl-7 pr-2 rounded-lg border border-slate-200 bg-white text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
              data-recherche-modele
              @keydown="onKeyField"
            />
          </div>
        </div>

        <div
          :id="listId"
          role="listbox"
          :aria-label="t('chat:page.model_menu.models_label')"
          class="max-h-64 overflow-y-auto px-1 pb-1"
          @scroll="actions = null"
        >
          <div
            v-if="mod.noEngineAllowed"
            class="px-2.5 py-3 text-xs text-slate-500 flex items-center gap-2"
            :title="t('chat:page.model_menu.no_server_title')"
          >
            <i class="ph ph-lock-simple" aria-hidden="true"></i> {{ t("chat:page.model_menu.no_server") }}
          </div>
          <div v-else-if="search && filter && !rows.length" class="px-2.5 py-3 text-xs text-slate-500">
            {{ t("chat:page.model_menu.none_found") }}
          </div>
          <div
            v-for="(g, gi) in visible"
            :key="g.key"
            role="group"
            :aria-labelledby="`${listId}-g${gi}`"
            :data-groupe-modeles="g.key"
          >
            <div
              :id="`${listId}-g${gi}`"
              class="flex items-center gap-1.5 px-2 pt-2 pb-1 text-xs font-semibold text-slate-600"
            >
              <span class="truncate" :title="g.detail || undefined">{{ g.name }}</span>
              <span
                v-if="g.state.label"
                class="ml-auto shrink-0 inline-flex items-center gap-1 font-normal text-slate-500"
                data-etat-serveur
              >
                <span
                  class="w-1.5 h-1.5 rounded-full"
                  :class="g.state.tone === 'ok' ? 'bg-emerald-500' : 'bg-slate-300'"
                  aria-hidden="true"
                ></span>
                {{ t(g.state.label) }}
                <template v-if="g.state.retry">
                  ·
                  <button
                    type="button"
                    class="text-blue-600 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded"
                    @click="g.connector ? mod.retryConnModels(g.connector.id) : mod.loadAvailableModels()"
                  >
                    {{ t("common:actions.retry") }}
                  </button>
                </template>
              </span>
            </div>
            <div v-if="g.message" class="px-2.5 py-1.5 text-xs text-slate-500">{{ g.message }}</div>
            <div
              v-for="l in g.rows"
              :key="l.key"
              class="flex items-center gap-0.5 rounded-lg"
              :class="[l.chosen ? 'bg-blue-50' : 'hover:bg-slate-50', l.dimmed ? 'opacity-60' : '']"
            >
              <div
                role="option"
                :aria-selected="l.chosen ? 'true' : 'false'"
                :tabindex="l.key === activeKey ? 0 : -1"
                :title="l.dimmed ? t('chat:page.model_menu.row_unreachable', { id: l.id }) : l.id"
                :data-modele="l.id"
                class="flex-1 min-w-0 flex items-center gap-2 px-2 py-1.5 rounded-lg cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                @click="pick(l)"
                @focus="active = l.key"
                @keydown="onKeyOption($event, l)"
              >
                <i
                  class="ph ph-check text-sm shrink-0"
                  :class="l.chosen ? 'text-blue-600' : 'invisible'"
                  aria-hidden="true"
                ></i>
                <span class="flex-1 min-w-0">
                  <span class="block truncate text-xs font-medium text-slate-800">{{ l.name }}</span>
                  <span v-if="l.capabilities.length" class="flex flex-wrap gap-1 mt-0.5">
                    <span
                      v-for="c in l.capabilities"
                      :key="c.label"
                      class="px-1.5 rounded-full border border-slate-200 bg-slate-50 text-[11px] leading-4 text-slate-600"
                      :title="c.title"
                      data-capacite
                      >{{ c.label }}</span
                    >
                  </span>
                </span>
                <span
                  class="shrink-0 inline-flex items-center gap-1 text-xs text-slate-500 whitespace-nowrap"
                  :title="l.state === 'echec' ? t('chat:page.model_menu.failed_title') : undefined"
                  :data-etat-modele="l.state"
                >
                  <i v-if="l.state === 'echec'" class="ph ph-x-circle text-red-600" aria-hidden="true"></i>
                  <i
                    v-else-if="l.state === 'chargement' || l.state === 'dechargement'"
                    class="ph ph-spinner-gap animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  ></i>
                  {{ t(STATE_LABELS[l.state]) }}
                </span>
              </div>
              <button
                v-if="l.actions.length"
                type="button"
                :tabindex="l.key === activeKey ? 0 : -1"
                :aria-label="t('chat:page.model_menu.actions_named', { name: l.name })"
                :title="t('chat:page.model_menu.actions_title')"
                aria-haspopup="menu"
                :aria-expanded="actions?.row.key === l.key ? 'true' : 'false'"
                class="shrink-0 w-6 h-6 mr-1 flex items-center justify-center rounded-md text-slate-500 hover:text-slate-800 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                data-actions
                @click="openActions(l, $event.currentTarget as HTMLElement, $event.detail === 0)"
              >
                <i class="ph ph-dots-three text-base" aria-hidden="true"></i>
              </button>
            </div>
          </div>
        </div>

        <TransitionMenu>
          <div
            v-if="actions"
            ref="menuActions"
            role="menu"
            :aria-label="t('chat:page.model_menu.actions_named', { name: actions.row.name })"
            class="menu-ancre-droite absolute right-2 w-48 bg-white border border-slate-200 rounded-xl shadow-xl p-1 z-10"
            :style="{ top: actions.top + 'px' }"
            data-menu-actions
            data-sous-menu-modele
            @keydown="onKeyActions"
          >
            <button
              v-for="a in actions.row.actions"
              :key="a.id"
              type="button"
              role="menuitem"
              :aria-disabled="a.id !== 'fiche' && mod.isLoadingModel ? 'true' : undefined"
              :class="ITEM"
              :data-action-modele="a.id"
              @click="act(actions.row, a)"
            >
              <i class="ph text-sm text-slate-500" :class="a.icon" aria-hidden="true"></i>
              {{ t(a.label) }}
            </button>
          </div>
        </TransitionMenu>

        <div class="border-t border-slate-100 p-1">
          <div v-if="mod.reasoningEffortValues.length" class="relative" data-effort-menu>
            <button
              ref="effortButton"
              type="button"
              aria-haspopup="menu"
              :aria-expanded="effortOpen ? 'true' : 'false'"
              :class="LINE"
              @click="toggleEffort($event.detail === 0)"
              @keydown.right.prevent="openEffort"
            >
              <i class="ph ph-brain text-sm text-slate-500" aria-hidden="true"></i>
              <span class="flex-1 text-left">{{ t("chat:page.model_menu.thinking") }}</span>
              <span class="text-slate-500" data-effort-courant>{{ effortCurrent }}</span>
              <i class="ph ph-caret-right text-[11px] text-slate-400" aria-hidden="true"></i>
            </button>
            <TransitionMenu up>
              <div
                v-if="effortOpen"
                ref="menuEffort"
                role="menu"
                :aria-label="t('chat:page.model_menu.thinking_effort')"
                class="menu-ancre-droite absolute right-1 bottom-full mb-1 sm:right-full sm:bottom-0 sm:mb-0 sm:mr-2 w-44 bg-white border border-slate-200 rounded-xl shadow-xl p-1 z-10"
                data-sous-menu-modele
                @keydown="onKeyEffort"
              >
                <div class="px-2.5 pt-1 pb-1 text-xs font-semibold text-slate-500" aria-hidden="true">
                  {{ t("chat:page.model_menu.thinking_effort") }}
                </div>
                <button
                  type="button"
                  role="menuitemradio"
                  :aria-checked="!mod.samplingOverride.reasoning_effort ? 'true' : 'false'"
                  :class="ITEM"
                  @click="chooseEffort(null)"
                >
                  <i
                    class="ph ph-check text-sm"
                    :class="!mod.samplingOverride.reasoning_effort ? 'text-blue-600' : 'invisible'"
                    aria-hidden="true"
                  ></i>
                  {{ t("chat:page.model_menu.auto") }}
                </button>
                <button
                  v-for="v in mod.reasoningEffortValues"
                  :key="v"
                  type="button"
                  role="menuitemradio"
                  :title="v"
                  :aria-checked="mod.samplingOverride.reasoning_effort === v ? 'true' : 'false'"
                  :class="ITEM"
                  @click="chooseEffort(v)"
                >
                  <i
                    class="ph ph-check text-sm"
                    :class="mod.samplingOverride.reasoning_effort === v ? 'text-blue-600' : 'invisible'"
                    aria-hidden="true"
                  ></i>
                  {{ v }}
                </button>
              </div>
            </TransitionMenu>
          </div>
          <button type="button" :class="LINE" data-reglages-generation @click="openSettings">
            <i class="ph ph-sliders-horizontal text-sm text-slate-500" aria-hidden="true"></i>
            <span class="flex-1 text-left">{{ t("chat:page.model_menu.generation_settings") }}</span>
            <span v-if="modifies" class="text-slate-500" data-compteur-modifies>{{
              t("chat:page.model_menu.changed", { count: modifies })
            }}</span>
          </button>
        </div>

        <div
          class="flex items-center gap-2 px-3 py-1.5 border-t border-slate-100 bg-slate-50 rounded-b-xl text-xs text-slate-500"
          :title="gauge ? cachedTitle : undefined"
          data-cache-moteur
        >
          <template v-if="gauge">
            <span>{{
              conversation
                ? t("chat:page.model_menu.gauge_context")
                : kvIsWindow
                  ? t("chat:page.model_menu.gauge_cache")
                  : t("chat:page.model_menu.gauge_engine")
            }}</span>
            <span class="flex-1 h-1.5 rounded-full bg-slate-200 overflow-hidden" aria-hidden="true">
              <span
                class="block h-full w-full rounded-full transition-transform duration-500 motion-reduce:transition-none"
                :class="mod.kvBarClass(gauge.pct)"
                :style="{ transformOrigin: 'left', transform: `scaleX(${Math.min(gauge.pct, 100) / 100})` }"
              ></span>
            </span>
            <span class="font-mono tabular-nums" data-jauge-kv
              >{{ fmtTokenCount(gauge.used) }} / {{ fmtTokenCount(gauge.total) }}</span
            >
          </template>
          <span v-else class="flex-1"></span>
          <button
            type="button"
            :aria-label="t('chat:page.model_menu.refresh')"
            :title="t('chat:page.model_menu.refresh')"
            class="w-6 h-6 flex items-center justify-center rounded-md text-slate-500 hover:text-slate-800 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            @click="refresh"
          >
            <i class="ph ph-arrows-clockwise text-sm" aria-hidden="true"></i>
          </button>
        </div>
      </div>
    </TransitionMenu>
  </div>
</template>
