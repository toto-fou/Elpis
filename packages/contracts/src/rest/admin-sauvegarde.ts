// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/admin-sauvegarde.ts — console : sauvegarde suivie (tâche, annulation), restauration, sauvegarde distante (configuration, clé, mot de passe, test, envoi) ; le téléchargement de l'archive n'est pas du JSON. */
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
/** La lecture ajoute la date du prochain envoi planifié ; l'enregistrement ne la renvoie pas. */
export const schemaReponseSauvegardeDistante = schemaConfigSauvegardeDistante.extend({
  next_run_at: horodatage.nullable(),
});
/** The form as the console shows it (computed presence flags left out); `port` and `schedule_every` may be sent cleared. */
export const schemaCorpsSauvegardeDistante = schemaConfigSauvegardeDistante
  .omit({ key_present: true, password_present: true })
  .extend({ port: clearableNumber(entier), schedule_every: clearableNumber(entier) })
  .partial();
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

/** Test ou envoi : toujours un 200, `ok` faux avec `error` si la configuration ou le transfert échoue. */
export const schemaReponseEssaiSauvegarde = z.looseObject({ ok: z.boolean(), error: z.string().optional() });
/** An absent, `null` or empty scope sends the configured scope. */
export const schemaCorpsEnvoiSauvegarde = z.object({ scope: schemaPorteeSauvegarde.nullable().optional() });

/** The console's backup in progress or just built: part being saved, members written, source bytes read, a cancel not yet effective; `filename` and `size` once the archive is ready to download. */
export const schemaTacheSauvegarde = z.object({
  id: z.string(),
  scope: z.string(),
  state: z.enum(["running", "done", "error", "cancelled"]),
  cancelling: z.boolean(),
  step: z.string(),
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
  /** Base remplacée : toutes les sessions sont coupées, l'administrateur se reconnecte. */
  sessions_closed: z.boolean(),
});
