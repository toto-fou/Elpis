// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/registry.ts — tree of the administration console: entries, pages, aliases of old ids, loaders and saved blocks of each page. */
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";

type RoleAdmin = "staff" | "admin";
/** Call of a loader on entering a page: name of the console function and explicit arguments. */
type Loader = readonly [name: string, ...arguments: unknown[]];

/** Sub-tab of a page: its loaders start only when it is shown. */
interface PageTab {
  readonly id: string;
  readonly labelKey: TextKey;
  /** Role required when stricter than the page's. */
  readonly role?: RoleAdmin;
  readonly loaders: readonly Loader[];
}

interface PageDefinition {
  id: string;
  labelKey: TextKey;
  /** Role required when stricter than the entry's. */
  role?: RoleAdmin;
  wide?: boolean;
  /** Common loaders, started whatever tab is shown. */
  loaders?: readonly Loader[];
  /** Sub-tabs (the first is the landing tab); the loaders of the shown tab add to those of the page. */
  tabs?: readonly PageTab[];
  stores?: readonly string[];
  paths?: readonly string[];
  /** Other words that make the page found by the search (acronyms, old name). */
  keywordsKey?: TextKey;
}

export interface PageAdmin {
  readonly id: string;
  readonly labelKey: TextKey;
  /** The label in the interface language, read when used. */
  readonly label: string;
  readonly wide: boolean;
  readonly stores: readonly string[];
  readonly loaders: readonly Loader[];
  readonly tabs: readonly PageTab[];
  readonly paths: readonly string[];
  readonly keywordsKey: TextKey | null;
  readonly entry: string;
  readonly entryLabelKey: TextKey;
  readonly entryLabel: string;
  readonly role: RoleAdmin;
}

interface NavEntry {
  readonly id: string;
  readonly labelKey: TextKey;
  readonly icon: string;
  readonly role: RoleAdmin;
  readonly pages: readonly PageDefinition[];
}

/** Target of a link: a page and, if it has any, one of its tabs ("" = landing tab). */
interface AdminLink {
  readonly page: string;
  readonly tab: string;
}

export interface NavAdmin {
  readonly entries: readonly NavEntry[];
  readonly pages: Readonly<Record<string, PageAdmin>>;
  readonly aliases: Readonly<Record<string, string>>;
  /** Anchor (`logs/security`, old id, optional `#`) to page and tab, or `null` if it designates nothing. */
  resolveLink(anchor: unknown): AdminLink | null;
  /** Role required to open the page's tab (the page's, or stricter). */
  roleOf(page: string, tab?: string): RoleAdmin;
  pageForPath(path: string): string;
}

const CONFIG: Loader = ["loadAdminConfig", "main"];

