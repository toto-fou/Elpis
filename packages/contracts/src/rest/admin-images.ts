// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/admin-images.ts — console : moteur de génération d'images (test, modèles, clé d'API scellée). */
import { z } from "zod";

import { dictionnaire, entier } from "./commun";

/** Body of the test and of the model list: the form's values over the saved settings; `null` counts as absent. */
export const schemaCorpsEssaiImages = z.object({
  provider: z.string().nullable().optional(),
  url: z.string().nullable().optional(),
  model: z.string().nullable().optional(),
  verify: z.union([z.boolean(), z.string()]).nullable().optional(),
  ca_pem: z.string().nullable().optional(),
  api_key: z.string().nullable().optional(),
});
export const schemaEtatCleImages = z.object({ has_key: z.boolean(), stale: z.boolean() });
/** Un test raté reste un 200 : `ok` faux et `error` ; les champs de mesure n'existent qu'après une réponse du moteur. */
export const schemaReponseEssaiImages = schemaEtatCleImages.extend({
  ok: z.boolean(),
  provider: z.string(),
  enabled: z.boolean(),
  ready: z.boolean(),
  error: z.string().optional(),
  latency_ms: entier.optional(),
  model: z.string().optional(),
  mode: z.string().optional(),
  limits: dictionnaire.optional(),
  defaults: dictionnaire.optional(),
  warnings: z.array(z.string()).optional(),
});
export const schemaReponseModelesImages = z.object({
  ok: z.boolean(),
  models: z.array(z.unknown()),
  error: z.string().optional(),
});
/** An empty `api_key` erases the key; it is sealed for the origin of `url` (absent or `null`: the saved address). */
export const schemaCorpsCleImages = z.object({ api_key: z.string(), url: z.string().nullable().optional() });
export const schemaReponseCleImages = schemaEtatCleImages.extend({ ok: z.literal(true) });
