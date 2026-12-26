// SPDX-License-Identifier: MIT
/** apps/core/src/observability/providers/usage.ts — widgets branchés sur le registre d'usage : conso, attribution, plage de bureau, runs de routines, santé du planificateur (shared_infra/observability/metrics/_usage_providers.py). */
import { bestEffort, fixedText, integerFromText } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { config } from "@elpis/config";
import { greatest, localPartInt } from "@elpis/db";
import type { Dialecte, Executeur } from "@elpis/db";
import { formatsFor } from "@elpis/i18n";
import type { TextKey } from "@elpis/i18n";

import { currentLanguage, t } from "../../language";
import { lastHeartbeatAt } from "../echantillonneur";
import { storedAmount, storedCount, storedLabel } from "../figures-schema";
import { aggregateSeries, couleur, granularityFor, planBuckets, resolveTz, toChart } from "../series";
import type { Agregat } from "../series";
import { tokenBreakdown, usageCacheTotals, usageGroup, usageTotals } from "../usage-registre";
import type { Decoupe } from "../usage-registre";
import { bucketLabel, fournisseur, maintenant, percent, tightScopeLabel } from "./base";
import type { Fournisseur } from "./base";

const DEFAULT_SCOPE_HOURS = 24;
const AVAILABLE_SCOPES = [24, 168, 720] as const;

/** Libellés des sources : l'identifiant technique n'atteint jamais l'écran. */
const SOURCE_LABELS: Readonly<Record<string, TextKey>> = {
  chat: "server:metrics.source.chat",
  routine: "server:metrics.source.routine",
  webhook: "server:metrics.source.webhook",
  subagent: "server:metrics.source.subagent",
  title: "server:metrics.source.title",
  compression: "server:metrics.source.compression",
  scenario: "server:metrics.source.scenario",
  unknown: "server:metrics.source.unknown",
};

const STATUS_LABELS: Readonly<Record<string, TextKey>> = {
  ok: "server:metrics.status.ok",
  error: "server:metrics.status.error",
  aborted: "server:metrics.status.aborted",
  timeout: "server:metrics.status.timeout",
  tool_limit: "server:metrics.status.tool_limit",
  skipped: "server:metrics.status.skipped",
  cancelled: "server:metrics.status.cancelled",
  orphaned: "server:metrics.status.orphaned",
  running: "server:metrics.status.running",
};

const PURGE_USAGE: Dict = { target: "usage_events" };
const PURGE_RUNS: Dict = { target: "editor_routine_runs", destructive: true };

/** `_scope` : 24, 168 ou 720, 24 sinon. */
export function scope(override: number | null = null): number {
  const h = Math.trunc(override ?? DEFAULT_SCOPE_HOURS);
  return (AVAILABLE_SCOPES as readonly number[]).includes(h) ? h : DEFAULT_SCOPE_HOURS;
}

function since(hours: number): number {
  return maintenant() - hours * 3600;
}

/** `845`, `12.3 k`, `245 k`, `1.2 M`, with the decimal mark of the language (same format as the interface). */
export function fmtTokens(v: unknown): string {
  const n = Math.max(0, storedAmount(v, "token figure"));
  const dec = (x: number, chiffres: number): string =>
    formatsFor(currentLanguage()).number(Number(fixedText(x, chiffres)), { useGrouping: false });
  if (n >= 999_500) return dec(n / 1_000_000, n >= 1e8 ? 0 : 1) + " M";
  if (n >= 1000) return dec(n / 1000, n >= 1e5 ? 0 : 1) + " k";
  return String(Math.trunc(n));
}

/** `_usernames` : id → nom en une requête ; table illisible = aucun nom. */
async function usernames(x: Executeur): Promise<Map<number, string>> {
  const lignes = await bestEffort("[observability] usage usernames", async () =>
    (await x.valeurs("SELECT id, username FROM users")).map((r): [number, string] => [
      storedCount(r[0], "user id"),
      storedLabel(r[1], ""),
    ]),
  );
  return new Map(lignes ?? []);
}

