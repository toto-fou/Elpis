// SPDX-License-Identifier: MIT
/** apps/core/src/admin/overview.ts — home page of the console: how each service is doing (bounded probes), what needs an administrator, what is left of the first steps. */
import { bestEffort, errorMessage, estDict, hostname, port, urlsplit, within } from "@elpis/common";
import type { Dict } from "@elpis/common";
import {
  config,
  configFile,
  httpsEnabled,
  reloadCompressionConfigFromDisk,
  reloadDesktopConfigFromDisk,
} from "@elpis/config";
import type { Overview } from "@elpis/contracts";
import type { Base, Valeur } from "@elpis/db";
import { dbInfo } from "@elpis/db";
import { portAnswers } from "@elpis/http";
import { formatsFor } from "@elpis/i18n";
import type { TextKey } from "@elpis/i18n";
import { load as loadManifest } from "@elpis/mcp";

import { passwordPolicy } from "../accounts/aides";
import { lireReglagesAuth } from "../identity/reglages";
import { getImageConfig, getVideoConfig, imageReady } from "../images/config";
import type { Journal } from "../journal";
import { currentLanguage, formatSize, t } from "../language";
import { getSharedSecret, listSharedConnectors } from "../llm/connecteurs";
import { testConnector } from "../llm/providers/decouverte";
import { relireMoteurIntegre } from "../llm/relecture-moteur";
import { getLlmHealth } from "../llm/sante";
import { storedCount } from "../observability/figures-schema";
import { TOOL_CAUSE } from "../observability/measures";
import { getRemoteConfig } from "../ops/remote-backup";
import { HostError, runningSandboxes } from "../sandbox";
import { allToolNames } from "../tools/categories";
import { configVoix, drapeauxVoix } from "../voice/config";
import { hotesDeclares, sonderHote } from "./hotes-outils";

export const CACHE_TTL = 15.0;
const PROBE_TIMEOUT = 3.0;
const TCP_TIMEOUT = 1.5;
const BACKUP_STALE_DAYS = 7;
const MAX_CONNECTORS = 8;
/** Where the main engine is looked for until its address is given. */
const DEFAULT_ENGINE = "http://127.0.0.1:8080/v1/chat/completions";

type Alert = Overview["alerts"][number];
export type Service = Overview["services"][number];
type Probe = () => Promise<Service | Service[]>;

/** Name and console page of each service. */
const SERVICES = {
  llm: ["admin:engines.main", "inference"],
  connectors: ["admin:nav.pages.inference.label", "inference"],
  compression: ["admin:nav.pages.compression.label", "compression"],
  voice: ["admin:nav.pages.voice.label", "voice"],
  images: ["admin:nav.pages.images.label", "images"],
  video: ["admin:nav.pages.video.label", "video"],
  mcp: ["admin:nav.pages.mcp.label", "mcp"],
  routines: ["admin:nav.pages.routines.label", "routines"],
  vision: ["admin:nav.pages.vision.label", "vision"],
  containers: ["admin:nav.pages.sandbox_containers.label", "sandbox-containers"],
  toolhosts: ["admin:nav.pages.sandbox_toolhosts.label", "sandbox-toolhosts"],
  sign_in: ["admin:nav.pages.oidc.label", "oidc"],
  external: ["admin:nav.pages.external_access.label", "external-access"],
  database: ["admin:nav.pages.database.label", "database"],
} as const satisfies Readonly<Record<string, readonly [TextKey, string]>>;
type ServiceId = keyof typeof SERVICES;
const SERVICE_IDS = Object.keys(SERVICES) as ServiceId[];
export type Probes = Readonly<Record<ServiceId, Probe>>;
/** Seconds given to the probes that ask several times. */
const SLOW: Readonly<Partial<Record<ServiceId, number>>> = {
  connectors: 2 * PROBE_TIMEOUT + 2,
  containers: 2 * PROBE_TIMEOUT + 2,
};

const row = (id: ServiceId, state: Service["state"], detail = "", target = ""): Service => {
  const [label, page] = SERVICES[id];
  return { id, label: t(label), target, state, detail, page };
};
const answering = (id: ServiceId, target: string): Service =>
  row(id, "ok", t("admin:overview.state.ok"), target);
const silent = (id: ServiceId, target: string): Service =>
  row(id, "down", t("admin:overview.state.down"), target);
/** Row of a service judged by its port alone. */
const portRow = async (id: ServiceId, url: string): Promise<Service> =>
  ((await portOpen(url)) ? answering : silent)(id, shortAddress(url));

