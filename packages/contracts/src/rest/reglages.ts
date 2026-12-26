// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/reglages.ts — réglages du compte (`/api/settings`), avatars, modèles de sous-agents, aide en ligne. */
import { LANGUAGES } from "@elpis/i18n";
import { z } from "zod";

import { modeReflexionAgent, schemaLectureSeuleAgents, schemaReflexionAgents } from "./admin-agents";
import { dictionnaire, entier } from "./commun";
import { nestedDeeperThan } from "./nesting";

/** A beta feature: `accountDefault` is the state of an account that has not chosen. */
export interface BetaDefinition {
  readonly accountDefault: boolean;
}
export type BetaRegistry = Readonly<Record<string, BetaDefinition>>;

/** Features in beta: the admin makes each one available (`features.<id>` of config.json, on by default), each account turns it on or off (`beta_features`, else `accountDefault`); add `<id>: { accountDefault: boolean }` to enter beta, remove the line to leave. */
export const BETA_FEATURES = {} as const satisfies BetaRegistry;
export type BetaFeature = keyof typeof BETA_FEATURES;
export const BETA_FEATURE_IDS = Object.keys(BETA_FEATURES) as [BetaFeature, ...BetaFeature[]];

/** Choices of an account for the features of `registry`: a feature the registry does not know is refused. */
export function betaChoicesSchemaOf<R extends BetaRegistry>(registry: R) {
  const ids = Object.keys(registry) as [keyof R & string, ...(keyof R & string)[]];
  return z.partialRecord(z.enum(ids), z.boolean());
}
export const betaChoicesSchema = betaChoicesSchemaOf(BETA_FEATURES);
export type BetaChoices = z.infer<typeof betaChoicesSchema>;
export interface BetaStatus {
  readonly available: boolean;
  readonly enabled: boolean;
}
export type BetaState = Readonly<Record<BetaFeature, BetaStatus>>;

/** The account's choice for the beta feature `id`, else its default (a feature the registry does not know: off). */
export function isBetaChosen(
  choices: BetaChoices | undefined,
  id: BetaFeature,
  registry: BetaRegistry = BETA_FEATURES,
): boolean {
  return choices?.[id] ?? registry[id]?.accountDefault ?? false;
}

