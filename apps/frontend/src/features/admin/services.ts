// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/services.ts — title line of the console pages: the switch of the service, how it is doing in a few words, and what its "Test" button tries. */
import type { HttpsStatusResponse } from "@elpis/contracts";
import { LANGUAGES } from "@elpis/i18n";

import { formatNumber, formatRelative } from "../../platform/format";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { PRODUCT_VERSION } from "../../platform/version";
import { skinLabel } from "../../utils/look-names";
import { asObject } from "../../utils/json-read";
import { AGENT_TYPES } from "./agent-types";
import type { AdminDomain } from "./domain";
import { fieldsOf, MAIN_ENGINE } from "./engines";
import type { McpServer } from "./mcp-servers";
import { passwordRule, RULE_NAMES } from "./password-rules";
import { durationText, SETTINGS, settingOf } from "./settings";
import type { Field } from "./settings";
import { ownColors } from "./settings/appearance";
import type { Probe } from "./state";
import { says } from "./status";
import type { Status } from "./status";

type State = (adm: AdminDomain) => Status | null;
interface Service {
  /** Setting that turns the whole service on. */
  readonly power?: Field;
  readonly powerHint?: TextKey;
  /** What it brings, said while it is off. */
  readonly off?: TextKey;
  readonly state?: State;
  /** Tries what the page is made of, when its settings hold no address to try. */
  readonly test?: (adm: AdminDomain) => Promise<unknown>;
}

const list = (...parts: readonly (string | false)[]): string => parts.filter(Boolean).join(", ");
/** A setting as its row writes it. */
const written = (adm: AdminDomain, field: Field): string =>
  adm.settingText(settingOf(field), adm.readField(field));
/** Rows of the home page about the services of a page. */
const watched = (adm: AdminDomain, page: string) =>
  (adm.overview?.services ?? []).filter((s) => s.page === page && s.state !== "off" && s.state !== "unknown");

/** A service reached at the addresses of its page: tried there, else as the home page last saw it. */
const reached =
  (page: string): State =>
  (adm) => {
    const addresses = (SETTINGS[page] ?? []).filter((s) => s.kind === "address" && adm.readField(s.field));
    if (!addresses.length) return says(t("admin:status.no_address"), "todo");
    const tried = addresses.filter((s) => adm.probes[s.field] && adm.probes[s.field]?.state !== "busy");
    if (tried.length === addresses.length) {
      const silent = tried.filter((s) => adm.probes[s.field]?.state === "down");
      if (!silent.length) return says(t("admin:overview.state.ok"), "ok");
      if (silent.length === tried.length) return says(t("admin:overview.state.down"), "down");
      return says(t("admin:status.silent", { names: silent.map((s) => t(s.label)).join(", ") }), "warn");
    }
    const [row] = watched(adm, page);
    return row ? says(row.detail || t("admin:overview.state.ok"), row.state as Status["sign"]) : null;
  };

/** What was just found at an address. */
const probeStatus = ({ state, text }: Probe): Status =>
  says(text || t("admin:probes.running"), state === "busy" ? "none" : state);
/** An engine of the list: as it was just tried, else as the home page last saw it. */
export function engineStatus(adm: AdminDomain, id: string): Status {
  const { address } = fieldsOf(id);
  const probe = adm.probes[address];
  if (probe) return probeStatus(probe);
  if (!adm.readField(address)) return says(t("admin:status.no_address"), "todo");
  if (adm.engineOff(id)) return says(t("admin:engines.off"), "off");
  const row = watched(adm, "inference").find((s) => s.id === (id === MAIN_ENGINE ? "llm" : `conn-${id}`));
  return row ? says(row.detail || t("admin:overview.state.ok"), row.state as Status["sign"]) : says("");
}
/** Engines that answer and those that do not. */
function enginesSaid(signs: readonly string[]): Status | null {
  const up = signs.filter((sign) => sign === "ok").length;
  const down = signs.filter((sign) => sign === "down").length;
  if (!up) return down ? says(t("admin:status.no_engine"), "down") : null;
  return says(
    list(
      t("admin:status.engines_up", { count: up }),
      down > 0 && t("admin:status.engines_down", { count: down }),
    ),
    down ? "warn" : "ok",
  );
}
const engines: State = (adm) => enginesSaid(adm.engineIds.map((id) => engineStatus(adm, id).sign));