const ENTRIES: readonly NavEntry[] = [
  {
    id: "overview",
    labelKey: "admin:nav.groups.overview",
    icon: "ph-squares-four",
    role: "staff",
    pages: [
      { id: "overview", labelKey: "admin:nav.pages.overview.label", wide: true, loaders: [["loadOverview"]] },
    ],
  },
  {
    id: "supervision",
    labelKey: "admin:nav.groups.supervision",
    icon: "ph-chart-line-up",
    role: "staff",
    pages: [
      {
        id: "dashboard",
        labelKey: "admin:nav.pages.dashboard.label",
        wide: true,
        loaders: [["loadAdminStats"]],
        paths: ["metrics."],
      },
      {
        id: "activity",
        labelKey: "admin:nav.pages.activity.label",
        wide: true,
        tabs: [
          { id: "runs", labelKey: "admin:nav.pages.activity.tabs.runs", loaders: [["loadAdminRuns"]] },
          {
            id: "tool-calls",
            labelKey: "admin:nav.pages.activity.tabs.tool_calls",
            loaders: [["loadToolCalls"]],
          },
        ],
      },
      {
        id: "logs",
        labelKey: "admin:nav.pages.logs.label",
        wide: true,
        tabs: [
          { id: "technical", labelKey: "admin:nav.pages.logs.tabs.technical", loaders: [["loadRecentLogs"]] },
          {
            id: "security",
            labelKey: "admin:nav.pages.logs.tabs.security",
            role: "admin",
            loaders: [["loadSecurityLog"]],
          },
        ],
      },
    ],
  },
  {
    id: "models",
    labelKey: "admin:nav.groups.models",
    icon: "ph-cpu",
    role: "admin",
    pages: [
      {
        id: "inference",
        labelKey: "admin:nav.pages.inference.label",
        wide: true,
        stores: ["config"],
        loaders: [CONFIG, ["loadAdminLlmConnectors"], ["loadEngineReport"]],
        paths: ["llama."],
      },
      {
        id: "compression",
        labelKey: "admin:nav.pages.compression.label",
        stores: ["compression"],
        loaders: [["loadCompressionCfg"]],
      },
      {
        id: "vision",
        labelKey: "admin:nav.pages.vision.label",
        stores: ["config"],
        loaders: [CONFIG, ["loadAxSites"]],
      },
      {
        id: "voice",
        labelKey: "admin:nav.pages.voice.label",
        stores: ["config"],
        loaders: [CONFIG, ["loadServiceModels", "voice"]],
      },
      {
        id: "images",
        labelKey: "admin:nav.pages.images.label",
        stores: ["config"],
        loaders: [CONFIG, ["loadImageAdmin"], ["loadGroups"], ["loadServiceModels", "images"]],
      },
      {
        id: "mcp",
        labelKey: "admin:nav.pages.mcp.label",
        stores: ["config"],
        loaders: [CONFIG, ["loadMcpManifest"], ["loadOauthClients"]],
        paths: ["mcp."],
      },
      {
        id: "prompts",
        labelKey: "admin:nav.pages.prompts.label",
        wide: true,
        loaders: [["loadSystemPrompts"]],
      },
      {
        id: "secrets",
        labelKey: "admin:nav.pages.secrets.label",
        wide: true,
        loaders: [["loadInstanceSecrets"]],
      },
    ],
  },
  {
    id: "access",
    labelKey: "admin:nav.groups.access",
    icon: "ph-users",
    role: "admin",
    pages: [
      {
        id: "accounts",
        labelKey: "admin:nav.pages.accounts.label",
        wide: true,
        loaders: [["loadUsers"], ["loadGroups"], ["loadEnterpriseAuth"]],
      },
      {
        id: "groups",
        labelKey: "admin:nav.pages.groups.label",
        wide: true,
        loaders: [["loadGroups"], ["loadUsers"], ["loadEnterpriseAuth"]],
      },
      {
        id: "rights",
        labelKey: "admin:nav.pages.rights.label",
        stores: ["config", "allowed"],
        loaders: [CONFIG, ["loadAdminLlmConnectors"]],
      },
      {
        id: "sessions",
        labelKey: "admin:nav.pages.sessions.label",
        stores: ["config"],
        loaders: [CONFIG, ["loadSecurityOverview"]],
        paths: ["security.session.", "security.password_policy."],
      },
      {
        id: "oidc",
        labelKey: "admin:nav.pages.oidc.label",
        wide: true,
        loaders: [["loadEnterpriseAuth"], ["loadGroups"]],
        paths: ["auth."],
        keywordsKey: "admin:nav.pages.oidc.keywords",
      },
    ],
  },
  {
    id: "sandbox",
    labelKey: "admin:nav.groups.sandbox",
    icon: "ph-cube",
    role: "admin",
    pages: [
      {
        id: "sandbox-limits",
        labelKey: "admin:nav.pages.sandbox_limits.label",
        stores: ["exec"],
        loaders: [["loadExecConfig"]],
      },
      {
        id: "sandbox-network",
        labelKey: "admin:nav.pages.sandbox_network.label",
        wide: true,
        stores: ["exec"],
        loaders: [["loadExecConfig"]],
      },
      {
        id: "sandbox-toolhosts",
        labelKey: "admin:nav.pages.sandbox_toolhosts.label",
        loaders: [["loadExecConfig"], ["loadToolhosts"]],
      },
      {
        id: "sandbox-containers",
        labelKey: "admin:nav.pages.sandbox_containers.label",
        wide: true,
        loaders: [["loadExecConfig"]],
      },
      {
        id: "sandbox-agents",
        labelKey: "admin:nav.pages.sandbox_agents.label",
        stores: ["agents"],
        loaders: [["loadAgentsConfig"]],
        paths: ["agents."],
      },
      {
        id: "routines",
        labelKey: "admin:nav.pages.routines.label",
        wide: true,
        stores: ["routines"],
        loaders: [["loadRoutinesConfig"], ["loadGroups"], ["loadAdminRoutines"]],
        paths: ["routines."],
      },
    ],
  },
  {
    id: "system",
    labelKey: "admin:nav.groups.system",
    icon: "ph-hard-drives",
    role: "admin",
    pages: [
      {
        id: "instance",
        labelKey: "admin:nav.pages.instance.label",
        stores: ["config"],
        loaders: [CONFIG],
        paths: ["app_info.", "app."],
      },
      {
        id: "appearance",
        labelKey: "admin:nav.pages.appearance.label",
        wide: true,
        stores: ["config"],
        loaders: [["loadAdminSkins"], CONFIG],
        paths: ["skins."],
      },
      { id: "https", labelKey: "admin:nav.pages.https.label", loaders: [CONFIG, ["loadHttpsStatus"]] },
      {
        id: "data",
        labelKey: "admin:nav.pages.data.label",
        loaders: [["loadDatabase"], ["loadRemoteBackup"]],
        paths: ["database.", "backup."],
      },
      {
        id: "audit-logging",
        labelKey: "admin:nav.pages.audit_logging.label",
        role: "admin",
        stores: ["audit"],
        loaders: [["loadAuditStatus"]],
        paths: ["security.audit."],
      },
      {
        id: "upkeep",
        labelKey: "admin:nav.pages.upkeep.label",
        stores: ["config"],
        loaders: [CONFIG],
        paths: ["maintenance."],
      },
    ],
  },
];