/** Every key added here becomes writable by the account through PUT /api/settings; server-owned or computed keys belong in `schemaReglages` only. */
const reglagesEcrivables = {
  mcp_servers: z.array(dictionnaire),
  shared_mcp_visible: z.array(z.unknown()),
  active_mcp_url: z.string(),
  system_prompt: z.string(),
  enable_editor: z.boolean(),
  enable_preview: z.boolean(),
  enable_mcp: z.boolean(),
  enable_charts: z.boolean(),
  editor_ratio: z.number(),
  editor_dark_mode: z.boolean(),
  dark_mode: z.boolean(),
  dark_mode_auto: z.boolean(),
  auto_open_editor_on_write: z.boolean(),
  editor_font_size: z.number(),
  editor_font_family: z.string(),
  editor_tab_size: z.number(),
  editor_insert_spaces: z.boolean(),
  editor_word_wrap: z.string(),
  editor_minimap: z.boolean(),
  editor_line_numbers: z.boolean(),
  editor_edit_highlight: z.boolean(),
  editor_auto_save: z.string(),
  editor_persist_tabs: z.boolean(),
  editor_follow_active: z.boolean(),
  /** Éditeur : selon le skin (défaut, classique si le skin n'a pas de editeur.css) ou classique. */
  editor_ui: z.enum(["skin", "classic"]),
  chat_width: z.unknown(),
  thinking_mode: z.unknown(),
  active_mcp_ids: z.array(z.string()),
  selected_model: z.unknown(),
  /** Interface language: a registry code; `""` follows the instance's. */
  ui_lang: z.enum(["", ...LANGUAGES.map((l) => l.code)]),
  ui_theme: z.unknown(),
  skin: z.string(),
  skin_palette: z.string(),
  welcome_mascot: z.string(),
  /** Mascotte à l'accueil : absent ou faux = logo ; un skin qui apporte la sienne l'affiche tant que ce n'est pas faux. */
  welcome_mascot_on: z.boolean(),
  welcome_mascot_anime: z.boolean(),
  memory_enabled: z.boolean(),
  hide_thinking: z.boolean(),
  agents_enabled: z.boolean(),
  custom_agents: z.array(dictionnaire),
  live_shell_enabled: z.boolean(),
  voice_input_enabled: z.boolean(),
  voice_reply_enabled: z.boolean(),
  voice_reply_tools_enabled: z.boolean(),
  compression_enabled: z.boolean(),
  compression_threshold_pct: z.number(),
  compression_threshold_tokens: z.number(),
  compression_max_rounds: z.number(),
  image_enabled: z.boolean(),
  image_tool_enabled: z.boolean(),
  /** « Créer des routines » : outil routine_save du modèle ; absent = vrai. */
  routine_tool_enabled: z.boolean(),
  image_prefs: dictionnaire,
  /** Défaut du compte de « Ne pas me réveiller » (tâches de fond) : absent = vrai (réveil actif). */
  jobs_wake: z.boolean(),
  /** « Captures d'étape du navigateur » : une capture après chaque action du navigateur, montrée dans le fil ; absent = faux (aucune). */
  web_step_screenshots: z.boolean(),
  /** Layout of a turn in the thread: timeline (default), work in a block, terminal log, classic. */
  chat_workflow: z.enum(["classic", "work_block", "timeline", "terminal"]),
  /** Contexte dans la rangée du composeur : jetons utilisés / fenêtre (défaut), bloc qui se remplit, pourcentage, anneau. */
  context_display: z.enum(["tokens", "fill", "percent", "ring"]),
  /** Réflexions dans le fil : repliées (défaut), dépliées, masquées. */
  thinking_display: z.enum(["collapsed", "expanded", "hidden"]),
  /** Métriques du pied de réponse : complètes (défaut), essentielles, masquées. */
  footer_metrics: z.enum(["full", "essential", "hidden"]),
  /** Densité du fil : confortable (défaut), compacte. */
  thread_density: z.enum(["comfortable", "compact"]),
  /** Animations de l'interface : suivre le poste (défaut), complètes, réduites. */
  ui_motion: z.enum(["system", "full", "reduced"]),
  /** Réglages du panneau Génération (échantillonnage, longueur, réflexion, tours d'outils), communs à tous les chats du compte. */
  sampling_override: dictionnaire,
  /** Beta features turned on or off by the account. */
  beta_features: betaChoicesSchema,
};

/** Keys a user may write through PUT /api/settings: the single allowlist, derived from the schema. */
export const USER_SETTING_KEYS: ReadonlySet<UserSettingKey> = new Set(
  Object.keys(reglagesEcrivables) as UserSettingKey[],
);

/** Deepest nesting a settings document may have (same bound as a saved chat message): every save rewrites the whole stored text. */
const REGLAGES_MAX_DEPTH = 128;

