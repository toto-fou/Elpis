// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/sampling.ts — settings of the « Generation » panel, kept on the account: sampling, length, thinking, the model's effective parameters and the place in the window. */
import type { ParametresEffectifs } from "@elpis/contracts";
import type * as Vue from "vue";
import type { Ref } from "vue";

import { z } from "zod";

import type { HttpClient } from "../../platform/http/client";
import { failureMessage } from "../../platform/http/result";
import { t } from "../../platform/i18n";
import { log } from "../../platform/log.ts";

const THINKING_BUDGET_DEFAULT = 8192;
const KNOWN_EFFORTS: readonly string[] = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];
/** Former place of the settings (browser): read once to carry them over to the account. */
const STORAGE_KEY = "sampling_override";
const LENGTH_LIMIT_DEFAULT = 8192;
const SAVE_DELAY_MS = 600;

export interface SamplingOverride {
  temperature: number | null;
  top_p: number | null;
  top_k: number | null;
  min_p: number | null;
  repeat_penalty: number | null;
  max_tokens: number | null;
  max_tool_iterations: number | null;
  thinking_budget_tokens: number | null;
  reasoning_effort: string | null;
}

export type OverrideKey = keyof SamplingOverride;
type CompactOverride = Partial<{ [K in OverrideKey]: NonNullable<SamplingOverride[K]> }>;

export interface EngineMeta {
  key: string;
  llamacpp?: boolean;
  providerType?: string;
  loaded?: string[];
  [key: string]: unknown;
}

export interface SamplingRefs {
  selectedModel: Ref<string>;
  activeModelIds: Ref<string[]>;
  selectedConnector: Ref<string>;
  selectedEngineMeta: Ref<EngineMeta | null>;
  /** Account settings document; replaced whole at each server read. */
  settings: Ref<{ sampling_override?: unknown }>;
  /** Context usage of the open chat (last turn). */
  ctxUsage: Ref<{ used: number; total: number } | null>;
}

export type LengthMode = "auto" | "limit";

/** Place in the model window, in tokens; `compaction` is 0 when it is off. */
interface WindowPlace {
  total: number;
  used: number;
  reserve: number;
  margin: number;
  compaction: number;
}

export interface SamplingContext {
  readonly http: HttpClient;
  /** Former settings storage, read for the migration; the browser's `localStorage` by default. */
  storage?: Pick<Storage, "getItem" | "removeItem">;
  showToast?(
    message: string,
    type?: string,
    opts?: { duration?: number; actionLabel?: string; onAction?: () => void },
  ): unknown;
}

export type ParametersData = Partial<ParametresEffectifs>;

const emptyOverride = (): SamplingOverride => ({
  temperature: null,
  top_p: null,
  top_k: null,
  min_p: null,
  repeat_penalty: null,
  max_tokens: null,
  max_tool_iterations: null,
  thinking_budget_tokens: null,
  reasoning_effort: null,
});

export type NumberKey = Exclude<OverrideKey, "reasoning_effort">;
const NUMBER_KEYS: readonly NumberKey[] = [
  "temperature",
  "top_p",
  "top_k",
  "min_p",
  "repeat_penalty",
  "max_tokens",
  "max_tool_iterations",
  "thinking_budget_tokens",
];

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Settings overridden for this chat; the thinking budget set by default is not one. */
export function changedKeys(o: Partial<SamplingOverride>): OverrideKey[] {
  return (Object.keys(emptyOverride()) as OverrideKey[]).filter((k) => {
    const v: unknown = o[k];
    if (v === null || v === undefined || v === "") return false;
    return !(k === "thinking_budget_tokens" && v === THINKING_BUDGET_DEFAULT);
  });
}

/** Reads only the known keys, finite numbers or listed values: a corrupt value injects nothing. */
export function readOverride(raw: unknown): SamplingOverride {
  const target = emptyOverride();
  if (!isPlainObject(raw)) return target;
  const effort = raw["reasoning_effort"];
  if (typeof effort === "string" && KNOWN_EFFORTS.includes(effort)) target.reasoning_effort = effort;
  for (const k of NUMBER_KEYS) {
    const v = raw[k];
    if (typeof v === "number" && Number.isFinite(v)) target[k] = v;
  }
  return target;
}

/** Only the keys filled in (the engine keeps its value for the others); `null` if none. */
export function compactOverride(o: SamplingOverride): CompactOverride | null {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) {
    if (v !== null && v !== undefined && (v as unknown) !== "") out[k] = v;
  }
  return Object.keys(out).length > 0 ? (out as CompactOverride) : null;
}

