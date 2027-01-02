// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/live-tables.ts — console › Metrics › Live: what runs right now, beside the curves of the last minutes. */
import type { MetricsLive, Overview } from "@elpis/contracts";

import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { elapsed, NO_FIGURE, whole } from "./figures";
import { dimensionName, originName } from "./measure-rows";
import type { Cell, TableRow } from "./measure-rows";

interface LiveTable {
  readonly title: TextKey;
  readonly columns: readonly { readonly text: TextKey }[];
  readonly rows: readonly TableRow[];
}

type Service = Overview["services"][number];

const row = (key: string, name: string, cells: readonly Cell[], title = ""): TableRow => ({
  key,
  name,
  title,
  cells,
});
const SINCE = { text: "admin:metrics.since" } as const;
const NONE: Cell = { text: NO_FIGURE[0] };

function runningNow({ main, usernames }: MetricsLive): LiveTable {
  const runs = [...(main?.runs ?? [])].sort((a, b) => a.started_at - b.started_at);
  return {
    title: "admin:metrics.run",
    columns: [{ text: "admin:metrics.model" }, SINCE],
    rows: runs.map(({ id, kind, user_id: user, model, started_at: at }) => {
      const account = user === null ? "" : String(user);
      const name = `${dimensionName("user", account, usernames[account] ?? "")} · ${originName(kind)}`;
      return row(id, name, [{ text: model || NO_FIGURE[0] }, { text: elapsed(at) }], name);
    }),
  };
}

/** The engines of the overview, with what each one computes: a run names its own `builtin` or `conn:<id>`. */
function enginesNow({ main }: MetricsLive, services: readonly Service[]): LiveTable {
  const engines = services.filter(({ id }) => id === "llm" || id.startsWith("conn-"));
  return {
    title: "admin:metrics.engine",
    columns: [{ text: "admin:metrics.model" }, { text: "admin:metrics.requests" }],
    rows: engines.map(({ id, label, state, detail }) => {
      const engine = id === "llm" ? "builtin" : id.replace("-", ":");
      const runs = (main?.runs ?? []).filter((run) => run.engine === engine);
      const failed = state === "down";
      const models = [...new Set(runs.map(({ model }) => model).filter(Boolean))].join(", ");
      const cell = { text: (failed ? "" : models) || detail || NO_FIGURE[0], failure: failed };
      return row(id, label, [cell, runs.length ? { text: whole(runs.length)[0] } : NONE], detail);
    }),
  };
}

/** The two processes of the application. */
function servicesNow({ main, started_at: console }: MetricsLive): LiveTable {
  const service = (id: string, name: string, at: number | undefined): TableRow =>
    row(
      id,
      name,
      at === undefined
        ? [{ text: t("admin:metrics.no_answer"), failure: true }, NONE]
        : [{ text: t("admin:metrics.up") }, { text: elapsed(at) }],
    );
  return {
    title: "admin:metrics.service",
    columns: [{ text: "admin:metrics.state" }, SINCE],
    rows: [
      service("main", t("admin:metrics.chat_process"), main?.started_at),
      service("console", t("admin:metrics.console_process"), console),
    ],
  };
}

/** Tables under the charts of the live view. */
export const liveTables = (live: MetricsLive, services: readonly Service[]): LiveTable[] => [
  runningNow(live),
  enginesNow(live, services),
  servicesNow(live),
];