/** PUT body: the allowlisted keys, all optional (absent: the stored value is kept); other keys are dropped. */
const reglagesFacultatifs = z.object(reglagesEcrivables).partial();
export type UserSettings = z.infer<typeof reglagesFacultatifs>;
export type UserSettingKey = keyof UserSettings;
export const schemaCorpsReglages = reglagesFacultatifs.superRefine((reglages, ctx) => {
  if (nestedDeeperThan(reglages, REGLAGES_MAX_DEPTH))
    ctx.addIssue({
      code: "too_big",
      origin: "object",
      maximum: REGLAGES_MAX_DEPTH,
      inclusive: true,
      message: "nesting too deep",
    });
});
export const schemaMascotteCatalogue = z.object({
  id: z.string(),
  label: z.string(),
  apercu: z.literal(false).optional(),
});
/** Document lu : réglages enregistrés, défauts du serveur (toujours présents) et valeurs calculées ; les clés inconnues déjà stockées passent telles quelles. */
export const schemaReglages = reglagesFacultatifs
  .required({
    mcp_servers: true,
    shared_mcp_visible: true,
    active_mcp_url: true,
    system_prompt: true,
    editor_dark_mode: true,
    dark_mode: true,
    dark_mode_auto: true,
    skin: true,
    skin_palette: true,
    welcome_mascot: true,
    welcome_mascot_anime: true,
    auto_open_editor_on_write: true,
    editor_font_size: true,
    editor_font_family: true,
    editor_tab_size: true,
    editor_insert_spaces: true,
    editor_word_wrap: true,
    editor_minimap: true,
    editor_line_numbers: true,
    editor_edit_highlight: true,
    editor_auto_save: true,
    editor_persist_tabs: true,
    editor_follow_active: true,
    memory_enabled: true,
    hide_thinking: true,
    agents_enabled: true,
    custom_agents: true,
    live_shell_enabled: true,
    compression_enabled: true,
    compression_threshold_pct: true,
    compression_threshold_tokens: true,
    compression_max_rounds: true,
    enable_mcp: true,
    voice_input_enabled: true,
    voice_reply_enabled: true,
    voice_reply_tools_enabled: true,
    image_enabled: true,
    image_tool_enabled: true,
    image_prefs: true,
  })
  .extend({
    assistant_name: z.string(),
    mascottes_actives: z.array(z.string()),
    mascottes_catalogue: z.array(schemaMascotteCatalogue),
    mascottes_on: z.boolean(),
    sandbox_path_display: z.string(),
    /** Set by the server (configuration, network profile): a PUT carrying them is ignored. */
    enable_model_selector: z.boolean(),
    /** Each beta feature: made available by the admin, enabled by the account. */
    beta: z.record(z.enum(BETA_FEATURE_IDS), z.object({ available: z.boolean(), enabled: z.boolean() })),
    sandbox_mode: z.unknown().optional(),
    network_profile_id: z.unknown().optional(),
    image_ready: z.boolean(),
    image_available: z.boolean(),
  })
  .loose();
export type Reglages = z.infer<typeof schemaReglages>;

export const schemaReponseAvatar = z.object({ ok: z.literal(true), avatar: z.string() });
/** Entrée canonique de `custom_agents` : agent personnel, ou surcharge d'un livré (même nom) ; `read_only` : case « Lecture seule » du compte, `thinking` : réflexion de l'agent, absents = défaut de l'administrateur pour le type (`custom` pour un agent personnel) ; `user_browser_session` : l'agent peut utiliser la session web du compte. */
export const schemaEntreeAgentCompte = z.looseObject({
  name: z.string(),
  description: z.string(),
  prompt: z.string(),
  tool_categories: z.array(z.string()),
  mcp_server_ids: z.array(z.string()),
  max_iters: entier.optional(),
  enabled: z.literal(false).optional(),
  read_only: z.boolean().optional(),
  thinking: modeReflexionAgent.optional(),
  user_browser_session: z.literal(true).optional(),
});
/** `read_only_default` et `read_only_forced` : réglages de l'administrateur pour ce type (case cochée et grisée si imposée). */
export const schemaModeleAgent = z.object({
  name: z.string(),
  summary: z.string(),
  prompt: z.string(),
  tool_categories: z.array(z.string()),
  max_iters: entier,
  read_only_default: z.boolean(),
  read_only_forced: z.boolean(),
});
/** `read_only_policy` et `thinking_policy` : réglages de l'administrateur par type, `custom` valant pour les agents personnels ; `user_browser_session_allowed` : faux, la case « session web » est grisée (absent : permise). */
export const schemaReponseModelesAgents = z.object({
  templates: z.array(schemaModeleAgent),
  read_only_policy: schemaLectureSeuleAgents,
  thinking_policy: schemaReflexionAgents,
  user_browser_session_allowed: z.boolean().optional(),
});
/** Guide utilisateur en Markdown ; un guide absent ou illisible répond 503. */
export const schemaReponseAide = z.object({ content: z.string() });
