// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/state.ts — console state shared between families (page, edited configuration, saved blocks, accounts), links between families and dotted-path helpers. */
import { DEFAUTS_REGLAGES_AGENTS, DEFAUTS_REGLAGES_JOBS, DEFAUTS_SEUILS_DISQUE } from "@elpis/contracts";
import type {
  CompressionConfig,
  CompteConsole,
  NetworkGroup,
  ReglagesAgents,
  ReglagesJobs,
  ReponseSondeMoteur,
  Right,
  Rights,
  RightsView,
  RoutinesSettings,
  RulesByHolder,
  schemaGroupeConsole,
  SeuilsDisque,
} from "@elpis/contracts";
import type { Ref } from "vue";
import type { z } from "zod";

import type { HttpClient } from "../../platform/http/client";
import { isObject } from "../../utils/json-read";
import type { ConfigAdmin } from "./config";
import type { EditedNetworkProfile } from "./network-view";
import type { NavAdmin } from "./registry";
import { defaultRoutinesSettings } from "./routines";
import type { BackupScope, DownloadOptions } from "./transfers";
import type { CtxAdmin, RefsAdmin, VueApi } from "./types";

/** Values edited by the pages and saved by their bar. */
export type BlockId =
  | "config"
  | "compression"
  | "engines"
  | "servers"
  | "rights"
  | "accounts"
  | "exec"
  | "agents"
  | "routines"
  | "audit"
  | "prompts";
/** A block once sent: as the server now holds it, or why it was refused (`null`: the session guard has said it). */
export type Saved = { readonly held: string | null } | { readonly refusal: string | null };

type OwnSnapshots = Record<BlockId, string | null>;

/** What the server sends in place of a key it keeps. */
export const KEPT_KEY = "********";

/** What was found at the address of a service. */
export interface Probe {
  readonly state: "busy" | "ok" | "warn" | "down";
  readonly text: string;
  readonly notes: readonly string[];
  /** All that an engine says of itself. */
  readonly reply?: ReponseSondeMoteur | undefined;
  /** Names of the tools an MCP server offers. */
  readonly tools?: readonly string[] | undefined;
}
/** What a test found, in a few words. */
export const probed = (state: Probe["state"], text = "", notes: readonly string[] = []): Probe => ({
  state,
  text,
  notes,
});
/** A key kept by the server: `draft` is what replaces it once saved, `""` to erase it. */
export interface Secret {
  readonly saved: boolean;
  /** Kept for another address. */
  readonly stale?: boolean;
  readonly draft: string | null;
  /** Can be replaced, not erased. */
  readonly lasting?: boolean;
}
/** Names a service announces: its models, or its voices. */
export interface Names {
  readonly busy: boolean;
  readonly models: readonly { readonly id: string; readonly label?: string }[];
  readonly error: string;
}

/** An engine shared with the accounts, as its row edits it. */
export interface EngineForm {
  provider_type: string;
  base_url: string;
  label: string;
  /** Masked as long as the one kept is not replaced. */
  api_key: string;
  default_model: string;
  models_json: string;
  context_window: number | null;
}

/** An MCP server shared with the accounts, as its row edits it. */
export interface ServerForm {
  name: string;
  url: string;
  type: string;
  enabled: boolean;
  auth_mode: string;
  auth_user: string;
  /** Masked as long as the one kept is not replaced. */
  auth_secret: string;
  /** Their values are never sent back: one left empty stays as it is. */
  headers: { name: string; value: string; has_value?: boolean }[];
}

/** What everyone may do on a new installation. */
export const DEFAULT_RIGHTS: Readonly<Rights> = {
  engines: ["*"],
  manage_models: true,
  images: true,
  routines: true,
  network: "",
  disk: 5120,
  machines: ["*"],
  model_choice: true,
  own_keys: [],
  office: true,
};

/** Background task settings: the type and the defaults come from the contract. */
type ConfigJobs = ReglagesJobs;
export const DEFAULT_JOBS: Readonly<ConfigJobs> = DEFAUTS_REGLAGES_JOBS;
/** Disk space thresholds of the sandboxes (alert, refusal): the type and the defaults come from the contract. */
export const DEFAULT_DISK: Readonly<SeuilsDisque> = DEFAUTS_SEUILS_DISQUE;

