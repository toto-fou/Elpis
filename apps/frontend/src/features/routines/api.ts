// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/routines/api.ts — routines (`/api/routines*`): reads, writes, webhook and attachable skills, responses validated by the C2 schemas. */
import {
  schemaReponseActivationRoutine,
  schemaReponseArretRun,
  schemaReponseDesactivationWebhook,
  schemaReponseFiltreWebhook,
  schemaReponseLancementRoutine,
  schemaReponseListeSkills,
  schemaReponseRotationWebhook,
  schemaReponseRoutineCreee,
  schemaReponseRoutines,
  schemaReponseRunsRoutine,
} from "@elpis/contracts";
import type { ResumeSkill, RunRoutine } from "@elpis/contracts";
import type { ZodType } from "zod";

import type { HttpClient } from "../../platform/http/client";
import type { ApiResult } from "../../platform/http/result";

export type ListedRoutine = (typeof schemaReponseRoutines)["_output"]["items"][number];
type RunNowResponse = (typeof schemaReponseLancementRoutine)["_output"];
type StopResponse = (typeof schemaReponseArretRun)["_output"];

/** Shape handed to the legacy code: `failure` is "network" or "refused" (HTTP, schema, expiry). */
type ReadResult<T> = { ok: true; items: T[] } | { ok: false; failure: "network" | "refused" };

/** Result of a write: the validated value, or a failure with the server's `detail` when there is one. */
type WriteResult<T> =
  { ok: true; value: T } | { ok: false; failure: "network" | "refused"; detail: string | null };

function toRead<T>(r: ApiResult<{ items: T[] }>): ReadResult<T> {
  if (r.type === "ok") return { ok: true, items: r.value.items };
  return { ok: false, failure: r.type === "network" ? "network" : "refused" };
}

function toWrite<T>(r: ApiResult<T>): WriteResult<T> {
  if (r.type === "ok") return { ok: true, value: r.value };
  const detail = "error" in r ? r.error.detail : null;
  return { ok: false, failure: r.type === "network" ? "network" : "refused", detail };
}

export interface WebhookFilterBody {
  events: string[];
  branch: string;
  repo: string;
}

export interface RoutinesApi {
  list(): Promise<ReadResult<ListedRoutine>>;
  runs(id: number | string, limit?: number): Promise<ReadResult<RunRoutine>>;
  skills(): Promise<ApiResult<{ skills: ResumeSkill[] }>>;
  save(id: number | string | null, body: unknown): Promise<WriteResult<{ id?: number }>>;
  remove(id: number | string): Promise<WriteResult<undefined>>;
  setEnabled(id: number | string, enable: boolean): Promise<WriteResult<unknown>>;
  runNow(id: number | string): Promise<WriteResult<RunNowResponse>>;
  stopRun(routineId: number | string, runId: number | string): Promise<WriteResult<StopResponse>>;
  rotateWebhook(id: number | string): Promise<WriteResult<{ secret: string }>>;
  disableWebhook(id: number | string): Promise<WriteResult<unknown>>;
  setWebhookFilter(id: number | string, filter: WebhookFilterBody): Promise<WriteResult<unknown>>;
}

const JSON_HEADERS = { "Content-Type": "application/json" };

export function createRoutinesApi(http: HttpClient): RoutinesApi {
  const seg = (id: number | string): string => encodeURIComponent(String(id));
  const post = <T>(url: string, schema?: ZodType<T>, body?: unknown) =>
    http.request(
      url,
      body === undefined
        ? { method: "POST" }
        : { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) },
      schema ? { schema } : {},
    );
  return {
    async list() {
      return toRead(await http.request("/api/routines", {}, { schema: schemaReponseRoutines }));
    },
    async runs(id, limit = 50) {
      const url = `/api/routines/${seg(id)}/runs?limit=${limit}`;
      return toRead(await http.request(url, {}, { schema: schemaReponseRunsRoutine }));
    },
    skills() {
      return http.request("/api/skills", {}, { schema: schemaReponseListeSkills });
    },
    async save(id, body) {
      const editing = id !== null;
      const init = { method: editing ? "PUT" : "POST", headers: JSON_HEADERS, body: JSON.stringify(body) };
      if (editing) {
        const r = toWrite(await http.request(`/api/routines/${seg(id)}`, init));
        return r.ok ? { ok: true, value: {} } : r;
      }
      const r = toWrite(await http.request("/api/routines", init, { schema: schemaReponseRoutineCreee }));
      return r.ok ? { ok: true, value: { id: r.value.id } } : r;
    },
    async remove(id) {
      return toWrite(await http.request(`/api/routines/${seg(id)}`, { method: "DELETE" }));
    },
    async setEnabled(id, enable) {
      const action = enable ? "enable" : "disable";
      return toWrite(await post(`/api/routines/${seg(id)}/${action}`, schemaReponseActivationRoutine));
    },
    async runNow(id) {
      return toWrite(await post(`/api/routines/${seg(id)}/run-now`, schemaReponseLancementRoutine));
    },
    async stopRun(routineId, runId) {
      return toWrite(
        await post(`/api/routines/${seg(routineId)}/runs/${seg(runId)}/stop`, schemaReponseArretRun),
      );
    },
    async rotateWebhook(id) {
      return toWrite(await post(`/api/routines/${seg(id)}/webhook/rotate`, schemaReponseRotationWebhook));
    },
    async disableWebhook(id) {
      return toWrite(
        await post(`/api/routines/${seg(id)}/webhook/disable`, schemaReponseDesactivationWebhook),
      );
    },
    async setWebhookFilter(id, filter) {
      return toWrite(
        await post(`/api/routines/${seg(id)}/webhook/filter`, schemaReponseFiltreWebhook, filter),
      );
    },
  };
}
