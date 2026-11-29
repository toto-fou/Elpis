// SPDX-License-Identifier: MIT
/** apps/core/src/observability/routes.ts — console Métriques de l'admin : tableau de bord, Prometheus et son jeton, export CSV, purge, rapport quotidien, observabilité des outils et de l'audit (routes/admin/metrics.py, routes/admin/observability.py). */
import { randomBytes } from "node:crypto";

import { exigerRole } from "@elpis/auth";
import type { DependancesAuth } from "@elpis/auth";
import { schemaCorpsJetonScrape, schemaCorpsPurgeMetriques, schemaCorpsRapportAuto } from "@elpis/contracts";
import type { z } from "zod";
import { bestEffort, HttpError, sansFormule, safeSlice, trimWhiteSpace } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { configFile, sousVerrouConfigJson, writeConfigJson } from "@elpis/config";

import { lireConfigPourEcrire } from "../admin/aides";
import { sectionDict } from "../admin/securite";
import { localDatetime, walCheckpoint } from "@elpis/db";
import type { Base, Executeur, Valeur } from "@elpis/db";
import { etatEcritureAudit } from "@elpis/security";
import type { FastifyRequest } from "fastify";

import { journal } from "../journal";
import { auditerLecture, auditerRequete } from "../audit-log/auditer";
import { chercherJournal } from "../audit-log/recherche";
import { rechercheSousPlafond } from "../admin/routes-audit";
import { exigerLectureConsole } from "../admin/garde-console";
import { clauseTri, conditionRecherche, decalage } from "../admin/liste-paginee";
import { echantillonsDuProcess } from "./echantillonneur";
import { storedCount } from "./figures-schema";
import type { Echantillons } from "./echantillonneur";
import type { ContexteMetriques } from "./providers/base";
import { scrapeAutorise, textePrometheus } from "./prometheus";
import {
  aujourdhui,
  buildDailyReport,
  generateAndStoreDailyDigest,
  getDailyReport,
  listDailyReports,
} from "./rapports";
import { registry as registreParDefaut } from "./registre";
import type { MetricsRegistry } from "./registre";
import { CacheLecture } from "./cache-lecture";
import { MesureCpu } from "./sondes";
import type { Famille } from "../routes";
import { intParam, parseBody, parseParams, textParam } from "@elpis/http";
import type { CoreModule } from "../core-module";
import type { CoreContext } from "../core-module";
import { memoKey } from "../core-module";
import { brancherMoteurMetriques } from "./demarrage";
import type { MoteurMetriques } from "./demarrage";

const log = journal("metrics");

/** Tris permis des erreurs d'outils : clé de la requête vers colonne SQL (liste blanche). */
const TRIS_ERREURS_OUTILS: Readonly<Record<string, string>> = {
  ts: "ts",
  tool_name: "tool_name",
  server_name: "server_name",
  status: "status",
  duration_ms: "duration_ms",
  run_id: "run_id",
  user_id: "user_id",
};

export interface DependancesMetriques {
  readonly base: Base;
  readonly auth: DependancesAuth;
  readonly contexte: ContexteMetriques;
  readonly registre?: MetricsRegistry;
  /** Session d'équipe exigée quand le jeton de scrape manque (401/403 comme `require_user_id` + rôle). */
  readonly exigerEquipe?: (req: FastifyRequest) => Promise<number>;
  readonly echantillons?: () => Echantillons;
  readonly cpuPourcent?: () => number;
  readonly pid?: number;
  /** `secrets.token_urlsafe(32)`. */
  readonly genererJeton?: () => string;
  /** Horloge (ms) du cache de la synthèse par outil : injectée par les tests. */
  readonly horlogeCache?: () => number;
}

const PROCESSUS = ["admin"] as const;
const SANS_CACHE = { "cache-control": "no-cache" };
const SANS_STOCKAGE = { "cache-control": "no-store" };

