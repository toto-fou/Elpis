// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/llm.ts — the account's LLM connectors, model catalogue and life cycle, health (`/api/llm/*`); SSE streams and wildcard routes are outside the registry. */
import type { TextKey } from "@elpis/i18n";
import { z } from "zod";

import { dictionnaire, entier, horodatage } from "./commun";
import { schemaChargeMoteur, schemaEtatModeles, schemaMoteurDeclare } from "../systeme";

const entierNul = entier.nullable();

/** Unusable key of a connector: vault key unavailable, secret undecryptable or deleted, former key unreadable or not yet stored in the vault. */
export const ERREURS_CLE_CONNECTEUR = [
  "vault_unavailable",
  "undecryptable",
  "missing",
  "legacy_unreadable",
  "legacy_pending",
] as const;
export type ErreurCleConnecteur = (typeof ERREURS_CLE_CONNECTEUR)[number];

/** Connector without its key: `has_key` true only for a decryptable vault key, otherwise `key_error` says why; the three limits are `null` with automatic discovery. */
export const schemaConnecteurLlm = z.object({
  id: entier,
  owner_user_id: entierNul,
  scope: z.enum(["user", "shared"]),
  provider_type: z.string(),
  wire: z.string(),
  label: z.string(),
  base_url: z.string(),
  default_model: z.string(),
  models_json: z.string(),
  enabled: z.boolean(),
  key_scheme: z.string(),
  created_at: horodatage.nullable(),
  updated_at: horodatage.nullable(),
  last_used: horodatage.nullable(),
  has_key: z.boolean(),
  key_error: z.enum(ERREURS_CLE_CONNECTEUR).nullable().optional(),
  context_window: entierNul,
});
export type ConnecteurLlm = z.infer<typeof schemaConnecteurLlm>;

export const schemaPresetFournisseur = z.object({
  wire: z.string(),
  base_url: z.string(),
  label: z.string(),
  admin_only: z.boolean(),
  user_base_locked: z.boolean(),
});
export const schemaReponseConnecteursLlm = z.object({
  connectors: z.array(schemaConnecteurLlm.extend({ provider_allowed: z.boolean() })),
  shared: z.array(schemaConnecteurLlm),
  presets: z.record(z.string(), schemaPresetFournisseur),
  allowed_provider_types: z.array(z.string()),
  builtin_allowed: z.boolean(),
  can_manage_models: z.boolean(),
});
export type ReponseConnecteursLlm = z.infer<typeof schemaReponseConnecteursLlm>;

export const schemaCorpsCreationConnecteurLlm = z.object({
  provider_type: z.string(),
  api_key: z.string(),
  label: z.string().optional(),
  base_url: z.string().optional(),
  default_model: z.string().optional(),
  models_json: z.string().optional(),
});
export const schemaReponseConnecteurCree = z.object({ ok: z.literal(true), id: entier });
/** An empty key leaves the stored key unchanged. */
export const schemaCorpsMajConnecteurLlm = z.object({
  label: z.string().optional(),
  default_model: z.string().optional(),
  models_json: z.string().optional(),
  enabled: z.boolean().optional(),
  api_key: z.string().optional(),
});

/** Probe of an engine according to its profile: expected addresses, version, served model, context, metrics, advice (with the exact flag). */
export const schemaRapportMoteur = z.object({
  cle: z.string(),
  type: z.string(),
  libelle: z.string(),
  base_url: z.string(),
  joignable: z.boolean(),
  version: z.string().nullable(),
  modeles: z.array(z.object({ id: z.string(), max_model_len: entier.nullable() })),
  modele_declare: z.string(),
  modele_servi: z.string().nullable(),
  contexte: entier.nullable(),
  metriques: z.boolean().nullable(),
  tokenisation: z.boolean().nullable(),
  jetons_en_cache: z.boolean().nullable(),
  parseurs_connus: z.boolean(),
  parseur_reflexion: z.string().nullable(),
  parseur_outils: z.string().nullable(),
  concurrence: z.object({ max: entier.nullable() }),
  chargement: z.boolean(),
  cle_api: z.boolean(),
  adresses: z.array(
    z.object({
      role: z.enum(["health", "models", "version", "metrics", "tokenization"]),
      chemin: z.string(),
      statut: entier,
      ok: z.boolean(),
    }),
  ),
  charge: z
    .object({
      kv: z.object({ used: entier, total: entier, pct: z.number() }).nullable(),
      en_cours: z.number().nullable(),
      en_attente: z.number().nullable(),
      debit_tps: z.number().nullable(),
      cache_prefixe_pct: z.number().nullable(),
      ttft_s: z.number().nullable().optional(),
      prefill_tps: z.number().nullable().optional(),
    })
    .nullable(),
  conseils: z.array(
    z.object({ code: z.string(), niveau: z.enum(["erreur", "avertissement", "info"]), message: z.string() }),
  ),
  sonde_a: z.number(),
});
export type RapportMoteur = z.infer<typeof schemaRapportMoteur>;

