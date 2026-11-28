// SPDX-License-Identifier: MIT
/** apps/core/src/routines/routes.ts — API des routines planifiées : CRUD, activation, run immédiat, journal et arrêt des runs, déclencheur webhook (shared_infra/scheduling/routes_routines.py). */
import { randomBytes } from "node:crypto";

import { bestEffort, HttpError, safeSlice } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { schemaCorpsFiltreWebhook, schemaCorpsMajRoutine, schemaCorpsRoutine } from "@elpis/contracts";
import type { RoutineUpdateBody, WebhookFilterBody } from "@elpis/contracts";
import type { Base } from "@elpis/db";
import { intParam, parseBody, parseParams } from "@elpis/http";
import type { FastifyRequest } from "fastify";

import { validateCron } from "./cron";
import {
  boundedText,
  chargeRoutine,
  PROMPT_MAX,
  validerAval,
  validerConnecteur,
  validerHistorique,
  validerSkills,
  referencesMcp,
  mcpDuCorps,
} from "./validation";
import {
  createRoutine,
  deleteRoutine,
  getRoutine,
  getRun,
  listRoutines,
  listRuns,
  markRunCancelled,
  setRoutineEnabled,
  setRoutineWebhook,
  updateRoutine,
} from "./magasin";
import { ORPHAN_STALE_AFTER_S } from "./planificateur";
import type { Planificateur } from "./planificateur";
import type { Routine } from "./rows-schema";
import type { DefinitionRoute, Famille, Traitement } from "../routes";
import { refusDeCle } from "../secrets/erreurs";
import { utilisateur } from "../accounts/routes";
import type { CoreModule } from "../core-module";

export interface DependancesRoutines {
  readonly base: Base;
  readonly planificateur: Planificateur;
  /** `secrets.token_hex(32)` ; injectable pour les tests. */
  readonly jetonSecret?: () => string;
}

const EVENEMENT_WEBHOOK = /^[a-z0-9][a-z0-9_.:-]{0,63}$/;
const EVENEMENTS_WEBHOOK_MAX = 16;
const INTROUVABLE = "Routine introuvable";

function route(methode: DefinitionRoute["methode"], chemin: string, traiter: Traitement): DefinitionRoute {
  return { methode, chemin, processus: ["main"], acces: "session", traiter };
}

const idRoutine = (req: FastifyRequest): number =>
  parseParams(req, { path: { routine_id: intParam() } }).path.routine_id;

/** PUT partiel : une clé absente reste inchangée ; validations dans l'ordre de Python. */
async function champsModifies(
  base: Base,
  data: RoutineUpdateBody,
  uid: number,
  rid: number,
): Promise<Record<string, unknown>> {
  const f: Record<string, unknown> = {};
  if (data.name !== undefined) {
    const nom = data.name.trim();
    if (!nom) throw new HttpError(400, "Nom requis");
    f["name"] = safeSlice(nom, 0, 200);
  }
  if (data.cron_expr !== undefined || data.cron !== undefined) {
    const brut = ((data.cron_expr ?? "") || (data.cron ?? "")).trim();
    f["cron_expr"] = brut ? validateCron(brut) : "";
  }
  if (data.system_prompt !== undefined)
    f["system_prompt"] = boundedText("system_prompt", data.system_prompt, PROMPT_MAX);
  if (data.task_prompt !== undefined)
    f["task_prompt"] = boundedText("task_prompt", data.task_prompt, PROMPT_MAX);
  if (data.model !== undefined) f["model"] = boundedText("model", data.model, 200) || null;
  if (data.connector_id !== undefined) f["connector_id"] = await validerConnecteur(base, data, uid);
  if (data.thinking_mode !== undefined) f["thinking_mode"] = data.thinking_mode === true;
  if (data.enabled !== undefined) f["enabled"] = data.enabled === true;
  if (data.mcp_servers !== undefined || data.active_mcp_servers !== undefined)
    f["mcp_servers"] = referencesMcp(mcpDuCorps(data));
  if (data.trigger_after_id !== undefined || data.trigger_after_on !== undefined) {
    const [afterId, afterOn] = await validerAval(base, data, uid, rid);
    if (data.trigger_after_id !== undefined) f["trigger_after_id"] = afterId;
    if (data.trigger_after_on !== undefined) f["trigger_after_on"] = afterOn;
  }
  if (data.skills !== undefined) f["skills"] = await validerSkills(data.skills, uid);
  return Object.assign(f, validerHistorique(data));
}

