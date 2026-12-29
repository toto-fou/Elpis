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
const routine = (id: Id, action = ""): string => `/api/routines/${encodeURIComponent(String(id))}${action}`;

export function createRoutinesApi(http: HttpClient) {
  return {
    list: () => http.get("/api/routines", routinesResponseSchema),
    runs: (id: Id, limit = 50) => http.get(routine(id, `/runs?limit=${limit}`), routineRunsResponseSchema),
    skills: () => http.get("/api/skills", schemaReponseListeSkills),
    save: (id: Id | null, json: unknown): Promise<ApiResult<unknown>> =>
      id === null ? http.post("/api/routines", json, routineCreatedSchema) : http.put(routine(id), json),
    remove: (id: Id) => http.delete(routine(id)),
    setEnabled: (id: Id, enable: boolean) =>
      http.post(routine(id, enable ? "/enable" : "/disable"), undefined, routineEnabledSchema),
    runNow: (id: Id) => http.post(routine(id, "/run-now"), undefined, routineLaunchSchema),
    stopRun: (id: Id, runId: Id) =>
      http.post(routine(id, `/runs/${encodeURIComponent(String(runId))}/stop`), undefined, runStopSchema),
    rotateWebhook: (id: Id) => http.post(routine(id, "/webhook/rotate"), undefined, webhookRotationSchema),
    disableWebhook: (id: Id) => http.post(routine(id, "/webhook/disable"), undefined, webhookDisabledSchema),
    setWebhookFilter: (id: Id, json: WebhookFilterBody) =>
      http.post(routine(id, "/webhook/filter"), json, webhookFilterResponseSchema),
  };
}

export type RoutinesApi = ReturnType<typeof createRoutinesApi>;