/** Name of each address read on a model server, in the console and in the core's advice. */
export const ADDRESS_ROLES: Readonly<Record<RapportMoteur["adresses"][number]["role"], TextKey>> = {
  health: "admin:engines.addresses.health",
  models: "admin:engines.addresses.models",
  version: "admin:engines.addresses.version",
  metrics: "admin:engines.addresses.metrics",
  tokenization: "admin:engines.addresses.tokenization",
};

export const schemaReponseTestConnecteurLlm = z.object({
  ok: z.boolean(),
  status: entier,
  models_count: entier,
  fallback: z.string().optional(),
  error: z.string().optional(),
  hint: z.string().optional(),
});
export type ReponseTestConnecteurLlm = z.infer<typeof schemaReponseTestConnecteurLlm>;

/** Models of a connector: ordered list (free ones first); `fallback` flags a list typed by hand or the provider's catalogue. */
export const schemaReponseModelesConnecteur = z.object({
  connector_id: entier,
  default_model: z.string(),
  provider_type: z.string(),
  router: z.boolean(),
  statuses: z.record(z.string(), z.string()),
  can_manage: z.boolean(),
  ok: z.boolean().optional(),
  status: entier.optional(),
  models: z.array(z.string()).optional(),
  free: z.array(z.string()).optional(),
  fallback: z.string().optional(),
  error: z.string().optional(),
  moteur: schemaMoteurDeclare.optional(),
  kv_cache: z.object({ used: entier, total: entier, pct: z.number() }).optional(),
  n_ctx: entier.optional(),
  charge: schemaChargeMoteur.optional(),
});

/** Catalogue of the built-in server (state also pushed over SSE) or of a named server (`engine`, `router`, `can_manage`); `allowed: false` if the account has no right to it. */
export const schemaCatalogueModeles = schemaEtatModeles.extend({
  engine: z.string().optional(),
  router: z.boolean().optional(),
  can_manage: z.boolean().optional(),
  allowed: z.boolean().optional(),
  /** Model of the console, for the accounts that choose none. */
  default_model: z.string().optional(),
});

export const schemaCorpsChargementModele = z.object({
  model_path: z.string(),
  engine: z.string().optional(),
});
export const schemaCorpsDechargementModele = z.object({
  model_id: z.string(),
  engine: z.string().optional(),
});
/** Outcome of a load or an unload: a false `ok` carries `error`. */
export const schemaReponseCycleModele = z.looseObject({
  ok: z.boolean(),
  error: z.string().optional(),
});

export const schemaCorpsInfill = z.object({
  input_prefix: z.string().optional(),
  input_suffix: z.string().optional(),
  model: z.string().optional(),
});
/** The server's completion, or `{ok: false, error}`. */
export const schemaReponseInfill = z.looseObject({
  ok: z.literal(false).optional(),
  error: z.string().optional(),
});

/** Breakdown of a model's sampling parameters (Sampling panel); degraded view without access to `/props`. */
export const schemaParametresEffectifs = z.looseObject({
  model_id: z.string().nullable(),
  task: z.string(),
  degraded: z.boolean().optional(),
  props_unavailable: z.boolean().optional(),
  supports_thinking: z.boolean().nullable(),
  supports_reasoning_effort: z.boolean().nullable(),
  reasoning_effort_values: z.array(z.string()),
  supports_continue_final_message: z.boolean().nullable(),
  sources: z.looseObject({
    props: dictionnaire,
    task_profile: dictionnaire,
    user_override: dictionnaire,
  }),
  effective: dictionnaire,
  param_sources: z.record(z.string(), z.string()),
  agent_defaults: z.looseObject({
    max_tool_iterations: z.number().optional(),
    thinking_budget_tokens: z.number().optional(),
  }),
  /** Panel settings that the engine does not apply, and its name to say so. */
  ignored_keys: z.array(z.string()).optional(),
  engine_label: z.string().optional(),
  /** Model window (0 if unknown), output reserve, margin and the account's compaction point (`null`: compaction off). */
  context_window: z
    .object({
      ctx_size: entier,
      buffer_tokens: entier,
      output_reserve: z.object({ chat: entier, thinking: entier }),
      compaction_at: z.object({ chat: entier, thinking: entier }).nullable(),
    })
    .optional(),
});
export type ParametresEffectifs = z.infer<typeof schemaParametresEffectifs>;
