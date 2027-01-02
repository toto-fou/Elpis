// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/registry.ts — map of the administration console: families, one page per service, and the pages the old addresses lead to. */
import { BETA_FEATURE_IDS } from "@elpis/contracts";

import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import type { BlockId } from "./state";

type RoleAdmin = "staff" | "admin";
/** Call of a loader on entering a page: name of the console function and explicit arguments. */
type Loader = readonly [name: string, ...arguments: unknown[]];

interface PageDefinition {
  readonly id: string;
  readonly labelKey: TextKey;
  readonly icon: string;
  /** Chapter of the administration guide (`<!-- help: key -->`) its help opens. */
  readonly chapter: string;
  /** Role required when stricter than the family's. */
  readonly role?: RoleAdmin;
  readonly loaders?: readonly Loader[];
  /** Blocks of settings its save bar sends. */
  readonly stores?: readonly BlockId[];
  /** Paths of config.json it sets, by prefix. */
  readonly paths?: readonly string[];
  /** Other words that make the page found by the search (acronyms, old name). */
  readonly keywordsKey?: TextKey;
}

interface FamilyDefinition {
  readonly id: string;
  readonly labelKey: TextKey;
  readonly icon: string;
  readonly role: RoleAdmin;
  readonly pages: readonly PageDefinition[];
}

export interface PageAdmin {
  readonly id: string;
  readonly labelKey: TextKey;
  /** The label in the interface language, read when used. */
  readonly label: string;
  readonly icon: string;
  readonly chapter: string;
  readonly role: RoleAdmin;
  readonly loaders: readonly Loader[];
  readonly stores: readonly BlockId[];
  readonly paths: readonly string[];
  readonly keywordsKey: TextKey | null;
  readonly family: string;
}

/** A family of the panel; a family of one page is that page. */
export interface FamilyAdmin extends Omit<FamilyDefinition, "pages"> {
  readonly pages: readonly PageAdmin[];
}

export interface NavAdmin {
  readonly families: readonly FamilyAdmin[];
  readonly pages: Readonly<Record<string, PageAdmin>>;
  readonly aliases: Readonly<Record<string, string>>;
  /** Page an anchor designates (`runs`, an old address, optional `#`), or `null`. */
  resolveLink(anchor: unknown): string | null;
  pageForPath(path: string): string;
}

const CONFIG: Loader = ["loadAdminConfig"];
/** Every block kept in config.json, and what names its values. */
const FILE_STORES = [
  "config",
  "exec",
  "compression",
  "agents",
  "routines",
  "audit",
  "rights",
] as const satisfies readonly BlockId[];
const FILE_LOADERS: readonly Loader[] = [
  CONFIG,
  ["loadExecConfig"],
  ["loadCompressionCfg"],
  ["loadAgentsConfig"],
  ["loadRoutinesConfig"],
  ["loadAuditStatus"],
  ["loadRights"],
  ["loadGroups"],
];

