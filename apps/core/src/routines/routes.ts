// SPDX-License-Identifier: MIT
/** apps/core/src/routines/routes.ts — API of the scheduled routines: CRUD, enable, run now, run log and stop, webhook trigger (shared_infra/scheduling/routes_routines.py). */
import { randomBytes } from "node:crypto";

import { bestEffort, HttpError, safeSlice } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { webhookFilterBodySchema, routineUpdateBodySchema, routineBodySchema } from "@elpis/contracts";
import type { RoutineUpdateBody, WebhookFilterBody } from "@elpis/contracts";
import type { Base } from "@elpis/db";
import { intParam, parseBody, parseParams } from "@elpis/http";
import type { FastifyRequest } from "fastify";

import { validateCron } from "./cron";
import {
  boundedText,
  buildRoutineFields,
  PROMPT_MAX,
  validateTriggerAfter,
  validateConnector,
  validateHistory,
  validateSkills,
  mcpReferences,
  bodyMcp,
} from "./validation";
import {
  createRoutine,
  deleteRoutine,
  endWaitingRun,
  getRoutine,
  getRun,
  listRoutines,
  listRuns,
  markRunCancelled,
  setRoutineEnabled,
  setRoutineWebhook,
  updateRoutine,
} from "./store";
import { routinesAllowed, routinesPolicy } from "./policy";
import { NO_SLOT_REASON, ORPHAN_STALE_AFTER_S } from "./scheduler";
import type { Scheduler } from "./scheduler";
import type { Routine } from "./rows-schema";
import type { DefinitionRoute, Famille, Traitement } from "../routes";
import { builtinEngine } from "../llm/moteurs";
import { refusDeCle } from "../secrets/erreurs";
import { utilisateur } from "../accounts/routes";
import type { CoreModule } from "../core-module";

interface RoutinesDeps {
  readonly base: Base;
  readonly scheduler: Scheduler;
  /** `secrets.token_hex(32)`; injectable for the tests. */
  readonly secretToken?: () => string;
}

const WEBHOOK_EVENT = /^[a-z0-9][a-z0-9_.:-]{0,63}$/;
const WEBHOOK_EVENTS_MAX = 16;
const NOT_FOUND = "Routine introuvable";
const NOT_ALLOWED = "Routines are not enabled for your account: ask your administrator.";
const WEBHOOKS_OFF = "Public webhooks are turned off on this server: ask your administrator.";

function route(method: DefinitionRoute["methode"], path: string, handle: Traitement): DefinitionRoute {
  return { methode: method, chemin: path, processus: ["main"], acces: "session", traiter: handle };
}

const routineIdOf = (req: FastifyRequest): number =>
  parseParams(req, { path: { routine_id: intParam() } }).path.routine_id;

/** Partial PUT: a missing key stays unchanged; validations run in a fixed order. */
async function changedFields(
  base: Base,
  data: RoutineUpdateBody,
  uid: number,
  rid: number,
): Promise<Record<string, unknown>> {
  const f: Record<string, unknown> = {};
  if (data.name !== undefined) {
    const name = data.name.trim();
    if (!name) throw new HttpError(400, "Nom requis");
    f["name"] = safeSlice(name, 0, 200);
  }
  if (data.cron_expr !== undefined || data.cron !== undefined) {
    const raw = ((data.cron_expr ?? "") || (data.cron ?? "")).trim();
    f["cron_expr"] = raw ? validateCron(raw) : "";
  }
  if (data.system_prompt !== undefined)
    f["system_prompt"] = boundedText("system_prompt", data.system_prompt, PROMPT_MAX);
  if (data.task_prompt !== undefined)
    f["task_prompt"] = boundedText("task_prompt", data.task_prompt, PROMPT_MAX);
  if (data.model !== undefined) f["model"] = boundedText("model", data.model, 200) || null;
  if (data.connector_id !== undefined) f["connector_id"] = await validateConnector(base, data, uid);
  if (data.thinking_mode !== undefined) f["thinking_mode"] = data.thinking_mode === true;
  if (data.enabled !== undefined) f["enabled"] = data.enabled === true;
  if (data.mcp_servers !== undefined || data.active_mcp_servers !== undefined)
    f["mcp_servers"] = mcpReferences(bodyMcp(data));
  if (data.trigger_after_id !== undefined || data.trigger_after_on !== undefined) {
    const [afterId, afterOn] = await validateTriggerAfter(base, data, uid, rid);
    if (data.trigger_after_id !== undefined) f["trigger_after_id"] = afterId;
    if (data.trigger_after_on !== undefined) f["trigger_after_on"] = afterOn;
  }
  if (data.skills !== undefined) f["skills"] = await validateSkills(data.skills, uid);
  return Object.assign(f, validateHistory(data));
}