const listed = (...parts: readonly (string | false)[]): string => parts.filter(Boolean).join(", ");
/** First of `values` that is non-empty text, `""` when none. */
const firstText = (...values: unknown[]): string =>
  values.find((v): v is string => typeof v === "string" && v !== "") ?? "";
const cut = (text: string, length: number): string => Array.from(text).slice(0, length).join("");
const parsedAddress = (url: string) => urlsplit(url.includes("://") ? url : `http://${url}`);

/** `http://10.0.0.5:8081/v1/chat/completions` → `10.0.0.5:8081`. */
export function shortAddress(url: string): string {
  if (!url) return "";
  const short = bestEffort(
    "[admin] URL not parseable for display",
    () => {
      const parts = parsedAddress(url);
      const p = port(parts);
      return (hostname(parts) ?? "") + (p ? `:${p}` : "");
    },
    () => true,
  );
  return short ?? cut(url, 60);
}

/** Whether the port of an address accepts a TCP connection. */
export function portOpen(url: string, timeoutS = TCP_TIMEOUT): Promise<boolean> {
  const target = bestEffort(
    "[admin] URL not parseable for reachability probe",
    () => {
      const parts = parsedAddress(url);
      return {
        host: hostname(parts) || "127.0.0.1",
        port: port(parts) || (parts.scheme === "https" ? 443 : 80),
      };
    },
    () => true,
  );
  return target ? portAnswers(target.host, target.port, timeoutS * 1000) : Promise.resolve(false);
}

/** Runs a probe within its time; one that throws or runs over it gives `fallback`, said without an answer. */
export async function guarded(
  probe: Probe,
  fallback: Service,
  journal: Journal,
  timeoutS = PROBE_TIMEOUT + 1,
): Promise<Service | Service[]> {
  const late = (): never => {
    throw new Error("TimeoutError");
  };
  try {
    return await within(probe(), { ms: timeoutS * 1000, late });
  } catch (e) {
    journal.info(`[overview] probe ${fallback.id}: ${errorMessage(e)}`);
    return { ...fallback, detail: t("server:overview.probe_no_answer") };
  }
}

/** When long conversations are summarized, as the console writes it. */
function compactionMoment(): string {
  const { number } = formatsFor(currentLanguage());
  const { COMPACTION_THRESHOLD_TOKENS: count, COMPACTION_THRESHOLD_PCT: share } = config;
  if (count) return t("admin:status.at", { value: `${number(count)} ${t("admin:units.token", { count })}` });
  if (!share) return t("admin:status.context_full");
  return t("admin:status.context", { value: number(share / 100, { style: "percent" }) });
}

async function connectorRow(base: Base, connector: Dict, idle: Service): Promise<Service> {
  const secret = await getSharedSecret(base, Number(connector["id"]));
  const found = await testConnector(secret ?? connector, { timeout: PROBE_TIMEOUT });
  if (found.ok)
    return { ...idle, state: "ok", detail: t("server:overview.models", { count: found.models_count }) };
  const reason = firstText(found.hint, found.error, t("admin:overview.state.down"));
  return { ...idle, state: "down", detail: cut(reason, 80) };
}