const FAMILIES = [
  {
    id: "overview",
    labelKey: "admin:nav.pages.overview.label",
    icon: "ph-house",
    role: "staff",
    pages: [
      {
        id: "overview",
        labelKey: "admin:nav.pages.overview.label",
        icon: "ph-house",
        chapter: "admin",
        loaders: [["loadOverview"], ["loadToday"]],
        keywordsKey: "admin:nav.pages.overview.keywords",
      },
    ],
  },
  {
    id: "activity",
    labelKey: "admin:nav.families.activity",
    icon: "ph-chart-line-up",
    role: "staff",
    pages: [
      {
        id: "metrics",
        labelKey: "admin:nav.pages.metrics.label",
        icon: "ph-chart-line-up",
        chapter: "admin-monitoring",
        loaders: [["loadMetrics"], ["loadFolders"]],
        paths: ["metrics."],
        keywordsKey: "admin:nav.pages.metrics.keywords",
      },
      {
        id: "runs",
        labelKey: "admin:nav.pages.runs.label",
        icon: "ph-play-circle",
        chapter: "admin-monitoring",
        loaders: [["loadRuns"]],
      },
      {
        id: "tool-calls",
        labelKey: "admin:nav.pages.tool_calls.label",
        icon: "ph-wrench",
        chapter: "admin-monitoring",
        loaders: [["loadToolCalls"]],
      },
      {
        id: "technical-log",
        labelKey: "admin:nav.pages.technical_log.label",
        icon: "ph-terminal-window",
        chapter: "admin-monitoring",
        loaders: [["loadRecentLogs"]],
      },
      {
        id: "security-log",
        labelKey: "admin:nav.pages.security_log.label",
        icon: "ph-shield-check",
        chapter: "admin-security-log",
        role: "admin",
        loaders: [["loadSecurityLog"]],
        keywordsKey: "admin:nav.pages.security_log.keywords",
      },
    ],
  },
  {
    id: "models",
    labelKey: "admin:nav.families.models",
    icon: "ph-cpu",
    role: "admin",
    pages: [
      {
        id: "inference",
        labelKey: "admin:nav.pages.inference.label",
        icon: "ph-cpu",
        chapter: "admin-models",
        stores: ["config", "engines"],
        loaders: [CONFIG, ["loadEngines"], ["loadToday"]],
        paths: ["llama.", "llm.", "engines."],
        keywordsKey: "admin:nav.pages.inference.keywords",
      },
      {
        id: "compression",
        labelKey: "admin:nav.pages.compression.label",
        icon: "ph-arrows-in-line-vertical",
        chapter: "admin-models",
        stores: ["compression"],
        loaders: [["loadCompressionCfg"], ["loadToday"]],
        paths: ["llm.compression."],
        keywordsKey: "admin:nav.pages.compression.keywords",
      },
      {
        id: "voice",
        labelKey: "admin:nav.pages.voice.label",
        icon: "ph-microphone",
        chapter: "admin-media",
        stores: ["config"],
        loaders: [CONFIG, ["loadServiceNames", "voice"]],
        paths: ["voice."],
        keywordsKey: "admin:nav.pages.voice.keywords",
      },
      {
        id: "images",
        labelKey: "admin:nav.pages.images.label",
        icon: "ph-image",
        chapter: "admin-media",
        stores: ["config", "rights"],
        loaders: [
          CONFIG,
          ["loadImageKey"],
          ["loadRights"],
          ["loadGroups"],
          ["loadServiceNames", "images"],
          ["loadToday"],
        ],
        paths: ["image."],
      },
      {
        id: "video",
        labelKey: "admin:nav.pages.video.label",
        icon: "ph-film-strip",
        chapter: "admin-media",
        stores: ["config", "rights"],
        loaders: [CONFIG, ["loadRights"], ["loadGroups"]],
        paths: ["video."],
      },
    ],
  },
  {
    id: "assistant",
    labelKey: "admin:nav.families.assistant",
    icon: "ph-robot",
    role: "admin",
    pages: [
      {
        id: "mcp",
        labelKey: "admin:nav.pages.mcp.label",
        icon: "ph-plugs-connected",
        chapter: "admin-tools",
        stores: ["config", "servers"],
        loaders: [CONFIG, ["loadMcpManifest"], ["loadSharedServers"], ["loadToday"]],
        paths: ["mcp.", "mcp_servers."],
        keywordsKey: "admin:nav.pages.mcp.keywords",
      },
      {
        id: "sandbox-agents",
        labelKey: "admin:nav.pages.sandbox_agents.label",
        icon: "ph-tree-structure",
        chapter: "admin-automation",
        stores: ["agents"],
        loaders: [["loadAgentsConfig"], ["loadToday"]],
        paths: ["agents."],
      },
      {
        id: "routines",
        labelKey: "admin:nav.pages.routines.label",
        icon: "ph-clock-clockwise",
        chapter: "admin-automation",
        stores: ["routines", "rights"],
        loaders: [
          ["loadRoutinesConfig"],
          ["loadRights"],
          ["loadGroups"],
          ["loadAdminRoutines"],
          ["loadToday"],
        ],
        paths: ["routines."],
      },
      {
        id: "prompts",
        labelKey: "admin:nav.pages.prompts.label",
        icon: "ph-text-align-left",
        chapter: "admin-models",
        stores: ["prompts"],
        loaders: [["loadSystemPrompts"]],
        paths: ["prompts."],
      },
      {
        id: "vision",
        labelKey: "admin:nav.pages.vision.label",
        icon: "ph-desktop",
        chapter: "admin-tools",
        stores: ["config", "rights"],
        loaders: [CONFIG, ["loadAxSites"], ["loadRights"], ["loadGroups"]],
        paths: ["vision.", "desktop."],
        keywordsKey: "admin:nav.pages.vision.keywords",
      },
    ],
  },
  {
    id: "sandbox",
    labelKey: "admin:nav.families.sandbox",
    icon: "ph-cube",
    role: "admin",
    pages: [
      {
        id: "sandbox-limits",
        labelKey: "admin:nav.pages.sandbox_limits.label",
        icon: "ph-gauge",
        chapter: "admin-sandbox",
        stores: ["exec", "rights"],
        loaders: [["loadExecConfig"], ["loadRights"]],
        paths: ["app.sandbox_quota_mb"],
        keywordsKey: "admin:nav.pages.sandbox_limits.keywords",
      },
      {
        id: "sandbox-network",
        labelKey: "admin:nav.pages.sandbox_network.label",
        icon: "ph-share-network",
        chapter: "admin-sandbox",
        stores: ["exec"],
        loaders: [["loadExecConfig"]],
      },
      {
        id: "sandbox-jobs",
        labelKey: "admin:nav.pages.sandbox_jobs.label",
        icon: "ph-timer",
        chapter: "admin-sandbox",
        stores: ["exec"],
        loaders: [["loadExecConfig"]],
      },
      {
        id: "sandbox-containers",
        labelKey: "admin:nav.pages.sandbox_containers.label",
        icon: "ph-shipping-container",
        chapter: "admin-sandbox",
        stores: ["exec"],
        loaders: [["loadExecConfig"], ["loadSandboxContainers"], ["loadToday"]],
      },
      {
        id: "sandbox-toolhosts",
        labelKey: "admin:nav.pages.sandbox_toolhosts.label",
        icon: "ph-hard-drives",
        chapter: "admin-sandbox",
        loaders: [["loadExecConfig"], ["loadToolhosts"]],
      },
    ],
  },
  {
    id: "users",
    labelKey: "admin:nav.families.users",
    icon: "ph-users",
    role: "admin",
    pages: [
      {
        id: "accounts",
        labelKey: "admin:nav.pages.accounts.label",
        icon: "ph-users",
        chapter: "admin-accounts",
        stores: ["accounts", "rights"],
        loaders: [["loadUsers"], ["loadGroups"], ["loadRights"], ["loadEnterpriseAuth"]],
      },
      {
        id: "rights",
        labelKey: "admin:nav.pages.rights.label",
        icon: "ph-users-three",
        chapter: "admin-rights",
        stores: ["rights"],
        loaders: [["loadRights"], ["loadGroups"]],
        paths: ["rights.", "features."],
        keywordsKey: "admin:nav.pages.rights.keywords",
      },
      {
        id: "password-policy",
        labelKey: "admin:nav.pages.password_policy.label",
        icon: "ph-password",
        chapter: "admin-sessions",
        stores: ["config"],
        loaders: [CONFIG],
        paths: ["security.password_policy."],
      },
      {
        id: "sessions",
        labelKey: "admin:nav.pages.sessions.label",
        icon: "ph-clock",
        chapter: "admin-sessions",
        stores: ["config"],
        loaders: [CONFIG, ["loadSecurityOverview"]],
        paths: ["security.session."],
      },
      {
        id: "oidc",
        labelKey: "admin:nav.pages.oidc.label",
        icon: "ph-identification-card",
        chapter: "admin-sso",
        loaders: [["loadEnterpriseAuth"], ["loadGroups"]],
        paths: ["auth."],
        keywordsKey: "admin:nav.pages.oidc.keywords",
      },
      {
        id: "external-access",
        labelKey: "admin:nav.pages.external_access.label",
        icon: "ph-key",
        chapter: "admin-tools",
        stores: ["config"],
        loaders: [CONFIG, ["loadOauthClients"]],
        paths: ["mcp.tokens.", "mcp.oauth."],
        keywordsKey: "admin:nav.pages.external_access.keywords",
      },
    ],
  },
  {
    id: "appearance",
    labelKey: "admin:nav.families.appearance",
    icon: "ph-palette",
    role: "admin",
    pages: [
      {
        id: "identity",
        labelKey: "admin:nav.pages.identity.label",
        icon: "ph-textbox",
        chapter: "admin-identity",
        stores: ["config"],
        loaders: [CONFIG],
        paths: ["app_info."],
        keywordsKey: "admin:nav.pages.identity.keywords",
      },
      {
        id: "welcome",
        labelKey: "admin:nav.pages.welcome.label",
        icon: "ph-house",
        chapter: "admin-identity",
        stores: ["config"],
        loaders: [CONFIG],
        paths: ["welcome."],
        keywordsKey: "admin:nav.pages.welcome.keywords",
      },
      {
        id: "login-page",
        labelKey: "admin:nav.pages.login_page.label",
        icon: "ph-sign-in",
        chapter: "admin-identity",
        stores: ["config"],
        loaders: [CONFIG],
        paths: ["login_page."],
      },
      {
        id: "skins",
        labelKey: "admin:nav.pages.skins.label",
        icon: "ph-swatches",
        chapter: "admin-identity",
        stores: ["config"],
        loaders: [["loadAdminSkins"], CONFIG],
        paths: ["skins."],
        keywordsKey: "admin:nav.pages.skins.keywords",
      },
      {
        id: "language",
        labelKey: "admin:nav.pages.language.label",
        icon: "ph-translate",
        chapter: "admin-identity",
        stores: ["config"],
        loaders: [CONFIG],
        paths: ["i18n."],
      },
    ],
  },
  {
    id: "beta",
    labelKey: "admin:nav.pages.beta.label",
    icon: "ph-flask",
    role: "admin",
    pages: [
      {
        id: "beta",
        labelKey: "admin:nav.pages.beta.label",
        icon: "ph-flask",
        chapter: "admin-rights",
        stores: ["config"],
        loaders: [CONFIG],
        paths: BETA_FEATURE_IDS.map((id) => `features.${id}`),
        keywordsKey: "admin:nav.pages.beta.keywords",
      },
    ],
  },
  {
    id: "data",
    labelKey: "admin:nav.families.data",
    icon: "ph-database",
    role: "admin",
    pages: [
      {
        id: "backup",
        labelKey: "admin:nav.pages.backup.label",
        icon: "ph-archive",
        chapter: "admin-backup",
        loaders: [["loadDatabase"], ["loadRemoteBackup"]],
        paths: ["backup."],
        keywordsKey: "admin:nav.pages.backup.keywords",
      },
      {
        id: "database",
        labelKey: "admin:nav.pages.database.label",
        icon: "ph-database",
        chapter: "admin-backup",
        loaders: [["loadDatabase"]],
        paths: ["database."],
        keywordsKey: "admin:nav.pages.database.keywords",
      },
      {
        id: "retention",
        labelKey: "admin:nav.pages.retention.label",
        icon: "ph-broom",
        chapter: "admin-upkeep",
        stores: ["config"],
        loaders: [CONFIG],
        paths: ["maintenance.", "app.max_recent_chats"],
        keywordsKey: "admin:nav.pages.retention.keywords",
      },
      {
        id: "audit-logging",
        labelKey: "admin:nav.pages.audit_logging.label",
        icon: "ph-scroll",
        chapter: "admin-security-log",
        stores: ["audit"],
        loaders: [["loadAuditStatus"]],
        paths: ["security.audit."],
        keywordsKey: "admin:nav.pages.audit_logging.keywords",
      },
      {
        id: "folders",
        labelKey: "admin:nav.pages.folders.label",
        icon: "ph-folder-open",
        chapter: "admin-upkeep",
        loaders: [["loadPlaces"], ["loadFolders"]],
        keywordsKey: "admin:nav.pages.folders.keywords",
      },
    ],
  },
  {
    id: "system",
    labelKey: "admin:nav.families.system",
    icon: "ph-gear",
    role: "admin",
    pages: [
      {
        id: "https",
        labelKey: "admin:nav.pages.https.label",
        icon: "ph-lock-simple",
        chapter: "admin-https",
        loaders: [CONFIG, ["loadHttpsStatus"]],
        paths: ["security.https.", "security.listen"],
        keywordsKey: "admin:nav.pages.https.keywords",
      },
      {
        id: "secrets",
        labelKey: "admin:nav.pages.secrets.label",
        icon: "ph-vault",
        chapter: "admin-tools",
        loaders: [["loadInstanceSecrets"]],
      },
      {
        id: "version",
        labelKey: "admin:nav.pages.version.label",
        icon: "ph-package",
        chapter: "admin-upkeep",
        loaders: [["loadRestartStatus"]],
        keywordsKey: "admin:nav.pages.version.keywords",
      },
      {
        id: "changed-settings",
        labelKey: "admin:nav.pages.changed_settings.label",
        icon: "ph-git-diff",
        chapter: "admin-upkeep",
        stores: FILE_STORES,
        loaders: FILE_LOADERS,
        keywordsKey: "admin:nav.pages.changed_settings.keywords",
      },
      {
        id: "history",
        labelKey: "admin:nav.pages.history.label",
        icon: "ph-clock-counter-clockwise",
        chapter: "admin-upkeep",
        stores: [...FILE_STORES, "servers"],
        loaders: [["loadHistory"], ...FILE_LOADERS, ["loadEngines"], ["loadSharedServers"]],
        keywordsKey: "admin:nav.pages.history.keywords",
      },
    ],
  },
] as const satisfies readonly FamilyDefinition[];

