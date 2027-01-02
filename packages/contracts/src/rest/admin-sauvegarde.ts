// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/admin-sauvegarde.ts — console: followed backup (job, cancel), restore, remote backup (configuration, key, password, test, send); the download of the archive is not JSON. */
import { z } from "zod";

import { clearableNumber } from "./admin-config";
import { entier, horodatage } from "./commun";

export const schemaPorteeSauvegarde = z.string();

export const schemaDernierEnvoi = z.object({
  at: horodatage,
  ok: z.boolean().nullable(),
  ok_at: horodatage,
  trigger: z.string(),
  filename: z.string(),
  error: z.string(),
});
export const schemaConfigSauvegardeDistante = z.object({
  enabled: z.boolean(),
  connector: z.string(),
  scope: z.string(),
  host: z.string(),
  port: entier,
  user: z.string(),
  remote_path: z.string(),
  dest_path: z.string(),
  strict_host_key_checking: z.boolean(),
  schedule_enabled: z.boolean(),
  schedule_every: entier,
  schedule_unit: z.string(),
  key_path: z.string(),
  known_hosts: z.string(),
  timeout_sec: entier,
  last_send: schemaDernierEnvoi,
  key_present: z.boolean(),
  password_present: z.boolean(),
});
/** Reading adds the date of the next scheduled send; saving does not return it. */
export const schemaReponseSauvegardeDistante = schemaConfigSauvegardeDistante.extend({
  next_run_at: horodatage.nullable(),
});
/** The form as the console shows it (computed presence flags left out); `port` and `schedule_every` may be sent cleared. */
export const schemaCorpsSauvegardeDistante = schemaConfigSauvegardeDistante
  .omit({ key_present: true, password_present: true })
  .extend({ port: clearableNumber(entier), schedule_every: clearableNumber(entier) })
  .partial();
/** What a test tries: the form as it is on screen, with the password just typed; without a body, what is saved. */
export const schemaCorpsEssaiSauvegarde = schemaCorpsSauvegardeDistante
  .extend({ password: z.string().optional() })
  .optional();
export const schemaReponseEnregistrementSauvegarde = z.object({
  ok: z.literal(true),
  config: schemaConfigSauvegardeDistante,
});

export const schemaCorpsCleSauvegarde = z.object({ key: z.string() });
export const schemaReponseCleSauvegarde = z.object({ ok: z.literal(true), fingerprint: z.unknown() });
export const schemaCorpsMotDePasseSauvegarde = z.object({ password: z.string() });
export const schemaReponseMotDePasseSauvegarde = z.object({
  ok: z.literal(true),
  password_present: z.boolean(),
});

/** Test or send: always a 200, `ok` false with `error` when the configuration or the transfer fails. */
export const schemaReponseEssaiSauvegarde = z.looseObject({ ok: z.boolean(), error: z.string().optional() });
/** An absent, `null` or empty scope sends the configured scope. */
export const schemaCorpsEnvoiSauvegarde = z.object({ scope: schemaPorteeSauvegarde.nullable().optional() });

/** The part of a backup being saved: the interface names it. */
export const schemaBackupStep = z.enum([
  "database",
  "user_db",
  "images",
  "sandboxes",
  "work",
  "skins",
  "skills",
  "security_log",
  "end",
]);
export type BackupStep = z.infer<typeof schemaBackupStep>;
/** The console's backup in progress or just built: part being saved (`null` before the first; for `work`, whose), members written, source bytes read, a cancel not yet effective; `filename` and `size` once the archive is ready to download. */
export const schemaTacheSauvegarde = z.object({
  id: z.string(),
  scope: z.string(),
  state: z.enum(["running", "done", "error", "cancelled"]),
  cancelling: z.boolean(),
  step: schemaBackupStep.nullable(),
  account: z.string().nullable(),
  files: entier,
  bytes: entier,
  started_at: horodatage,
  finished_at: horodatage.nullable(),
  filename: z.string().nullable(),
  size: entier.nullable(),
  incomplete: z.boolean(),
  error: z.string().nullable(),
});
export const schemaCorpsTacheSauvegarde = z.object({ scope: schemaPorteeSauvegarde });
export const schemaReponseTacheSauvegarde = z.object({ job: schemaTacheSauvegarde.nullable() });
export const schemaReponseDebutSauvegarde = z.object({ ok: z.literal(true), job: schemaTacheSauvegarde });
export const schemaReponseAnnulationSauvegarde = z.object({ ok: z.literal(true) });

export const schemaReponseRestauration = z.object({
  ok: z.literal(true),
  scope: z.string(),
  restored: entier,
  errors: z.array(z.unknown()),
  restart_required: z.boolean(),
  /** Database replaced: every session is closed, the administrator signs in again. */
  sessions_closed: z.boolean(),
});