/** The real probes, one per service. */
export function defaultProbes(base: Base, journal: Journal): Probes {
  return {
    async llm() {
      relireMoteurIntegre();
      const health = await getLlmHealth();
      const target = shortAddress(config.LLAMA_URL);
      if (health["server_reachable"] !== true) {
        const given = configFile().llama.url !== "" || config.LLAMA_URL !== DEFAULT_ENGINE;
        return given ? silent("llm", target) : row("llm", "off");
      }
      const count = Array.isArray(health["models_loaded"]) ? health["models_loaded"].length : 0;
      const loaded = count
        ? t("server:overview.models_loaded", { count })
        : t("server:overview.no_model_loaded");
      return row("llm", "ok", loaded, target);
    },
    async connectors() {
      const shared = (await listSharedConnectors(base)).filter((c) => c["enabled"] !== false);
      const rows = shared.slice(0, MAX_CONNECTORS).map((connector) => {
        const idle: Service = {
          ...row("connectors", "unknown", "", shortAddress(firstText(connector["base_url"]))),
          id: `conn-${String(connector["id"])}`,
          label: firstText(connector["label"], connector["provider_type"], t("server:overview.connector")),
        };
        return guarded(() => connectorRow(base, connector, idle), idle, journal, 2 * PROBE_TIMEOUT + 1);
      });
      return (await Promise.all(rows)).flat();
    },
    async compression() {
      reloadCompressionConfigFromDisk(false);
      if (!config.COMPRESSION_ENABLED) return row("compression", "off");
      const url = config.COMPRESSION_ENDPOINT_URL;
      if (url && !(await portOpen(url))) return silent("compression", shortAddress(url));
      return row("compression", "unknown", compactionMoment(), shortAddress(url));
    },
    async voice() {
      const settings = configVoix();
      const [listens, reads] = drapeauxVoix(settings);
      const parts = [
        ...(listens
          ? [{ url: settings.stt.endpoint_url, name: "admin:settings.voice.dictation" } as const]
          : []),
        ...(reads ? [{ url: settings.tts.endpoint_url, name: "admin:settings.voice.reading" } as const] : []),
      ];
      if (!parts.length) return row("voice", "off");
      const open = await Promise.all(parts.map(({ url }) => portOpen(url)));
      const target = [...new Set(parts.map(({ url }) => shortAddress(url)))].join(", ");
      const names = parts.filter((_, i) => !open[i]).map(({ name }) => t(name));
      if (!names.length) return answering("voice", target);
      if (names.length === parts.length) return silent("voice", target);
      return row("voice", "warn", t("admin:status.silent", { names: names.join(", ") }), target);
    },
    async images() {
      const settings = getImageConfig();
      return imageReady(settings) ? portRow("images", settings.url) : row("images", "off");
    },
    async video() {
      const { engine } = getVideoConfig();
      return imageReady(engine) ? portRow("video", engine.url) : row("video", "off");
    },
    async mcp() {
      const manifest = loadManifest();
      const { errors } = manifest;
      if (errors.length)
        return row("mcp", "warn", t("server:overview.config_errors", { count: errors.length }));
      const tools = allToolNames().size;
      if (!tools) return row("mcp", "unknown", t("server:overview.tools_not_loaded"));
      const [shared] = await base.valeurs("SELECT COUNT(*) FROM mcp_shared_servers WHERE enabled = 1");
      // The tools of the application are one server, whatever the number of entries that carry them.
      const servers = 1 + manifest.externals().length + storedCount(shared?.[0] ?? 0, "shared MCP servers");
      return row(
        "mcp",
        "ok",
        listed(t("admin:status.servers", { count: servers }), t("server:overview.tools", { count: tools })),
      );
    },
    async routines() {
      const [counts] = await base.valeurs(
        "SELECT COUNT(*), SUM(CASE WHEN enabled = 1 THEN 1 ELSE 0 END) FROM editor_routines",
      );
      const on = storedCount(counts?.[1] ?? 0, "active routines");
      const paused = storedCount(counts?.[0], "routines") - on;
      const said = listed(
        on > 0 && t("admin:status.routines_on", { count: on }),
        paused > 0 && t("admin:status.routines_paused", { count: paused }),
      );
      return row("routines", "unknown", said || t("admin:status.no_routine"));
    },
    async vision() {
      reloadDesktopConfigFromDisk(false);
      const machines = configFile().desktop.targets.length;
      if (!machines) return row("vision", "off");
      const url = config.VISION_ENDPOINT_URL.trim();
      if (url && !(await portOpen(url))) return silent("vision", shortAddress(url));
      return row("vision", "ok", t("admin:status.machines", { count: machines }), shortAddress(url));
    },
    async containers() {
      try {
        const running = await runningSandboxes(base);
        if (!running) return row("containers", "unknown");
        if (!running.count) return row("containers", "unknown", t("admin:status.none_running"));
        return row("containers", "ok", t("admin:status.running", { count: running.count }));
      } catch (e) {
        // The host answered: Docker did not.
        if (!(e instanceof HostError) || e.status !== 502) throw e;
        return row("containers", "down", t("server:overview.docker_silent"));
      }
    },
    async toolhosts() {
      const hosts = await Promise.all([...hotesDeclares().hotes].map(([id, spec]) => sonderHote(id, spec)));
      if (!hosts.length) return row("toolhosts", "unknown");
      const lost = hosts.filter((h) => h["reachable"] === false).length;
      if (!lost) return row("toolhosts", "ok", t("admin:status.engines_up", { count: hosts.length }));
      const state = lost < hosts.length ? "warn" : "down";
      return row("toolhosts", state, t("admin:status.hosts_down", { count: lost }));
    },
    async sign_in() {
      const count = lireReglagesAuth().providers.filter((p) => p.enabled).length;
      return count ? row("sign_in", "ok", t("admin:status.sources", { count })) : row("sign_in", "off");
    },
    async external() {
      return row("external", configFile().mcp.tokens.tools_enabled ? "ok" : "off");
    },
    async database() {
      try {
        const info = await dbInfo(base, { location: "", cheminSqlite: config.DB_PATH });
        const engine = info.backend === "sqlite" ? "SQLite" : "PostgreSQL";
        return row("database", "ok", info.size_bytes ? formatSize(info.size_bytes) : "", engine);
      } catch (e) {
        return row("database", "down", cut(errorMessage(e), 80) || t("admin:overview.state.down"));
      }
    },
  };
}