const compaction: State = (adm) => {
  const tokens = Number(adm.readField("compression:threshold_tokens"));
  const share = Number(adm.readField("compression:threshold_pct"));
  if (tokens) return says(t("admin:status.at", { value: written(adm, "compression:threshold_tokens") }));
  return says(
    share
      ? t("admin:status.context", { value: written(adm, "compression:threshold_pct") })
      : t("admin:status.context_full"),
  );
};

/** What does not answer, by name while the names stay readable. */
const silentNames = (names: readonly string[]): string =>
  names.length > 2
    ? t("admin:status.hosts_down", { count: names.length })
    : t("admin:status.silent", { names: names.join(", ") });
/** A server of the list: turned off, or as it was just tried. */
export function serverStatus({ on, address, probe }: McpServer): Status {
  if (!on) return says(t("admin:mcp.off"), "off");
  if (!address) return says(t("admin:status.no_address"), "todo");
  return probe ? probeStatus(probe) : says("");
}
/** The tools of the application, whatever the number of servers that carry them. */
export function ownToolsStatus(adm: AdminDomain): Status {
  const silent = adm.ownServers.filter((s) => s.enabled && s.reachable === false).map((s) => s.name);
  if (silent.length) return says(silentNames(silent), "down");
  return says(t("admin:hosts.tools", { count: adm.ownTools }), "ok");
}
const toolServers: State = (adm) => {
  if (!adm.mcpManifest) return null;
  const [row] = watched(adm, "mcp");
  if (row?.state === "warn") return says(row.detail, "warn");
  const own = ownToolsStatus(adm);
  const down = adm.serversInUse.filter((s) => s.probe?.state === "down").map((s) => s.name);
  if (own.sign === "down") down.unshift(t("admin:mcp.own"));
  if (down.length) return says(silentNames(down), "warn");
  const tools = adm.serversInUse.reduce((sum, s) => sum + (s.probe?.tools?.length ?? 0), adm.ownTools);
  return says(
    list(
      t("admin:status.servers", { count: adm.serversInUse.length + 1 }),
      t("admin:hosts.tools", { count: tools }),
    ),
    "ok",
  );
};

const routines: State = (adm) => {
  if (!adm.adminRoutines) return null;
  const on = adm.adminRoutines.filter((r) => r.enabled).length;
  const paused = adm.adminRoutines.length - on;
  if (!adm.adminRoutines.length) return says(t("admin:status.no_routine"));
  return says(
    list(
      on > 0 && t("admin:status.routines_on", { count: on }),
      paused > 0 && t("admin:status.routines_paused", { count: paused }),
    ),
  );
};

const machines: State = (adm) => {
  const count = adm.configForm?.desktop.targets.length ?? 0;
  return says(count ? t("admin:status.machines", { count }) : t("admin:status.no_machine"));
};

const containers: State = (adm) => {
  if (!adm.sandboxContainers) return null;
  const count = adm.sandboxContainers.filter((c) => c.state === "running").length;
  return says(count ? t("admin:status.running", { count }) : t("admin:status.none_running"));
};

const signIn: State = (adm) => {
  const state = adm.authState;
  if (!state) return null;
  const on = state.providers.filter((p) => p.enabled);
  const count = adm.authActive.length;
  if (!on.length) return says(t("admin:status.off.sign_in"), "off");
  if (!count) return says(t("admin:status.no_source"), "down");
  return says(t("admin:status.sources", { count }), count < on.length ? "warn" : "ok");
};

const passwords: State = (adm) => {
  const rule = passwordRule(adm.configForm?.security.password_policy);
  return says(t(RULE_NAMES[rule]), rule === "none" ? "warn" : "none");
};

/** Below, the certificate has to be renewed. */
const RENEWAL_DAYS = 30;
/** Ports of the front end where nothing answers. */
export const silentPorts = ({ caddy, ports }: HttpsStatusResponse): string[] =>
  (["main", "admin"] as const).filter((service) => !caddy[service]).map((service) => `:${ports[service]}`);
