// SPDX-License-Identifier: MIT
/** apps/core/src/admin/vue.ts — vue d'ensemble de la console : sondes bornées, chiffres de 24 h, sauvegardes et alertes « À traiter » (admin/overview.py). */
import { connect } from "node:net";

import { bestEffort, estDict, fixedText, hostname, port, scaledSize, urlsplit } from "@elpis/common";
import type { Dict } from "@elpis/common";
import {
  config,
  configFile,
  httpsEnabled,
  reloadCompressionConfigFromDisk,
  reloadDesktopConfigFromDisk,
} from "@elpis/config";
import type { Base } from "@elpis/db";
import { dbInfo } from "@elpis/db";
import { formatsFor } from "@elpis/i18n";
import type { TextKey } from "@elpis/i18n";
import { load as chargerManifeste } from "@elpis/mcp";

import { passwordPolicy } from "../accounts/aides";
import { getImageConfig, imageReady } from "../images/config";
import type { Journal } from "../journal";
import { currentLanguage, t } from "../language";
import { getSharedSecret, listSharedConnectors } from "../llm/connecteurs";
import { testConnector } from "../llm/providers/decouverte";
import { relireMoteurIntegre } from "../llm/relecture-moteur";
import { getLlmHealth } from "../llm/sante";
import { getRemoteConfig } from "../ops/remote-backup";
import { allToolNames } from "../tools/categories";
import { configVoix, drapeauxVoix } from "../voice/config";

export const CACHE_TTL = 15.0;
const PROBE_TIMEOUT = 3.0;
const TCP_TIMEOUT = 1.5;
const BACKUP_STALE_DAYS = 7;
const MAX_CONNECTORS = 8;

type Ligne = Dict;
type Sonde = () => Promise<Ligne | Ligne[]>;

export interface Sondes {
  llm: Sonde;
  connecteurs: Sonde;
  compression: Sonde;
  vision: Sonde;
  voix: Sonde;
  images: Sonde;
  mcp: Sonde;
  bac: Sonde;
  base: Sonde;
}

export interface Faits {
  kpis(): Promise<Dict>;
  sauvegarde(): Promise<Dict>;
  securite(): Promise<Dict>;
  enAttente(): Promise<string[]>;
  /** Alertes du journal de sécurité (propre au TS) : disque, horloge, clé, centralisation, écritures, gel. */
  journalSecurite?(): Promise<readonly { id: string; level: string; title: string; detail: string }[]>;
}

/** Une ligne de l'inventaire ; `state` : ok · down · warn · off · unknown. */
export function svc(
  sid: string,
  label: string,
  target: string,
  state: string,
  detail = "",
  page = "",
): Ligne {
  return { id: sid, label, target, state, detail, page };
}

/** Name and console page of each service. */
const SERVICES = {
  llm: ["server:overview.service.llm", "inference"],
  connectors: ["server:overview.service.connectors", "inference"],
  compression: ["server:overview.service.compression", "compression"],
  vision: ["server:overview.service.vision", "vision"],
  voice: ["server:overview.service.voice", "voice"],
  images: ["server:overview.service.images", "images"],
  mcp: ["server:overview.service.mcp", "mcp"],
  sandbox: ["server:overview.service.sandbox", "sandbox-limits"],
  database: ["server:overview.service.database", "data"],
} as const satisfies Readonly<Record<string, readonly [TextKey, string]>>;
type ServiceId = keyof typeof SERVICES;

function serviceRow(id: ServiceId, target: string, state: string, detail = ""): Ligne {
  const [label, page] = SERVICES[id];
  return svc(id, t(label), target, state, detail, page);
}

/** Row of a service judged by its port alone. */
async function portRow(id: ServiceId, url: string): Promise<Ligne> {
  return (await portJoignable(url))
    ? serviceRow(id, court(url), "ok", t("admin:overview.state.ok"))
    : serviceRow(id, court(url), "down", t("admin:overview.state.down"));
}