/** What the page says besides the services. */
export interface Facts {
  /** Tool calls of the last 24 h, and those that failed. */
  toolCalls(): Promise<{ readonly calls: number; readonly failed: number }>;
  /** Last backup, here or sent; `failure`: why the last sending failed. */
  backup(): Promise<{ readonly at: number | null; readonly sent: boolean; readonly failure: string | null }>;
  security(): Promise<{
    readonly https: boolean;
    readonly passwordRule: boolean;
    readonly passwordToChange: boolean;
  }>;
  /** `begun`: somebody has talked to the assistant. */
  use(): Promise<{ readonly accounts: number; readonly begun: boolean }>;
  /** Settings changed since the start and read only then. */
  pending(): Promise<string[]>;
  /** What is wrong with the security log. */
  securityLog?(): Promise<readonly Omit<Alert, "page" | "paths">[]>;
}

/** Number a stored timestamp stands for: a number, or a float read from JSON (an object whose `valueOf` is its number); anything else 0. */
function timestampOf(v: unknown): number {
  const n = typeof v === "object" && v !== null ? v.valueOf() : v;
  return typeof n === "number" ? n : 0;
}

/** The facts of this instance, read in the base and in config.json. */
export function defaultFacts(base: Base, now: () => number, pending: Facts["pending"]): Facts {
  /** A count of the base; one that cannot be read is said in the log and shown as none. */
  const counted = async (what: string, sql: string, ...values: Valeur[]): Promise<number> => {
    const read = async (): Promise<number> =>
      storedCount((await base.valeurs(sql, values))[0]?.[0] ?? 0, what);
    return (await bestEffort(`[overview] ${what} unreadable`, read)) ?? 0;
  };
  return {
    async toolCalls() {
      const recent = "SELECT COUNT(*) FROM tool_call_metrics WHERE ts > ?";
      const since = now() - 86_400;
      const [calls, failed] = await Promise.all([
        counted("tool calls", recent, since),
        counted("failed tool calls", `${recent} AND (${TOOL_CAUSE}) <> ''`, since),
      ]);
      return { calls, failed };
    },
    async backup() {
      const stored = await bestEffort("[overview] last backup unreadable", () =>
        base.valeurs("SELECT MAX(created_at) FROM metric_events WHERE event_type = 'backup_created'"),
      );
      const remote = bestEffort("[overview] remote backup settings unreadable", getRemoteConfig) ?? {};
      const sent = estDict(remote["last_send"]) ? remote["last_send"] : {};
      const failure = typeof sent["error"] === "string" ? cut(sent["error"], 120) : "";
      return {
        at: Math.max(timestampOf(stored?.[0]?.[0]), timestampOf(sent["ok_at"])) || null,
        sent: remote["enabled"] === true,
        failure: sent["ok"] === false ? failure : null,
      };
    },
    async security() {
      const { minLength, ...asked } = passwordPolicy(configFile());
      const waiting = "SELECT COUNT(*) FROM users WHERE is_admin = 1 AND must_change_pwd = 1";
      return {
        https: httpsEnabled(),
        passwordRule: minLength > 0 || Object.values(asked).includes(true),
        passwordToChange: (await counted("temporary passwords", waiting)) > 0,
      };
    },
    async use() {
      const accounts = await counted("accounts", "SELECT COUNT(*) FROM users");
      return { accounts, begun: (await base.valeurs("SELECT 1 FROM chats LIMIT 1")).length > 0 };
    },
    pending,
  };
}

const LEVELS: readonly Alert["level"][] = ["danger", "warn", "info"];