/** Functions of a family called by another; filled in at composition, read at call time. */
export interface AdminLinks {
  goAdminPage(id: string): Promise<boolean>;
  adminConfirmLeave(): Promise<boolean>;
  adminDirtyCount(): number;
  revealField(field: string): Promise<boolean>;
  markAdminStoreClean(id: BlockId): void;
  storeSnapshot(id: BlockId): string | null;
  loadOverview(refresh?: boolean): Promise<void>;
  openNewAccount(): Promise<void>;
  openNewEngine(): Promise<void>;
  openNewServer(): Promise<void>;
  setupUnderway(): boolean;
  restartServer(): Promise<void>;
  downloadBackup(scope: BackupScope): Promise<void>;
  revokeAllSessions(): Promise<void>;
  loadRestartStatus(): Promise<void>;
  loadAdminConfig(): Promise<void>;
  rereadConfig(): void;
  saveConfigStore(): Promise<Saved>;
  loadCompressionCfg(): Promise<void>;
  saveCompressionCfg(): Promise<Saved>;
  loadEngines(): Promise<void>;
  saveEngines(): Promise<Saved>;
  enginesTried(): Promise<unknown>;
  addEngine(): void;
  engineName(id: string): string;
  loadSharedServers(): Promise<void>;
  saveServers(): Promise<Saved>;
  serversTried(): Promise<unknown>;
  addServer(): void;
  serverName(id: string): string;
  loadRights(): Promise<void>;
  saveRights(): Promise<Saved>;
  holderName(holder: string): string;
  setRule(holder: string, right: Right, value: unknown): void;
  rightSaid(right: Right, value: unknown): string;
  loadExecConfig(): Promise<void>;
  restoreExecConfig(): void;
  saveExecConfig(): Promise<Saved>;
  execConfigPayload(): Record<string, unknown>;
  loadAgentsConfig(): Promise<void>;
  saveAgentsConfig(): Promise<Saved>;
  loadRoutinesConfig(): Promise<void>;
  saveRoutinesConfig(): Promise<Saved>;
  loadAuditStatus(): Promise<void>;
  saveAuditSettings(): Promise<Saved>;
  savePrompts(): Promise<Saved>;
  loadUsers(notify?: boolean): Promise<void>;
  saveAccounts(): Promise<Saved>;
  accountName(id: string): string;
  startAccount(): void;
  showAccount(id: number): void;
  loadGroups(): Promise<void>;
  saveGroup(asked: GroupWindow): Promise<boolean>;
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
  readonly e: AdminState;
  readonly links: AdminLinks;
  readonly isAdmin: () => boolean;
}

export type DisplayedGroup = z.infer<typeof schemaGroupeConsole>;
/** The window of a group (a new one without `id`), and the accounts that join it once it is there. */
export interface GroupWindow {
  readonly kind: "group";
  readonly id: number | null;
  name: string;
  description: string;
  readonly members: readonly number[];
}
/** What is edited of an account beside its rights. */
export interface AccountForm {
  role: "user" | "moderator" | "admin";
  /** In ascending order: a choice undone is no change. */
  groups: number[];
}

