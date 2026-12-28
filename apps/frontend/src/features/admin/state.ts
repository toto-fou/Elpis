// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/state.ts — console state shared between families (page, edited configuration, saved blocks, accounts), links between families and dotted-path helpers. */
import { DEFAUTS_REGLAGES_AGENTS, DEFAUTS_REGLAGES_JOBS, DEFAUTS_SEUILS_DISQUE } from "@elpis/contracts";
import type {
  CompressionConfig,
  CompteConsole,
  ConfigExecuteurs,
  ReglagesAgents,
  ReglagesJobs,
  SeuilsDisque,
  RoutinesSettings,
} from "@elpis/contracts";

import type { HttpClient } from "../../platform/http/client";
import type { ConfigAdmin } from "./config";
import type { NavAdmin } from "./registry";
import { defaultRoutinesSettings } from "./routines";
import type { DownloadOptions } from "./transfers";
import type { CtxAdmin, RefsAdmin, VueApi } from "./types";

export type BlockId = "config" | "compression" | "allowed" | "exec" | "agents" | "routines" | "audit";
export const BLOCK_IDS: readonly BlockId[] = [
  "config",
  "compression",
  "allowed",
  "exec",
  "agents",
  "routines",
  "audit",
];

type OwnSnapshots = Record<BlockId, string | null>;

export interface EditedNetworkProfile {
  id: string;
  name: string;
  mode: string;
  description?: string;
  ips: (string | number)[];
  domains: (string | number)[];
  ports: (string | number)[];
  dns: (string | number)[];
  /** Protections of an open profile; absent: not ticked. */
  block_metadata?: boolean;
  block_lan?: boolean;
  block_host?: boolean;
  /** Git rule of the profile (`all` if absent) and servers chosen (`host[:port][/organization]`). */
  git_access?: string;
  git_servers?: string[];
  _uid: string;
  /** Id at load (or at the last save): the profile's accounts are attached to it. */
  _loadedId: string;
  _open: boolean;
  /** Tab of the "What the sandboxes see" panel: graph, table or rules. */
  _tab: string;
  _portsMode: string;
  _draft: Record<string, string>;
  _err: Record<string, string>;
  [key: string]: unknown;
}

/** Background task settings: the type and the defaults come from the contract. */
type ConfigJobs = ReglagesJobs;
export const DEFAULT_JOBS: Readonly<ConfigJobs> = DEFAUTS_REGLAGES_JOBS;
/** Disk space thresholds of the sandboxes (alert, refusal): the type and the defaults come from the contract. */
export const DEFAULT_DISK: Readonly<SeuilsDisque> = DEFAUTS_SEUILS_DISQUE;

export interface SystemPrompt {
  category: string;
  size_chars?: number;
  mtime?: number;
  exists?: boolean;
  modified?: boolean;
  [key: string]: unknown;
}

/** Functions of a family called by another; filled in at composition, read at call time. */
export interface AdminLinks {
  goAdminPage(id: string, tab?: string): Promise<boolean>;
  adminConfirmLeave(): Promise<boolean>;
  adminDirtyCount(): number;
  markAdminStoreClean(id: BlockId): void;
  adminChangeLabel(c: { store: string; path: string }): string;
  storeSnapshot(id: BlockId): string | null;
  loadOverview(refresh?: boolean): Promise<void>;
  overviewShortcut(kind: string): Promise<void>;
  restartServer(): Promise<void>;
  downloadBackup(scope?: string): Promise<void>;
  revokeAllSessions(): Promise<void>;
  focusAdminTitle(): void;
  loadRestartStatus(): Promise<void>;
  loadAdminConfig(type: string): Promise<void>;
  saveConfigStore(force?: boolean): Promise<boolean>;
  loadCompressionCfg(): Promise<void>;
  saveCompressionCfg(): Promise<boolean>;
  loadAdminLlmConnectors(): Promise<void>;
  loadEngineReport(): Promise<void>;
  saveAdmAllowed(): Promise<boolean>;
  loadExecConfig(): Promise<void>;
  saveExecConfig(): Promise<boolean>;
  execConfigPayload(): Record<string, unknown>;
  loadAgentsConfig(): Promise<void>;
  saveAgentsConfig(): Promise<boolean>;
  loadRoutinesConfig(): Promise<void>;
  saveRoutinesConfig(): Promise<boolean>;
  loadAuditStatus(): Promise<void>;
  saveAuditSettings(): Promise<boolean>;
  savePrompt(): Promise<boolean | undefined>;
  reloadPrompt(): Promise<void>;
  loadSecurityOverview(): Promise<void>;
  loadHttpsStatus(): Promise<void>;
  loadVoiceModels(section: "stt" | "tts"): Promise<void>;
  loadImageModels(): Promise<void>;
  loadAdminStats(): Promise<void>;
  loadUsers(notify?: boolean): Promise<void>;
  loadAdmLlmAccessOptions(force?: boolean): Promise<void>;
  loadRecentLogs(): Promise<void>;
  onEngineSelect(): void;
  destroyAllCharts(): void;
  downloadWithModal(
    url: string,
    title: string,
    fallback: string,
    pending?: string,
    options?: DownloadOptions,
  ): Promise<void>;
}