/** What needs an administrator, the most serious first. */
function alertsOf(
  services: readonly Service[],
  o: {
    readonly [K in "toolCalls" | "backup" | "security" | "pending"]: Awaited<ReturnType<Facts[K]>>;
  },
  now: number,
): Alert[] {
  const alerts: Alert[] = [];
  const add = (id: string, level: Alert["level"], page: string, title: string, detail = ""): void => {
    alerts.push({ id, level, title, detail, page });
  };
  if (o.pending.length)
    alerts.push({
      id: "restart",
      level: "warn",
      title: t("server:overview.alert.restart"),
      detail: t("admin:shell.restart.pending", { count: o.pending.length }),
      page: "",
      paths: o.pending,
    });
  if (services.every((s) => s.page !== "inference" || s.state === "off"))
    add(
      "engine",
      "danger",
      "inference",
      t("server:overview.alert.no_engine"),
      t("server:overview.alert.no_engine_detail"),
    );
  if (!o.security.https)
    add("https", "warn", "https", t("server:overview.alert.https"), t("server:overview.alert.https_detail"));
  for (const { id, label, target, state, detail, page } of services)
    if (state === "down" || state === "warn")
      add(
        `svc-${id}`,
        state === "down" ? "danger" : "warn",
        page,
        page === "inference" ? t("server:overview.alert.engine", { name: label }) : label,
        listed(detail, target),
      );
  if (o.security.passwordToChange)
    add(
      "admin-pwd",
      "danger",
      "accounts",
      t("server:overview.alert.admin_password"),
      t("server:overview.alert.admin_password_detail"),
    );
  const age = o.backup.at === null ? null : (now - o.backup.at) / 86_400;
  if (age === null)
    add(
      "backup",
      "warn",
      "backup",
      t("server:overview.alert.no_backup"),
      t("server:overview.alert.no_backup_detail"),
    );
  else if (age > BACKUP_STALE_DAYS)
    add(
      "backup",
      "warn",
      "backup",
      t("server:overview.alert.old_backup"),
      t("server:overview.alert.old_backup_detail", { count: Math.trunc(age) }),
    );
  if (o.backup.failure !== null)
    add("backup-remote", "warn", "backup", t("server:overview.alert.remote_backup"), o.backup.failure);
  const { calls, failed } = o.toolCalls;
  if (failed >= 5 && failed / calls >= 0.1)
    add(
      "tools",
      "warn",
      "tool-calls",
      t("admin:nav.pages.tool_calls.label"),
      t("server:overview.alert.tools_detail", { pct: Math.round((100 * failed) / calls), failed, calls }),
    );
  if (!o.security.passwordRule)
    add(
      "pwd-policy",
      "warn",
      "password-policy",
      t("server:overview.alert.passwords"),
      t("server:overview.alert.passwords_detail"),
    );
  return alerts;
}

/** Runs every probe at once, then says what is wrong and what is left to do. */
export async function collectOverview(
  probes: Probes,
  facts: Facts,
  journal: Journal,
  now: () => number,
): Promise<Overview> {
  const [rows, toolCalls, backup, security, use, pending, log] = await Promise.all([
    Promise.all(SERVICE_IDS.map((id) => guarded(probes[id], row(id, "unknown"), journal, SLOW[id]))),
    facts.toolCalls(),
    facts.backup(),
    facts.security(),
    facts.use(),
    facts.pending(),
    bestEffort("[overview] security log state unreadable", async () => facts.securityLog?.()),
  ]);
  const services = rows.flat();
  const at = now();
  const alerts = [
    ...alertsOf(services, { toolCalls, backup, security, pending }, at),
    ...(log ?? []).map((alert) => ({ ...alert, page: "audit-logging" })),
  ];
  const running = (page: string): boolean => services.some((s) => s.page === page && s.state === "ok");
  const setup = {
    engine: running("inference"),
    https: security.https,
    passwords: security.passwordRule,
    accounts: use.accounts > 1 || running("oidc"),
    backup: backup.sent,
  };
  return {
    generated_at: at,
    alerts: alerts.sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level)),
    services,
    backup: { at: backup.at },
    setup: use.begun || !Object.values(setup).includes(false) ? null : setup,
    restart: { pending },
  };
}

/** The page of a moderator: nothing of the security log but the names of what is wrong (reason of a hold, paths, system errors). */
export const moderatorView = (view: Overview): Overview => ({
  ...view,
  alerts: view.alerts.map((a) => (a.id.startsWith("audit-") ? { ...a, detail: "" } : a)),
});