/** `_short` : `http://10.0.0.5:8081/v1/chat/completions` → `10.0.0.5:8081`. */
export function court(url: string): string {
  if (!url) return "";
  const abrege = bestEffort(
    "[admin] URL not parseable for display",
    () => {
      const u = urlsplit(url.includes("://") ? url : `http://${url}`);
      const hote = hostname(u) ?? "";
      const p = port(u);
      return p ? `${hote}:${p}` : hote;
    },
    () => true,
  );
  return abrege ?? Array.from(url).slice(0, 60).join("");
}

const SIZES: readonly TextKey[] = [
  "server:size.b",
  "server:size.kb",
  "server:size.mb",
  "server:size.gb",
  "server:size.tb",
];

/** A size as the language writes it: whole bytes and KB, one decimal beyond. */
export function formatSize(n: number): string {
  const { value, rank } = scaledSize(n);
  const digits = rank < 2 ? 0 : 1;
  const text = formatsFor(currentLanguage()).number(Number(fixedText(value, digits)), {
    minimumFractionDigits: digits,
    useGrouping: false,
  });
  return t(SIZES[rank] ?? "server:size.b", { value: text });
}

/** `_shared_service_reachable` : le port de l'URL accepte-t-il une connexion TCP ? */
export function portJoignable(url: string, delaiS = TCP_TIMEOUT): Promise<boolean> {
  const cible = bestEffort(
    "[admin] URL not parseable for reachability probe",
    () => {
      const u = urlsplit(url.includes("://") ? url : `http://${url}`);
      return { hote: hostname(u) || "127.0.0.1", numero: port(u) || (u.scheme === "https" ? 443 : 80) };
    },
    () => true,
  );
  if (cible === undefined) return Promise.resolve(false);
  const { hote, numero } = cible;
  return new Promise((resolve) => {
    let so: ReturnType<typeof connect>;
    try {
      so = connect({ host: hote, port: numero, timeout: delaiS * 1000 });
    } catch {
      resolve(false);
      return;
    }
    const fin = (ok: boolean): void => {
      so.destroy();
      resolve(ok);
    };
    so.once("connect", () => fin(true));
    so.once("timeout", () => fin(false));
    so.once("error", () => fin(false));
  });
}

/** `_guard`: a probe that throws or runs over its time gives its fallback line, unknown. */
export async function garde(
  sonde: () => Promise<Ligne | Ligne[]>,
  repli: Ligne,
  journal: Journal,
  delaiS = PROBE_TIMEOUT + 1.0,
): Promise<Ligne | Ligne[]> {
  let minuterie: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      sonde(),
      new Promise<never>((_, rejeter) => {
        minuterie = setTimeout(() => rejeter(new Error("TimeoutError")), delaiS * 1000);
      }),
    ]);
  } catch (e) {
    journal.info(`[overview] probe ${String(repli["id"])}: ${e instanceof Error ? e.message : String(e)}`);
    const out: Ligne = { ...repli };
    if (!Object.hasOwn(out, "state")) out["state"] = "unknown";
    out["detail"] =
      typeof out["detail"] === "string" && out["detail"] !== ""
        ? out["detail"]
        : t("server:overview.probe_no_answer");
    return out;
  } finally {
    clearTimeout(minuterie);
  }
}

interface DependancesSondes {
  readonly base: Base;
  readonly journal: Journal;
  /** Sonde du bac à sable (Docker, image, conteneurs actifs) : le core TS ne pilote pas Docker. */
  readonly bac?: Sonde;
}