/** Host common to all the console families. */
export interface BaseAdmin {
  readonly http: HttpClient;
  readonly vue: VueApi;
  readonly refs: RefsAdmin;
  readonly ctx: CtxAdmin;
  readonly nav: NavAdmin;
  readonly e: ReturnType<typeof createAdminState>;
  readonly links: AdminLinks;
  readonly isAdmin: () => boolean;
}

export interface DisplayedGroup {
  id: number;
  name: string;
  description: string | null;
  created_at?: number;
  member_count: number;
  llm_engine_keys: string[] | null;
  llm_can_manage_models: boolean | null;
}

const defaultExecConfig = () => ({
  image: "elpis/sandbox:1.0.0",
  limits: { memory_mb: 2048, cpu_quota_pct: 100, pids_max: 512, timeout_s: 600 } as Record<string, unknown>,
  force_user_docker: false,
  idle_kill_hours: 24,
  network_profiles: [] as EditedNetworkProfile[],
  exec_user: "10001:10001",
  runtime: "",
  extra_run_args: [] as string[],
  allow_sudo: true,
  jobs: { ...DEFAULT_JOBS },
  disk: { ...DEFAULT_DISK },
});
export type EditedExecConfig = ReturnType<typeof defaultExecConfig>;

export function createAdminState(vue: VueApi) {
  const { ref } = vue;
  return {
    adminTab: ref("overview"),
    /** Tab chosen per tabbed page (absent = landing tab). */
    adminTabs: ref<Record<string, string>>({}),
    adminMeOpen: ref(false),
    adminChangesOpen: ref(false),
    dashMenu: ref<string | null>(null),
    restartPaths: ref(new Set<string>()),
    restartPending: ref<string[]>([]),
    configForm: ref<ConfigAdmin | null>(null),
    adminPristine: ref<OwnSnapshots>({
      config: null,
      compression: null,
      allowed: null,
      exec: null,
      agents: null,
      routines: null,
      audit: null,
    }),
    compressionCfg: ref<CompressionConfig | null>(null),
    admLlmAllowed: ref<string[]>([]),
    execConfig: ref(defaultExecConfig()),
    /** Subagent settings (`/api/admin/agents`); contract defaults until the core has answered. */
    agentsConfig: ref<ReglagesAgents>(JSON.parse(JSON.stringify(DEFAUTS_REGLAGES_AGENTS)) as ReglagesAgents),
    routinesConfig: ref<RoutinesSettings>(defaultRoutinesSettings()),
    /** Security log retention edited by the bar (the freeze and the test go outside the bar). */
    auditForm: ref<{ retention_days: number; forwarding_expected: boolean } | null>(null),
    promptsEditorDirty: ref(false),
    promptsSelected: ref(""),
    usersList: ref<CompteConsole[]>([]),
    usersNetProfiles: ref<ConfigExecuteurs["network_profiles"]>([]),
    usersDesktopTargets: ref<{ name: string; os: string; access: string; allowed_users: string[] }[]>([]),
    groupsList: ref<DisplayedGroup[]>([]),
    isSavingAdminConfig: ref(false),
    engineSel: ref("__local__"),
    /** Copy of what is on disk, base of the field-by-field PATCH (outside reactivity). */
    configRaw: {} as Record<string, unknown>,
  };
}

// ── Dotted paths ─────────────────────────────────────────────────────────
type TreeNode = Record<string, unknown>;
const isNode = (v: unknown): v is TreeNode => typeof v === "object" && v !== null && !Array.isArray(v);

/** Leaves of a JSON object: an object unfolds, everything else (array, scalar, null) is a leaf. */
export function flatten(
  obj: unknown,
  prefix = "",
  output: Record<string, unknown> = {},
): Record<string, unknown> {
  if (isNode(obj)) {
    for (const k of Object.keys(obj)) flatten(obj[k], prefix ? prefix + "." + k : k, output);
  } else if (prefix) {
    output[prefix] = obj;
  }
  return output;
}

export interface ChangedLeaf {
  path: string;
  before: unknown;
  after: unknown;
  removed: boolean;
}

const jsonOuIndefini = (v: unknown): string => (v === undefined ? "undefined" : JSON.stringify(v));

/** Leaves that differ between two documents. */
export function diffLeaves(before: unknown, after: unknown): ChangedLeaf[] {
  const a = flatten(before ?? {});
  const b = flatten(after ?? {});
  const output: ChangedLeaf[] = [];
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (jsonOuIndefini(a[k]) !== jsonOuIndefini(b[k]))
      output.push({ path: k, before: a[k], after: b[k], removed: !(k in b) });
  }
  return output;
}

export function readPath(obj: unknown, path: string): { found: boolean; value: unknown } {
  let cur: unknown = obj;
  for (const k of String(path).split(".")) {
    if (!isNode(cur) || !(k in cur)) return { found: false, value: undefined };
    cur = cur[k];
  }
  return { found: true, value: cur };
}

export function writePath(obj: unknown, path: string, value: unknown): void {
  const parts = String(path).split(".");
  let cur = obj as TreeNode;
  for (const k of parts.slice(0, -1)) {
    const next = cur[k];
    if (!isNode(next)) cur[k] = {};
    cur = cur[k] as TreeNode;
  }
  const last = parts[parts.length - 1] ?? "";
  if (value === undefined) delete cur[last];
  else
    cur[last] = value && typeof value === "object" ? (JSON.parse(JSON.stringify(value)) as unknown) : value;
}