export const defaultExecConfig = () => ({
  image: "elpis/sandbox:1.0.0",
  limits: { memory_mb: 2048, cpu_quota_pct: 100, pids_max: 512, timeout_s: 600 } as Record<string, unknown>,
  force_user_docker: false,
  idle_kill_hours: 24,
  network_groups: [] as NetworkGroup[],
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
    adminChangesOpen: ref(false),
    restartPaths: ref(new Set<string>()),
    restartPending: ref<string[]>([]),
    configForm: ref<ConfigAdmin | null>(null),
    adminPristine: ref<OwnSnapshots>({
      config: null,
      compression: null,
      engines: null,
      servers: null,
      rights: null,
      accounts: null,
      exec: null,
      agents: null,
      routines: null,
      audit: null,
      prompts: "{}",
    }),
    compressionCfg: ref<CompressionConfig | null>(null),
    /** Rules of everyone, then those of the groups and the accounts that have some. */
    rights: ref<RulesByHolder>({ everyone: { ...DEFAULT_RIGHTS } }),
    /** What each right can be given. */
    rightsOptions: ref<RightsView["options"]>({ engines: [], networks: [], machines: [], providers: [] }),
    execConfig: ref(defaultExecConfig()),
    /** Subagent settings (`/api/admin/agents`); contract defaults until the core has answered. */
    agentsConfig: ref<ReglagesAgents>(JSON.parse(JSON.stringify(DEFAUTS_REGLAGES_AGENTS)) as ReglagesAgents),
    routinesConfig: ref<RoutinesSettings>(defaultRoutinesSettings()),
    /** Security log retention edited by the bar (the freeze and the test go outside the bar). */
    auditForm: ref<{ retention_days: number; forwarding_expected: boolean } | null>(null),
    /** Texts of the prompts opened, by category. */
    promptTexts: ref<Record<string, string>>({}),
    usersList: ref<CompteConsole[]>([]),
    /** Accounts by id. */
    accountForms: ref<Record<string, AccountForm>>({}),
    groupsList: ref<DisplayedGroup[]>([]),
    /** Shared engines by id; the one being added, not saved yet, is `new` and holds only what is typed. */
    engineForms: ref<Record<string, Partial<EngineForm>>>({}),
    /** Shared MCP servers by id, and the one being added. */
    serverForms: ref<Record<string, Partial<ServerForm>>>({}),
    /** Copy of what is on disk, base of the field-by-field PATCH (outside reactivity). */
    configRaw: {} as Record<string, unknown>,
  };
}

export type AdminState = ReturnType<typeof createAdminState>;

/** The block of a field and its path in it (`config:voice.enabled`). */
export function splitField(field: string): readonly [store: BlockId, path: string] {
  const cut = field.indexOf(":");
  return [field.slice(0, cut) as BlockId, field.slice(cut + 1)];
}
/** A block of settings as it is being edited. */
export function documentOf(e: AdminState, id: BlockId): unknown {
  const edited = {
    config: e.configForm,
    compression: e.compressionCfg,
    engines: e.engineForms,
    servers: e.serverForms,
    rights: e.rights,
    accounts: e.accountForms,
    exec: e.execConfig,
    agents: e.agentsConfig,
    routines: e.routinesConfig,
    audit: e.auditForm,
    prompts: e.promptTexts,
  };
  return edited[id].value;
}

/** The block has been read from the server: until then it is empty, or holds its defaults. */
export const blockRead = (e: AdminState, id: BlockId): boolean =>
  id === "config" || id === "compression" || id === "audit"
    ? documentOf(e, id) !== null
    : e.adminPristine.value[id] !== null;

// ── Dotted paths ─────────────────────────────────────────────────────────

/** Leaves of a JSON object: an object unfolds, everything else (array, scalar, null) is a leaf. */
export function flatten(
  obj: unknown,
  prefix = "",
  output: Record<string, unknown> = {},
): Record<string, unknown> {
  if (isObject(obj)) {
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
    if (!isObject(cur) || !(k in cur)) return { found: false, value: undefined };
    cur = cur[k];
  }
  return { found: true, value: cur };
}

export function writePath(obj: unknown, path: string, value: unknown): void {
  const parts = String(path).split(".");
  let cur = obj as Record<string, unknown>;
  for (const k of parts.slice(0, -1)) {
    const next = cur[k];
    if (!isObject(next)) cur[k] = {};
    cur = cur[k] as Record<string, unknown>;
  }
  const last = parts[parts.length - 1] ?? "";
  if (value === undefined) delete cur[last];
  else
    cur[last] = value && typeof value === "object" ? (JSON.parse(JSON.stringify(value)) as unknown) : value;
}

/** Takes in a block just read; what was edited in it and is not saved yet stays so, a row that is gone excepted. */
export function takeBlock<T extends object>(e: AdminState, id: BlockId, edited: Ref<T>, read: T): void {
  const kept = e.adminPristine.value[id];
  const before = JSON.parse(kept ?? "{}") as object;
  const changes = kept === null ? [] : diffLeaves(before, edited.value);
  e.adminPristine.value[id] = JSON.stringify(read);
  for (const { path, after } of changes) {
    const [row = ""] = path.split(".");
    if (row in read || !(row in before)) writePath(read, path, after);
  }
  edited.value = read;
}