/** `_validate_webhook_filter`: normalized events (at most 16), branch and repository bounded. */
export function webhookFilter(data: WebhookFilterBody): Dict {
  const norm: string[] = [];
  for (const raw of data.events ?? []) {
    const e = raw.trim().toLowerCase();
    if (!e) continue;
    if (!WEBHOOK_EVENT.test(e))
      throw new HttpError(400, `event invalide : '${e}' (minuscules, chiffres, . _ : - ; 64 car. max)`);
    if (!norm.includes(e)) norm.push(e);
  }
  if (norm.length > WEBHOOK_EVENTS_MAX) throw new HttpError(400, `trop d'events (max ${WEBHOOK_EVENTS_MAX})`);
  const clamp = (v: string | null | undefined): string => safeSlice((v ?? "").trim(), 0, 200);
  return { events: norm, branch: clamp(data.branch), repo: clamp(data.repo) };
}

/** The account's routines only: another account's routine answers 404, never 403. */
export function createRoutinesFamily(dep: RoutinesDeps): Famille {
  const { base, scheduler } = dep;
  const secretToken = dep.secretToken ?? ((): string => randomBytes(32).toString("hex"));
  const requireRoutine = async (rid: number, uid: number): Promise<Routine> => {
    const r = await getRoutine(base, rid, uid);
    if (!r) throw new HttpError(404, NOT_FOUND);
    return r;
  };
  const requireAllowed = async (uid: number): Promise<void> => {
    if (!(await routinesAllowed(base, uid))) throw new HttpError(403, NOT_ALLOWED);
  };
  return {
    nom: "routines",
    routes: [
      route("GET", "/api/routines", async (req) => {
        const uid = utilisateur(req);
        const policy = routinesPolicy();
        return {
          items: await listRoutines(base, uid),
          slots: policy.slotsPerAccount,
          allowed: await routinesAllowed(base, uid, policy),
          public_webhooks: policy.publicWebhooks,
          builtin_engine: builtinEngine().profil.libelle,
        };
      }),
      route("POST", "/api/routines", async (req) => {
        const uid = utilisateur(req);
        await requireAllowed(uid);
        const p = await buildRoutineFields(base, parseBody(req, routineBodySchema), uid);
        return { id: await createRoutine(base, uid, p), ok: true };
      }),
      route("GET", "/api/routines/:routine_id", async (req) => {
        const rid = routineIdOf(req);
        return requireRoutine(rid, utilisateur(req));
      }),
      route("PUT", "/api/routines/:routine_id", async (req) => {
        const rid = routineIdOf(req);
        const uid = utilisateur(req);
        await requireAllowed(uid);
        const fields = await changedFields(base, parseBody(req, routineUpdateBodySchema), uid, rid);
        if (!(await updateRoutine(base, rid, uid, fields))) throw new HttpError(404, NOT_FOUND);
        return { ok: true };
      }),
      route("POST", "/api/routines/:routine_id/enable", async (req) => {
        const rid = routineIdOf(req);
        const uid = utilisateur(req);
        await requireAllowed(uid);
        if (!(await setRoutineEnabled(base, rid, uid, true))) throw new HttpError(404, NOT_FOUND);
        return { ok: true, enabled: true };
      }),
      route("POST", "/api/routines/:routine_id/disable", async (req) => {
        const rid = routineIdOf(req);
        if (!(await setRoutineEnabled(base, rid, utilisateur(req), false)))
          throw new HttpError(404, NOT_FOUND);
        return { ok: true, enabled: false };
      }),
      route("DELETE", "/api/routines/:routine_id", async (req) => {
        const rid = routineIdOf(req);
        if (!(await deleteRoutine(base, rid, utilisateur(req)))) throw new HttpError(404, NOT_FOUND);
        return { ok: true };
      }),
      route("POST", "/api/routines/:routine_id/run-now", async (req) => {
        const rid = routineIdOf(req);
        const uid = utilisateur(req);
        const r = await requireRoutine(rid, uid);
        if (!r.enabled) throw new HttpError(400, "Routine désactivée — réactivez-la pour l'exécuter");
        await requireAllowed(uid);
        const runId = await scheduler.launchRun(r, { trigger: "manual" });
        if (runId === null) {
          let reason = NO_SLOT_REASON;
          const latest = await bestEffort(
            "[routines] read skipped run reason",
            async () => (await listRuns(base, rid, uid, { limit: 1 }))[0],
          );
          if (latest && latest.status === "skipped" && latest.error) reason = latest.error;
          return { ok: false, skipped: true, reason: reason };
        }
        return { ok: true, run_id: runId };
      }),
      route("GET", "/api/routines/:routine_id/runs", async (req) => {
        const { path, query } = parseParams(req, {
          path: { routine_id: intParam() },
          query: { limit: intParam().default(50), offset: intParam().default(0) },
        });
        const uid = utilisateur(req);
        await requireRoutine(path.routine_id, uid);
        return {
          items: await listRuns(base, path.routine_id, uid, { limit: query.limit, offset: query.offset }),
        };
      }),
      route("POST", "/api/routines/:routine_id/runs/:run_id/stop", async (req) => {
        const { path } = parseParams(req, { path: { routine_id: intParam(), run_id: intParam() } });
        const uid = utilisateur(req);
        const rid = path.routine_id;
        await requireRoutine(rid, uid);
        const run = await getRun(base, path.run_id, uid);
        if (!run || run.routine_id !== rid) throw new HttpError(404, "Run introuvable");
        const status = run.status;
        if (status === "waiting") {
          scheduler.forgetWaiting(path.run_id);
          const cancelled = await endWaitingRun(base, path.run_id, { status: "cancelled", reason: "" });
          return { ok: true, stopping: false, status: cancelled ? "cancelled" : status };
        }
        if (status !== "running") return { ok: true, stopping: false, status };
        const hb = run.heartbeat_at;
        if (hb === null || Date.now() / 1000 - hb > ORPHAN_STALE_AFTER_S) {
          const start = run.started_at || Date.now() / 1000;
          const duration = Math.trunc(Math.max(0, (hb !== null ? hb : start) - start) * 1000);
          const marked = await markRunCancelled(base, path.run_id, duration);
          return { ok: true, stopping: false, status: marked ? "cancelled" : status };
        }
        scheduler.requestStop(uid, rid, path.run_id);
        return { ok: true, stopping: true };
      }),
      route("POST", "/api/routines/:routine_id/webhook/rotate", async (req) => {
        const rid = routineIdOf(req);
        const uid = utilisateur(req);
        await requireRoutine(rid, uid);
        await requireAllowed(uid);
        if (!routinesPolicy().publicWebhooks) throw new HttpError(403, WEBHOOKS_OFF);
        const secret = secretToken();
        let applied: boolean;
        try {
          applied = await setRoutineWebhook(base, rid, uid, { enabled: true, secret });
        } catch (e) {
          const r = refusDeCle(e);
          if (r === null) throw e;
          throw new HttpError(
            r.statut,
            "Clé du coffre indisponible sur ce serveur : secret du webhook non créé (./elpis doctor).",
          );
        }
        if (!applied) throw new HttpError(404, NOT_FOUND);
        return { ok: true, secret, path: `/api/webhooks/routines/${rid}` };
      }),
      route("POST", "/api/routines/:routine_id/webhook/disable", async (req) => {
        const rid = routineIdOf(req);
        const uid = utilisateur(req);
        await requireRoutine(rid, uid);
        if (!(await setRoutineWebhook(base, rid, uid, { enabled: false })))
          throw new HttpError(404, NOT_FOUND);
        return { ok: true, webhook_enabled: false };
      }),
      route("POST", "/api/routines/:routine_id/webhook/filter", async (req) => {
        const rid = routineIdOf(req);
        const uid = utilisateur(req);
        await requireRoutine(rid, uid);
        const flt = webhookFilter(parseBody(req, webhookFilterBodySchema));
        if (!(await setRoutineWebhook(base, rid, uid, { filter: flt }))) throw new HttpError(404, NOT_FOUND);
        return { ok: true, webhook_filter: flt };
      }),
    ],
  };
}

export const module: CoreModule = {
  name: "routines",
  routes: (ctx) => createRoutinesFamily({ base: ctx.base, scheduler: ctx.scheduler }),
  stopAccount: (ctx, uid) => ctx.scheduler.stopAccount(uid),
};
