// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/voix.ts — dictée et réponse vocale du compte : état (`/api/voice/status`) et transcription ; la synthèse (`/api/voice/speak`) rend de l'audio, hors registre. */
import { z } from "zod";

import { entier } from "./commun";

export const schemaReponseEtatVoix = z.object({
  stt: z.boolean(),
  tts: z.boolean(),
  /** Moteur de dictée actif ET dictée activée dans les réglages du compte. */
  dictation: z.boolean(),
  reply: z.boolean(),
  language: z.unknown(),
  sample_rate: entier,
  max_utterance_sec: z.unknown(),
  max_upload_mb: z.unknown(),
  max_chars: z.unknown(),
  voice: z.unknown(),
});
/** Body of `POST /api/voice/speak`: the text to read; `auto` marks a reply read without a click, which the account's setting must allow; `null` stands for an absent field. */
export const speakBodySchema = z.object({
  text: z.string().nullable().optional(),
  auto: z.boolean().nullable().optional(),
});
/** Un énoncé écarté (trop court, bruit, confiance faible) répond 200 avec `text` vide et `rejected`. */
export const schemaReponseTranscription = z.object({
  text: z.string(),
  duration_ms: entier.optional(),
  rejected: z.enum(["too_short", "noise", "low_confidence"]).optional(),
});