/** Sondes réelles : moteur local, connecteurs partagés, compression, vision, voix, images, outils MCP, bac, base. */
export function sondesParDefaut(dep: DependancesSondes): Sondes {
  return {
    async llm() {
      relireMoteurIntegre();
      const target = court(config.LLAMA_URL || "");
      const health = await getLlmHealth();
      if (health["server_reachable"] !== true)
        return serviceRow("llm", target, "down", t("admin:overview.state.down"));
      const models = health["models_loaded"];
      const n = Array.isArray(models) ? models.length : 0;
      return serviceRow(
        "llm",
        target,
        "ok",
        n ? t("server:overview.models_loaded", { count: n }) : t("server:overview.no_model_loaded"),
      );
    },
    async connecteurs() {
      const lignes = (await listSharedConnectors(dep.base))
        .filter((r) => r["enabled"] !== false)
        .slice(0, MAX_CONNECTORS);
      const un = async (r: Dict): Promise<Ligne> => {
        const etiquette = firstText(r["label"], r["provider_type"]) || t("server:overview.connector");
        const ligne = svc(
          `conn-${String(r["id"])}`,
          etiquette,
          court(firstText(r["base_url"])),
          "unknown",
          "",
          "inference",
        );
        const secret = await getSharedSecret(dep.base, Number(r["id"]));
        const res = await testConnector(secret ?? r, { timeout: PROBE_TIMEOUT });
        if (res["ok"] === true) {
          const n = typeof res["models_count"] === "number" ? res["models_count"] : 0;
          return { ...ligne, state: "ok", detail: t("server:overview.models", { count: n }) };
        }
        return {
          ...ligne,
          state: "down",
          detail: Array.from(firstText(res["hint"], res["error"]) || t("admin:overview.state.down"))
            .slice(0, 80)
            .join(""),
        };
      };
      return (await Promise.all(
        lignes.map((r) =>
          garde(
            () => un(r),
            svc(
              `conn-${String(r["id"])}`,
              firstText(r["label"]) || t("server:overview.connector"),
              court(firstText(r["base_url"])),
              "unknown",
              "",
              "inference",
            ),
            dep.journal,
          ),
        ),
      )) as Ligne[];
    },
    async compression() {
      reloadCompressionConfigFromDisk(false);
      if (!config.COMPRESSION_ENABLED) return serviceRow("compression", "", "off");
      const url = config.COMPRESSION_ENDPOINT_URL || "";
      return url ? portRow("compression", url) : serviceRow("compression", "", "same");
    },
    async vision() {
      reloadDesktopConfigFromDisk(false);
      const url = (config.VISION_ENDPOINT_URL || "").trim();
      return url
        ? portRow("vision", url)
        : serviceRow("vision", "", "off", t("server:overview.vision_not_set"));
    },
    async voix() {
      const cfg = configVoix();
      const [stt, tts] = drapeauxVoix(cfg);
      if (!(stt || tts)) return serviceRow("voice", "", "off");
      const sections = (
        [
          ["stt", stt, "server:overview.stt_reachable", "server:overview.stt_unreachable"],
          ["tts", tts, "server:overview.tts_reachable", "server:overview.tts_unreachable"],
        ] as const
      ).filter(([, actif]) => actif);
      const oks = await Promise.all(sections.map(([cle]) => portJoignable(cfg[cle].endpoint_url)));
      const cibles = sections.map(([cle]) => court(cfg[cle].endpoint_url));
      const parties = sections.map(([, , reachable, unreachable], i) => t(oks[i] ? reachable : unreachable));
      const etat = oks.every((o) => o) ? "ok" : !oks.some((o) => o) ? "down" : "warn";
      return serviceRow("voice", [...new Set(cibles)].join(" · "), etat, parties.join(" · "));
    },
    async images() {
      const cfg = getImageConfig();
      return imageReady(cfg) ? portRow("images", cfg.url) : serviceRow("images", "", "off");
    },
    async mcp() {
      const n = allToolNames().size;
      const errors = chargerManifeste().errors.length;
      if (errors) return serviceRow("mcp", "", "warn", t("server:overview.config_errors", { count: errors }));
      if (!n) return serviceRow("mcp", "", "unknown", t("server:overview.tools_not_loaded"));
      return serviceRow("mcp", "", "ok", t("server:overview.tools", { count: n }));
    },
    async bac() {
      if (!dep.bac) throw new Error("no sandbox probe in this process");
      return dep.bac();
    },
    async base() {
      let info;
      try {
        info = await dbInfo(dep.base, { location: "", cheminSqlite: config.DB_PATH });
      } catch (e) {
        const message = Array.from(e instanceof Error ? e.message : String(e))
          .slice(0, 80)
          .join("");
        return serviceRow("database", "", "down", message || t("admin:overview.state.down"));
      }
      const names: Record<string, string> = {
        sqlite: "SQLite",
        postgresql: "PostgreSQL",
        postgres: "PostgreSQL",
      };
      const engine =
        names[String(info.backend).toLowerCase()] ??
        (String(info.backend || "") || t("server:overview.service.database"));
      const size = info.size_bytes;
      return serviceRow(
        "database",
        engine,
        "ok",
        typeof size === "number" && size > 0 ? formatSize(size) : t("admin:overview.state.ok"),
      );
    },
  };
}

