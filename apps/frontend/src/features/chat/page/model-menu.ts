// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/page/model-menu.ts — model menu: readable name from the id, groups per server with their state, rows with known capabilities, state as text and actions, search. */
import { formatNumber } from "../../../platform/format";
import { t } from "../../../platform/i18n";
import type { TextKey } from "../../../platform/i18n";
import { fmtTokenCount } from "../../../utils/pure-utils";
import type { LlmConnector, ModelsDomain } from "./types";

const EXTENSION = /\.(?:gguf|bin|safetensors)$/i;
const SHARD = /-\d{5}-of-\d{5}$/i;
const QUANTIZATION =
  /^(?:i?q\d+(?:_[a-z0-9]+)*|b?f16|f32|fp(?:4|8|16)|int[48]|awq|gptq|gguf|mlx|exl2|nf4|\d+bit)$/i;
const DROPPED: ReadonlySet<string> = new Set(["instruct", "it", "latest", "hf"]);
const BRANDS: Readonly<Record<string, string>> = {
  deepseek: "DeepSeek",
  gpt: "GPT",
  glm: "GLM",
  oss: "OSS",
  vl: "VL",
  moe: "MoE",
  llava: "LLaVA",
  minicpm: "MiniCPM",
  internlm: "InternLM",
  smollm: "SmolLM",
  olmo: "OLMo",
};

function readableWord(word: string): string {
  const low = word.toLowerCase();
  const brand = BRANDS[low];
  if (brand) return brand;
  if (/^\d+x\d+(?:\.\d+)?[bm]$/i.test(word)) return low.slice(0, -1) + low.slice(-1).toUpperCase();
  if (/^(?:a?\d+(?:\.\d+)?[kmbt]|[rvk]\d+(?:\.\d+)?)$/i.test(word)) return word.toUpperCase();
  return word === low ? word.charAt(0).toUpperCase() + word.slice(1) : word;
}

/** "qwen3-coder-30b-a3b-instruct-q4_k_m" becomes "Qwen3 Coder 30B A3B"; the raw id if nothing is left. */
export function readableName(id: string): string {
  const base = (id.split("/").pop() ?? "")
    .replace(EXTENSION, "")
    .replace(SHARD, "")
    .replace(/\.(?=i?q\d)/i, "-");
  const words = base
    .split(/[-\s:]+/)
    .filter((m) => m && !QUANTIZATION.test(m))
    .flatMap((m) => m.split("_"))
    .filter((m) => m && !DROPPED.has(m.toLowerCase()));
  return words.map(readableWord).join(" ") || id;
}

/** "32 k" for 32 768 (multiple of 1 024), "200 k" for 200 000. */
export function contextSize(n: number): string {
  if (n >= 1048576 && n % 1048576 === 0) return `${n / 1048576} M`;
  if (n >= 1024 && n % 1024 === 0) return `${n / 1024} k`;
  return fmtTokenCount(n);
}

interface Capability {
  label: string;
  title: string;
}

interface KnownCapabilities {
  context?: number;
  thinking?: boolean;
  vision?: boolean;
  free?: boolean;
}

/** Only what the server said about the model; nothing is guessed. */
export function capabilities(c: KnownCapabilities): Capability[] {
  const out: Capability[] = [];
  if (c.thinking)
    out.push({
      label: t("chat:page.model_menu.cap.thinking"),
      title: t("chat:page.model_menu.cap.thinking_title"),
    });
  if (c.vision)
    out.push({
      label: t("chat:page.model_menu.cap.vision"),
      title: t("chat:page.model_menu.cap.vision_title"),
    });
  if (c.context && c.context > 0)
    out.push({
      label: contextSize(c.context),
      title: t("chat:page.model_menu.cap.context_title", { n: formatNumber(c.context) }),
    });
  if (c.free)
    out.push({
      label: t("chat:page.model_menu.cap.free"),
      title: t("chat:page.model_menu.cap.free_title"),
    });
  return out;
}

type ModelState = "charge" | "disponible" | "echec" | "chargement" | "dechargement" | "inconnu";

