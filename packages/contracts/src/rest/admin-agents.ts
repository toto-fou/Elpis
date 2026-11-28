// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/admin-agents.ts — console : sous-agents (`task`), lecture seule et réflexion par type, budget de réflexion, sous-agents simultanés et plafonds par tour ; section `agents` de config.json. */
import { z } from "zod";

import { entier } from "./commun";

/** Types réglables : les cinq livrés et `custom` (tous les agents personnels). */
export const TYPES_AGENTS_REGLABLES = ["explore", "implement", "verify", "web", "pr", "custom"] as const;
export type TypeAgentReglable = (typeof TYPES_AGENTS_REGLABLES)[number];

const parType = z.strictObject({
  explore: z.boolean(),
  implement: z.boolean(),
  verify: z.boolean(),
  web: z.boolean(),
  pr: z.boolean(),
  custom: z.boolean(),
});

/** `defaults` : lecture seule par défaut ; `forced` : imposée (ni le compte ni l'agent principal ne la lèvent). */
export const schemaLectureSeuleAgents = z.object({ defaults: parType, forced: parType });
export type LectureSeuleAgents = z.infer<typeof schemaLectureSeuleAgents>;

/** Réflexion d'un sous-agent : coupée, activée, ou celle du tour de l'agent principal. */
export const MODES_REFLEXION_AGENTS = ["off", "on", "inherit"] as const;
export type ModeReflexionAgent = (typeof MODES_REFLEXION_AGENTS)[number];
export const modeReflexionAgent = z.enum(MODES_REFLEXION_AGENTS);

const parMode = z.strictObject({
  explore: modeReflexionAgent,
  implement: modeReflexionAgent,
  verify: modeReflexionAgent,
  web: modeReflexionAgent,
  pr: modeReflexionAgent,
  custom: modeReflexionAgent,
});

/** `defaults` : mode par type quand le compte n'a pas posé le sien. */
export const schemaReflexionAgents = z.object({ defaults: parMode });
export type ReflexionAgents = z.infer<typeof schemaReflexionAgents>;

/** `max_tasks_per_turn` : lancements `task` au plus par tour (une reprise par `task_id` a son plafond de 3 par agent et par tour), de 1 à 100 ; `max_child_tokens_per_turn` : jetons d'entrée et de sortie cumulés au plus des enfants d'un tour, 0 (sans plafond) ou de 10000 à 50000000 ; `thinking_budget_tokens` : budget de réflexion d'un sous-agent qui réfléchit, de 512 à 131072. */
export const schemaReglagesAgents = z.object({
  read_only: schemaLectureSeuleAgents,
  max_tasks_per_turn: entier,
  max_child_tokens_per_turn: entier,
  thinking: schemaReflexionAgents,
  thinking_budget_tokens: entier,
  /** Délai d'un sous-agent en fond, de 300 à 21600 s (fin propre avant, comme un lancement synchrone). */
  background_timeout_s: entier,
  /** Faux : aucun sous-agent ne reçoit la session web du compte, même réglé « peut utiliser ma session web ». */
  user_browser_session_allowed: z.boolean(),
});
export type ReglagesAgents = z.infer<typeof schemaReglagesAgents>;

export const BORNES_BUDGET_REFLEXION_AGENTS = [512, 131072] as const;
export const BORNES_TACHES_PAR_TOUR_AGENTS = [1, 100] as const;
/** Bornes d'un plafond posé ; 0 reste permis (sans plafond). */
export const BORNES_JETONS_ENFANTS_AGENTS = [10000, 50000000] as const;
export const BORNES_DELAI_FOND_AGENTS = [300, 21600] as const;
export const DEFAUTS_REGLAGES_AGENTS: ReglagesAgents = {
  read_only: {
    defaults: { explore: true, implement: false, verify: false, web: true, pr: false, custom: false },
    forced: { explore: false, implement: false, verify: false, web: false, pr: false, custom: false },
  },
  max_tasks_per_turn: 12,
  max_child_tokens_per_turn: 0,
  thinking: {
    defaults: {
      explore: "off",
      implement: "on",
      verify: "on",
      web: "off",
      pr: "off",
      custom: "inherit",
    },
  },
  thinking_budget_tokens: 8192,
  background_timeout_s: 3600,
  user_browser_session_allowed: true,
};

/** `GET /api/admin/agents` : réglages en vigueur (défauts pour une clé absente), types et bornes du formulaire. */
export const schemaReponseReglagesAgents = z.object({
  config: schemaReglagesAgents,
  types: z.array(z.enum(TYPES_AGENTS_REGLABLES)),
  bounds: z.object({
    max_tasks_per_turn: z.tuple([entier, entier]),
    max_child_tokens_per_turn: z.tuple([entier, entier]),
    thinking_budget_tokens: z.tuple([entier, entier]),
    background_timeout_s: z.tuple([entier, entier]),
  }),
});
/** A number field of the console sent as `""` once cleared: the server answers it with the field's own 400. */
const integerOrCleared = z.union([entier, z.literal("")]);

/** `POST` body: an absent key keeps its value; an unknown type or mode or a non-boolean is a 422; an empty or out-of-bounds cap or thinking budget is a 400. */
export const schemaCorpsReglagesAgents = z.object({
  agents: z.object({
    read_only: z
      .object({ defaults: parType.partial().optional(), forced: parType.partial().optional() })
      .optional(),
    max_tasks_per_turn: integerOrCleared.optional(),
    max_child_tokens_per_turn: integerOrCleared.optional(),
    thinking: z.object({ defaults: parMode.partial().optional() }).optional(),
    thinking_budget_tokens: integerOrCleared.optional(),
    background_timeout_s: integerOrCleared.optional(),
    user_browser_session_allowed: z.boolean().optional(),
  }),
});
export type CorpsReglagesAgents = z.infer<typeof schemaCorpsReglagesAgents>;
export const schemaReponseReglagesAgentsEcrits = z.object({
  ok: z.literal(true),
  config: schemaReglagesAgents,
});