/** `_validate_webhook_filter` : events normalisés (16 au plus), branche et dépôt bornés. */
export function filtreWebhook(data: WebhookFilterBody): Dict {
  const norm: string[] = [];
  for (const brut of data.events ?? []) {
    const e = brut.trim().toLowerCase();
    if (!e) continue;
    if (!EVENEMENT_WEBHOOK.test(e))
      throw new HttpError(400, `event invalide : '${e}' (minuscules, chiffres, . _ : - ; 64 car. max)`);
    if (!norm.includes(e)) norm.push(e);
  }
  if (norm.length > EVENEMENTS_WEBHOOK_MAX)
    throw new HttpError(400, `trop d'events (max ${EVENEMENTS_WEBHOOK_MAX})`);
  const borne = (v: string | null | undefined): string => safeSlice((v ?? "").trim(), 0, 200);
  return { events: norm, branch: borne(data.branch), repo: borne(data.repo) };
}

/** Routines du compte seulement : la routine d'un autre répond 404, jamais 403. */
export function creerFamilleRoutines(dep: DependancesRoutines): Famille {
  const { base, planificateur } = dep;
  const jetonSecret = dep.jetonSecret ?? ((): string => randomBytes(32).toString("hex"));
  const exiger = async (rid: number, uid: number): Promise<Routine> => {
    const r = await getRoutine(base, rid, uid);
    if (!r) throw new HttpError(404, INTROUVABLE);
    return r;
  };
  return {
    nom: "routines",
    routes: [
      route("GET", "/api/routines", async (req) => ({ items: await listRoutines(base, utilisateur(req)) })),
      route("POST", "/api/routines", async (req) => {
        const uid = utilisateur(req);
        const p = await chargeRoutine(base, parseBody(req, schemaCorpsRoutine), uid);
        return { id: await createRoutine(base, uid, p), ok: true };
      }),
      route("GET", "/api/routines/:routine_id", async (req) => {
        const rid = idRoutine(req);
        return exiger(rid, utilisateur(req));
      }),
      route("PUT", "/api/routines/:routine_id", async (req) => {
        const rid = idRoutine(req);
        const uid = utilisateur(req);
        const champs = await champsModifies(base, parseBody(req, schemaCorpsMajRoutine), uid, rid);
        if (!(await updateRoutine(base, rid, uid, champs))) throw new HttpError(404, INTROUVABLE);
        return { ok: true };
      }),
      route("POST", "/api/routines/:routine_id/enable", async (req) => {
        const rid = idRoutine(req);
        if (!(await setRoutineEnabled(base, rid, utilisateur(req), true)))
          throw new HttpError(404, INTROUVABLE);
        return { ok: true, enabled: true };
      }),
      route("POST", "/api/routines/:routine_id/disable", async (req) => {
        const rid = idRoutine(req);
        if (!(await setRoutineEnabled(base, rid, utilisateur(req), false)))
          throw new HttpError(404, INTROUVABLE);
        return { ok: true, enabled: false };
      }),
      route("DELETE", "/api/routines/:routine_id", async (req) => {
        const rid = idRoutine(req);
        if (!(await deleteRoutine(base, rid, utilisateur(req)))) throw new HttpError(404, INTROUVABLE);
        return { ok: true };
      }),
      route("POST", "/api/routines/:routine_id/run-now", async (req) => {
        const rid = idRoutine(req);
        const uid = utilisateur(req);
        const r = await exiger(rid, uid);
        if (!r.enabled) throw new HttpError(400, "Routine désactivée — réactivez-la pour l'exécuter");
        const runId = await planificateur.lancerRun(r, { trigger: "manual" });
        if (runId === null) {
          let raison = "cap de runs simultanés atteint";
          const dernier = await bestEffort(
            "[routines] read skipped run reason",
            async () => (await listRuns(base, rid, uid, { limit: 1 }))[0],
          );
          if (dernier && dernier.status === "skipped" && dernier.error) raison = dernier.error;
          return { ok: false, skipped: true, reason: raison };
        }
        return { ok: true, run_id: runId };
      }),
      route("GET", "/api/routines/:routine_id/runs", async (req) => {
        const { path, query } = parseParams(req, {
          path: { routine_id: intParam() },
          query: { limit: intParam().default(50), offset: intParam().default(0) },
        });
        const uid = utilisateur(req);
        await exiger(path.routine_id, uid);
        return {
          items: await listRuns(base, path.routine_id, uid, { limit: query.limit, offset: query.offset }),
        };
      }),
      route("POST", "/api/routines/:routine_id/runs/:run_id/stop", async (req) => {
        const { path } = parseParams(req, { path: { routine_id: intParam(), run_id: intParam() } });
        const uid = utilisateur(req);
        const rid = path.routine_id;
        await exiger(rid, uid);
        const run = await getRun(base, path.run_id, uid);
        if (!run || run.routine_id !== rid) throw new HttpError(404, "Run introuvable");
        const statut = run.status;
        if (statut !== "running") return { ok: true, stopping: false, status: statut };
        const hb = run.heartbeat_at;
        if (hb === null || Date.now() / 1000 - hb > ORPHAN_STALE_AFTER_S) {
          const debut = run.started_at || Date.now() / 1000;
          const duree = Math.trunc(Math.max(0, (hb !== null ? hb : debut) - debut) * 1000);
          const marque = await markRunCancelled(base, path.run_id, duree);
          return { ok: true, stopping: false, status: marque ? "cancelled" : statut };
        }
        planificateur.demanderArret(uid, rid, path.run_id);
        return { ok: true, stopping: true };
      }),
      route("POST", "/api/routines/:routine_id/webhook/rotate", async (req) => {
        const rid = idRoutine(req);
        const uid = utilisateur(req);
        await exiger(rid, uid);
        const secret = jetonSecret();
        let pose: boolean;
        try {
          pose = await setRoutineWebhook(base, rid, uid, { enabled: true, secret });
        } catch (e) {
          const r = refusDeCle(e);
          if (r === null) throw e;
          throw new HttpError(
            r.statut,
            "Clé du coffre indisponible sur ce serveur : secret du webhook non créé (./elpis doctor).",
          );
        }
        if (!pose) throw new HttpError(404, INTROUVABLE);
        return { ok: true, secret, path: `/api/webhooks/routines/${rid}` };
      }),
      route("POST", "/api/routines/:routine_id/webhook/disable", async (req) => {
        const rid = idRoutine(req);
        const uid = utilisateur(req);
        await exiger(rid, uid);
        if (!(await setRoutineWebhook(base, rid, uid, { enabled: false })))
          throw new HttpError(404, INTROUVABLE);
        return { ok: true, webhook_enabled: false };
      }),
      route("POST", "/api/routines/:routine_id/webhook/filter", async (req) => {
        const rid = idRoutine(req);
        const uid = utilisateur(req);
        await exiger(rid, uid);
        const flt = filtreWebhook(parseBody(req, schemaCorpsFiltreWebhook));
        if (!(await setRoutineWebhook(base, rid, uid, { filter: flt })))
          throw new HttpError(404, INTROUVABLE);
        return { ok: true, webhook_filter: flt };
      }),
    ],
  };
}

export const module: CoreModule = {
  name: "routines",
  routes: (ctx) => creerFamilleRoutines({ base: ctx.base, planificateur: ctx.scheduler }),
  stopAccount: (ctx, uid) => ctx.scheduler.arreterCompte(uid),
};
