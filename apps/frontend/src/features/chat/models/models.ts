// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/models/models.ts — model picker (ported from `chat/_models.js`): built-in catalogue and connectors, persisted (connector, model) pair, tracked load and unload, properties, context-gauge tints. */
import type * as Vue from "vue";
import type { Ref } from "vue";
import { z } from "zod";

import type { HttpClient } from "../../../platform/http/client";
import { failureMessage } from "../../../platform/http/result";
import type { ApiResult } from "../../../platform/http/result";
import { t } from "../../../platform/i18n";
import { log } from "../../../platform/log";
import { captureSession, onGenerationChange } from "../../auth/session-guard";

const schemaBody = z.unknown();

type VueModels = Pick<typeof Vue, "watch" | "ref" | "nextTick" | "computed"> &
  Partial<Pick<typeof Vue, "onScopeDispose">>;

type ConnectorId = string | number;

interface ModelConnector {
  id: ConnectorId;
  label?: string;
  provider_type?: string;
  default_model?: string;
  enabled?: boolean;
  provider_allowed?: boolean;
  [key: string]: unknown;
}

/** Declared engine profile, as the server describes it (`llama.engine` or connector type). */
interface DeclaredEngine {
  type: string;
  label: string;
  loading: boolean;
  context: boolean;
}

/** Load read from the engine metrics; `null` = not exposed. */
interface EngineLoad {
  en_cours: number | null;
  en_attente: number | null;
  debit_tps: number | null;
  cache_prefixe_pct: number | null;
  ttft_s: number | null;
  prefill_tps: number | null;
}

interface KvGauge {
  used: number;
  total: number;
  pct: number;
}

interface ConnectorModelState {
  ok: boolean;
  at: number;
  error: string;
  router: boolean;
  statuses: Record<string, string>;
  canManage: boolean;
  providerType?: string;
  engine?: DeclaredEngine | null;
  kv?: KvGauge | null;
  nCtx?: number;
  load?: EngineLoad | null;
}

export interface LlmHealth {
  server_reachable?: unknown;
  status?: unknown;
  kv_cache: KvGauge;
  props: { n_ctx?: number; [key: string]: unknown };
  load?: EngineLoad | null;
  /** The KV gauge capacity is one request's window (llama.cpp); false for a shared pool (vLLM, SGLang). */
  kvIsWindow?: boolean;
}

export interface EngineMeta {
  key: string;
  llamacpp: boolean;
  /** Declared connector type (`vllm`, `sglang`…); empty for the built-in server. */
  providerType?: string;
  /** The engine announces its window (llama.cpp `/props`, vLLM and SGLang `max_model_len`). */
  context?: boolean;
  label: string;
  loaded: string[];
  n_ctx: number;
}

export interface ModelsRefs {
  availableModels: Ref<string[]>;
  selectedModel: Ref<string>;
  activeModelIds: Ref<string[]>;
  llmHealth: Ref<LlmHealth | null>;
  isLoadingModel: Ref<string | boolean>;
  showModelProps: Ref<boolean>;
  modelPropsData: Ref<unknown>;
  modelPropsLoading: Ref<boolean>;
  showModelManager: Ref<boolean>;
  selectedConnector?: Ref<ConnectorId | null | undefined>;
  selectedEngineMeta?: Ref<EngineMeta | Record<string, unknown> | null>;
}

interface CtxModels {
  showToast(message: string, type?: string): void;
  http: HttpClient;
  openConfirm(title: string, text: string, danger?: boolean, ok?: string): Promise<boolean>;
  announce?: (message: string) => void;
}

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

function readEngine(v: unknown): DeclaredEngine | null {
  if (!isObject(v) || typeof v["type"] !== "string") return null;
  return {
    type: v["type"],
    label: typeof v["libelle"] === "string" ? v["libelle"] : v["type"],
    loading: v["chargement"] === true,
    context: v["contexte"] === true,
  };
}

function readKv(v: unknown): KvGauge | null {
  if (!isObject(v)) return null;
  const used = Number(v["used"]) || 0;
  const total = Number(v["total"]) || 0;
  return total > 0 ? { used, total, pct: Number(v["pct"]) || Math.round((used / total) * 100) } : null;
}

function readLoad(v: unknown): EngineLoad | null {
  if (!isObject(v)) return null;
  const n = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);
  return {
    en_cours: n(v["en_cours"]),
    en_attente: n(v["en_attente"]),
    debit_tps: n(v["debit_tps"]),
    cache_prefixe_pct: n(v["cache_prefixe_pct"]),
    ttft_s: n(v["ttft_s"]),
    prefill_tps: n(v["prefill_tps"]),
  };
}
const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