/** Encrypted or not, until when, and whether the front end answers. */
export function httpsState(status: HttpsStatusResponse): Status {
  const missing = silentPorts(status);
  if (missing.length && (status.enabled || missing.length < 2))
    return says(t("admin:status.caddy_silent", { ports: missing.join(", ") }), "down");
  if (!status.enabled) return says(t("admin:status.not_encrypted"), "warn");
  if (!status.certificate) return says(t("admin:status.encrypted"), "ok");
  const count = Math.floor(status.certificate.valid_to / 86_400 - Date.now() / 86_400_000);
  if (count < 0) return says(t("admin:status.certificate_expired"), "down");
  return says(t("admin:status.certificate", { count }), count < RENEWAL_DAYS ? "warn" : "ok");
}

const securityLog: State = (adm) => {
  if (!adm.auditState || !adm.auditForm) return null;
  if (adm.auditState.retention.hold) return says(t("admin:status.purge_frozen"), "warn");
  const duration = written(adm, "audit:retention_days");
  if (!adm.auditState.signed) return says(t("admin:status.unsigned", { duration }), "warn");
  const worst = adm.auditState.alerts.some((alert) => alert.level === "danger");
  return says(t("admin:status.signed", { duration }), worst ? "down" : "ok");
};

const backup: State = (adm) => {
  if (!adm.overview) return null;
  const { at } = adm.overview.backup;
  if (!at) return says(t("admin:status.no_backup"), "warn");
  const hours = Math.max(0, Math.round((Date.now() / 1000 - at) / 3600));
  return says(
    hours < 48 ? formatRelative(-hours, "hour") : formatRelative(-Math.round(hours / 24), "day"),
    "ok",
  );
};

const database: State = (adm) => {
  const [row] = watched(adm, "database");
  return row ? says(list(row.target, row.detail), row.state as Status["sign"]) : null;
};

const signInPage: State = (adm) =>
  says(t(ownColors(adm.readField) ? "admin:status.own_colors" : "admin:settings.login.colors"));

const language: State = (adm) =>
  says(LANGUAGES.find((l) => l.code === adm.configForm?.i18n.default_language)?.name ?? "");

const home: State = (adm) => {
  if (adm.setupSteps) {
    const done = adm.setupSteps.filter(({ state }) => state === "done").length;
    return says(t("admin:setup.progress", { done, all: adm.setupSteps.length }));
  }
  if (!adm.overview) return null;
  const count = adm.overview.alerts.length;
  return says(count ? t("admin:overview.to_handle", { count }) : t("admin:overview.all_well"));
};

