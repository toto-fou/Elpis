// SPDX-License-Identifier: MIT
/** apps/core/src/admin/routes-runs.ts — console › Activity: runs and failed tool calls of a period, timeline and export of a run. */
import { bestEffort, estDict, HttpError } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { METRICS_ORIGINS, TOOL_FAILURE_CAUSES } from "@elpis/contracts";
import type { Dialecte, Executeur, Valeur } from "@elpis/db";
import { intParam, parseParams, textParam } from "@elpis/http";
import type { FastifyRequest } from "fastify";
import { z } from "zod";

import { requestAccountId } from "../accounts/routes";
import { auditerRequete } from "../audit-log/auditer";
import type { CoreModule } from "../core-module";
import { exporter, masquer, runAccessible, timeline } from "../executions/chronologie";
import { getRun, numberColumns } from "../executions/registre";
import { storedCount, storedLabel } from "../observability/figures-schema";
import { RUN_FAILED, listedRows, RUN_CAUSE, TOOL_CAUSE } from "../observability/measures";
import type { FigureScope } from "../observability/measures";
import { scopeOf, scopeParams } from "../observability/metrics-routes";
import { routesOf } from "../routes";
import type { Famille } from "../routes";
import { exigerLectureConsole } from "./garde-console";
import { orderBy, searchCondition } from "./list-query";

const RUN_ID = /^[a-z]{1,16}-[A-Za-z0-9_-]{1,64}$/u;
const LISTED =
  "id, kind, model, engine, started_at, ended_at, status, input_tokens, cache_read_tokens, output_tokens, tool_calls";
/** Name of the account a row belongs to, read without a join so that the columns of the row stay unambiguous. */
const accountOf = (table: string): string => `(SELECT username FROM users WHERE users.id = ${table}.user_id)`;
const ROUTINE = "(SELECT name FROM editor_routines WHERE editor_routines.id = runs.routine_id)";

/** Columns a list of runs is sorted by; a run in progress has lasted until now. */
const sorts = (): Readonly<Record<string, string>> => ({
  started_at: "started_at",
  username: accountOf("runs"),
  kind: "kind",
  model: "model",
  duration: `(COALESCE(ended_at, ${Date.now() / 1000}) - started_at)`,
  input_tokens: "input_tokens",
  output_tokens: "output_tokens",
  tool_calls: "tool_calls",
  status: "status",
});

const OUTCOMES = {
  failed: RUN_FAILED,
  stopped: "status IN ('cancelled', 'tool_limit')",
  unfinished: "status NOT IN ('ok', 'running')",
} as const;

interface RunQuery extends FigureScope {
  readonly outcome?: keyof typeof OUTCOMES | undefined;
  /** Words found in the account, the model, the engine or the id; the whole id of a run finds it whatever its period and its kind. */
  readonly search: string;
  /** Origins whose name matches the search. */
  readonly origins: readonly string[];
  readonly sort: string;
  readonly dir: string;
  readonly limit: number;
}

function selectedRuns(d: Dialecte, o: RunQuery): { conditions: string[]; values: Valeur[] } {
  const { conditions, values } = listedRows(d, "runs", o, o.origins.length > 0 || undefined);
  if (o.outcome) conditions.push(OUTCOMES[o.outcome]);
  const found = searchCondition(o.search, [accountOf("runs"), "model", "engine", "id"]);
  if (found) {
    conditions.push(`(${[found.sql, ...o.origins.map(() => "kind = ?")].join(" OR ")})`);
    values.push(...found.params, ...o.origins);
  }
  return { conditions, values };
}

export async function listRuns(x: Executeur, o: RunQuery): Promise<{ items: Dict[]; total: number }> {
  const named = RUN_ID.test(o.search) && (await getRun(x, o.search)) !== null;
  const { conditions, values } = named
    ? { conditions: ["id = ?"], values: [o.search] }
    : selectedRuns(x.dialecte, o);
  const from = `FROM runs WHERE ${conditions.join(" AND ")}`;
  const order = orderBy(o.sort, o.dir, sorts());
  const [rows, count] = await Promise.all([
    x.all(
      `SELECT ${LISTED}, ${RUN_CAUSE} AS cause, ${accountOf("runs")} AS username, ${ROUTINE} AS routine ${from} ${order} LIMIT ?`,
      [...values, o.limit],
    ),
    x.valeurs(`SELECT COUNT(*) ${from}`, values),
  ]);
  return { items: rows.map(numberColumns), total: storedCount(count[0]?.[0], "run count") };
}

/** What a failed call says: the text of its `error`, its result when it has none; secrets are masked. */
export function failureText(result: string): string {
  const said = /"error"\s*:\s*("(?:[^"\\]|\\.)*)/u.exec(result)?.[1];
  const read = said && bestEffort("[metrics] text of a failure", (): unknown => JSON.parse(`${said}"`));
  return masquer(typeof read === "string" ? read : result);
}