/** Model value (or the agent's default) given as a hint; `null` when the server does not say it. */
export function referenceValue(d: ParametersData | null, key: NumberKey): number | null {
  if (!d) return null;
  if (key === "max_tool_iterations") return d.agent_defaults?.max_tool_iterations ?? 200;
  if (key === "thinking_budget_tokens")
    return d.agent_defaults?.thinking_budget_tokens ?? THINKING_BUDGET_DEFAULT;
  const v = d.sources?.props?.[key];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** `effective-params` response read field by field (contract `schemaParametresEffectifs`); `null` if it is not an object. */
function readParams(raw: unknown): ParametersData | null {
  if (!isPlainObject(raw)) return null;
  const bool = (v: unknown): boolean | null | undefined =>
    typeof v === "boolean" ? v : v === null ? null : undefined;
  const effortList = raw["reasoning_effort_values"];
  const sources = isPlainObject(raw["sources"]) ? raw["sources"] : null;
  const defaults = isPlainObject(raw["agent_defaults"]) ? raw["agent_defaults"] : null;
  const numberOf = (v: unknown): number | undefined => (typeof v === "number" ? v : undefined);
  const out: ParametersData = { ...(raw as ParametersData) };
  out.model_id = typeof raw["model_id"] === "string" ? raw["model_id"] : null;
  out.degraded = bool(raw["degraded"]) ?? undefined;
  out.supports_thinking = bool(raw["supports_thinking"]) ?? null;
  const effort = bool(raw["supports_reasoning_effort"]) ?? null;
  // A refusal without the model's properties only says that they could not be read.
  out.supports_reasoning_effort = effort === false && raw["props_unavailable"] === true ? null : effort;
  out.reasoning_effort_values = Array.isArray(effortList)
    ? effortList.filter((e): e is string => typeof e === "string")
    : [];
  if (sources) {
    out.sources = {
      ...sources,
      props: isPlainObject(sources["props"]) ? sources["props"] : {},
      task_profile: isPlainObject(sources["task_profile"]) ? sources["task_profile"] : {},
      user_override: isPlainObject(sources["user_override"]) ? sources["user_override"] : {},
    };
  }
  if (defaults) {
    out.agent_defaults = {
      ...defaults,
      max_tool_iterations: numberOf(defaults["max_tool_iterations"]),
      thinking_budget_tokens: numberOf(defaults["thinking_budget_tokens"]),
    };
  }
  const ignored = raw["ignored_keys"];
  out.ignored_keys = Array.isArray(ignored) ? ignored.filter((k): k is string => typeof k === "string") : [];
  out.engine_label = typeof raw["engine_label"] === "string" ? raw["engine_label"] : undefined;
  out.context_window = readWindow(raw["context_window"]);
  return out;
}

type ContextWindow = NonNullable<ParametresEffectifs["context_window"]>;

/** `context_window` read: positive integers, chat and thinking pairs complete; otherwise absent. */
function readWindow(raw: unknown): ContextWindow | undefined {
  if (!isPlainObject(raw)) return undefined;
  const n = (v: unknown): number =>
    typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.trunc(v) : 0;
  const pair = (v: unknown): { chat: number; thinking: number } | null =>
    isPlainObject(v) ? { chat: n(v["chat"]), thinking: n(v["thinking"]) } : null;
  const outputReserve = pair(raw["output_reserve"]);
  if (!outputReserve) return undefined;
  return {
    ctx_size: n(raw["ctx_size"]),
    buffer_tokens: n(raw["buffer_tokens"]),
    output_reserve: outputReserve,
    compaction_at: pair(raw["compaction_at"]),
  };
}

function degradedFallback(id: string): ParametersData {
  return {
    model_id: id,
    degraded: true,
    supports_thinking: null,
    supports_reasoning_effort: null,
    reasoning_effort_values: [],
    sources: { props: {}, task_profile: {}, user_override: {} },
    agent_defaults: {},
  };
}

type SamplingVueApi = Pick<typeof Vue, "computed" | "ref" | "watch">;

export function setupSampling(vue: SamplingVueApi, refs: SamplingRefs, ctx: SamplingContext) {
  const { computed, ref, watch } = vue;
  const { selectedModel, activeModelIds, selectedConnector, selectedEngineMeta, settings, ctxUsage } = refs;
  const storage = (): NonNullable<SamplingContext["storage"]> => ctx.storage ?? localStorage;
  const meta = (): EngineMeta | null => selectedEngineMeta.value;
  const viaConnector = (): boolean => !!selectedConnector.value;

  const lastBudget = ref(THINKING_BUDGET_DEFAULT);
  const showSamplingPanel = ref(false);
  const samplingOverride: Ref<SamplingOverride> = ref(emptyOverride());
  const effectiveParamsData: Ref<ParametersData | null> = ref(null);
  const effectiveParamsLoading = ref(false);
  /** Effort levels last read for each model: an engine only gives them while the model is loaded. */
  const knownEfforts = new Map<string, string[]>();
  /** « Limit » chosen: the field stays shown while it is emptied to retype a value. */
  const limitChosen = ref(false);

  /** Value of the former browser storage, `null` if empty or unreadable. */
  function legacyStorage(): CompactOverride | null {
    try {
      return compactOverride(readOverride(JSON.parse(storage().getItem(STORAGE_KEY) || "null")));
    } catch (err) {
      log.debug("[settings] old sampling storage unreadable", err);
      return null;
    }
  }
  const migration = legacyStorage();
  if (migration) samplingOverride.value = readOverride(migration);

  function forgetLegacyStorage(): void {
    try {
      storage().removeItem(STORAGE_KEY);
    } catch (err) {
      log.debug("[settings] old sampling storage not cleared", err);
    }
  }

  function _cleanSamplingOverride(): CompactOverride | null {
    return compactOverride(samplingOverride.value);
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastWritten = "";
  /** Nothing is written before the account document is read: a local value does not overwrite the account. */
  let accountRead = false;

  /** Writes only the account's `sampling_override` key (the server merges) and carries it into the loaded document. */
  async function save(): Promise<void> {
    timer = null;
    const clean = _cleanSamplingOverride() ?? {};
    const text = JSON.stringify(clean);
    if (text === lastWritten) return;
    lastWritten = text;
    settings.value.sampling_override = clean;
    const r = await ctx.http.request(
      "/api/settings",
      { method: "PUT" },
      { json: { sampling_override: clean } },
    );
    if (r.type === "ok") forgetLegacyStorage();
    else {
      lastWritten = "";
      const message = failureMessage(r, t("settings:generation.save_failed"), {
        network: t("settings:generation.save_failed_network"),
      });
      if (message !== null) ctx.showToast?.(message, "error");
    }
  }
  watch(
    samplingOverride,
    () => {
      if (!accountRead) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void save(), SAVE_DELAY_MS);
    },
    { deep: true },
  );

  /** Account document read: its settings are authoritative, except an entry not yet written; when empty, it receives the former browser storage. */
  watch(
    () => settings.value,
    (doc) => {
      const first = !accountRead;
      accountRead = true;
      if (timer) return;
      const account = compactOverride(readOverride(doc.sampling_override));
      if (account || doc.sampling_override !== undefined || !first || !migration) {
        lastWritten = JSON.stringify(account ?? {});
        samplingOverride.value = readOverride(account);
        limitChosen.value = false;
        if (effectiveParamsData.value) applyDefaults(effectiveParamsData.value);
        if (first && migration) forgetLegacyStorage();
      } else void save();
    },
  );

  const ignoredByEngine = computed<readonly string[]>(() => {
    const d = effectiveParamsData.value;
    return d && d.model_id === selectedModel.value ? (d.ignored_keys ?? []) : [];
  });
  const isIgnoredByEngine = (key: string): boolean => ignoredByEngine.value.includes(key);
  /** Reason shown under a setting the engine does not apply. */
  const ignoreReason = (key: string): string | null =>
    isIgnoredByEngine(key)
      ? t("settings:generation.not_applied", {
          engine: effectiveParamsData.value?.engine_label || t("settings:generation.this_engine"),
        })
      : null;

  /** Model values unavailable: cloud connector, or local model not loaded (reading /props would load it). */
  function isDegradedFor(id: string): boolean {
    if (viaConnector()) {
      const m = meta();
      if (!m || !m.llamacpp) return true;
      return !Array.isArray(m.loaded) || !m.loaded.includes(id);
    }
    return !Array.isArray(activeModelIds.value) || !activeModelIds.value.includes(id);
  }

  const engineOf = (): string => (viaConnector() && meta()?.key) || "";
  let lastRead = 0;
  /** Reads in a row that left the effort of a loaded model unknown. */
  let missed = 0;
  /** Reads what a model offers; an answer overtaken by another read is dropped. */
  async function loadEffectiveParams(modelId?: string | null): Promise<void> {
    const id = modelId || selectedModel.value;
    const read = ++lastRead;
    if (!id) {
      effectiveParamsData.value = null;
      effectiveParamsLoading.value = false;
      return;
    }
    const degraded = isDegradedFor(id);
    const engineKey = engineOf();
    effectiveParamsLoading.value = true;
    try {
      const r = await ctx.http.request(
        `/api/llm/models/${encodeURIComponent(id)}/effective-params?task=chat` +
          (degraded ? "&degraded=1" : "") +
          (engineKey ? "&engine=" + encodeURIComponent(engineKey) : ""),
        {},
        { schema: z.unknown() },
      );
      if (read !== lastRead) return;
      const parsed = r.type === "ok" ? readParams(r.value) : null;
      missed = !degraded && (parsed?.supports_reasoning_effort ?? null) === null ? missed + 1 : 0;
      if (parsed) {
        if (parsed.supports_reasoning_effort)
          knownEfforts.set(`${engineKey}|${id}`, parsed.reasoning_effort_values ?? []);
        effectiveParamsData.value = parsed;
        applyDefaults(parsed);
      } else {
        effectiveParamsData.value = degradedFallback(id);
      }
    } finally {
      if (read === lastRead) effectiveParamsLoading.value = false;
    }
  }

  /** Thinking default active on a model that supports it; drops the choices the model does not support. */
  function applyDefaults(d: ParametersData): void {
    const o = samplingOverride.value;
    if (
      d.supports_thinking &&
      (o.thinking_budget_tokens === null || o.thinking_budget_tokens === undefined)
    ) {
      o.thinking_budget_tokens = THINKING_BUDGET_DEFAULT;
    }
    const effort = o.reasoning_effort;
    if (effort != null) {
      const unknownEffort =
        d.supports_reasoning_effort === false ||
        (d.supports_reasoning_effort &&
          Array.isArray(d.reasoning_effort_values) &&
          !d.reasoning_effort_values.includes(effort));
      if (unknownEffort) o.reasoning_effort = null;
    }
  }

  function resetSamplingOverride(): void {
    samplingOverride.value = emptyOverride();
    limitChosen.value = false;
    if (effectiveParamsData.value?.supports_thinking) {
      samplingOverride.value.thinking_budget_tokens = THINKING_BUDGET_DEFAULT;
    }
  }

  /** A key returns to the model's value; the thinking budget, to its default on a model that thinks. */
  function resetKey(key: OverrideKey): void {
    const o = samplingOverride.value;
    if (key === "thinking_budget_tokens" && effectiveParamsData.value?.supports_thinking)
      o.thinking_budget_tokens = THINKING_BUDGET_DEFAULT;
    else o[key] = null;
  }

  /** All the model's values; the toast's « Cancel » restores the previous settings. */
  function resetModel(): void {
    const before = { ...samplingOverride.value };
    if (!changedKeys(before).length) return;
    resetSamplingOverride();
    ctx.showToast?.(t("settings:generation.restored"), "success", {
      duration: 6000,
      actionLabel: t("common:actions.cancel"),
      onAction: () => {
        samplingOverride.value = { ...before };
      },
    });
  }

  let lastLoad = "";
  /** Loads the selected model's parameters, once per model, engine and mode (degraded or full); a loaded model that was not read is asked again, five times at most. */
  function loadIfNew(): void {
    const m = selectedModel.value;
    if (!m) return;
    const key = engineOf() + "|" + m + "|" + (isDegradedFor(m) ? "deg" : "full");
    if (lastLoad !== key) missed = 0;
    else if (!missed || missed > 5) return;
    lastLoad = key;
    void loadEffectiveParams(m);
  }
  watch(
    [selectedModel, () => selectedConnector.value],
    () => {
      if (samplingOverride.value.thinking_budget_tokens === THINKING_BUDGET_DEFAULT) {
        samplingOverride.value.thinking_budget_tokens = null;
      }
      if (!selectedModel.value) return;
      loadIfNew();
    },
    { immediate: true },
  );
  watch(activeModelIds, loadIfNew);
  watch(selectedEngineMeta, loadIfNew);

  const thinkingEnabled = computed({
    get: () => (samplingOverride.value.thinking_budget_tokens ?? 0) > 0,
    set: (active: boolean) => {
      if (active) {
        samplingOverride.value.thinking_budget_tokens = lastBudget.value || THINKING_BUDGET_DEFAULT;
        return;
      }
      const current = samplingOverride.value.thinking_budget_tokens;
      if (current && current > 0) lastBudget.value = current;
      samplingOverride.value.thinking_budget_tokens = 0;
    },
  });
  watch(
    () => samplingOverride.value.thinking_budget_tokens,
    (v) => {
      if (typeof v === "number" && v > 0) lastBudget.value = v;
    },
  );

  /** Mirror of the server clamp: 0 cuts, 1..511 raises to 512, above 131072 caps. */
  function clampThinkingBudget(): void {
    const v = samplingOverride.value.thinking_budget_tokens;
    if (typeof v !== "number" || !Number.isFinite(v)) return;
    samplingOverride.value.thinking_budget_tokens =
      v <= 0 ? 0 : Math.min(Math.max(Math.round(v), 512), 131072);
  }

  // The server declares the effort only where it is known: llama.cpp props, vLLM and SGLang dialect, or a Claude model.
  const reasoningEffortValues = computed<string[]>(() => {
    const d = effectiveParamsData.value;
    if (d?.model_id !== selectedModel.value || d.supports_reasoning_effort === false) return [];
    return knownEfforts.get(`${engineOf()}|${selectedModel.value}`) ?? [];
  });
  const showReasoningEffortMenu = ref(false);
  const toggleReasoningEffortMenu = (): void => {
    showReasoningEffortMenu.value = !showReasoningEffortMenu.value;
  };
  /** `null` = Auto: the key stays absent from the payload. */
  function pickReasoningEffort(v: string | null): void {
    samplingOverride.value.reasoning_effort = v || null;
    showReasoningEffortMenu.value = false;
  }

  async function openSamplingPanel(modelId?: string | null): Promise<void> {
    showSamplingPanel.value = true;
    await loadEffectiveParams(modelId);
  }
  const closeSamplingPanel = (): void => {
    showSamplingPanel.value = false;
  };

  /** Auto: the `max_tokens` key stays absent, the engine takes the rest of the window. */
  const lengthMode = computed<LengthMode>(() =>
    limitChosen.value || samplingOverride.value.max_tokens ? "limit" : "auto",
  );
  let lastLimit = 0;
  watch(
    () => samplingOverride.value.max_tokens,
    (v) => {
      if (typeof v === "number" && v > 0) lastLimit = v;
    },
    { immediate: true },
  );
  function chooseLengthMode(mode: LengthMode): void {
    limitChosen.value = mode === "limit";
    if (mode === "auto") {
      samplingOverride.value.max_tokens = null;
      return;
    }
    if (samplingOverride.value.max_tokens) return;
    const outputReserve = effectiveParamsData.value?.context_window?.output_reserve;
    const fallback =
      (thinkingEnabled.value ? outputReserve?.thinking : outputReserve?.chat) || LENGTH_LIMIT_DEFAULT;
    samplingOverride.value.max_tokens = lastLimit || fallback;
  }

  /** Chosen model's window, reserve and compaction for the current thinking mode; `null` if the window is unknown. */
  const windowPlace = computed<WindowPlace | null>(() => {
    const d = effectiveParamsData.value;
    const f = d && d.model_id === selectedModel.value ? d.context_window : undefined;
    if (!f || !(f.ctx_size > 0)) return null;
    const mode = thinkingEnabled.value ? "thinking" : "chat";
    const usage = ctxUsage.value;
    return {
      total: f.ctx_size,
      used: usage && usage.used > 0 ? Math.min(usage.used, f.ctx_size) : 0,
      reserve: f.output_reserve[mode],
      margin: f.buffer_tokens,
      compaction: f.compaction_at?.[mode] ?? 0,
    };
  });

  return {
    showSamplingPanel,
    samplingOverride,
    thinkingEnabled,
    effectiveParamsData,
    effectiveParamsLoading,
    ignoredByEngine,
    isIgnoredByEngine,
    ignoreReason,
    lengthMode,
    chooseLengthMode,
    windowPlace,
    _cleanSamplingOverride,
    clampThinkingBudget,
    loadEffectiveParams,
    resetSamplingOverride,
    resetKey,
    resetModel,
    openSamplingPanel,
    closeSamplingPanel,
    reasoningEffortValues,
    showReasoningEffortMenu,
    toggleReasoningEffortMenu,
    pickReasoningEffort,
  };
}

export type SamplingSurface = ReturnType<typeof setupSampling>;