/** Old ids to the page that now holds what they designated. */
const ALIAS: Readonly<Record<string, string>> = Object.freeze({
  runs: "activity/runs",
  "tool-calls": "activity/tool-calls",
  observability: "activity/tool-calls",
  audit: "logs/security",
  general: "instance",
  connections: "inference",
  engines: "inference",
  llm: "inference",
  security: "sessions",
  users: "accounts",
  exec: "sandbox-limits",
  database: "data",
  maintenance: "upkeep",
  config: "instance",
  ax: "vision",
});

function buildPages(): Record<string, PageAdmin> {
  const pages: Record<string, PageAdmin> = {};
  for (const e of ENTRIES) {
    for (const p of e.pages) {
      pages[p.id] = Object.freeze({
        id: p.id,
        labelKey: p.labelKey,
        get label(): string {
          return t(p.labelKey);
        },
        wide: p.wide ?? false,
        stores: p.stores ?? [],
        loaders: p.loaders ?? [],
        tabs: p.tabs ?? [],
        paths: p.paths ?? [],
        keywordsKey: p.keywordsKey ?? null,
        entry: e.id,
        entryLabelKey: e.labelKey,
        get entryLabel(): string {
          return t(e.labelKey);
        },
        role: p.role ?? e.role,
      });
    }
  }
  return pages;
}

/** Loaders to start for the shown page and tab: the page's, then the tab's. */
export function loadersOf(page: PageAdmin | undefined, tab: string): readonly Loader[] {
  if (!page) return [];
  const o = page.tabs.find((x) => x.id === tab);
  return o ? [...page.loaders, ...o.loaders] : page.loaders;
}

function createAdminNav(): NavAdmin {
  const pages = buildPages();
  const resolveLink = (anchor: unknown): AdminLink | null => {
    const [head = "", queue = ""] = String(anchor || "")
      .replace(/^#/, "")
      .split("/", 2);
    const [page = "", demande = ""] = Object.hasOwn(pages, head)
      ? [head, queue]
      : (Object.hasOwn(ALIAS, head) ? (ALIAS[head] ?? "") : "").split("/", 2);
    const def = Object.hasOwn(pages, page) ? pages[page] : undefined;
    return def ? { page, tab: def.tabs.some((o) => o.id === demande) ? demande : "" } : null;
  };
  return Object.freeze({
    entries: ENTRIES,
    pages: Object.freeze(pages),
    aliases: ALIAS,
    resolveLink,
    roleOf(page: string, tab?: string): RoleAdmin {
      const def = Object.hasOwn(pages, page) ? pages[page] : undefined;
      if (!def) return "staff";
      const o = def.tabs.find((x) => x.id === tab);
      return def.role === "admin" || o?.role === "admin" ? "admin" : "staff";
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

/** Single instance, also published on `window.ELPIS_ADMIN_NAV` for app.js. */
export const NAV_ADMIN: NavAdmin = createAdminNav();