/** `business_hours_cfg` : début, fin et jours ISO de la plage de bureau (lundi à vendredi par défaut). */
function businessHoursCfg(): [number, number, number[]] {
  const jours: number[] = [];
  for (const brut of (config.METRICS_BUSINESS_DAYS || "").split(",")) {
    const jour = integerFromText(brut.trim(), { trim: false, sign: "none", unbounded: true });
    if (jour !== undefined && jour >= 1 && jour <= 7) jours.push(jour);
  }
  return [config.METRICS_BUSINESS_START, config.METRICS_BUSINESS_END, jours.length ? jours : [1, 2, 3, 4, 5]];
}

/** `business_sql` : prédicat « dans la plage de bureau » à l'heure locale (`%w`, dimanche = 0). */
export function businessSql(d: Dialecte, tsCol = "ts"): string {
  const [debut, fin, jours] = businessHoursCfg();
  const wdays = jours.map((j) => String(j % 7)).join(",");
  const h = localPartInt("%H", tsCol, d);
  const dow = localPartInt("%w", tsCol, d);
  return `(${h} >= ${debut} AND ${h} < ${fin} AND ${dow} IN (${wdays}))`;
}

/** Parts de l'entrée (lu du cache, écrit en cache, hors cache) : même libellé et même couleur dans chaque graphe. */
const PARTS_ENTREE: readonly (readonly ["cache" | "cache_write" | "uncached", TextKey, number])[] = [
  ["cache", "server:metrics.part.cache", 0],
  ["cache_write", "server:metrics.part.cache_write", 5],
  ["uncached", "server:metrics.part.uncached", 1],
];

const POSTES: readonly (readonly [Exclude<keyof Decoupe, "cache_pct">, TextKey, number])[] = [
  ...PARTS_ENTREE,
  ["thinking", "server:metrics.part.thinking", 2],
  ["response", "server:metrics.part.response", 3],
];

/** `_stacked_postes` : barres horizontales empilées des cinq postes disjoints d'une consommation. */
function stackedPostes(labels: unknown[], rows: Dict[]): Dict {
  const parts = rows.map((r) =>
    tokenBreakdown(r["input_tokens"], r["output_tokens"], {
      cacheReadTokens: r["cache_read_tokens"],
      cacheCreationTokens: r["cache_creation_tokens"],
      thinkingTokens: r["thinking_tokens"],
    }),
  );
  return {
    labels,
    datasets: POSTES.map(([cle, label, c]) => ({
      label: t(label),
      data: parts.map((p) => p[cle]),
      backgroundColor: `rgba(${couleur(c)},0.8)`,
      borderRadius: 2,
    })),
    meta: { horizontal: true },
  };
}

/** Série unique d'un agrégat sans regroupement, renommée pour l'empilement. */
function serieUnique(a: Agregat): Map<unknown, number> {
  return a.get("") ?? new Map();
}

/** Bars of `usage_events` over the period, one part on top of the other in the order given: `toChart` sorts its series by key. */
async function partsTimeline(
  x: Executeur,
  hours: number,
  parts: readonly (readonly [TextKey, string])[],
): Promise<Dict> {
  const plan = planBuckets(since(hours), null, granularityFor(hours));
  const series: Agregat = new Map();
  const labels: Record<string, TextKey> = {};
  for (const [i, [label, valueExpr]] of parts.entries()) {
    const agg = await aggregateSeries(x, { table: "usage_events", tsCol: "ts", valueExpr, plan });
    series.set(`${i}`, serieUnique(agg));
    labels[`${i}`] = label;
  }
  return toChart(plan, series, { kind: "bar", stacked: true, labelsMap: labels });
}

/** Weekdays, Sunday first as `%w` counts them. */
const WEEKDAYS: readonly TextKey[] = [
  "server:metrics.weekday.sun",
  "server:metrics.weekday.mon",
  "server:metrics.weekday.tue",
  "server:metrics.weekday.wed",
  "server:metrics.weekday.thu",
  "server:metrics.weekday.fri",
  "server:metrics.weekday.sat",
];

