// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/chat-display.ts — chat display preferences (turn flow, context, thinking, metrics, density): closed values, normalized reading, the only reading point of the components, provided by the root. */
import { computed, inject, provide, reactive, watch } from "vue";
import type { InjectionKey } from "vue";
import type { TextKey } from "../../platform/i18n";
import { log } from "../../platform/log";

export const WORKFLOWS = ["timeline", "work_block", "terminal", "classic"] as const;
export const CONTEXT_DISPLAYS = ["tokens", "fill", "percent", "ring"] as const;
export const THINKING_DISPLAYS = ["collapsed", "expanded", "hidden"] as const;
export const METRICS_DISPLAYS = ["full", "essential", "hidden"] as const;
export const DENSITIES = ["comfortable", "compact"] as const;

export type Workflow = (typeof WORKFLOWS)[number];
export type ContextDisplay = (typeof CONTEXT_DISPLAYS)[number];
type ThinkingDisplay = (typeof THINKING_DISPLAYS)[number];
type MetricsDisplay = (typeof METRICS_DISPLAYS)[number];
type Density = (typeof DENSITIES)[number];

export interface ChatPreferences {
  readonly workflow: Workflow;
  readonly context: ContextDisplay;
  readonly thinking: ThinkingDisplay;
  readonly metrics: MetricsDisplay;
  readonly density: Density;
}

/** Settings read: the display keys and the old one that `thinking_display` replaces. */
interface ChatDisplaySettings {
  chat_workflow?: unknown;
  context_display?: unknown;
  thinking_display?: unknown;
  footer_metrics?: unknown;
  thread_density?: unknown;
  hide_thinking?: unknown;
}

// Default: Timeline flow (Classic demoted on 07/12) and context tokens; the rest is chosen in Settings › Chat.
export const DEFAULT_CHAT_PREFERENCES: ChatPreferences = Object.freeze({
  workflow: "timeline",
  context: "tokens",
  thinking: "collapsed",
  metrics: "full",
  density: "comfortable",
});

function pick<T extends string>(values: readonly T[], v: unknown, fallback: T): T {
  return typeof v === "string" && (values as readonly string[]).includes(v) ? (v as T) : fallback;
}

/** Normalized preferences; an account that had hidden the reasoning keeps it hidden. */
export function readChatPreferences(s: unknown): ChatPreferences {
  const r = (s && typeof s === "object" ? s : {}) as ChatDisplaySettings;
  const d = DEFAULT_CHAT_PREFERENCES;
  return {
    workflow: pick(WORKFLOWS, r.chat_workflow, d.workflow),
    context: pick(CONTEXT_DISPLAYS, r.context_display, d.context),
    thinking: pick(THINKING_DISPLAYS, r.thinking_display, r.hide_thinking === true ? "hidden" : d.thinking),
    metrics: pick(METRICS_DISPLAYS, r.footer_metrics, d.metrics),
    density: pick(DENSITIES, r.thread_density, d.density),
  };
}

export const CHAT_PREFERENCES_KEY: InjectionKey<ChatPreferences> = Symbol("elpis:preferences-chat");
export const COMPACT_THREAD_CLASS = "elpis-fil-compact";

/** Provides the preferences from the settings read (in a root's `setup`); density sets a class on the body. */
export function provideChatPreferences(read: () => unknown): ChatPreferences {
  const prefs = computed(() => readChatPreferences(read()));
  const domain = reactive({
    workflow: computed(() => prefs.value.workflow),
    context: computed(() => prefs.value.context),
    thinking: computed(() => prefs.value.thinking),
    metrics: computed(() => prefs.value.metrics),
    density: computed(() => prefs.value.density),
  }) as ChatPreferences;
  watch(
    () => prefs.value.density,
    (density) => {
      try {
        document.body.classList.toggle(COMPACT_THREAD_CLASS, density === "compact");
      } catch (err) {
        log.debug("[settings] chat density class not applied", err);
      }
    },
    { immediate: true },
  );
  provide(CHAT_PREFERENCES_KEY, domain);
  return domain;
}

/** Preferences provided by the root; without a root (component mounted alone), the defaults. */
export function useChatPreferences(): ChatPreferences {
  return inject(CHAT_PREFERENCES_KEY, DEFAULT_CHAT_PREFERENCES);
}

interface DisplayChoice {
  readonly value: string;
  readonly label: TextKey;
}

export interface DisplaySetting {
  readonly key: keyof ChatDisplaySettings;
  readonly label: TextKey;
  readonly icon: string;
  /** Reads the current value from the normalized preferences. */
  readonly read: (p: ChatPreferences) => string;
  readonly choices: readonly DisplayChoice[];
  /** One line under the control, depending on the value chosen (flow only). */
  readonly helps?: Readonly<Record<string, TextKey>>;
}

/** Display settings offered in Settings › Chat, in screen order. */
export const DISPLAY_SETTINGS: readonly DisplaySetting[] = [
  {
    key: "chat_workflow",
    label: "settings:chat.display.workflow.label",
    icon: "ph-list-dashes",
    read: (p) => p.workflow,
    choices: [
      { value: "timeline", label: "settings:chat.display.workflow.timeline" },
      { value: "work_block", label: "settings:chat.display.workflow.work_block" },
      { value: "terminal", label: "settings:chat.display.workflow.terminal" },
      { value: "classic", label: "settings:chat.display.workflow.classic" },
    ],
    helps: {
      timeline: "settings:chat.display.workflow.timeline_help",
      work_block: "settings:chat.display.workflow.work_block_help",
      terminal: "settings:chat.display.workflow.terminal_help",
      classic: "settings:chat.display.workflow.classic_help",
    },
  },
  {
    key: "context_display",
    label: "settings:chat.display.context.label",
    icon: "ph-gauge",
    read: (p) => p.context,
    choices: [
      { value: "tokens", label: "settings:chat.display.context.tokens" },
      { value: "fill", label: "settings:chat.display.context.fill" },
      { value: "percent", label: "settings:chat.display.context.percent" },
      { value: "ring", label: "settings:chat.display.context.ring" },
    ],
  },
  {
    key: "thinking_display",
    label: "settings:chat.display.thinking.label",
    icon: "ph-brain",
    read: (p) => p.thinking,
    choices: [
      { value: "collapsed", label: "settings:chat.display.thinking.collapsed" },
      { value: "expanded", label: "settings:chat.display.thinking.expanded" },
      { value: "hidden", label: "settings:chat.display.thinking.hidden" },
    ],
  },
  {
    key: "footer_metrics",
    label: "settings:chat.display.metrics.label",
    icon: "ph-chart-line",
    read: (p) => p.metrics,
    choices: [
      { value: "full", label: "settings:chat.display.metrics.full" },
      { value: "essential", label: "settings:chat.display.metrics.essential" },
      { value: "hidden", label: "settings:chat.display.metrics.hidden" },
    ],
  },
  {
    key: "thread_density",
    label: "settings:chat.display.density.label",
    icon: "ph-rows",
    read: (p) => p.density,
    choices: [
      { value: "comfortable", label: "settings:chat.display.density.comfortable" },
      { value: "compact", label: "settings:chat.display.density.compact" },
    ],
  },
];
