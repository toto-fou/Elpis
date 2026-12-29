// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/routines/api.ts — routines (`/api/routines*`): reads, writes, webhook and attachable skills, responses validated by the C2 schemas. */
import {
  routineEnabledSchema,
  runStopSchema,
  webhookDisabledSchema,
  webhookFilterResponseSchema,
  routineLaunchSchema,
  schemaReponseListeSkills,
  webhookRotationSchema,
  routineCreatedSchema,
  routinesResponseSchema,
  routineRunsResponseSchema,
} from "@elpis/contracts";

import type { HttpClient } from "../../platform/http/client";
import type { ApiResult } from "../../platform/http/result";

export type ListedRoutine = (typeof routinesResponseSchema)["_output"]["items"][number];

export interface WebhookFilterBody {
  events: string[];
  branch: string;
  repo: string;
}

type Id = number | string;
const POST = { method: "POST" };
const routine = (id: Id, action = ""): string => `/api/routines/${encodeURIComponent(String(id))}${action}`;

export function createRoutinesApi(http: HttpClient) {
  return {
    list: () => http.request("/api/routines", {}, { schema: routinesResponseSchema }),
    runs: (id: Id, limit = 50) =>
      http.request(routine(id, `/runs?limit=${limit}`), {}, { schema: routineRunsResponseSchema }),
    skills: () => http.request("/api/skills", {}, { schema: schemaReponseListeSkills }),
    save: (id: Id | null, json: unknown): Promise<ApiResult<unknown>> =>
      id === null
        ? http.request("/api/routines", POST, { json, schema: routineCreatedSchema })
        : http.request(routine(id), { method: "PUT" }, { json }),
    remove: (id: Id) => http.request(routine(id), { method: "DELETE" }),
    setEnabled: (id: Id, enable: boolean) =>
      http.request(routine(id, enable ? "/enable" : "/disable"), POST, { schema: routineEnabledSchema }),
    runNow: (id: Id) => http.request(routine(id, "/run-now"), POST, { schema: routineLaunchSchema }),
    stopRun: (id: Id, runId: Id) =>
      http.request(routine(id, `/runs/${encodeURIComponent(String(runId))}/stop`), POST, {
        schema: runStopSchema,
      }),
    rotateWebhook: (id: Id) =>
      http.request(routine(id, "/webhook/rotate"), POST, { schema: webhookRotationSchema }),
    disableWebhook: (id: Id) =>
      http.request(routine(id, "/webhook/disable"), POST, { schema: webhookDisabledSchema }),
    setWebhookFilter: (id: Id, json: WebhookFilterBody) =>
      http.request(routine(id, "/webhook/filter"), POST, { json, schema: webhookFilterResponseSchema }),
  };
}

export type RoutinesApi = ReturnType<typeof createRoutinesApi>;