export const STATE_LABELS: Readonly<Record<ModelState, TextKey>> = {
  charge: "chat:page.model_menu.state.loaded",
  disponible: "chat:page.model_menu.state.available",
  echec: "chat:page.model_menu.state.failed",
  chargement: "common:states.loading",
  dechargement: "chat:page.model_menu.state.unloading",
  inconnu: "chat:page.model_menu.state.unknown",
};

export interface ModelAction {
  id: "fiche" | "charger" | "decharger";
  label: TextKey;
  icon: string;
}

const DETAILS: ModelAction = { id: "fiche", label: "chat:page.model_menu.action.details", icon: "ph-info" };
const LOAD: ModelAction = { id: "charger", label: "chat:page.model_menu.action.load", icon: "ph-play" };
const UNLOAD: ModelAction = {
  id: "decharger",
  label: "chat:page.model_menu.action.unload",
  icon: "ph-eject",
};

export interface ModelRow {
  key: string;
  id: string;
  name: string;
  connector: LlmConnector | null;
  chosen: boolean;
  state: ModelState;
  capabilities: Capability[];
  actions: ModelAction[];
  dimmed: boolean;
}

interface ServerState {
  label: TextKey | "";
  tone: "ok" | "neutre";
  retry: boolean;
}

interface ModelGroup {
  key: string;
  name: string;
  detail: string;
  connector: LlmConnector | null;
  state: ServerState;
  message: string;
  rows: ModelRow[];
}

export type MenuSource = Pick<
  ModelsDomain,
  | "selectedModel"
  | "selectedConnector"
  | "selectedEngineMeta"
  | "builtinAllowed"
  | "builtinLoading"
  | "builtinEngine"
  | "llmHealth"
  | "availableModels"
  | "modelsLoading"
  | "modelsError"
  | "isLoadingModel"
  | "modelLoadingId"
  | "pickerConnectors"
  | "pickerConnState"
  | "pickerConnModels"
  | "pickerConnFree"
  | "pickerConnLoading"
  | "visionModels"
  | "effectiveParamsData"
  | "isModelFailed"
  | "isModelLoaded"
  | "isConnModelLoaded"
>;

const ONLINE: ServerState = { label: "chat:page.model_menu.server.online", tone: "ok", retry: false };
const UNREACHABLE: ServerState = {
  label: "chat:page.model_menu.server.unreachable",
  tone: "neutre",
  retry: true,
};
const UNKNOWN: ServerState = { label: "", tone: "neutre", retry: false };

function inMotion(s: MenuSource, key: string, id: string): ModelState | null {
  if (s.isLoadingModel !== key) return null;
  return s.modelLoadingId === id ? "chargement" : "dechargement";
}

const thinks = (s: MenuSource): boolean =>
  s.effectiveParamsData?.supports_thinking === true && s.effectiveParamsData.model_id === s.selectedModel;

function builtinGroup(s: MenuSource): ModelGroup {
  const health = s.llmHealth;
  const nCtx = Number(health?.props?.n_ctx) || 0;
  const declare = health?.props?.model;
  // The window read on /props is that of the first loaded model.
  const ctxModel = typeof declare === "string" && declare ? declare : "";
  const rows = s.availableModels.map((id): ModelRow => {
    const chosen = !s.selectedConnector && s.selectedModel === id;
    const loaded = s.isModelLoaded(id);
    const state = inMotion(s, id, id) ?? (s.isModelFailed(id) ? "echec" : loaded ? "charge" : "disponible");
    const actions: ModelAction[] = loaded ? [DETAILS] : [];
    if (s.builtinLoading) actions.push(loaded ? UNLOAD : LOAD);
    return {
      key: "builtin|" + id,
      id,
      name: readableName(id),
      connector: null,
      chosen,
      state,
      capabilities: capabilities({
        context: id === ctxModel || (!ctxModel && loaded && s.availableModels.length === 1) ? nCtx : 0,
        thinking: chosen && thinks(s),
        vision: s.visionModels.includes(id),
      }),
      actions,
      dimmed: false,
    };
  });
  const message = rows.length
    ? ""
    : s.modelsLoading
      ? t("chat:page.model_menu.loading_models")
      : s.modelsError
        ? ""
        : t("chat:page.model_menu.no_models");
  return {
    key: "builtin",
    name: t("chat:page.model_menu.builtin"),
    detail: s.modelsError || s.builtinEngine?.label || "",
    connector: null,
    state: health?.server_reachable ? ONLINE : health || s.modelsError ? UNREACHABLE : UNKNOWN,
    message,
    rows,
  };
}

