// SPDX-License-Identifier: MIT
/** apps/core/src/observability/routes.ts — administration of the metrics: Prometheus scrape and its token, CSV export of the records, reset. */
import { randomBytes } from "node:crypto";

import { exigerRole } from "@elpis/auth";
import { bestEffort, HttpError, sansFormule, trimWhiteSpace } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { configFile } from "@elpis/config";
import { metricsPurgeBodySchema, scrapeTokenBodySchema } from "@elpis/contracts";
import { localDatetime, walCheckpoint } from "@elpis/db";
import type { Base, Executeur } from "@elpis/db";
import { intParam, parseBody, parseParams, textParam } from "@elpis/http";
import type { FastifyRequest } from "fastify";

import { modifierConfigJson } from "../admin/config-sous-verrou";
import { exigerLectureConsole } from "../admin/garde-console";
import { sectionDict } from "../admin/securite";
import { auditerRequete } from "../audit-log/auditer";
import type { CoreModule } from "../core-module";
import { getLlmHealthSync } from "../llm/sante";
import { routesOf } from "../routes";
import type { Famille } from "../routes";
import { storedCount } from "./figures-schema";
import { forgetMetrics } from "./metrics-routes";
import { prometheusText, scrapeAllowed } from "./prometheus";
import { processGauges } from "./sampler";
import type { ProcessGauges } from "./sampler";
import { diskUsage, MesureCpu, virtualMemory } from "./sondes";
import type { MemoireVirtuelle, UsageDisque } from "./sondes";

interface MetricsDependencies {
  readonly base: Base;
  /** Refuses a request that comes neither from the staff nor with the scrape token. */
  readonly requireStaff: (req: FastifyRequest) => Promise<unknown>;
  readonly machine?: () => { cpu: number; memory: MemoireVirtuelle; disk: UsageDisque };
  readonly gauges?: () => ProcessGauges;
  readonly llmHealth?: () => Promise<Dict>;
  readonly pid?: number;
  readonly newToken?: () => string;
}

const staffOnly = routesOf(["admin"], "staff");
const adminOnly = routesOf(["admin"], "admin");
const NO_CACHE = { "cache-control": "no-cache" };
const NO_STORE = { "cache-control": "no-store" };

function scrapeToken(): string {
  const read = (): string => trimWhiteSpace(configFile().metrics.scrape_token);
  return bestEffort("[observability] read scrape token", read) ?? "";
}

/** One CSV row (RFC 4180): a field is quoted when it holds `,`, `;` (the separator of a French Excel), `"`, `\r` or `\n`, quotes doubled, rows end in `\r\n`; a text shaped like a formula is neutralized. */
export function csvRow(fields: readonly unknown[]): string {
  const texts = fields.map((c) => (c === null || c === undefined ? "" : sansFormule(c, String(c))));
  return texts.map((t) => (/[,;"\r\n]/u.test(t) ? `"${t.replaceAll('"', '""')}"` : t)).join(",") + "\r\n";
}

const EXPORTS = {
  metric_events: { time: "created_at", columns: "event_type value tags_json user_id created_at" },
  usage_events: {
    time: "ts",
    columns:
      "ts user_id source origin_id parent_id model connector path input_tokens output_tokens submitted_tokens " +
      "cache_read_tokens cache_creation_tokens duration_ms iterations status error_kind thinking_tokens run_id",
  },
} as const;

/** The records of a table over the last `days` (1 to 3650), as CSV. */
export async function csvExport(x: Executeur, table: keyof typeof EXPORTS, days: number): Promise<string> {
  const { time, columns } = EXPORTS[table];
  const names = columns.split(" ");
  const read = names.map((name) => (name === time ? localDatetime(name, x.dialecte) : name)).join(", ");
  const rows = await x.valeurs(`SELECT ${read} FROM ${table} WHERE ${time} > ? ORDER BY ${time} ASC`, [
    Date.now() / 1000 - Math.max(1, Math.min(3650, days)) * 86400,
  ]);
  return [names.map((name) => name.replace("tags_json", "tags")), ...rows].map(csvRow).join("");
}

export function metricsFamily(o: MetricsDependencies): Famille {
  const { base } = o;
  const load = new MesureCpu();
  const machine =
    o.machine ?? (() => ({ cpu: load.pourcentage(), memory: virtualMemory(), disk: diskUsage("/") }));
  return {
    nom: "metriques",
    routes: [
      adminOnly("GET", "/api/admin/metrics/scrape-token", (_req, rep) => {
        void rep.headers(NO_STORE);
        const token = scrapeToken();
        return { configured: Boolean(token), token: token || null };
      }),
      adminOnly("POST", "/api/admin/metrics/scrape-token", async (req, rep) => {
        const action = parseBody(req, scrapeTokenBodySchema.optional())?.action ?? "generate";
        const token = action === "revoke" ? "" : (o.newToken?.() ?? randomBytes(32).toString("base64url"));
        await modifierConfigJson((file) => {
          sectionDict(file, "metrics")["scrape_token"] = token;
        });
        auditerRequete(req, `admin.metrics.scrape_token.${action}`);
        void rep.headers(NO_STORE);
        return { configured: Boolean(token), token: token || null };
      }),
      routesOf(["admin"], "public")("GET", "/api/admin/metrics/prometheus", async (req, rep) => {
        const { token } = parseParams(req, { query: { token: textParam().optional() } }).query;
        if (!scrapeAllowed(scrapeToken(), req.headers.authorization ?? "", token)) await o.requireStaff(req);
        const text = await prometheusText({
          base,
          machine: machine(),
          gauges: (o.gauges ?? processGauges)(),
          pid: o.pid ?? process.pid,
          llmHealth: o.llmHealth ?? (() => getLlmHealthSync()),
        });
        return rep.headers(NO_CACHE).type("text/plain; version=0.0.4; charset=utf-8").send(text);
      }),
      staffOnly("GET", "/api/admin/export-metrics", async (req, rep) => {
        exigerLectureConsole(req);
        const { days, target } = parseParams(req, {
          query: { days: intParam().default(7), target: textParam().default("metric_events") },
        }).query;
        if (target !== "metric_events" && target !== "usage_events")
          throw new HttpError(400, "Unknown export target");
        const text = await csvExport(base, target, days);
        auditerRequete(req, "admin.metrics.export", { days, target, format: "csv" });
        const name = `${target}_${days}j_${Math.trunc(Date.now() / 1000)}.csv`;
        return rep
          .header("content-disposition", `attachment; filename=${name}`)
          .type("text/csv; charset=utf-8")
          .send(text);
      }),
      adminOnly("POST", "/api/admin/metrics/purge", async (req, rep) => {
        const { targets, dry_run: dryRun } = parseBody(req, metricsPurgeBodySchema);
        const rows: Record<string, number> = {};
        if (dryRun)
          for (const table of targets)
            rows[table] = storedCount((await base.valeurs(`SELECT COUNT(*) FROM ${table}`))[0]?.[0]);
        else {
          await base.transaction(async (tx) => {
            for (const table of targets) rows[table] = (await tx.run(`DELETE FROM ${table}`)).changes;
          });
          forgetMetrics();
          auditerRequete(req, "admin.metrics.purge", { deleted: rows });
          await bestEffort("[observability] metrics purge wal checkpoint", () => walCheckpoint(base));
        }
        void rep.headers(NO_CACHE);
        return { rows };
      }),
    ],
  };
}

export const module: CoreModule = {
  name: "metrics",
  routes: (ctx) =>
    metricsFamily({
      base: ctx.base,
      requireStaff: (req) => exigerRole(req, ctx.auth, [1, 2], "Staff required"),
    }),
};
