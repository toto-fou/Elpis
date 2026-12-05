// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/admin-config.ts — console : configuration d'instance (`config.json`) et réglages de compression. */
import { z } from "zod";

import { entier } from "./commun";

export const schemaCompressionConfig = z.object({
  enabled: z.boolean(),
  keep_recent_turns: entier,
  keep_bridge_turns: entier,
  external_model: z.string(),
  endpoint_url: z.string(),
  endpoint_model: z.string(),
  endpoint_timeout_sec: entier,
  max_per_chat: entier,
  buffer_tokens: entier,
  partial_target_ratio: z.number(),
  threshold_pct: entier,
  threshold_tokens: entier,
});
export type CompressionConfig = z.infer<typeof schemaCompressionConfig>;
/** A console number field the interface can send cleared: `""` keeps the stored value. */
export const clearableNumber = <S extends z.ZodNumber>(schema: S) => z.union([schema, z.literal("")]);
/** An absent or `null` number keeps its value, an absent or `null` text is cleared, an absent `enabled` is kept; the server bounds the numbers. */
export const schemaCorpsCompressionConfig = z
  .object({
    enabled: z.boolean(),
    keep_recent_turns: entier.nullable(),
    keep_bridge_turns: entier.nullable(),
    external_model: z.string().nullable(),
    endpoint_url: z.string().nullable(),
    endpoint_model: z.string().nullable(),
    endpoint_timeout_sec: clearableNumber(entier).nullable(),
    max_per_chat: clearableNumber(entier).nullable(),
    buffer_tokens: entier.nullable(),
    partial_target_ratio: z.number().nullable(),
    threshold_pct: clearableNumber(entier).nullable(),
    threshold_tokens: clearableNumber(entier).nullable(),
  })
  .partial();

/** Secrets de `config.json` jamais rendus par la console (masqués au serveur, « clé modifiée » à l'écran) ; `mcp.local_client_tokens` est un objet dont les clés sont les jetons. */
export const CHEMINS_SECRETS_CONFIG = [
  "llama.api_key",
  // `rag` sections left in config.json by the removed RAG stay masked: drop these four once no install keeps one.
  "rag.embed.api_key",
  "rag.ocr.api_key",
  "rag.service_token",
  "rag.qdrant_api_key",
  "agent_memory.qdrant_api_key",
  "agent_memory.embed_api_key",
  "voice.stt.token",
  "voice.tts.token",
  "app.session_secret",
  "app.encryption_key",
  "mcp.local_token",
  "mcp.local_client_tokens",
  "image.api_key_enc",
] as const;

/** `type` : seul `main` existe ; `content` est le texte JSON de `config.json`. */
export const schemaReponseFichierConfig = z.object({ content: z.string() });
export const schemaCorpsFichierConfig = z.object({ type: z.literal("main"), content: z.string() });

/** Un changement vise un chemin pointé ; `from` (ou `from_absent`) sert de garde contre une modification concurrente. */
export const schemaChangementConfig = z.object({
  path: z.string(),
  to: z.unknown().optional(),
  delete: z.boolean().optional(),
  from: z.unknown().optional(),
  from_absent: z.boolean().optional(),
});
export type ConfigChange = z.infer<typeof schemaChangementConfig>;
export const schemaCorpsModificationConfig = z.object({
  changes: z.array(schemaChangementConfig),
  force: z.boolean().optional(),
});
export const schemaReponseModificationConfig = z.object({ ok: z.literal(true), applied: entier });
/** 409 : valeurs de départ périmées. */
export const schemaConflitConfig = z.object({
  detail: z.string(),
  conflicts: z.array(z.object({ path: z.string(), current: z.unknown(), absent: z.boolean().optional() })),
});
/** 400 : réglages possédés par un autre écran de la console. */
export const schemaRefusPossedeConfig = z.object({ detail: z.string(), paths: z.array(z.string()) });