/** Usage widgets, in the order of the dashboard. */
export function fournisseursUsage(): Fournisseur[] {
  return [
    fournisseur({
      id: "usage_tokens",
      title: "server:metrics.title.usage_tokens",
      type: "value",
      width: "1/4",
      icon: "ph-lightning",
      color: "emerald",
      category: "volume",
      purgeSpec: PURGE_USAGE,
      getData: async (c, s) => {
        const h = scope(s);
        const totals = await usageTotals(c.base, since(h));
        const b = tokenBreakdown(totals["input_tokens"], totals["output_tokens"], {
          cacheReadTokens: totals["cache_read_tokens"],
          thinkingTokens: totals["thinking_tokens"],
        });
        const share = (part: number): number => Number(fixedText(part, 0));
        const detail =
          t("server:metrics.detail.input", { tokens: fmtTokens(b.input) }) +
          (b.cache ? t("server:metrics.detail.input_cache", { pct: share(b.cache_pct) }) : "") +
          t("server:metrics.detail.output", { tokens: fmtTokens(b.output) }) +
          (b.thinking
            ? t("server:metrics.detail.output_thinking", { pct: share((100.0 * b.thinking) / b.output) })
            : "");
        return {
          value: fmtTokens(totals["total_tokens"]),
          unit: t("server:metrics.unit.tokens_over", { period: tightScopeLabel(h) }),
          color: "emerald",
          icon: "ph-lightning",
          detail,
        };
      },
    }),
    fournisseur({
      id: "usage_offhours",
      title: "server:metrics.title.usage_offhours",
      type: "value",
      width: "1/4",
      icon: "ph-moon",
      color: "violet",
      category: "activity",
      purgeSpec: PURGE_USAGE,
      getData: async (c, s) => {
        const h = scope(s);
        const row = await c.base.get(
          `SELECT COALESCE(SUM(input_tokens + output_tokens), 0) AS total,
                           COALESCE(SUM(CASE WHEN ${businessSql(c.base.dialecte)} THEN
                                        input_tokens + output_tokens ELSE 0 END), 0) AS inside
                    FROM usage_events WHERE ts > ?`,
          [since(h)],
        );
        const total = row ? storedAmount(row["total"], "token total") : 0.0;
        const dedans = row ? storedAmount(row["inside"], "token total") : 0.0;
        const dehors = total - dedans;
        const pct = total > 0 ? Number(fixedText((100.0 * dehors) / total, 1)) : 0.0;
        const [debut, fin, jours] = businessHoursCfg();
        return {
          value: percent(pct),
          unit: t("server:metrics.unit.of_tokens"),
          color: "violet",
          icon: "ph-moon",
          detail: t("server:metrics.detail.off_hours", {
            tokens: fmtTokens(dehors),
            start: t("server:metrics.hour", { hour: debut }),
            end: t("server:metrics.hour", { hour: fin }),
            days: jours.length,
          }),
        };
      },
    }),
    fournisseur({
      id: "usage_turns",
      title: "server:metrics.title.usage_turns",
      type: "value",
      width: "1/4",
      icon: "ph-arrows-clockwise",
      color: "sky",
      category: "volume",
      purgeSpec: PURGE_USAGE,
      getData: async (c, s) => {
        const totals = await usageTotals(c.base, since(scope(s)));
        const tours = storedCount(totals["turns"], "usage figure");
        const parTour = tours ? Math.trunc(storedCount(totals["total_tokens"], "usage figure") / tours) : 0;
        return {
          value: tours,
          unit: t("server:metrics.unit.turns"),
          color: "sky",
          icon: "ph-arrows-clockwise",
          detail: t("server:metrics.detail.per_turn", {
            tokens: fmtTokens(parTour),
            iterations: storedCount(totals["iterations"], "usage figure"),
          }),
        };
      },
    }),
    fournisseur({
      id: "usage_failure_rate",
      title: "server:metrics.title.usage_failure_rate",
      type: "value",
      width: "1/4",
      icon: "ph-warning-circle",
      color: "rose",
      category: "performance",
      purgeSpec: PURGE_USAGE,
      getData: async (c, s) => {
        const totals = await usageTotals(c.base, since(scope(s)));
        const tours = storedCount(totals["turns"], "usage figure");
        const echecs = storedCount(totals["failures"], "usage figure");
        const pct = tours ? Number(fixedText((100.0 * echecs) / tours, 1)) : 0.0;
        return {
          value: percent(pct),
          unit: t("server:metrics.unit.failed_turns", { failures: echecs, turns: tours }),
          color: pct < 1 ? "emerald" : pct < 5 ? "amber" : "rose",
          icon: "ph-warning-circle",
          state: pct < 1 ? null : pct < 5 ? "warn" : "danger",
        };
      },
    }),
    fournisseur({
      id: "usage_cache",
      title: "server:metrics.title.usage_cache",
      type: "value",
      width: "1/4",
      icon: "ph-database",
      color: "cyan",
      category: "performance",
      purgeSpec: PURGE_USAGE,
      getData: async (c, s) => {
        const totals = await usageCacheTotals(c.base, since(scope(s)));
        const [lu, cree] = [totals.cache_read_tokens, totals.cache_creation_tokens];
        if (lu === 0 && cree === 0)
          return { value: "—", unit: t("server:metrics.unit.unused"), color: "slate", icon: "ph-database" };
        const total = totals.input_total;
        const ratio = total ? Number(fixedText((100.0 * lu) / total, 1)) : 0.0;
        const detail =
          t("server:metrics.detail.cache_read", { tokens: fmtTokens(lu) }) +
          (cree ? t("server:metrics.detail.cache_written", { tokens: fmtTokens(cree) }) : "") +
          t("server:metrics.detail.not_cached", { tokens: fmtTokens(Math.max(0, total - lu - cree)) });
        return {
          value: percent(ratio),
          unit: t("server:metrics.unit.input_from_cache"),
          color: "cyan",
          icon: "ph-database",
          detail,
        };
      },
    }),
    fournisseur({
      id: "usage_thinking",
      title: "server:metrics.title.usage_thinking",
      type: "value",
      width: "1/4",
      icon: "ph-brain",
      color: "amber",
      category: "volume",
      purgeSpec: PURGE_USAGE,
      getData: async (c, s) => {
        const totals = await usageTotals(c.base, since(scope(s)));
        const sortie = storedCount(totals["output_tokens"], "usage figure");
        const reflexion = storedCount(totals["thinking_tokens"], "usage figure");
        if (sortie <= 0)
          return { value: "—", unit: t("server:metrics.unit.no_output"), color: "slate", icon: "ph-brain" };
        if (reflexion <= 0)
          return {
            value: "—",
            unit: t("server:metrics.unit.no_thinking"),
            color: "slate",
            icon: "ph-brain",
            detail: t("server:metrics.detail.all_answer", { tokens: fmtTokens(sortie) }),
          };
        return {
          value: percent(Number(fixedText((100.0 * reflexion) / sortie, 1))),
          unit: t("server:metrics.unit.of_output"),
          color: "amber",
          icon: "ph-brain",
          detail: t("server:metrics.detail.thinking_answer", {
            thinking: fmtTokens(reflexion),
            answer: fmtTokens(totals["response_tokens"]),
          }),
        };
      },
    }),
    fournisseur({
      id: "routine_runs",
      title: "server:metrics.title.routine_runs",
      type: "value",
      width: "1/4",
      icon: "ph-clock-countdown",
      color: "indigo",
      category: "activity",
      purgeSpec: PURGE_RUNS,
      getData: async (c, s) => {
        const row = await c.base.get(
          `SELECT COUNT(*) AS n,
                          SUM(CASE WHEN status='error' THEN 1 ELSE 0 END) AS ko,
                          SUM(CASE WHEN status IN ('skipped','orphaned') THEN 1 ELSE 0 END) AS lost
                   FROM editor_routine_runs WHERE started_at > ?`,
          [since(scope(s))],
        );
        const n = storedCount(row?.["n"], "usage figure");
        const ko = storedCount(row?.["ko"], "usage figure");
        const perdus = storedCount(row?.["lost"], "usage figure");
        return {
          value: n,
          unit: t("server:metrics.unit.runs"),
          icon: "ph-clock-countdown",
          color: ko ? "rose" : perdus ? "amber" : "indigo",
          state: ko ? "danger" : perdus ? "warn" : null,
          detail: t("server:metrics.detail.runs", { failed: ko, missed: perdus }),
        };
      },
    }),
    fournisseur({
      id: "scheduler_health",
      title: "server:metrics.title.scheduler_health",
      type: "value",
      width: "1/4",
      icon: "ph-heartbeat",
      color: "teal",
      category: "system",
      eventTypes: ["scheduler_skip", "maintenance_pass"],
      getData: async (c) => {
        const now = maintenant();
        const dernierBattement = await lastHeartbeatAt(c.base);
        const [entretien] = await c.base.valeurs(
          "SELECT MAX(created_at) FROM metric_events WHERE event_type='maintenance_pass'",
        );
        const [sauts] = await c.base.valeurs(
          "SELECT COALESCE(SUM(value),0) FROM metric_events WHERE event_type='scheduler_skip' AND created_at>?",
          [now - 86400],
        );
        const dernierEntretien = storedAmount(entretien?.[0], "maintenance time");
        const nSauts = storedCount(sauts?.[0], "skipped minutes");
        if (!(dernierBattement > 0 && now - dernierBattement < 900))
          return {
            value: t("server:metrics.value.scheduler_stopped"),
            unit: t("server:metrics.unit.no_leader"),
            color: "rose",
            icon: "ph-heartbeat",
            state: "danger",
          };
        return {
          value: t("server:metrics.value.scheduler_active"),
          unit: dernierEntretien
            ? t("server:metrics.unit.maintenance_hours_ago", {
                hours: Math.trunc((now - dernierEntretien) / 3600),
              })
            : t("server:metrics.unit.maintenance_never"),
          color: nSauts ? "amber" : "teal",
          icon: "ph-heartbeat",
          state: nSauts ? "warn" : null,
          detail: nSauts
            ? t("server:metrics.detail.skipped_minutes", { count: nSauts })
            : t("server:metrics.detail.no_skipped_minute"),
        };
      },
    }),
    fournisseur({
      id: "usage_timeline",
      title: "server:metrics.title.usage_timeline",
      type: "bar_stacked",
      width: "full",
      icon: "ph-chart-bar",
      color: "blue",
      category: "volume",
      purgeSpec: PURGE_USAGE,
      getData: async (c, s) => {
        const h = scope(s);
        const plan = planBuckets(since(h), null, granularityFor(h));
        const agg = await aggregateSeries(c.base, {
          table: "usage_events",
          tsCol: "ts",
          valueExpr: "COALESCE(SUM(input_tokens + output_tokens),0)",
          plan,
          groupCol: "source",
        });
        return toChart(plan, agg, { kind: "bar", stacked: true, labelsMap: SOURCE_LABELS });
      },
    }),
    fournisseur({
      id: "usage_turns_timeline",
      title: "server:metrics.title.usage_turns_timeline",
      type: "line",
      width: "1/2",
      icon: "ph-chart-line",
      color: "sky",
      category: "volume",
      purgeSpec: PURGE_USAGE,
      getData: async (c, s) => {
        const h = scope(s);
        const plan = planBuckets(since(h), null, granularityFor(h));
        const agg = await aggregateSeries(c.base, {
          table: "usage_events",
          tsCol: "ts",
          valueExpr: "COUNT(*)",
          plan,
          groupCol: "status",
        });
        return toChart(plan, agg, { kind: "line", labelsMap: STATUS_LABELS });
      },
    }),
    fournisseur({
      id: "usage_thinking_timeline",
      title: "server:metrics.title.usage_thinking_timeline",
      type: "bar_stacked",
      width: "1/2",
      icon: "ph-brain",
      color: "amber",
      category: "volume",
      purgeSpec: PURGE_USAGE,
      getData: async (c, s) => {
        const answer = greatest(["output_tokens - thinking_tokens", "0"], c.base.dialecte);
        return partsTimeline(c.base, scope(s), [
          ["server:metrics.part.thinking", "COALESCE(SUM(thinking_tokens),0)"],
          ["server:metrics.part.response", `COALESCE(SUM(${answer}),0)`],
        ]);
      },
    }),
    fournisseur({
      id: "usage_input_timeline",
      title: "server:metrics.title.usage_input_timeline",
      type: "bar_stacked",
      width: "1/2",
      icon: "ph-database",
      color: "cyan",
      category: "volume",
      purgeSpec: PURGE_USAGE,
      getData: async (c, s) => {
        const d = c.base.dialecte;
        const notRead = greatest(["input_tokens - cache_read_tokens", "0"], d);
        const uncached = greatest(["input_tokens - cache_read_tokens - cache_creation_tokens", "0"], d);
        const expressions = {
          cache: "COALESCE(SUM(cache_read_tokens),0)",
          cache_write: `COALESCE(SUM(${notRead} - ${uncached}),0)`,
          uncached: `COALESCE(SUM(${uncached}),0)`,
        };
        const chart = await partsTimeline(
          c.base,
          scope(s),
          PARTS_ENTREE.map(([part, label]) => [label, expressions[part]] as const),
        );
        for (const [i, ds] of (chart["datasets"] as Dict[]).entries())
          ds["backgroundColor"] = `rgba(${couleur(PARTS_ENTREE[i]?.[2] ?? i)},0.75)`;
        return chart;
      },
    }),
    fournisseur({
      id: "usage_by_source",
      title: "server:metrics.title.usage_by_source",
      type: "doughnut",
      width: "1/4",
      icon: "ph-chart-pie",
      color: "violet",
      category: "volume",
      purgeSpec: PURGE_USAGE,
      getData: async (c, s) => {
        const rows = await usageGroup(c.base, "source", since(scope(s)), null, { limit: 12 });
        return {
          labels: rows.map((r) => {
            const cle = r["key"];
            const label = typeof cle === "string" && Object.hasOwn(SOURCE_LABELS, cle) && SOURCE_LABELS[cle];
            return label ? t(label) : storedLabel(cle, "?");
          }),
          datasets: [
            {
              label: t("server:metrics.column.tokens"),
              data: rows.map((r) => r["value"]),
              backgroundColor: rows.map((_r, i) => `rgb(${couleur(i)})`),
              borderRadius: 4,
            },
          ],
        };
      },
    }),
    fournisseur({
      id: "usage_by_model",
      title: "server:metrics.title.usage_by_model",
      type: "bar_stacked",
      width: "1/2",
      icon: "ph-robot",
      color: "indigo",
      category: "volume",
      purgeSpec: PURGE_USAGE,
      getData: async (c, s) => {
        const rows = await usageGroup(c.base, "model", since(scope(s)), null, {
          limit: 10,
          cacheEcrit: true,
        });
        return stackedPostes(
          rows.map((r) =>
            Array.from(storedLabel(r["key"], t("server:metrics.value.unknown_model")))
              .slice(0, 38)
              .join(""),
          ),
          rows,
        );
      },
    }),
    fournisseur({
      id: "usage_top_users",
      title: "server:metrics.title.usage_top_users",
      type: "bar_stacked",
      width: "1/2",
      icon: "ph-users",
      color: "emerald",
      category: "activity",
      purgeSpec: PURGE_USAGE,
      getData: async (c, s) => {
        const rows = await usageGroup(c.base, "user_id", since(scope(s)), null, {
          limit: 10,
          cacheEcrit: true,
        });
        const noms = await usernames(c.base);
        return stackedPostes(
          rows.map(
            (r) =>
              (typeof r["key"] === "number" ? noms.get(r["key"]) : undefined) ??
              t("server:metrics.value.no_user"),
          ),
          rows,
        );
      },
    }),
    fournisseur({
      id: "usage_heatmap",
      title: "server:metrics.title.usage_heatmap",
      type: "bar_stacked",
      width: "full",
      icon: "ph-calendar",
      color: "violet",
      category: "activity",
      purgeSpec: PURGE_USAGE,
      getData: async (c, s) => {
        const d = c.base.dialecte;
        const rows = await c.base.all(
          `SELECT ${localPartInt("%w", "ts", d)} AS dow,
                          ${localPartInt("%H", "ts", d)} AS hh,
                          COALESCE(SUM(input_tokens + output_tokens),0) AS v
                   FROM usage_events WHERE ts > ? GROUP BY dow, hh`,
          [since(scope(s))],
        );
        const grille = new Map<string, number>();
        for (const r of rows)
          grille.set(
            `${storedCount(r["dow"], "weekday")}:${storedCount(r["hh"], "hour")}`,
            storedAmount(r["v"], "token total"),
          );
        const heures = Array.from({ length: 24 }, (_v, i) => i);
        return {
          labels: heures.map((hh) => t("server:metrics.hour", { hour: String(hh).padStart(2, "0") })),
          datasets: [1, 2, 3, 4, 5, 6, 0].map((jour, i) => ({
            label: t(WEEKDAYS[jour] as TextKey),
            data: heures.map((hh) => {
              const v = grille.get(`${jour}:${hh}`);
              return v === undefined ? 0 : v;
            }),
            backgroundColor: `rgba(${couleur(i)},0.75)`,
            borderRadius: 3,
            stack: "all",
          })),
          meta: { timezone: resolveTz().nom, stacked: true },
        };
      },
    }),
    fournisseur({
      id: "routine_runs_timeline",
      title: "server:metrics.title.routine_runs_timeline",
      type: "bar_stacked",
      width: "1/2",
      icon: "ph-clock-countdown",
      color: "indigo",
      category: "activity",
      purgeSpec: PURGE_RUNS,
      getData: async (c, s) => {
        const h = scope(s);
        const plan = planBuckets(since(h), null, granularityFor(h));
        const agg = await aggregateSeries(c.base, {
          table: "editor_routine_runs",
          tsCol: "started_at",
          valueExpr: "COUNT(*)",
          plan,
          groupCol: "status",
        });
        return toChart(plan, agg, { kind: "bar", stacked: true, labelsMap: STATUS_LABELS });
      },
    }),
    fournisseur({
      id: "usage_user_peaks",
      title: "server:metrics.title.usage_user_peaks",
      type: "table",
      width: "full",
      icon: "ph-trend-up",
      color: "amber",
      category: "activity",
      purgeSpec: PURGE_USAGE,
      getData: async (c, s) => {
        const h = scope(s);
        const debut = since(h);
        const gran = granularityFor(h);
        const plan = planBuckets(debut, null, gran);
        const noms = await usernames(c.base);
        const totaux = await c.base.all(
          `SELECT user_id,
                           COALESCE(SUM(input_tokens + output_tokens),0) AS tokens,
                           COUNT(*) AS turns,
                           COALESCE(SUM(CASE WHEN NOT ${businessSql(c.base.dialecte)} THEN
                                        input_tokens + output_tokens ELSE 0 END),0) AS off,
                           COALESCE(SUM(CASE WHEN status!='ok' THEN 1 ELSE 0 END),0) AS fails,
                           COUNT(DISTINCT source) AS n_sources
                    FROM usage_events WHERE ts > ?
                    GROUP BY user_id ORDER BY tokens DESC LIMIT 15`,
          [debut],
        );
        const pics = await aggregateSeries(c.base, {
          table: "usage_events",
          tsCol: "ts",
          valueExpr: "COALESCE(SUM(input_tokens + output_tokens),0)",
          plan,
          groupCol: "user_id",
        });
        const libelles = new Map<unknown, string>(
          plan.keys.map((k, i) => [k, bucketLabel(plan.labels[i] ?? "")]),
        );
        const lignes = totaux.map((r) => {
          const uid = r["user_id"];
          const serie =
            (uid === null || uid === undefined ? undefined : (pics.get(uid) ?? pics.get(String(uid)))) ??
            new Map<unknown, number>();
          let [cle, valeurPic, vu]: [unknown, number, boolean] = ["", 0.0, false];
          for (const [k, v] of serie) if (!vu || v > valeurPic) [cle, valeurPic, vu] = [k, v, true];
          const tokens = storedAmount(r["tokens"], "token total");
          return {
            utilisateur:
              (uid === null || uid === undefined ? undefined : noms.get(storedCount(uid, "user id"))) ??
              t("server:metrics.value.no_user"),
            tokens: fmtTokens(tokens),
            tours: storedCount(r["turns"], "turn count"),
            pic: libelles.get(cle) ?? "—",
            pic_tokens: fmtTokens(valeurPic),
            hors_plage:
              tokens > 0
                ? percent(Number(fixedText((100.0 * storedAmount(r["off"], "token total")) / tokens, 1)))
                : "—",
            echecs: storedCount(r["fails"], "failure count"),
          };
        });
        return {
          columns: [
            { key: "utilisateur", label: t("server:metrics.column.user") },
            { key: "tokens", label: t("server:metrics.column.tokens"), align: "right" },
            { key: "tours", label: t("server:metrics.column.turns"), align: "right" },
            { key: "pic", label: t("server:metrics.column.peak") },
            { key: "pic_tokens", label: t("server:metrics.column.at_peak"), align: "right" },
            { key: "hors_plage", label: t("server:metrics.column.off_hours"), align: "right" },
            { key: "echecs", label: t("server:metrics.column.failures"), align: "right" },
          ],
          rows: lignes,
          meta: { granularity: gran, timezone: plan.tzName },
        };
      },
    }),
  ];
}