function connectorRowState(s: MenuSource, conn: LlmConnector, id: string): ModelState {
  const st = s.pickerConnState[conn.id];
  const motion = inMotion(s, "conn:" + conn.id + "|" + id, id);
  if (motion) return motion;
  if (!st || st.ok === false) return "inconnu";
  const status = st.statuses?.[id];
  if (status === "loaded") return "charge";
  if (status === "loading") return "chargement";
  if (status === "failed") return "echec";
  if (status) return "disponible";
  // No inventory: llama.cpp without a router, vLLM and SGLang serve what they announce.
  return !st.router && (st.providerType === "llamacpp" || st.engine?.loading === false)
    ? "charge"
    : "disponible";
}

function connectorGroup(s: MenuSource, conn: LlmConnector): ModelGroup {
  const st = s.pickerConnState[conn.id];
  const connecting = !!s.pickerConnLoading[conn.id];
  const ids = s.pickerConnModels[conn.id] ?? [];
  const manageable = !!st?.router && !!st.canManage;
  const rows = ids.map((id): ModelRow => {
    const chosen = s.selectedConnector === conn.id && s.selectedModel === id;
    const loaded = s.isConnModelLoaded(conn.id, id);
    const actions: ModelAction[] = loaded ? [DETAILS] : [];
    if (manageable) actions.push(loaded ? UNLOAD : LOAD);
    const context = chosen ? Number(s.selectedEngineMeta?.n_ctx) || 0 : ids.length === 1 ? st?.nCtx : 0;
    return {
      key: "conn:" + conn.id + "|" + id,
      id,
      name: readableName(id),
      connector: conn,
      chosen,
      state: connectorRowState(s, conn, id),
      capabilities: capabilities({
        context,
        thinking: chosen && thinks(s),
        free: !!s.pickerConnFree[conn.id]?.[id],
      }),
      actions,
      dimmed: st?.ok === false,
    };
  });
  const state: ServerState = st
    ? st.ok === false
      ? UNREACHABLE
      : ONLINE
    : connecting
      ? { label: "chat:page.model_menu.server.connecting", tone: "neutre", retry: false }
      : UNKNOWN;
  const shared = conn.scope === "shared" ? t("chat:page.model_menu.shared") : "";
  return {
    key: "conn:" + conn.id,
    name: conn.label || conn.provider_type || t("chat:page.model_menu.server_default"),
    detail: [st?.ok === false ? st.error : "", shared, conn.base_url ?? ""].filter(Boolean).join(" · "),
    connector: conn,
    state,
    message: st && st.ok !== false && !ids.length && !connecting ? t("chat:page.model_menu.no_models") : "",
    rows,
  };
}

/** Built-in server (if allowed) then one group per connector, in server order. */
export function buildGroups(s: MenuSource): ModelGroup[] {
  const groups = s.pickerConnectors.map((c) => connectorGroup(s, c));
  return s.builtinAllowed ? [builtinGroup(s), ...groups] : groups;
}

const noAccent = (text: string): string =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

/** Rows whose name, id or server contains the query, ignoring accents and case. */
export function filterGroups(groups: readonly ModelGroup[], query: string): ModelGroup[] {
  const q = noAccent(query.trim());
  if (!q) return [...groups];
  return groups
    .map((g) => ({
      ...g,
      message: "",
      rows: g.rows.filter((l) => noAccent(`${l.name} ${l.id} ${g.name}`).includes(q)),
    }))
    .filter((g) => g.rows.length > 0);
}

/** Above this number of models, the menu offers a search. */
export const SEARCH_THRESHOLD = 6;