/** Tables purgeables (liste fermée) et leur colonne de temps. */
const PURGEABLES: Readonly<Record<string, readonly [string, string]>> = {
  usage_events: ["usage_events", "ts"],
  metric_events: ["metric_events", "created_at"],
  tool_call_metrics: ["tool_call_metrics", "ts"],
  daily_usage_reports: ["daily_usage_reports", "created_at"],
  editor_routine_runs: ["editor_routine_runs", "started_at"],
};

type PurgeBody = z.output<typeof schemaCorpsPurgeMetriques>;

function estDict(v: unknown): v is Dict {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/** `_scrape_token` : jeton de scrape configuré, vide sinon. */
function jetonScrape(): string {
  return (
    bestEffort("[observability] read scrape token", () =>
      trimWhiteSpace(configFile().metrics.scrape_token),
    ) ?? ""
  );
}

/** `_purge_where` : clauses paramétrées, les seuls fragments interpolés viennent de la liste fermée. */
function clausePurge(cible: string, corps: PurgeBody): [string, string, Valeur[]] {
  const [table, colonne] = PURGEABLES[cible] as readonly [string, string];
  const sql = ["1=1"];
  const params: Valeur[] = [];
  for (const [bound, op] of [
    [corps.from, ">="],
    [corps.to, "<="],
  ] as const) {
    if (bound === null || bound === undefined) continue;
    sql.push(`${colonne} ${op} ?`);
    params.push(bound);
  }
  const types = corps.event_types;
  if (cible === "metric_events" && types && types.length) {
    const noms = types.map((t) => safeSlice(t, 0, 64)).slice(0, 40);
    sql.push(`event_type IN (${noms.map(() => "?").join(",")})`);
    params.push(...noms);
  }
  const sources = corps.sources;
  if (cible === "usage_events" && sources && sources.length) {
    const noms = sources.map((s) => safeSlice(s, 0, 32)).slice(0, 20);
    sql.push(`source IN (${noms.map(() => "?").join(",")})`);
    params.push(...noms);
  }
  return [table, sql.join(" AND "), params];
}

/** Comptes (et suppressions hors simulation) par cible ; une cible en échec compte 0. */
async function purger(x: Executeur, cibles: readonly string[], corps: PurgeBody, simulation: boolean) {
  const comptes: Record<string, number> = {};
  const supprimees: Record<string, number> = {};
  for (const cible of cibles) {
    const [table, where, params] = clausePurge(cible, corps);
    try {
      const [r] = await x.valeurs(`SELECT COUNT(*) FROM ${table} WHERE ${where}`, params);
      comptes[cible] = r ? storedCount(r[0], "purge count") : 0;
      if (!simulation)
        supprimees[cible] = (await x.run(`DELETE FROM ${table} WHERE ${where}`, params)).changes || 0;
    } catch (e) {
      log.warn(`[metrics/purge] ${cible} : ${e instanceof Error ? e.message : String(e)}`);
      if (!Object.hasOwn(comptes, cible)) comptes[cible] = 0;
    }
  }
  return { comptes, supprimees };
}

/** `csv.writer` (dialecte excel) : champ cité s'il contient `,`, `;` (séparateur d'un Excel français), `"`, `\r` ou `\n`, guillemets doublés, lignes en `\r\n` ; un texte en forme de formule est neutralisé. */
export function ligneCsvPy(champs: readonly unknown[]): string {
  const textes = champs.map((c) => (c === null || c === undefined ? "" : sansFormule(c, String(c))));
  return (
    textes
      .map((t, _i, tous) =>
        /[,;"\r\n]/u.test(t) || (tous.length === 1 && t === "") ? `"${t.replaceAll('"', '""')}"` : t,
      )
      .join(",") + "\r\n"
  );
}

const COLONNES_USAGE = [
  "ts",
  "user_id",
  "source",
  "origin_id",
  "parent_id",
  "model",
  "connector",
  "path",
  "input_tokens",
  "output_tokens",
  "submitted_tokens",
  "cache_read_tokens",
  "cache_creation_tokens",
  "duration_ms",
  "iterations",
  "status",
  "error_kind",
  "thinking_tokens",
  "run_id",
];

/** `api_export_metrics` : CSV des événements ou du registre d'usage sur `days` jours (1 à 3650). */
export async function exporterCsv(x: Executeur, cible: string, jours: number): Promise<string> {
  const depuis = Date.now() / 1000 - Math.max(1, Math.min(3650, jours)) * 86400;
  let colonnes: string[];
  let lignes: unknown[][];
  if (cible === "usage_events") {
    colonnes = COLONNES_USAGE;
    lignes = await x.valeurs(
      `SELECT ${localDatetime("ts", x.dialecte)} AS ts, ${colonnes.slice(1).join(", ")} FROM usage_events ` +
        "WHERE ts > ? ORDER BY ts ASC",
      [depuis],
    );
  } else {
    colonnes = ["event_type", "value", "tags", "user_id", "created_at"];
    lignes = await x.valeurs(
      `
                SELECT event_type, value, tags_json, user_id,
                       ${localDatetime("created_at", x.dialecte)} as created_at
                FROM metric_events WHERE created_at > ?
                ORDER BY created_at ASC
            `,
      [depuis],
    );
  }
  return [colonnes, ...lignes].map(ligneCsvPy).join("");
}

/** Durée de vie de la synthèse par outil (relancée à chaque entrée sur Appels d'outils). */
const TTL_SYNTHESE_OUTILS_MS = 30_000;

interface SyntheseOutils {
  totals: Dict;
  perTool: Dict[];
}

/** Les cinq agrégats communs aux requêtes par outil et globale (n, total_ms, n_error, n_blocked, n_timeout). */
const AGREGATS_OUTILS =
  "COUNT(*) AS n, COALESCE(SUM(duration_ms),0) AS total_ms, " +
  "SUM(CASE WHEN status='error'   THEN 1 ELSE 0 END) AS n_error, " +
  "SUM(CASE WHEN status='blocked' THEN 1 ELSE 0 END) AS n_blocked, " +
  "SUM(CASE WHEN status='timeout' THEN 1 ELSE 0 END) AS n_timeout";

/** Synthèse par outil ; les totaux se somment depuis la requête par outil quand elle n'a pas été tronquée par `limite`, sinon requête dédiée. */
async function calculerSyntheseOutils(
  base: Executeur,
  heures: number,
  limite: number,
): Promise<SyntheseOutils> {
  const entier = (v: unknown): number => storedCount(v, "tool call figure");
  const depuis = Date.now() / 1000 - heures * 3600;
  const lignes = await base.valeurs(
    `SELECT tool_name, ${AGREGATS_OUTILS}, SUM(CASE WHEN status!='success' THEN 1 ELSE 0 END) AS n_failed ` +
      "FROM tool_call_metrics WHERE ts > ? GROUP BY tool_name ORDER BY n DESC LIMIT ?",
    [depuis, limite],
  );
  const perTool = lignes.map((r) => {
    const [n, total] = [entier(r[1]), entier(r[2])];
    return {
      tool_name: r[0],
      n,
      total_ms: total,
      n_failed: entier(r[6]),
      avg_ms: n ? Math.floor(total / n) : 0,
    };
  });
  let total = (i: number): number => lignes.reduce((acc, r) => acc + entier(r[i + 1]), 0);
  if (lignes.length >= limite) {
    const [t] = await base.valeurs(`SELECT ${AGREGATS_OUTILS} FROM tool_call_metrics WHERE ts > ?`, [depuis]);
    total = (i) => entier(t?.[i]);
  }
  const totals = {
    n: total(0),
    total_ms: total(1),
    n_error: total(2),
    n_blocked: total(3),
    n_timeout: total(4),
  };
  return { totals, perTool };
}

export function creerFamilleMetriques(dep: DependancesMetriques): Famille {
  const { base } = dep;
  const registre = dep.registre ?? registreParDefaut;
  const exigerEquipe = dep.exigerEquipe ?? ((req) => exigerRole(req, dep.auth, [1, 2], "Staff required"));
  const syntheseOutils = new CacheLecture<SyntheseOutils>(TTL_SYNTHESE_OUTILS_MS, dep.horlogeCache);
  const mesureCpu = new MesureCpu();
  const cpuPourcent = dep.cpuPourcent ?? (() => mesureCpu.pourcentage());
  const genererJeton = dep.genererJeton ?? (() => randomBytes(32).toString("base64url"));
  return {
    nom: "metriques",
    routes: [
      {
        methode: "GET",
        chemin: "/api/admin/stats-dynamic",
        processus: PROCESSUS,
        acces: "staff",
        traiter: async (req, rep) => {
          const { query } = parseParams(req, {
            query: {
              scope_hours: intParam().default(24),
              ids: textParam().optional(),
              layout: intParam().default(0),
            },
          });
          const portee = [24, 168, 720].includes(query.scope_hours) ? query.scope_hours : 24;
          void rep.headers(SANS_CACHE);
          if (query.layout === 1) return { layout: registre.getLayout() };
          const debut = performance.now();
          let corps: Dict;
          if (query.ids) {
            const voulus = query.ids
              .split(",")
              .map((s) => s.trim())
              .filter((s) => s)
              .slice(0, 100);
            corps = { data: await registre.getWidgetsData(dep.contexte, voulus, portee), partial: true };
          } else corps = await registre.getDashboardConfig(dep.contexte, portee);
          void rep.header("server-timing", `calc;dur=${(performance.now() - debut).toFixed(1)}`);
          return corps;
        },
      },
      {
        methode: "GET",
        chemin: "/api/admin/metrics/scrape-token",
        processus: PROCESSUS,
        acces: "admin",
        traiter: async (_req, rep) => {
          const jeton = jetonScrape();
          void rep.headers(SANS_STOCKAGE);
          return { configured: Boolean(jeton), token: jeton || null };
        },
      },
      {
        methode: "POST",
        chemin: "/api/admin/metrics/scrape-token",
        processus: PROCESSUS,
        acces: "admin",
        traiter: async (req, rep) => {
          const action = parseBody(req, schemaCorpsJetonScrape.optional())?.action ?? "generate";
          const jeton = action === "revoke" ? "" : genererJeton();
          await sousVerrouConfigJson(() => {
            const cfg = lireConfigPourEcrire();
            sectionDict(cfg, "metrics")["scrape_token"] = jeton;
            writeConfigJson(cfg);
          });
          auditerRequete(req, `admin.metrics.scrape_token.${action}`);
          void rep.headers(SANS_STOCKAGE);
          return { configured: Boolean(jeton), token: jeton || null };
        },
      },
      {
        methode: "GET",
        chemin: "/api/admin/metrics/prometheus",
        processus: PROCESSUS,
        acces: "public",
        traiter: async (req, rep) => {
          const { token } = parseParams(req, { query: { token: textParam().optional() } }).query;
          const autorise = scrapeAutorise(jetonScrape(), req.headers.authorization ?? "", token);
          if (!autorise) await exigerEquipe(req);
          const texte = await textePrometheus({
            base,
            systeme: dep.contexte.systeme,
            cpuPourcent,
            echantillons: (dep.echantillons ?? echantillonsDuProcess)(),
            pid: dep.pid ?? process.pid,
            santeLlm: dep.contexte.santeLlm,
          });
          return rep.headers(SANS_CACHE).type("text/plain; version=0.0.4; charset=utf-8").send(texte);
        },
      },
      {
        methode: "GET",
        chemin: "/api/admin/export-metrics",
        processus: PROCESSUS,
        acces: "staff",
        traiter: async (req, rep) => {
          exigerLectureConsole(req);
          const { query } = parseParams(req, {
            query: { days: intParam().default(7), target: textParam().default("metric_events") },
          });
          if (query.target !== "metric_events" && query.target !== "usage_events")
            throw new HttpError(400, "Cible d'export inconnue");
          const texte = await exporterCsv(base, query.target, query.days);
          auditerRequete(req, "admin.metrics.export", {
            days: query.days,
            target: query.target,
            format: "csv",
          });
          const nom = `${query.target}_${query.days}j_${Math.trunc(Date.now() / 1000)}.csv`;
          return rep
            .header("content-disposition", `attachment; filename=${nom}`)
            .type("text/csv; charset=utf-8")
            .send(texte);
        },
      },
      {
        methode: "POST",
        chemin: "/api/admin/metrics/purge",
        processus: PROCESSUS,
        acces: "admin",
        traiter: async (req, rep) => {
          const corps = parseBody(req, schemaCorpsPurgeMetriques);
          const cibles = corps.targets;
          if (!cibles.length) throw new HttpError(400, "Aucune cible : précisez « targets »");
          const inconnues = cibles.filter((c) => !Object.hasOwn(PURGEABLES, c));
          if (inconnues.length)
            throw new HttpError(400, `Cible inconnue : ${inconnues.slice(0, 3).join(", ")}`);
          const simulation = corps.dry_run ?? true;
          const { comptes, supprimees } = simulation
            ? await purger(base, cibles, corps, true)
            : await base.transaction((tx) => purger(tx, cibles, corps, false));
          if (!simulation) {
            registre.invalider();
            syntheseOutils.invalider();
            auditerRequete(req, "admin.metrics.purge", {
              targets: cibles,
              deleted: supprimees,
              from: corps.from ?? null,
              to: corps.to ?? null,
              event_types: corps.event_types ?? null,
              sources: corps.sources ?? null,
            });
            await bestEffort("[observability] metrics purge wal checkpoint", () => walCheckpoint(base));
          }
          void rep.headers(SANS_CACHE);
          return { dry_run: simulation, counted: comptes, deleted: supprimees };
        },
      },
      {
        methode: "GET",
        chemin: "/api/admin/report/daily",
        processus: PROCESSUS,
        acces: "staff",
        traiter: async (req, rep) => {
          const { query } = parseParams(req, { query: { date: textParam().optional() } });
          void rep.headers(SANS_CACHE);
          if (query.date) {
            const rapport = await getDailyReport(base, query.date);
            if (rapport === null) throw new HttpError(404, "Aucun rapport pour cette date");
            return rapport;
          }
          const jour = aujourdhui();
          const stocke = await getDailyReport(base, jour);
          const rapport =
            stocke != null && Object.keys(stocke).length > 0
              ? stocke
              : await buildDailyReport(dep.contexte, 24, jour, registre);
          return rapport;
        },
      },
      {
        methode: "GET",
        chemin: "/api/admin/report/daily/list",
        processus: PROCESSUS,
        acces: "staff",
        traiter: async (req, rep) => {
          const { query } = parseParams(req, { query: { limit: intParam().default(60) } });
          void rep.headers(SANS_CACHE);
          return { reports: await listDailyReports(base, Math.max(1, Math.min(366, query.limit))) };
        },
      },
      {
        methode: "POST",
        chemin: "/api/admin/report/daily/generate",
        processus: PROCESSUS,
        acces: "admin",
        traiter: async () => ({
          ok: true,
          date: await generateAndStoreDailyDigest(base, dep.contexte, null, true),
        }),
      },
      {
        methode: "GET",
        chemin: "/api/admin/report/daily/auto",
        processus: PROCESSUS,
        acces: "staff",
        traiter: async (_req, rep) => {
          const actif = configFile().maintenance.daily_digest_enabled;
          void rep.headers(SANS_CACHE);
          return { enabled: actif };
        },
      },
      {
        methode: "POST",
        chemin: "/api/admin/report/daily/auto",
        processus: PROCESSUS,
        acces: "admin",
        traiter: async (req) => {
          const actif = parseBody(req, schemaCorpsRapportAuto).enabled ?? false;
          await sousVerrouConfigJson(() => {
            const complet = lireConfigPourEcrire();
            const m = estDict(complet["maintenance"]) ? (complet["maintenance"] as Dict) : {};
            m["daily_digest_enabled"] = actif;
            complet["maintenance"] = m;
            writeConfigJson(complet);
          });
          return { ok: true, enabled: actif };
        },
      },
      {
        methode: "GET",
        chemin: "/api/admin/observability/tool-failures",
        processus: PROCESSUS,
        acces: "staff",
        traiter: async (req, rep) => {
          const { query } = parseParams(req, {
            query: {
              hours: intParam().default(24),
              limit: intParam().default(50),
              status: textParam().optional(),
              offset: intParam().default(0),
              q: textParam().default(""),
              sort: textParam().default(""),
              dir: textParam().default(""),
              tool: textParam().default(""),
              server: textParam().default(""),
            },
          });
          const heures = Math.max(1, Math.min(720, query.hours));
          const limite = Math.max(1, Math.min(500, query.limit));
          const debut = decalage(query.offset);
          if (query.status && !["error", "blocked", "timeout"].includes(query.status))
            throw new HttpError(400, "status must be one of ['blocked', 'error', 'timeout']");
          const ordre = clauseTri(
            query.sort,
            query.dir,
            TRIS_ERREURS_OUTILS,
            { expr: "ts", sens: "DESC" },
            "id",
          );
          // Période (idx_tcm_ts), puis `status != 'success'` toujours présent (SQLite choisit l'index partiel idx_tcm_status), outil, serveur, recherche.
          const where = ["ts > ?"];
          const params: Valeur[] = [Date.now() / 1000 - heures * 3600];
          where.push("status != 'success'");
          if (query.status) {
            where.push("status = ?");
            params.push(query.status);
          }
          if (query.tool) {
            where.push("tool_name = ?");
            params.push(query.tool.slice(0, 200));
          }
          if (query.server) {
            where.push("server_name = ?");
            params.push(query.server.slice(0, 200));
          }
          const rech = conditionRecherche(query.q, ["tool_name", "server_name", "run_id", "error_short"]);
          if (rech !== null) {
            where.push(rech.sql);
            params.push(...rech.params);
          }
          const items: Dict[] = [];
          let total: number;
          try {
            const lignes = await base.valeurs(
              "SELECT ts, run_id, user_id, pipeline_id, node_id, member_id, " +
                "       tool_name, server_name, status, duration_ms, error_short " +
                `FROM tool_call_metrics WHERE ${where.join(" AND ")} ` +
                `${ordre} LIMIT ? OFFSET ?`,
              [...params, limite, debut],
            );
            for (const r of lignes)
              items.push({
                ts: r[0],
                run_id: r[1],
                user_id: r[2],
                pipeline_id: r[3],
                node_id: r[4],
                member_id: r[5],
                tool_name: r[6],
                server_name: r[7],
                status: r[8],
                duration_ms: r[9],
                error_short: r[10],
              });
            const [n] = await base.valeurs(
              `SELECT COUNT(*) FROM tool_call_metrics WHERE ${where.join(" AND ")}`,
              params,
            );
            total = storedCount(n?.[0], "tool failure count");
          } catch (e) {
            // Une base en échec n'est pas « aucune erreur » : la console doit le dire.
            log.warn(`[obs/tool-failures] query failed: ${e instanceof Error ? e.message : String(e)}`);
            throw new HttpError(503, "Lecture des appels d'outils impossible");
          }
          void rep.headers(SANS_CACHE);
          return { items, total, offset: debut, limit: limite, hours: heures };
        },
      },
      {
        methode: "GET",
        chemin: "/api/admin/observability/tool-summary",
        processus: PROCESSUS,
        acces: "staff",
        traiter: async (req, rep) => {
          const { query } = parseParams(req, {
            query: {
              hours: intParam().default(24),
              limit: intParam().default(100),
              fresh: intParam().default(0),
            },
          });
          const heures = Math.max(1, Math.min(720, query.hours));
          const limite = Math.max(1, Math.min(500, query.limit));
          let synthese: SyntheseOutils;
          try {
            synthese = await syntheseOutils.lire(
              `${heures}|${limite}`,
              () => calculerSyntheseOutils(base, heures, limite),
              query.fresh === 1,
            );
          } catch (e) {
            log.warn(`[obs/tool-summary] query failed: ${e instanceof Error ? e.message : String(e)}`);
            throw new HttpError(503, "Lecture des appels d'outils impossible");
          }
          const { totals, perTool } = synthese;
          void rep.headers(SANS_CACHE);
          return { totals, per_tool: perTool, hours: heures };
        },
      },
      {
        methode: "GET",
        chemin: "/api/admin/observability/audit-recent",
        processus: PROCESSUS,
        // Journal de sécurité : lecture réservée aux admins (ANSSI R27).
        acces: "admin",
        traiter: async (req, rep) => {
          exigerLectureConsole(req);
          const { query } = parseParams(req, {
            query: {
              hours: intParam().default(24),
              limit: intParam().default(100),
              action_prefix: textParam().default(""),
              filter_user_id: intParam().optional(),
            },
          });
          const heures = Math.max(1, Math.min(168, query.hours));
          const limite = Math.max(1, Math.min(500, query.limit));
          // Même lecteur que la page Audit : à rebours, budget borné, sans signature ni `kid`.
          const maintenant = Date.now() / 1000;
          const depuis = maintenant - heures * 3600;
          const jour = (t: number): string => new Date(t * 1000).toISOString().slice(0, 10);
          const filtres = {
            du: jour(depuis),
            au: jour(maintenant),
            action: (query.action_prefix || "").trim().slice(0, 120) || null,
            utilisateur: query.filter_user_id === undefined ? null : String(query.filter_user_id),
          };
          const page = await rechercheSousPlafond(() =>
            chercherJournal({ dossier: etatEcritureAudit().dossier, filtres, limite }),
          );
          // Lecture tracée comme une recherche de la page Audit, après coup ; mêmes filtres dans la minute : comptés.
          const actifs = {
            ...(filtres.action ? { action: filtres.action } : {}),
            ...(filtres.utilisateur ? { user: filtres.utilisateur } : {}),
          };
          auditerLecture(
            req,
            "admin.audit.search",
            `audit-recent|${filtres.du}|${filtres.au}|${JSON.stringify(actifs)}`,
            { source: "audit-recent", from: filtres.du, to: filtres.au, filters: actifs },
          );
          const items = page.events.filter((e) => e.ts === null || e.ts >= depuis);
          void rep.headers(SANS_CACHE);
          return { items, total: items.length, hours: heures };
        },
      },
    ],
  };
}

const ENGINE = memoKey<MoteurMetriques>("metrics-engine");

/** The metrics engine wired on the bus, read by the metrics and operations routes. */
export function metricsEngine(ctx: CoreContext): MoteurMetriques {
  return ctx.require(ENGINE);
}

export const engine: CoreModule = {
  name: "metrics-engine",
  wire: {
    bus: (ctx) =>
      ctx.provide(
        ENGINE,
        brancherMoteurMetriques({
          mode: ctx.mode,
          base: ctx.base,
          cycle: ctx.cycle,
          evenements: ctx.events,
          journal: ctx.journal.child({ domaine: "metrics" }),
        }),
      ),
  },
};

export const module: CoreModule = {
  name: "metrics",
  routes: (ctx) =>
    creerFamilleMetriques({ base: ctx.base, auth: ctx.auth, contexte: metricsEngine(ctx).contexte }),
};
