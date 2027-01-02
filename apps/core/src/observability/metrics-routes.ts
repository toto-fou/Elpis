// SPDX-License-Identifier: MIT
/** apps/core/src/observability/metrics-routes.ts — figures of the console: measures of a period slot by slot, their split, and the last ten minutes with what the chat process hands over. */
import { readOne } from "@elpis/common";
import {
  liveMainSchema,
  METRICS_DAYS,
  METRICS_DIMENSIONS,
  METRICS_MEASURES,
  METRICS_STEPS,
} from "@elpis/contracts";
import type { metricsLiveSchema } from "@elpis/contracts";
import { intParam, parseParams, textParam } from "@elpis/http";
import type { FastifyRequest } from "fastify";
import { z } from "zod";

import type { CoreContext, CoreModule } from "../core-module";
import { readMain } from "../events";
import { routesOf } from "../routes";
import type { DefinitionRoute } from "../routes";
import { CacheLecture } from "./cache-lecture";
import { dataDisk, METRICS_ENGINE } from "./engine";
import { storedCount } from "./figures-schema";
import { CHAT_LIVE_PATH, LIVE_STEP_S, STARTED_AT } from "./live";
import { measuredSince, metricsDurations, metricsSeries, metricsSplit, usernames } from "./measures";
import type { FigureScope, MetricsFilter, MetricsRequest } from "./measures";
import { businessHours, consoleZone, hourBefore, metricsPeriod, slotOf, slotStamps } from "./period";
import type { Days } from "./period";
import { virtualMemory } from "./sondes";

const MB = 1024 * 1024;

/** How long an answer is kept: what is over changes no more, and a month is long to read. */
const caches = {
  day: new CacheLecture<object>(10_000),
  week: new CacheLecture<object>(30_000),
  month: new CacheLecture<object>(60_000),
  past: new CacheLecture<object>(300_000),
};

/** After a purge, the next answers come from the base. */
export function forgetMetrics(): void {
  for (const cache of Object.values(caches)) cache.invalider();
}

/** Names drawn slot by slot at once, at most. */
const DRAWN = 20;

const measureList = z
  .string()
  .transform((text) => text.split(","))
  .pipe(z.array(z.enum(METRICS_MEASURES)).min(1).max(METRICS_MEASURES.length));

const filterParams = {
  days: intParam({ min: 1, max: METRICS_DAYS }).default(1),
  ago: intParam({ min: 0, max: 10_000 }).default(0),
  step: z.enum(METRICS_STEPS).default("hour"),
  user: intParam().optional(),
  origin: textParam({ max: 300 }).optional(),
  model: textParam({ max: 300 }).optional(),
  tool: textParam({ max: 300 }).optional(),
};
type FilterQuery = MetricsFilter & Days;
/** A period or one of its slots, and filters: the figures and the lists of the console take the same. */
export const scopeParams = { ...filterParams, slot: intParam({ min: 0 }).optional() };

const filterOf = (query: FilterQuery): MetricsFilter =>
  Object.fromEntries(METRICS_DIMENSIONS.map((by) => [by, query[by]]));

export function scopeOf(query: FilterQuery & { readonly slot?: number | undefined }): FigureScope {
  const whole = metricsPeriod(query);
  return {
    period: query.slot === undefined ? whole : slotOf(whole, query.slot),
    filter: filterOf(query),
  };
}

function figureRoutes(ctx: CoreContext): DefinitionRoute[] {
  const { base } = ctx;
  const staff = routesOf(["admin"], "staff");
  /** The answer to a query, computed once for every console that asks for it. */
  const kept = <T extends object>(
    req: FastifyRequest,
    query: Days,
    compute: () => Promise<T>,
  ): Promise<T> => {
    const length = query.days === 1 ? "day" : query.days <= 7 ? "week" : "month";
    const cache = caches[query.ago || query.days > 31 ? "past" : length];
    const { start } = metricsPeriod(query);
    return cache.lire(`${req.routeOptions.url} ${start} ${JSON.stringify(query)}`, compute) as Promise<T>;
  };
  return [
    staff("GET", "/api/admin/metrics/series", (req, rep) => {
      const { query } = parseParams(req, {
        query: { ...filterParams, measures: measureList, compare: measureList.optional() },
      });
      const filter = filterOf(query);
      void rep.header("cache-control", "no-cache");
      return kept(req, query, async () => {
        const now = Date.now() / 1000;
        const period = metricsPeriod(query, { now });
        const o: MetricsRequest = { period, measures: query.measures, filter };
        const former = async (measures: MetricsRequest["measures"]) => ({
          before: await metricsSeries(base, {
            period: metricsPeriod({ ...query, ago: query.ago + query.days }, { now }),
            measures,
            filter,
            last: query.ago ? undefined : hourBefore(query.days, { now }),
          }),
        });
        const accounts = await base.valeurs("SELECT COUNT(*) FROM users");
        return {
          slots: slotStamps(period),
          elapsed: period.elapsed,
          start: period.start,
          timezone: consoleZone(),
          since: await measuredSince(base),
          accounts: storedCount(accounts[0]?.[0]),
          memory_mb: virtualMemory().total / MB,
          disk_mb: dataDisk().total / MB,
          business: businessHours(),
          measures: await metricsSeries(base, o),
          ...(query.compare && (await former(query.compare))),
        };
      });
    }),
    staff("GET", "/api/admin/metrics/split", (req, rep) => {
      const { query } = parseParams(req, {
        query: {
          ...scopeParams,
          measures: measureList,
          split: z.enum(METRICS_DIMENSIONS),
          limit: intParam({ min: 1, max: 200 }).default(8),
          slots: intParam().default(0),
          keys: textParam({ max: 4000 }).optional(),
        },
      });
      void rep.header("cache-control", "no-cache");
      const { measures, split, limit } = query;
      const slots = query.slots === 1;
      const o = { measures, split, limit: slots ? Math.min(limit, DRAWN) : limit, slots };
      // A name may hold a comma, never a line break.
      return kept(req, query, () =>
        metricsSplit(base, { ...scopeOf(query), ...o, keys: query.keys?.split("\n") }),
      );
    }),
    staff("GET", "/api/admin/metrics/durations", (req, rep) => {
      const { query } = parseParams(req, { query: filterParams });
      void rep.header("cache-control", "no-cache");
      return kept(req, query, () => metricsDurations(base, scopeOf(query)));
    }),
    staff("GET", "/api/admin/metrics/live", async (_req, rep): Promise<z.infer<typeof metricsLiveSchema>> => {
      const { versMain } = ctx.events;
      const read = versMain && (await readMain(versMain, CHAT_LIVE_PATH));
      const main = read ? readOne(liveMainSchema, read, "[metrics] live figures of the chat process") : null;
      const accounts = (main?.runs ?? []).flatMap((run) => (run.user_id === null ? [] : [run.user_id]));
      const machine = ctx.require(METRICS_ENGINE).machine;
      if (machine === null) throw new Error("the machine is read by the console only");
      void rep.header("cache-control", "no-cache");
      return {
        step: LIVE_STEP_S,
        started_at: STARTED_AT,
        memory_mb: virtualMemory().total / MB,
        machine: machine.read(),
        main,
        usernames: Object.fromEntries(await usernames(base, accounts)),
      };
    }),
  ];
}

export const module: CoreModule = {
  name: "metrics-figures",
  routes: (ctx) => ({ nom: "metrics-figures", routes: figureRoutes(ctx) }),
};