const TTL_OK_MS = 30000;
const TTL_FAIL_MS = 5000;

function isConsoleMode(): boolean {
  return !!(globalThis as { window?: { __ADMIN_ONLY_MODE__?: boolean } }).window?.__ADMIN_ONLY_MODE__;
}

function store(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch (err) {
    log.debug("[chat] storage unavailable", err);
  }
}

function readStored(key: string): string {
  try {
    return localStorage.getItem(key) || "";
  } catch (err) {
    log.debug("[chat] storage unavailable", err);
    return "";
  }
}

/** Context gauge tint; the "blue" step follows the skin accent (warning). */
export function kvColor(pct: number): string {
  if (pct >= 90) return "red";
  if (pct >= 75) return "amber";
  if (pct >= 65) return "blue";
  return "emerald";
}

interface KvTones {
  textClass: string;
  dim: string;
  bar: string;
}

// Classes written in full: the precompiled Tailwind stylesheet only reads literals.
const KV_TONES: Readonly<Record<string, KvTones>> = {
  red: { textClass: "text-red-600", dim: "text-red-500", bar: "bg-red-500" },
  amber: { textClass: "text-amber-600", dim: "text-amber-500", bar: "bg-amber-500" },
  blue: { textClass: "text-blue-600", dim: "text-blue-500", bar: "bg-blue-500" },
  emerald: { textClass: "text-emerald-600", dim: "text-emerald-500", bar: "bg-emerald-500" },
};
const EMERALD: KvTones = { textClass: "text-emerald-600", dim: "text-emerald-500", bar: "bg-emerald-500" };
const kvTone = (pct: number): KvTones => KV_TONES[kvColor(pct)] ?? EMERALD;
export const kvTextClass = (pct: number): string => kvTone(pct).textClass;
export const kvDimClass = (pct: number): string => kvTone(pct).dim;
export const kvBarClass = (pct: number): string => kvTone(pct).bar;