export type PageId = (typeof FAMILIES)[number]["pages"][number]["id"];

/** Old addresses to the page that now holds what they designated. */
const ALIAS: Readonly<Record<string, PageId>> = Object.freeze({
  dashboard: "metrics",
  activity: "runs",
  "activity/runs": "runs",
  "activity/tool-calls": "tool-calls",
  observability: "tool-calls",
  logs: "technical-log",
  "logs/technical": "technical-log",
  "logs/security": "security-log",
  audit: "security-log",
  connections: "inference",
  engines: "inference",
  llm: "inference",
  ax: "vision",
  exec: "sandbox-limits",
  users: "accounts",
  groups: "rights",
  security: "sessions",
  general: "identity",
  instance: "identity",
  config: "identity",
  appearance: "skins",
  data: "backup",
  upkeep: "retention",
  maintenance: "retention",
});

function createAdminNav(): NavAdmin {
  const pages: Record<string, PageAdmin> = {};
  const families = (FAMILIES as readonly FamilyDefinition[]).map((f) =>
    Object.freeze({
      ...f,
      pages: f.pages.map((p) => {
        pages[p.id] = Object.freeze({
          ...p,
          get label(): string {
            return t(p.labelKey);
          },
          role: p.role ?? f.role,
          loaders: p.loaders ?? [],
          stores: p.stores ?? [],
          paths: p.paths ?? [],
          keywordsKey: p.keywordsKey ?? null,
          family: f.id,
        });
        return pages[p.id]!;
      }),
    }),
  );
  return Object.freeze({
    families,
    pages: Object.freeze(pages),
    aliases: ALIAS,
    resolveLink(anchor: unknown): string | null {
      const id = String(anchor || "").replace(/^#/, "");
      if (Object.hasOwn(pages, id)) return id;
      return Object.hasOwn(ALIAS, id) ? (ALIAS[id] ?? null) : null;
    },
    /** Path of config.json to the page that sets it (longest prefix). */
    pageForPath(path: string): string {
      let best = "";
      let length = 0;
      for (const [id, page] of Object.entries(pages)) {
        for (const pre of page.paths) {
          if (String(path).startsWith(pre) && pre.length > length) {
            best = id;
            length = pre.length;
          }
        }
      }
      return best;
    },
  });
}

/** Single instance. */
export const NAV_ADMIN: NavAdmin = createAdminNav();