/** Number a stored timestamp stands for: a number, or a float read from JSON (an object whose `valueOf` is its number); anything else 0. */
function timestampOf(v: unknown): number {
  const n = typeof v === "object" && v !== null ? v.valueOf() : v;
  return typeof n === "number" ? n : 0;
}

/** First of `values` that is non-empty text, "" when none. */
function firstText(...values: unknown[]): string {
  for (const v of values) if (typeof v === "string" && v !== "") return v;
  return "";
}

/** `backup.remote` as the remote backup reads it (`getRemoteConfig`), reduced to what the overview shows: switched on, and the last send. */
function sauvegardeDistante(): { enabled: boolean; lastSend: Dict } {
  const cfg = getRemoteConfig();
  const last = cfg["last_send"];
  return { enabled: cfg["enabled"] === true, lastSend: estDict(last) ? last : {} };
}

interface DependancesFaits {
  readonly base: Base;
  readonly journal: Journal;
  readonly maintenant: () => number;
  readonly enAttente: () => Promise<string[]>;
}

/** Chiffres de 24 h, dernière sauvegarde, faits de sécurité et réglages en attente de redémarrage. */
export function faitsParDefaut(dep: DependancesFaits): Faits {
  return {
    async kpis() {
      const depuis = dep.maintenant() - 86400;
      const t = await dep.base.get<Record<string, unknown>>(
        "SELECT COUNT(*) AS turns, COALESCE(SUM(input_tokens), 0) AS input_tokens, " +
          "COALESCE(SUM(output_tokens), 0) AS output_tokens, " +
          "COALESCE(SUM(CASE WHEN status != 'ok' THEN 1 ELSE 0 END), 0) AS failures, " +
          "COUNT(DISTINCT user_id) AS users FROM usage_events WHERE ts > ?",
        [depuis],
      );
      let outils = { calls: 0, failed: 0 };
      try {
        const r = await dep.base.valeurs<[unknown, unknown]>(
          "SELECT COUNT(*), SUM(CASE WHEN status != 'success' THEN 1 ELSE 0 END) FROM tool_call_metrics WHERE ts > ?",
          [depuis],
        );
        outils = { calls: Number(r[0]?.[0] ?? 0) || 0, failed: Number(r[0]?.[1] ?? 0) || 0 };
      } catch (e) {
        dep.journal.info(
          `[overview] tool_call_metrics unreadable: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
      const total = Number(t?.["input_tokens"] ?? 0) + Number(t?.["output_tokens"] ?? 0);
      return {
        users: Number(t?.["users"] ?? 0) || 0,
        turns: Number(t?.["turns"] ?? 0) || 0,
        tokens: total,
        failures: Number(t?.["failures"] ?? 0) || 0,
        tool_calls: outils.calls,
        tool_failures: outils.failed,
      };
    },
    async sauvegarde() {
      let local = 0;
      try {
        const r = await dep.base.valeurs<[unknown]>(
          "SELECT MAX(created_at) FROM metric_events WHERE event_type='backup_created'",
        );
        local = Number(r[0]?.[0] ?? 0) || 0;
      } catch (e) {
        dep.journal.info(
          `[overview] metric_events unreadable: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
      let distante: { enabled: boolean; lastSend: Dict } = { enabled: false, lastSend: {} };
      try {
        distante = sauvegardeDistante();
      } catch (e) {
        dep.journal.info(
          `[overview] remote backup settings unreadable: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
      const okA = timestampOf(distante.lastSend["ok_at"]);
      const echec = distante.lastSend["ok"] === false;
      const erreur = distante.lastSend["error"];
      const mostRecent = Math.max(local, okA);
      return {
        at: mostRecent !== 0 ? mostRecent : null,
        remote_enabled: distante.enabled,
        remote_failed: echec,
        remote_error: echec && typeof erreur === "string" ? Array.from(erreur).slice(0, 120).join("") : "",
      };
    },
    async securite() {
      const file = configFile();
      const policy = passwordPolicy(file);
      const vide = !(
        policy.minLength > 0 ||
        policy.requireUppercase ||
        policy.requireLowercase ||
        policy.requireNumbers ||
        policy.requireSpecial
      );
      let aChanger = 0;
      try {
        const r = await dep.base.valeurs<[unknown]>(
          "SELECT COUNT(*) FROM users WHERE is_admin=1 AND must_change_pwd=1",
        );
        aChanger = Number(r[0]?.[0] ?? 0) || 0;
      } catch (e) {
        dep.journal.info(`[overview] users table unreadable: ${e instanceof Error ? e.message : String(e)}`);
      }
      return {
        https: httpsEnabled(),
        policy_empty: vide,
        admin_must_change: aChanger,
        instance_named: file.app_info.name.trim() !== "",
      };
    },
    enAttente: dep.enAttente,
  };
}

/** Alertes montrées à un modérateur : sans action, et sans détail pour celles du journal de sécurité (motif de gel, chemins, erreurs système). */
export function alertesPourModerateur(alertes: readonly Dict[]): Dict[] {
  return alertes.map((a) => ({
    ...a,
    action: "",
    ...(String(a["id"]).startsWith("audit-") ? { detail: "" } : {}),
  }));
}

/** `_collect` : sondes en parallèle, compression héritée du moteur local, alertes et liste d'installation. */
export async function collecter(
  sondes: Sondes,
  faits: Faits,
  journal: Journal,
  maintenant: () => number,
): Promise<Dict> {
  const probe = (id: ServiceId, run: Sonde, timeout?: number): Promise<Ligne | Ligne[]> =>
    garde(run, serviceRow(id, "", "unknown"), journal, timeout);
  const rows = await Promise.all([
    probe("llm", sondes.llm),
    probe("connectors", sondes.connecteurs, 2 * PROBE_TIMEOUT + 2.0),
    probe("compression", sondes.compression),
    probe("vision", sondes.vision),
    probe("voice", sondes.voix),
    probe("images", sondes.images),
    probe("mcp", sondes.mcp),
    probe("sandbox", sondes.bac, 2 * PROBE_TIMEOUT + 1.0),
    probe("database", sondes.base),
  ]);
  const services: Ligne[] = rows.flat();
  const llm = services.find((s) => s["id"] === "llm");
  for (const s of services)
    if (s["state"] === "same") {
      s["state"] = llm ? llm["state"] : "unknown";
      s["detail"] = t("server:overview.via_local_engine");
      s["inherited"] = true;
    }
  const [kpis, sauvegarde, sec, attente] = await Promise.all([
    faits.kpis(),
    faits.sauvegarde(),
    faits.securite(),
    faits.enAttente(),
  ]);
  const now = maintenant();
  const adminMustChange = typeof sec["admin_must_change"] === "number" && sec["admin_must_change"] !== 0;
  const alertes: Dict[] = [];
  if (attente.length)
    alertes.push({
      id: "restart",
      level: "warn",
      title: t("server:overview.alert.restart"),
      detail: t("admin:shell.restart.pending", { count: attente.length }),
      paths: attente,
      action: "restart",
    });
  for (const s of services) {
    if (s["inherited"] === true) continue;
    if (s["state"] === "down")
      alertes.push({
        id: `svc-${String(s["id"])}`,
        level: "danger",
        title: t("server:overview.alert.unreachable", { service: String(s["label"]) }),
        detail: firstText(s["target"]) || s["detail"],
        page: s["page"],
        action: "page",
      });
    else if (s["state"] === "warn")
      alertes.push({
        id: `svc-${String(s["id"])}`,
        level: "warn",
        title: t("server:overview.alert.service", {
          service: String(s["label"]),
          detail: firstText(s["detail"]) || t("server:overview.alert.to_check"),
        }),
        detail: s["target"],
        page: s["page"],
        action: "page",
      });
  }
  if (adminMustChange)
    alertes.push({
      id: "admin-pwd",
      level: "danger",
      title: t("server:overview.alert.admin_password"),
      detail: t("server:overview.alert.admin_password_detail"),
      page: "accounts",
      action: "page",
    });
  const a = timestampOf(sauvegarde["at"]) !== 0 ? timestampOf(sauvegarde["at"]) : null;
  const age = a === null ? null : (now - a) / 86400;
  if (age === null || age > BACKUP_STALE_DAYS)
    alertes.push({
      id: "backup",
      level: "warn",
      title: age
        ? t("server:overview.alert.backup_old", { count: Math.trunc(age) })
        : t("server:overview.alert.no_backup"),
      detail: "",
      page: "data",
      action: "backup",
    });
  if (sauvegarde["remote_failed"] === true)
    alertes.push({
      id: "backup-remote",
      level: "warn",
      title: t("server:overview.alert.remote_backup"),
      detail: sauvegarde["remote_error"],
      page: "data",
      action: "page",
    });
  const appels = Number(kpis["tool_calls"]);
  const echecs = Number(kpis["tool_failures"]);
  if (echecs >= 5 && appels && echecs / appels >= 0.1)
    alertes.push({
      id: "tools",
      level: "warn",
      title: t("server:overview.alert.tools", { pct: Number(fixedText((100 * echecs) / appels, 0)) }),
      detail: t("server:overview.alert.tools_detail", { failed: echecs, calls: appels }),
      page: "tool-calls",
      action: "page",
    });
  if (sec["https"] !== true)
    alertes.push({
      id: "https",
      level: "warn",
      title: t("server:overview.alert.https"),
      detail: t("server:overview.alert.https_detail"),
      page: "https",
      action: "page",
    });
  if (sec["policy_empty"] === true)
    alertes.push({
      id: "pwd-policy",
      level: "warn",
      title: t("server:overview.alert.password_policy"),
      detail: "",
      page: "sessions",
      action: "page",
    });
  if (faits.journalSecurite) {
    try {
      alertes.push(
        ...(await faits.journalSecurite()).map((al) => ({ ...al, page: "audit-logging", action: "page" })),
      );
    } catch (e) {
      journal.info(`[overview] security log state unreadable: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  const moteurOk = services.some(
    (s) => (s["id"] === "llm" || String(s["id"]).startsWith("conn-")) && s["state"] === "ok",
  );
  const installation = [
    {
      id: "name",
      label: t("server:overview.setup.name"),
      done: sec["instance_named"] === true,
      page: "instance",
    },
    { id: "engine", label: t("server:overview.setup.engine"), done: moteurOk, page: "inference" },
    {
      id: "admin-pwd",
      label: t("server:overview.setup.admin_password"),
      done: !adminMustChange,
      page: "accounts",
    },
    { id: "https", label: t("server:overview.setup.https"), done: sec["https"] === true, page: "https" },
    {
      id: "backup",
      label: t("server:overview.setup.backup"),
      done: sauvegarde["remote_enabled"] === true,
      page: "data",
    },
  ];
  return {
    generated_at: now,
    alerts: alertes,
    services,
    kpis,
    backup: { at: a, remote_enabled: sauvegarde["remote_enabled"] },
    setup: installation,
    restart: { pending: attente },
  };
}