/** Readable value of a model property (rounded numbers, lists, objects). */
export function fmtPropVal(val: unknown): string {
  if (val === null || val === undefined) return "--";
  if (typeof val === "boolean") return val ? "true" : "false";
  if (typeof val === "number") {
    if (Number.isInteger(val)) return String(val);
    return parseFloat(val.toFixed(2)).toString();
  }
  if (Array.isArray(val)) return val.map((v) => fmtPropVal(v)).join(", ");
  if (typeof val === "object")
    return JSON.stringify(
      val,
      (_k, v: unknown) => (typeof v === "number" && !Number.isInteger(v) ? parseFloat(v.toFixed(2)) : v),
      2,
    );
  return String(val as string);
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export function setupChatModels(vue: VueModels, refs: ModelsRefs, ctx: CtxModels) {
  const { watch, ref, nextTick, computed } = vue;
  const onScopeDispose = vue.onScopeDispose ?? ((_fn: () => void): void => undefined);
  const {
    availableModels,
    selectedModel,
    activeModelIds,
    llmHealth,
    isLoadingModel,
    showModelProps,
    modelPropsData,
    modelPropsLoading,
    showModelManager,
    selectedConnector,
    selectedEngineMeta,
  } = refs;
  const { showToast, http, openConfirm } = ctx;
  const chosenConnector = (): ConnectorId | null | undefined => selectedConnector?.value;
  const chooseConnector = (v: ConnectorId): void => {
    if (selectedConnector) selectedConnector.value = v;
  };

  const modelLoadPct = ref<number | null>(null);
  const modelLoadStage = ref("");
  const failedModelIds = ref<string[]>([]);
  const visionModels = ref<string[]>([]);
  // Model whose LOAD is in progress; the progress bar belongs to it alone.
  const modelLoadingId = ref("");
  const pickerConnectors = ref<ModelConnector[]>([]);
  const pickerConnModels = ref<Record<string, string[]>>({});
  const pickerConnFree = ref<Record<string, Record<string, boolean>>>({});
  const pickerConnLoading = ref<Record<string, boolean>>({});
  const pickerConnState = ref<Record<string, ConnectorModelState>>({});
  onGenerationChange(http.session, () => {
    pickerConnModels.value = {};
    pickerConnFree.value = {};
    pickerConnLoading.value = {};
    pickerConnState.value = {};
  });
  const builtinAllowed = ref(true);
  const canManageModels = ref(true);
  // Built-in engine profile read from the catalogue; unknown until the server says so.
  const builtinEngine = ref<DeclaredEngine | null>(null);
  const builtinLoadable = computed(() => canManageModels.value && builtinEngine.value?.loading !== false);
  const connectorsLoaded = ref(false);
  const modelsLoading = ref(false);
  const modelsError = ref("");
  // False until the first answer on the list (success or not): "No model" is shown only once the list is known.
  const knownModelList = ref(false);
  let connectorsSeeded = false;
  let pollGen = 0;
  onScopeDispose(() => {
    pollGen++;
  });
  const ctxModels: Record<string, number> = {};
  const ctxInProgress = new Set<string>();

  // Pair restored from the key sealed to the connector (never a local model with a remote connector).
  function restoreConnector(): void {
    const saved = readStored("selected_connector");
    if (!saved || !selectedConnector || selectedConnector.value) return;
    const conn = pickerConnectors.value.find((c) => String(c.id) === String(saved));
    if (!conn) {
      store("selected_connector", "");
      return;
    }
    const model = readStored("selected_conn_model") || conn.default_model || "";
    if (model) {
      selectedConnector.value = conn.id;
      selectedModel.value = model;
    }
  }

  // One notice while the connectors could not be read.
  let connectorsReported = false;
  function reportConnectors(res: ApiResult<unknown>, sessionActive: () => boolean): void {
    const message = failureMessage(res, t("chat:models.list_load_failed"));
    if (message === null || connectorsReported || !sessionActive()) return;
    connectorsReported = true;
    showToast(message, "error");
  }

  async function loadLlmConnectors(): Promise<void> {
    if (isConsoleMode()) return;
    const sessionActive = captureSession(http.session);
    const res = await http.request("/api/llm/connectors", {}, { schema: schemaBody });
    if (res.type !== "ok") {
      reportConnectors(res, sessionActive);
      return;
    }
    connectorsReported = false;
    const d = res.value;
    const o = isObject(d) ? d : {};
    const list = (v: unknown): ModelConnector[] =>
      Array.isArray(v) ? v.filter((c): c is ModelConnector => isObject(c) && "id" in c) : [];
    const own = list(o["connectors"]).filter((c) => c.enabled && c.provider_allowed !== false);
    const sharedConns = list(o["shared"]).filter((c) => c.enabled);
    pickerConnectors.value = sharedConns.concat(own);
    builtinAllowed.value = o["builtin_allowed"] !== false;
    canManageModels.value = o["can_manage_models"] !== false;
    // At the first read only: afterwards, the stored choice may be the one of another tab.
    if (!connectorsLoaded.value) restoreConnector();
    connectorsLoaded.value = true;
    const chosen = chosenConnector();
    if (chosen && !pickerConnectors.value.some((c) => String(c.id) === String(chosen))) {
      chooseConnector("");
      store("selected_connector", "");
    }
    if (!builtinAllowed.value && !chosenConnector()) firstAllowedConnector();
    for (const c of pickerConnectors.value) void loadConnModels(c.id);
  }

  function firstAllowedConnector(): void {
    const c = pickerConnectors.value[0];
    if (!c) {
      if (!builtinAllowed.value) selectedModel.value = "";
      return;
    }
    const m = c.default_model || (pickerConnModels.value[String(c.id)] || [])[0] || "";
    if (m) pickConnectorModel(c, m, { silent: true });
  }

  async function loadConnModels(connId: ConnectorId, opts?: { force?: boolean }): Promise<void> {
    const key = String(connId);
    const force = !!opts?.force;
    if (pickerConnLoading.value[key]) return;
    const state = pickerConnState.value[key];
    if (!force && state) {
      const age = Date.now() - (state.at || 0);
      if (age < (state.ok ? TTL_OK_MS : TTL_FAIL_MS)) return;
    }
    const sessionActive = captureSession(http.session);
    pickerConnLoading.value = { ...pickerConnLoading.value, [key]: true };
    let next: ConnectorModelState = {
      ok: false,
      at: Date.now(),
      error: "",
      router: false,
      statuses: {},
      canManage: false,
    };
    try {
      const res = await http.request(
        "/api/llm/connectors/" + key + "/models" + (force ? "?fresh=1" : ""),
        {},
        { schema: schemaBody },
      );
      if (!sessionActive()) return;
      if (res.type === "ok") {
        const raw = res.value;
        const d = isObject(raw) ? raw : {};
        let ids = strings(d["models"]);
        const joint = d["ok"] !== false;
        if (!ids.length && typeof d["default_model"] === "string" && d["default_model"])
          ids = [d["default_model"]];
        const statusMap = d["statuses"];
        next = {
          ok: joint,
          at: Date.now(),
          error: joint ? "" : String(d["error"] || t("chat:models.unreachable_short")),
          router: !!d["router"],
          statuses: isObject(statusMap) ? (statusMap as Record<string, string>) : {},
          canManage: !!d["can_manage"],
          providerType: typeof d["provider_type"] === "string" ? d["provider_type"] : "",
          engine: readEngine(d["moteur"]),
          kv: readKv(d["kv_cache"]),
          nCtx: Number(d["n_ctx"]) || 0,
          load: readLoad(d["charge"]),
        };
        // A failure does not erase a list already known (brief cut); a success replaces it.
        const prev = pickerConnModels.value[key];
        if (joint || !prev || !prev.length)
          pickerConnModels.value = { ...pickerConnModels.value, [key]: ids };
        const freeIds: Record<string, boolean> = {};
        for (const m of strings(d["free"])) freeIds[m] = true;
        pickerConnFree.value = { ...pickerConnFree.value, [key]: freeIds };
      } else {
        next.error =
          failureMessage(res, t("chat:models.unavailable"), {
            network: t("chat:models.unreachable_short"),
          }) ?? t("chat:models.unreachable_short");
      }
    } finally {
      if (sessionActive()) {
        pickerConnState.value = { ...pickerConnState.value, [key]: next };
        pickerConnLoading.value = { ...pickerConnLoading.value, [key]: false };
      }
    }
    if (!builtinAllowed.value && !chosenConnector()) firstAllowedConnector();
  }

  function retryConnModels(connId: ConnectorId): void {
    void loadConnModels(connId, { force: true });
  }

  function isConnModelLoaded(connId: ConnectorId, m: string): boolean {
    return pickerConnState.value[String(connId)]?.statuses[m] === "loaded";
  }

  // Direct persistence: a watch does not fire when the value does not change ('' → '').
  function pickLocalModel(m: string): void {
    selectedModel.value = m;
    chooseConnector("");
    store("selected_connector", "");
    store("selected_model", m);
    showModelManager.value = false;
    try {
      ctx.announce?.(t("chat:models.announce_selected", { model: m }));
    } catch (err) {
      log.debug("[chat] announcer unavailable", err);
    }
  }

  function pickConnectorModel(conn: ModelConnector, model: string, opts?: { silent?: boolean }): void {
    selectedModel.value = model;
    chooseConnector(conn.id);
    store("selected_connector", String(conn.id));
    store("selected_model", model);
    store("selected_conn_model", model);
    if (opts?.silent) return;
    showModelManager.value = false;
    try {
      ctx.announce?.(
        t("chat:models.announce_via", { model, server: conn.label || conn.provider_type || "" }),
      );
    } catch (err) {
      log.debug("[chat] announcer unavailable", err);
    }
  }

  const selectedConnectorObj = computed(() => {
    const id = chosenConnector();
    if (!id) return null;
    return pickerConnectors.value.find((c) => String(c.id) === String(id)) || null;
  });
  const noEngineAllowed = computed(
    () => connectorsLoaded.value && !builtinAllowed.value && pickerConnectors.value.length === 0,
  );
  const selectedModelLabel = computed(() => {
    const m = selectedModel.value;
    if (m) return m;
    if (noEngineAllowed.value) return t("chat:models.no_server");
    return knownModelList.value ? t("chat:models.no_model") : "";
  });

  // Metadata of the chosen server, read by the sampling panel and the context gauge.
  function refreshEngineMeta(): void {
    if (!selectedEngineMeta) return;
    const c = selectedConnectorObj.value;
    if (!c) {
      const m = builtinEngine.value;
      selectedEngineMeta.value = {
        key: "builtin",
        llamacpp: !m || m.type === "llamacpp",
        context: !m || m.context,
        label: "",
        loaded: (activeModelIds.value || []).slice(),
        n_ctx: 0,
      };
      return;
    }
    const st = pickerConnState.value[String(c.id)];
    const type = st?.providerType || c.provider_type || "";
    const llama = type === "llamacpp";
    const statusMap = st?.statuses || {};
    const loadedIds = Object.keys(statusMap).filter((k) => statusMap[k] === "loaded");
    if (llama && st?.ok && !st.router)
      for (const m of pickerConnModels.value[String(c.id)] || []) loadedIds.push(m);
    const key = "conn:" + c.id;
    const ck = key + "|" + selectedModel.value;
    const context = llama || !!st?.engine?.context;
    selectedEngineMeta.value = {
      key,
      llamacpp: llama,
      providerType: type,
      context,
      label: c.label || c.provider_type || "",
      loaded: loadedIds,
      n_ctx: ctxModels[ck] || st?.nCtx || 0,
    };
    if (
      context &&
      selectedModel.value &&
      loadedIds.includes(selectedModel.value) &&
      !ctxModels[ck] &&
      !st?.nCtx
    )
      void readConnCtx(key, selectedModel.value);
  }

  async function readConnCtx(engineKey: string, modelId: string): Promise<void> {
    const ck = engineKey + "|" + modelId;
    if (ctxInProgress.has(ck)) return;
    ctxInProgress.add(ck);
    try {
      const res = await http.request(
        "/api/llm/models/" + encodeURIComponent(modelId) + "/props?engine=" + encodeURIComponent(engineKey),
        {},
        { schema: schemaBody },
      );
      if (res.type === "ok") {
        const n = nCtxOf(res.value);
        if (n > 0) {
          ctxModels[ck] = n;
          refreshEngineMeta();
        }
      }
    } finally {
      ctxInProgress.delete(ck);
    }
  }

  watch(
    [
      () => chosenConnector() ?? "",
      selectedModel,
      pickerConnectors,
      pickerConnState,
      pickerConnModels,
      activeModelIds,
      builtinEngine,
    ],
    refreshEngineMeta,
    { immediate: true },
  );

  // `/props` of llama.cpp (per slot), or the window announced by vLLM and SGLang (`n_ctx`, `max_model_len`).
  function nCtxOf(d: unknown): number {
    if (!isObject(d)) return 0;
    const g = d["default_generation_settings"];
    return (isObject(g) && Number(g["n_ctx"])) || Number(d["n_ctx"]) || Number(d["max_model_len"]) || 0;
  }

  // Model window read once per load, not at each poll.
  async function readModelCtx(modelId: string): Promise<void> {
    if (!modelId) return;
    if (!isConsoleMode()) {
      const res = await http.request(
        "/api/llm/models/" + encodeURIComponent(modelId) + "/props",
        {},
        { schema: schemaBody },
      );
      if (res.type === "ok") {
        const n = nCtxOf(res.value);
        if (n > 0) {
          ctxModels[modelId] = n;
          const h = llmHealth.value;
          if (h) llmHealth.value = { ...h, props: { ...h.props, n_ctx: n } };
        }
      }
    }
    ctxInProgress.delete(modelId);
  }

  // An empty list during an engine restart does not erase the known catalogue.
  function _applyModelData(json: unknown): void {
    if (!isObject(json)) return;
    if (json["allowed"] === false) {
      builtinAllowed.value = false;
      availableModels.value = [];
      activeModelIds.value = [];
      llmHealth.value = null;
      if (!chosenConnector()) firstAllowedConnector();
      return;
    }
    const engineInfo = readEngine(json["moteur"]);
    if (engineInfo) builtinEngine.value = engineInfo;
    const incoming = strings(json["models"]);
    if (incoming.length === 0 && Array.isArray(availableModels.value) && availableModels.value.length > 0)
      return;
    availableModels.value = incoming;
    const loadedIds: string[] = [];
    const withStatus = json["models_with_status"];
    const legacy = json["models_loaded"];
    if (Array.isArray(withStatus)) {
      const failures: string[] = [];
      const visionList: string[] = [];
      for (const m of withStatus as unknown[]) {
        if (!isObject(m) || typeof m["id"] !== "string" || !m["id"]) continue;
        if (m["status"] === "loaded") loadedIds.push(m["id"]);
        if (m["status"] === "failed") failures.push(m["id"]);
        if (m["vision"] === true) visionList.push(m["id"]);
      }
      failedModelIds.value = failures;
      visionModels.value = visionList;
    } else if (Array.isArray(legacy)) {
      for (const m of legacy as unknown[]) {
        const id = isObject(m) ? m["id"] || m["model"] || m["name"] : m;
        if (typeof id === "string" && id) loadedIds.push(id);
      }
    }
    activeModelIds.value = [...new Set(loadedIds)];
    const kv = readKv(json["kv_cache"]) ?? { used: 0, total: 0, pct: 0 };
    const engineType = (engineInfo ?? builtinEngine.value)?.type;
    const health: LlmHealth = {
      server_reachable: json["server_reachable"],
      status: json["status"],
      kv_cache: kv,
      props: isObject(json["props"]) ? (json["props"] as LlmHealth["props"]) : {},
      load: readLoad(json["charge"]),
      kvIsWindow: engineType === undefined || engineType === "llamacpp",
    };
    if (health.kv_cache.total > 0)
      health.kv_cache.pct = Math.round((health.kv_cache.used / health.kv_cache.total) * 100) || 0;
    const mid = loadedIds[0];
    if (mid) {
      const nCtx = Number(health.props.n_ctx) || 0;
      if (ctxModels[mid]) health.props.n_ctx = ctxModels[mid];
      else if (!nCtx && !ctxInProgress.has(mid)) {
        ctxInProgress.add(mid);
        void readModelCtx(mid);
      } else if (nCtx > 0) ctxModels[mid] = nCtx;
    }
    llmHealth.value = health;
    // Active connector: the chosen model belongs to it, the local poll does not touch it.
    if (chosenConnector()) return;
    const saved = readStored("selected_model");
    if (!selectedModel.value) {
      if (saved && availableModels.value.includes(saved)) selectedModel.value = saved;
      else selectedModel.value = activeModelIds.value[0] || availableModels.value[0] || "";
      if (selectedModel.value) store("selected_model", selectedModel.value);
    }
    // The chosen model stays selected even if not loaded: it loads on send.
    if (selectedModel.value && !availableModels.value.includes(selectedModel.value)) {
      selectedModel.value = activeModelIds.value[0] || availableModels.value[0] || "";
      if (selectedModel.value) store("selected_model", selectedModel.value);
    }
  }

  async function loadAvailableModels(): Promise<void> {
    if (isConsoleMode()) return;
    if (!connectorsSeeded) {
      connectorsSeeded = true;
      void loadLlmConnectors();
    }
    modelsLoading.value = true;
    modelsError.value = "";
    const res = await http.request("/api/llm/models", {}, { schema: schemaBody });
    if (res.type === "ok") _applyModelData(res.value);
    else
      modelsError.value =
        failureMessage(res, t("chat:models.list_load_failed"), {
          network: t("chat:models.unreachable"),
        }) ?? "";
    modelsLoading.value = false;
    knownModelList.value = true;
  }

  function optionsMenu(): HTMLElement[] {
    const root = document.querySelector("[data-model-manager]");
    return root ? Array.from(root.querySelectorAll<HTMLElement>('[role="option"]')) : [];
  }

  // Picker open: connector states refresh (TTL respected).
  let menuPoll: ReturnType<typeof setInterval> | null = null;
  watch(showModelManager, (open) => {
    if (menuPoll) {
      clearInterval(menuPoll);
      menuPoll = null;
    }
    if (open) menuPoll = setInterval(() => void loadLlmConnectors(), 5000);
  });
  onScopeDispose(() => {
    if (menuPoll) clearInterval(menuPoll);
  });

  function toggleModelMenu(): void {
    showModelManager.value = !showModelManager.value;
    if (!showModelManager.value) return;
    void loadAvailableModels();
    void loadLlmConnectors();
    void nextTick(() => {
      const opts = optionsMenu();
      const current = opts.find((el) => el.getAttribute("aria-selected") === "true");
      (current || opts[0])?.focus();
    });
  }

  function onModelMenuKeydown(e: KeyboardEvent): void {
    const opts = optionsMenu();
    if (e.key === "Escape") {
      e.preventDefault();
      showModelManager.value = false;
      document.querySelector<HTMLElement>("[data-model-manager] > button")?.focus();
      return;
    }
    if (!opts.length) return;
    const cur = opts.indexOf(document.activeElement as HTMLElement);
    const go = (i: number): void => {
      e.preventDefault();
      opts[i]?.focus();
    };
    if (e.key === "ArrowDown") go((cur + 1 + opts.length) % opts.length);
    else if (e.key === "ArrowUp") go((cur - 1 + opts.length) % opts.length);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(opts.length - 1);
  }

  function isModelFailed(modelId: string): boolean {
    return failedModelIds.value.includes(modelId);
  }

  function isModelLoaded(modelId: string): boolean {
    if (!modelId || !activeModelIds.value) return false;
    return activeModelIds.value.includes(modelId);
  }

  async function toggleLlmModel(modelId: string): Promise<void> {
    if (!modelId || isLoadingModel.value || !builtinLoadable.value) return;
    if (isModelLoaded(modelId)) await unloadLlmModel(modelId);
    else await loadLlmModel(modelId);
  }

  // Token: a stale reply does not close the window of another model.
  let propsSeq = 0;
  async function fetchModelProps(modelId: string, engineKey?: string): Promise<void> {
    if (!modelId || isConsoleMode()) return;
    const mine = ++propsSeq;
    modelPropsLoading.value = true;
    modelPropsData.value = null;
    showModelProps.value = true;
    const res = await http.request(
      "/api/llm/models/" +
        encodeURIComponent(modelId) +
        "/props" +
        (engineKey && engineKey !== "builtin" ? "?engine=" + encodeURIComponent(engineKey) : ""),
      {},
      { schema: schemaBody },
    );
    if (mine !== propsSeq) return;
    if (res.type === "ok") modelPropsData.value = res.value;
    else {
      showModelProps.value = false;
      const message = failureMessage(res, t("chat:models.props_failed"));
      if (message !== null) showToast(message, "error");
    }
    modelPropsLoading.value = false;
  }

  async function probeStatus(modelId: string, expectLoaded: boolean, maxMs = 120000): Promise<boolean> {
    const limit = Date.now() + maxMs;
    const mine = pollGen;
    while (Date.now() < limit) {
      await sleep(2000);
      if (mine !== pollGen) return false;
      const res = await http.request("/api/llm/models", {}, { schema: schemaBody });
      if (res.type === "ok") {
        const json = res.value;
        const list =
          isObject(json) && Array.isArray(json["models_with_status"]) ? json["models_with_status"] : [];
        const target = (list as unknown[]).find((m) => isObject(m) && m["id"] === modelId);
        if (isObject(target) && (target["status"] === "loaded") === expectLoaded) return true;
      }
    }
    return false;
  }

  // Real load progress (cosmetic: the end is still set by the status poll).
  function trackLoad(modelId: string, engineKey?: string): () => void {
    modelLoadPct.value = null;
    modelLoadStage.value = "";
    let es: EventSource;
    try {
      es = new EventSource(
        "/api/llm/models/load-progress?model_id=" +
          encodeURIComponent(modelId) +
          (engineKey && engineKey !== "builtin" ? "&engine=" + encodeURIComponent(engineKey) : ""),
      );
    } catch (err) {
      log.warn("[chat] model load event source unavailable", err);
      return () => undefined;
    }
    const close = (): void => {
      try {
        es.close();
      } catch (err) {
        log.debug("[chat] event source already closed", err);
      }
    };
    es.onmessage = (ev: MessageEvent<string>) => {
      let d: unknown;
      try {
        d = JSON.parse(ev.data);
      } catch (err) {
        log.debug("[chat] model load event not JSON", err);
        return;
      }
      if (!isObject(d) || d["supported"] === false || d["done"]) {
        if (isObject(d) && d["done"] && d["loaded"] === true) modelLoadPct.value = 100;
        close();
        return;
      }
      if (typeof d["pct"] === "number") modelLoadPct.value = d["pct"];
      if (typeof d["stage"] === "string") modelLoadStage.value = d["stage"];
    };
    es.onerror = close;
    return () => {
      close();
      modelLoadPct.value = null;
      modelLoadStage.value = "";
    };
  }

  /** JSON body of a server refusal (`{error}` or `{detail}`), or nothing. */
  function rawRefusal(res: ApiResult<unknown>): Obj {
    return "error" in res && isObject(res.error.raw) ? res.error.raw : {};
  }

  function modelError(data: unknown, fallback: string): string {
    const d = isObject(data) ? data : {};
    return String(d["error"] || d["hint"] || fallback);
  }

  /** Failure of a load or unload: the screen message, nothing if the session ended. */
  function reportModel(res: ApiResult<unknown>, fallback: string): void {
    const message = failureMessage(res, fallback);
    if (message !== null) showToast(message, "error");
  }

  async function loadLlmModel(modelId: string): Promise<void> {
    if (!modelId) return;
    pollGen++;
    isLoadingModel.value = modelId;
    modelLoadingId.value = modelId;
    const stopTrack = trackLoad(modelId);
    try {
      const res = await http.request(
        "/api/llm/models/load",
        { method: "POST" },
        { json: { model_path: modelId }, schema: schemaBody },
      );
      if (res.type === "ok") {
        const data = res.value;
        if (isObject(data) && data["ok"]) {
          showToast(t("chat:models.loading"), "info");
          if (await probeStatus(modelId, true)) {
            showToast(t("chat:models.loaded"));
            if (!activeModelIds.value.includes(modelId)) activeModelIds.value.push(modelId);
            // Loading a local model selects it and returns to the local engine.
            selectedModel.value = modelId;
            chooseConnector("");
            store("selected_model", modelId);
            store("selected_connector", "");
            void readModelCtx(modelId);
          } else showToast(t("chat:models.timeout"), "warning");
        } else showToast(modelError(data, t("chat:models.failed")), "error");
      } else reportModel(res, t("chat:models.load_failed"));
    } finally {
      stopTrack();
      modelLoadingId.value = "";
      isLoadingModel.value = false;
      void loadAvailableModels();
    }
  }

  async function unloadLlmModel(modelId: string): Promise<void> {
    if (!modelId) return;
    if (
      !(await openConfirm(
        t("chat:models.unload_title", { model: modelId }),
        t("chat:models.unload_text"),
        false,
        t("chat:models.unload"),
      ))
    )
      return;
    pollGen++;
    isLoadingModel.value = modelId;
    // The bar belongs to the load: nothing to show during an unload.
    modelLoadPct.value = null;
    modelLoadStage.value = "";
    showToast(t("chat:models.waiting_requests"), "info");
    try {
      const res = await http.request(
        "/api/llm/models/unload",
        { method: "POST" },
        { json: { model_id: modelId }, schema: schemaBody },
      );
      if (res.type === "ok") {
        const data = res.value;
        if (isObject(data) && data["ok"]) {
          showToast(t("chat:models.unloading"), "info");
          if (await probeStatus(modelId, false)) {
            showToast(t("chat:models.unloaded"));
            activeModelIds.value = activeModelIds.value.filter((id) => id !== modelId);
            delete ctxModels[modelId];
            ctxInProgress.delete(modelId);
          } else showToast(t("chat:models.timeout"), "warning");
        } else showToast(modelError(data, t("chat:models.unsupported")), "warning");
      } else reportModel(res, t("chat:models.unload_failed"));
    } finally {
      isLoadingModel.value = false;
      void loadAvailableModels();
    }
  }

  async function probeConnStatus(
    connId: ConnectorId,
    modelId: string,
    expectLoaded: boolean,
    maxMs = 120000,
  ): Promise<boolean> {
    const limit = Date.now() + maxMs;
    const mine = pollGen;
    while (Date.now() < limit) {
      await sleep(2000);
      if (mine !== pollGen) return false;
      await loadConnModels(connId, { force: true });
      const v = pickerConnState.value[String(connId)]?.statuses[modelId];
      if (v !== undefined && (v === "loaded") === expectLoaded) return true;
    }
    return false;
  }

  async function toggleConnModel(conn: ModelConnector | null, modelId: string): Promise<void> {
    if (!conn || !modelId || isLoadingModel.value) return;
    const engine = "conn:" + conn.id;
    const isLoaded = isConnModelLoaded(conn.id, modelId);
    if (
      isLoaded &&
      !(await openConfirm(
        t("chat:models.unload_title", { model: modelId }),
        t("chat:models.unload_text_on", { server: conn.label || conn.provider_type || "" }),
        false,
        t("chat:models.unload"),
      ))
    )
      return;
    pollGen++;
    isLoadingModel.value = engine + "|" + modelId;
    let stopTrack: () => void = () => undefined;
    if (!isLoaded) {
      modelLoadingId.value = modelId;
      stopTrack = trackLoad(modelId, engine);
    }
    try {
      const res = await http.request(
        "/api/llm/models/" + (isLoaded ? "unload" : "load"),
        { method: "POST" },
        {
          json: isLoaded ? { model_id: modelId, engine } : { model_path: modelId, engine },
          schema: schemaBody,
        },
      );
      const d = res.type === "ok" ? (isObject(res.value) ? res.value : {}) : rawRefusal(res);
      if (res.type === "ok" && d["ok"]) {
        const ready = await probeConnStatus(conn.id, modelId, !isLoaded);
        if (!ready) showToast(t("chat:models.timeout"), "warning");
        else if (!isLoaded) {
          showToast(t("chat:models.loaded"));
          pickConnectorModel(conn, modelId, { silent: true });
        } else showToast(t("chat:models.unloaded"));
      } else if (
        res.type === "ok" ||
        res.type === "forbidden" ||
        res.type === "rejected" ||
        res.type === "conflict"
      ) {
        const level = res.type === "forbidden" ? "warning" : "error";
        const text = String(d["error"] || d["detail"] || t("chat:models.failed"));
        showToast(text, level);
      } else reportModel(res, isLoaded ? t("chat:models.unload_failed") : t("chat:models.load_failed"));
    } finally {
      stopTrack();
      modelLoadingId.value = "";
      isLoadingModel.value = false;
      void loadConnModels(conn.id, { force: true });
    }
  }

  // Never a persisted empty string: a transient clear keeps the preference.
  watch(selectedModel, (val) => {
    if (!val) return;
    store("selected_model", val);
    if (chosenConnector()) store("selected_conn_model", val);
  });
  if (selectedConnector)
    watch(selectedConnector, (val) => store("selected_connector", val ? String(val) : ""));

  return {
    modelLoadPct,
    modelLoadStage,
    modelLoadingId,
    loadAvailableModels,
    isModelLoaded,
    isModelFailed,
    visionModels,
    toggleLlmModel,
    loadLlmModel,
    unloadLlmModel,
    fetchModelProps,
    fmtPropVal,
    kvColor,
    kvTextClass,
    kvDimClass,
    kvBarClass,
    _applyModelData,
    modelsLoading,
    modelsError,
    toggleModelMenu,
    onModelMenuKeydown,
    pickerConnectors,
    pickerConnModels,
    pickerConnFree,
    pickerConnLoading,
    pickerConnState,
    loadLlmConnectors,
    pickLocalModel,
    pickConnectorModel,
    retryConnModels,
    isConnModelLoaded,
    toggleConnModel,
    selectedModelLabel,
    builtinAllowed,
    canManageModels,
    noEngineAllowed,
    builtinEngine,
    builtinLoading: builtinLoadable,
  };
}
