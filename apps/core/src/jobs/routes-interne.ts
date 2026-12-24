// SPDX-License-Identifier: MIT
/** apps/core/src/jobs/routes-interne.ts — `/api/internal/jobs*` appelées par l'hôte d'outils (jeton de service, enveloppe signée du compte) : enregistrement d'un job, lancement, événements, listes ; la reprise est poussée par le core (`ServiceJobs.veiller`). */
import type { DependancesAuth, DependancesJetons } from "@elpis/auth";
import { bestEffort } from "@elpis/common";
import { parseBody, parseParams, textParam } from "@elpis/http";
import { z } from "zod";

import { compterActifs, listerJobs } from "./magasin";
import { reglagesJobs } from "./reglages";
import type { ServiceJobs } from "./service";
import { sandboxHostFor } from "../relay/hotes";
import type { Famille } from "../routes";
import { signedAccount } from "../relay/http-routes";
import type { CoreModule } from "../core-module";
import { jobsOf } from "../core-module";

interface DependancesInterneJobs {
  readonly auth: DependancesAuth & DependancesJetons;
  readonly service: ServiceJobs;
}

/** Bodies the tool host sends (MESSAGE): a malformed one is refused with the 422 list; lengths in UTF-16 units, as the tool host bounds them. */
const jobId = z.string().min(1).max(32);
const registrationSchema = z.object({
  chat_id: z.string().min(1).max(200),
  call_id: z.string().max(200).default(""),
  label: z.string().max(200).default(""),
  command: z.string().min(1).max(100_000),
  cwd: z.string().max(4096).default(""),
  wake_on: z.array(z.string().min(1).max(300)).max(7).default([]),
  resume_note: z.string().max(600).default(""),
  wake: z.boolean().default(true),
});
const launchSchema = z.object({
  job_id: jobId,
  state: z.enum(["running", "failed"]),
  pid: z.int().nullable().default(null),
  error: z.string().max(2000).default(""),
});
const deliverySchema = z.object({ job_id: jobId });
const eventsSchema = z.object({
  events: z.array(z.unknown()).max(500),
  last_seq: z.int().min(0).default(0),
});

export function creerFamilleInterneJobs(dep: DependancesInterneJobs): Famille {
  const base = dep.auth.base;
  const s = dep.service;
  return {
    nom: "interne-jobs",
    routes: [
      {
        methode: "POST",
        chemin: "/api/internal/jobs",
        processus: ["main"],
        acces: "service",
        traiter: async (req) => {
          const { uid } = await signedAccount(dep, req);
          const c = parseBody(req, registrationSchema);
          const hote =
            (await bestEffort("[jobs] resolve sandbox host", () => sandboxHostFor(uid, false)))?.id ?? "";
          return s.enregistrer(uid, c, hote);
        },
      },
      {
        methode: "POST",
        chemin: "/api/internal/jobs/state",
        processus: ["main"],
        acces: "service",
        traiter: async (req) => {
          const { uid } = await signedAccount(dep, req);
          const c = parseBody(req, launchSchema);
          return s.poserEtat(uid, c.job_id, c.state, c.pid, c.error);
        },
      },
      {
        methode: "POST",
        chemin: "/api/internal/jobs/delivered",
        processus: ["main"],
        acces: "service",
        traiter: async (req) => {
          const { uid } = await signedAccount(dep, req);
          const c = parseBody(req, deliverySchema);
          return s.marquerLivre(uid, c.job_id);
        },
      },
      {
        methode: "POST",
        chemin: "/api/internal/jobs/events",
        processus: ["main"],
        acces: "service",
        traiter: async (req) => {
          const { uid } = await signedAccount(dep, req);
          const c = parseBody(req, eventsSchema);
          return s.recevoir(uid, c.events, c.last_seq);
        },
      },
      {
        methode: "GET",
        chemin: "/api/internal/jobs",
        processus: ["main"],
        acces: "service",
        traiter: async (req) => {
          const { uid } = await signedAccount(dep, req);
          const q = parseParams(req, { query: { chat_id: textParam({ max: 200 }).default("") } }).query;
          const chatId = q.chat_id || null;
          const r = reglagesJobs();
          const jobs = await listerJobs(base, uid, chatId);
          return {
            jobs: jobs.map((j) => ({
              job_id: j.id,
              chat_id: j.chatId,
              label: j.label,
              command: j.command,
              state: j.state,
              wake_on: j.wakeOn,
              wake: j.wake,
              pid: j.pid,
              exit_code: j.exitCode,
              signal: j.signal,
              created_at: j.createdAt,
              started_at: j.startedAt,
              ended_at: j.endedAt,
            })),
            active_jobs: await compterActifs(base, uid, chatId, true),
            max_jobs: chatId === null ? r.max_per_user : r.max_per_chat,
          };
        },
      },
    ],
  };
}

export const module: CoreModule = {
  name: "internal-jobs",
  modes: ["main"],
  routes: (ctx) => creerFamilleInterneJobs({ auth: ctx.auth, service: jobsOf(ctx) }),
};