interface FailureQuery extends FigureScope {
  readonly search: string;
  /** Causes whose name matches the search. */
  readonly causes: readonly string[];
  readonly limit: number;
}

export async function listToolFailures(x: Executeur, o: FailureQuery) {
  const { conditions, values } = listedRows(x.dialecte, "calls", o);
  // The status alone lets SQLite read the partial index of the failures.
  conditions.push("status <> 'success'", `(${TOOL_CAUSE}) <> ''`);
  const account = accountOf("tool_call_metrics");
  const found = searchCondition(o.search, [account, "error_short", "run_id"]);
  if (found) {
    const causes = o.causes.map(() => `(${TOOL_CAUSE}) = ?`);
    conditions.push(`(${[found.sql, ...causes].join(" OR ")})`);
    values.push(...found.params, ...o.causes);
  }
  const from = `FROM tool_call_metrics WHERE ${conditions.join(" AND ")}`;
  const rows = await x.all(
    `SELECT ts, tool_name AS tool, COALESCE(${account}, '') AS username, ${TOOL_CAUSE} AS cause, ` +
      `COALESCE(error_short, '') AS message, duration_ms, run_id ${from} ORDER BY ts DESC, id DESC LIMIT ?`,
    [...values, o.limit],
  );
  const tools = found ? await x.valeurs(`SELECT DISTINCT tool_name ${from}`, values) : [];
  return {
    items: rows.map((row) => ({
      ...numberColumns(row),
      message: failureText(storedLabel(row["message"], "")),
    })),
    tools: tools.map(([name]) => storedLabel(name, "")),
  };
}

/** Every text of a timeline with its secrets masked, since the console shows the runs of other accounts; a failure is put into words. */
function masked(v: unknown, name = ""): unknown {
  if (typeof v === "string") return name === "error_short" ? failureText(v) : masquer(v);
  if (Array.isArray(v)) return v.map((x) => masked(x));
  return estDict(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, masked(x, k)])) : v;
}

/** Words of a list, separated by commas: none by default. */
const listOf = (words: readonly string[]) =>
  z
    .string()
    .transform((text) => text.split(",").filter(Boolean))
    .pipe(z.array(z.enum(words)))
    .default([]);

export function runFamily(base: Executeur): Famille {
  const staff = routesOf(["admin"], "staff");
  const admin = routesOf(["admin"], "admin");
  const requestedRun = async (req: FastifyRequest): Promise<Dict> => {
    const { run_id: id } = parseParams(req, { path: { run_id: textParam() } }).path;
    const run = RUN_ID.test(id) ? await getRun(base, id) : null;
    if (run === null || !runAccessible(run, requestAccountId(req), true))
      throw new HttpError(404, "Run not found");
    return run;
  };
  const listParams = { ...scopeParams, q: textParam({ max: 100 }).default("") };
  return {
    nom: "admin-runs",
    routes: [
      staff("GET", "/api/admin/runs", (req) => {
        const { query } = parseParams(req, {
          query: {
            ...listParams,
            origins: listOf(METRICS_ORIGINS),
            outcome: z.enum(["failed", "stopped", "unfinished"]).optional(),
            sort: textParam().default(""),
            dir: textParam().default(""),
            limit: intParam({ min: 1, max: 1000 }).default(40),
          },
        });
        const { q: search, origins, outcome, sort, dir, limit } = query;
        return listRuns(base, { ...scopeOf(query), search, origins, outcome, sort, dir, limit });
      }),
      staff("GET", "/api/admin/tool-failures", (req) => {
        const { query } = parseParams(req, {
          query: {
            ...listParams,
            causes: listOf(TOOL_FAILURE_CAUSES),
            limit: intParam({ min: 1, max: 200 }).default(20),
          },
        });
        const { q: search, causes, limit } = query;
        return listToolFailures(base, { ...scopeOf(query), search, causes, limit });
      }),
      admin("GET", "/api/admin/runs/:run_id/timeline", async (req) =>
        masked(await timeline(base, await requestedRun(req))),
      ),
      admin("GET", "/api/admin/runs/:run_id/export", async (req, rep) => {
        exigerLectureConsole(req);
        const run = await requestedRun(req);
        const body = await exporter(base, run);
        auditerRequete(req, "admin.runs.export", { run_id: run["id"] });
        return rep
          .type("application/json")
          .headers({
            "content-disposition": `attachment; filename="execution-${String(run["id"])}.json"`,
            "cache-control": "no-store",
          })
          .send(JSON.stringify(body, null, 2));
      }),
    ],
  };
}

export const module: CoreModule = {
  name: "admin-runs",
  routes: (ctx) => runFamily(ctx.base),
};