/** What each page says beside its title; a page absent from here says nothing. */
export const SERVICES: Readonly<Record<string, Service>> = {
  overview: { state: home },
  "technical-log": {
    state: ({ logErrors: count }) =>
      count ? says(t("admin:logs.errors", { count, n: formatNumber(count) })) : null,
  },
  inference: { state: engines, test: (adm) => adm.testEngines() },
  compression: { power: "compression:enabled", off: "admin:status.off.compression", state: compaction },
  voice: {
    power: "config:voice.enabled",
    powerHint: "admin:status.voice_help",
    off: "admin:status.off.voice",
    state: reached("voice"),
  },
  images: { power: "config:image.enabled", off: "admin:status.off.images", state: reached("images") },
  video: { power: "config:video.enabled", off: "admin:status.off.video", state: reached("video") },
  mcp: { state: toolServers, test: (adm) => Promise.all([adm.loadMcpManifest(), adm.testServers()]) },
  "sandbox-agents": {
    state: () => says(t("admin:status.agent_types", { count: Object.keys(AGENT_TYPES).length })),
  },
  routines: { state: routines },
  prompts: {
    state: (adm) => {
      const count = [...adm.usualPrompts, ...adm.otherPrompts].filter((p) => p.modified).length;
      return says(count ? t("admin:status.prompts_changed", { count }) : t("admin:status.prompts_original"));
    },
  },
  vision: { state: machines },
  "sandbox-limits": {
    state: (adm) =>
      says(
        list(
          written(adm, "exec:limits.memory_mb"),
          written(adm, "exec:limits.cpu_quota_pct"),
          t("admin:status.disk", { value: written(adm, "rights:everyone.disk") }),
        ),
      ),
  },
  "sandbox-network": {
    state: (adm) => says(t("admin:status.profiles", { count: adm.execConfig.network_profiles.length })),
  },
  "sandbox-containers": { state: containers },
  "sandbox-toolhosts": {
    test: (adm) => adm.loadToolhosts(),
    state: (adm) => {
      const hosts = adm.toolhosts?.hosts ?? [];
      const up = hosts.filter((h) => h.reachable !== false).length;
      if (!hosts.length) return null;
      return up === hosts.length
        ? says(t("admin:status.engines_up", { count: up }), "ok")
        : says(t("admin:status.hosts_down", { count: hosts.length - up }), up ? "warn" : "down");
    },
  },
  "password-policy": { state: passwords },
  sessions: {
    state: (adm) => says(durationText(Number(adm.readField("config:security.session.max_age_sec")))),
  },
  oidc: { state: signIn },
  "external-access": {
    power: "config:mcp.tokens.tools_enabled",
    off: "admin:status.off.external",
    state: (adm) => {
      if (!adm.oauthClients) return null;
      const count = adm.oauthClients.length;
      return says(count ? t("admin:status.applications", { count }) : t("admin:status.no_application"));
    },
  },
  identity: { state: (adm) => says(adm.configForm?.app_info.name ?? "") },
  welcome: {
    state: (adm) =>
      says(
        asObject(adm.readField("config:welcome.scene"))["mascottes_on"] === true
          ? t("admin:settings.welcome.mascots")
          : written(adm, "config:welcome.type"),
      ),
  },
  "login-page": { state: signInPage },
  skins: {
    state: (adm) => {
      const usual = adm.skinAdm.list.find((s) => s.id === adm.skinAdm.default);
      return usual ? says(t("admin:status.default_skin", { name: skinLabel(usual) })) : null;
    },
  },
  language: { state: language },
  backup: { state: backup },
  database: { state: database },
  retention: {
    state: (adm) =>
      says(
        t("admin:status.kept", {
          duration: written(adm, "config:maintenance.usage_events_retention_days"),
        }),
      ),
  },
  folders: {
    state: ({ places }) => (places.server ? says(t("admin:status.server", { name: places.server })) : null),
  },
  "security-log": { state: securityLog },
  "audit-logging": { state: securityLog },
  version: { state: () => says(PRODUCT_VERSION) },
  "changed-settings": {
    state: (adm) => {
      const count = adm.changedSettings.length;
      return says(count ? t("admin:status.settings_changed", { count }) : t("admin:status.all_default"));
    },
  },
  https: { state: (adm) => adm.httpsStatus && httpsState(adm.httpsStatus) },
  secrets: {
    state: (adm) => {
      const count = adm.secretsInstance.secrets.length;
      return says(count ? t("admin:status.secrets", { count }) : t("admin:status.no_secret"));
    },
  },
};

/** Title line of a page: off says what the service brings, on says how it is doing. */
export function statusOf(adm: AdminDomain, page: string): Status | null {
  const service = SERVICES[page];
  if (!service || !adm.pageReady) return null;
  if (service.power && service.off && !adm.readField(service.power)) return says(t(service.off), "off");
  return service.state?.(adm) ?? null;
}

/** How the service of a page is doing for the home page, as the server last saw it. */
export function seenStatus(adm: AdminDomain, page: string): Status | null {
  const rows = (adm.overview?.services ?? []).filter((s) => s.page === page);
  if (page === "inference") return enginesSaid(rows.map(({ state }) => state));
  const [row] = rows;
  // Nothing to try there: what the page says by itself.
  if (!row) return adm.overview ? (SERVICES[page]?.state?.(adm) ?? null) : null;
  return says(row.detail, row.state === "unknown" ? "none" : row.state);
}

/** What "Test" runs on a page; none while its service is off or has no address. */
export function testsOfPage(adm: AdminDomain, page: string): readonly (() => Promise<unknown>)[] {
  const { power, test } = SERVICES[page] ?? {};
  if (power && !adm.readField(power)) return [];
  return test ? [() => test(adm)] : adm.testsOf(page);
}
