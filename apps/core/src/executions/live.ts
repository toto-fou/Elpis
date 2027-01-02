// SPDX-License-Identifier: MIT
/** apps/core/src/executions/live.ts — what the chat process is doing: its counters for the stored samples, its gauges over ten minutes and the runs in progress for the console. */
import type { liveMainSchema } from "@elpis/contracts";
import type { z } from "zod";

import { memoKey } from "../core-module";
import type { CoreContext, CoreModule } from "../core-module";
import { CHAT_LIVE_PATH, LiveHistory, STARTED_AT } from "../observability/live";
import { setProcessCounter } from "../observability/sampler";
import { openFiles, processStatus } from "../observability/sondes";
import { RELAY } from "../relay";
import { routesOf } from "../routes";
import { processScheduler } from "../routines/ports";
import { nombreTachesChat } from "../turn/etat";
import { runningRuns } from "./registre";

function chatHistory(ctx: CoreContext) {
  const routines = (): number => processScheduler()?.activeRunCount() ?? 0;
  const terminals = (): number => ctx.require(RELAY).openTerminals();
  setProcessCounter("chatTasks", nombreTachesChat);
  setProcessCounter("routines", routines);
  setProcessCounter("schedulerAlive", () => processScheduler()?.schedulerAlive() ?? false);
  setProcessCounter("terminals", terminals);
  return new LiveHistory({
    replies: nombreTachesChat,
    subagents: () => runningRuns().filter((run) => run.kind === "subagent").length,
    routines,
    tabs: () => ctx.events.systemEvents.nombreClients,
    terminals,
    tasks: () => ctx.cycle.nombreTachesFond,
    memory: () => processStatus("VmRSS") / 1024,
    files: openFiles,
    threads: () => processStatus("Threads"),
  });
}

const CHAT_HISTORY = memoKey<ReturnType<typeof chatHistory>>("chat-history");

export const module: CoreModule = {
  name: "chat-live",
  wire: {
    bus: (ctx) => {
      const history = chatHistory(ctx);
      ctx.provide(CHAT_HISTORY, history);
      history.follow(ctx.cycle);
    },
  },
  routes: (ctx) => ({
    nom: "chat-live",
    routes: [
      routesOf(["main"], "interne")("GET", CHAT_LIVE_PATH, (): z.infer<typeof liveMainSchema> => ({
        started_at: STARTED_AT,
        points: ctx.require(CHAT_HISTORY).read(),
        runs: runningRuns().map(({ id, kind, user_id, model, engine, started_at }) => ({
          id,
          kind,
          user_id,
          model,
          engine,
          started_at,
        })),
      })),
    ],
  }),
};
