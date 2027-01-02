// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/reglages.ts — account settings (`/api/settings`), avatars, sub-agent templates, online help. */
import { LANGUAGES } from "@elpis/i18n";
import { z } from "zod";

import { schemaLectureSeuleAgents, schemaReflexionAgents } from "./admin-agents";
import { dictionnaire, entier } from "./commun";
import { nestedDeeperThan } from "./nesting";

/** A beta feature: `accountDefault` is the state of an account that has not chosen. */
export interface BetaDefinition {
  readonly accountDefault: boolean;
}
export type BetaRegistry = Readonly<Record<string, BetaDefinition>>;

/** Features in beta: the admin makes each one available (`features.<id>` of config.json, on by default), each account turns it on or off (`beta_features`, else `accountDefault`); add `<id>: { accountDefault: boolean }` to enter beta, remove the line to leave. */
export const BETA_FEATURES = {
  /** In use before it had a switch: on for every account. */
  projects: { accountDefault: true },
  approvals: { accountDefault: false },
} as const satisfies BetaRegistry;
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

/** Types of a shell command an own rule can name; read from a command by `analyzeCommand`. */
export const COMMAND_TYPES = ["delete", "git_history", "network", "packages", "tests"] as const;
export type CommandType = (typeof COMMAND_TYPES)[number];
/** Approval rules (Settings › Approvals): a rule absent from the account takes the default of the configuration (`tools.confirm`). */
export const APPROVAL_RULES = [
  "network_lan",
  "network_internet",
  "git_push",
  "desktop_control",
  "browser_login",
  "mcp_destructive",
  "memory_skills",
] as const;
export type ApprovalRule = (typeof APPROVAL_RULES)[number];
export const approvalModeSchema = z.enum(["ask", "allow", "deny"]);
export type ApprovalMode = z.infer<typeof approvalModeSchema>;
export const approvalRulesSchema = z.partialRecord(z.enum(APPROVAL_RULES), approvalModeSchema);
/** Approval mode of a chat: `standard` follows the rules, `auto` runs what would ask, `step` asks before every call that is not read-only. */
export const APPROVAL_CHAT_MODES = ["step", "standard", "auto"] as const;
export const approvalChatModeSchema = z.enum(APPROVAL_CHAT_MODES);
export type ApprovalChatMode = z.infer<typeof approvalChatModeSchema>;
/** How long an approval holds: this call, the rest of the chat, every chat of the account until it is revoked. */
export const approvalScopeSchema = z.enum(["once", "chat", "account"]);
export type ApprovalScope = z.infer<typeof approvalScopeSchema>;
/** What a card answers: an approval and how long it holds, or a refusal of this call. */
export const approvalAnswerSchema = z.enum([...approvalScopeSchema.options, "deny"]);
export type ApprovalAnswer = z.infer<typeof approvalAnswerSchema>;
const approvalPatternSchema = z.string().trim().min(1).max(200);
/** What an own rule does of the calls it matches; the others run. */
export const approvalRuleActionSchema = approvalModeSchema.extract(["ask", "deny"]);
export type ApprovalRuleAction = z.infer<typeof approvalRuleActionSchema>;
/** The account's own rules (Settings › Approvals): a command type, or a glob on the command, a path or the tool name; Deny wins over Ask. */
export const approvalCustomRuleSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("type"), type: z.enum(COMMAND_TYPES), action: approvalRuleActionSchema }),
  z.object({
    kind: z.enum(["command", "path", "tool"]),
    pattern: approvalPatternSchema,
    action: approvalRuleActionSchema,
  }),
]);
export type ApprovalCustomRule = z.infer<typeof approvalCustomRuleSchema>;
export const approvalCustomRulesSchema = z.array(approvalCustomRuleSchema).max(100);
/** Sensitive files (globs of `matchesPath`) an account starts with: opening one asks, even in auto mode, unless Settings allow them. */
export const APPROVAL_SENSITIVE_DEFAULTS: readonly string[] = [
  ".env",
  ".env.*",
  ".ssh/",
  ".gnupg/",
  ".netrc",
  ".npmrc",
  ".pypirc",
  ".git-credentials",
  ".aws/",
  ".kube/",
  ".docker/config.json",
  ".config/gh/",
  "*.pem",
  "*.key",
  "id_rsa*",
  "id_ed25519*",
  "id_ecdsa*",
  "id_dsa*",
];
export const approvalSensitivePathsSchema = z.array(approvalPatternSchema).max(100);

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
  /** Editor: following the skin (default, classic if the skin has no editeur.css) or classic. */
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
  /** Mascot on the welcome screen: absent or false = logo; a skin that brings its own shows it as long as this is not false. */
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
  /** "Create routines": the model's routine_save tool; absent = true. */
  routine_tool_enabled: z.boolean(),
  image_prefs: dictionnaire,
  /** Account default of "Do not wake me" (background tasks): absent = true (wake-up on). */
  jobs_wake: z.boolean(),
  /** "Browser step screenshots": a screenshot after each browser action, shown in the thread; absent = false (none). */
  web_step_screenshots: z.boolean(),
  /** Layout of a turn in the thread: timeline (default), work in a block, terminal log, classic. */
  chat_workflow: z.enum(["classic", "work_block", "timeline", "terminal"]),
  /** Context in the composer row: tokens used / window (default), a block that fills up, percentage, ring. */
  context_display: z.enum(["tokens", "fill", "percent", "ring"]),
  /** Reasoning in the thread: collapsed (default), expanded, hidden. */
  thinking_display: z.enum(["collapsed", "expanded", "hidden"]),
  /** Metrics in the answer footer: full (default), essential, hidden. */
  footer_metrics: z.enum(["full", "essential", "hidden"]),
  /** Thread density: comfortable (default), compact. */
  thread_density: z.enum(["comfortable", "compact"]),
  /** Interface animations: follow the computer (default), full, reduced. */
  ui_motion: z.enum(["system", "full", "reduced"]),
  /** Settings of the Generation panel (sampling, length, reasoning, tool rounds), common to all the account's chats. */
  sampling_override: dictionnaire,
  /** Settings › Approvals: Ask, Allow or Deny, per rule. */
  tool_approvals: approvalRulesSchema,
  /** Approval mode of a chat that has not chosen one; absent = `standard`. */
  approval_mode_default: approvalChatModeSchema,
  /** The account's own rules; absent = none. */
  approval_custom_rules: approvalCustomRulesSchema,
  /** Sensitive files; absent = `APPROVAL_SENSITIVE_DEFAULTS`. */
  approval_sensitive_paths: approvalSensitivePathsSchema,
  /** What opening a sensitive file does; absent = `ask`. */
  approval_sensitive_mode: approvalModeSchema,
  /** Beta features turned on or off by the account. */
  beta_features: betaChoicesSchema,
};

/** Deepest nesting a settings document may have (same bound as a saved chat message): every save rewrites the whole stored text. */
const REGLAGES_MAX_DEPTH = 128;

/** PUT body: the allowlisted keys, all optional (absent: the stored value is kept); other keys are dropped. */
const reglagesFacultatifs = z.object(reglagesEcrivables).partial();
export type UserSettings = z.infer<typeof reglagesFacultatifs>;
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
/** Document as read: stored settings, server defaults (always present) and computed values; unknown keys already stored pass through as they are. */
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
    /** Set by the server (rights of the account, network profile): a PUT carrying them is ignored. */
    enable_model_selector: z.boolean(),
    office_preview: z.boolean(),
    /** Mode of each rule for an account that has not chosen (`tools.confirm`). */
    tool_approvals_defaults: z.record(z.enum(APPROVAL_RULES), approvalModeSchema),
    /** What the cards allowed for every chat; revoked one by one (`DELETE /api/chat/approval-grants`). */
    approval_always: z.array(z.string()).optional(),
    /** Each beta feature: made available by the admin, enabled by the account. */
    beta: z.record(z.enum(BETA_FEATURE_IDS), z.object({ available: z.boolean(), enabled: z.boolean() })),
    sandbox_mode: z.unknown().optional(),
    network_profile_id: z.unknown().optional(),
    image_ready: z.boolean(),
    image_available: z.boolean(),
  })
  .loose();

export const schemaReponseAvatar = z.object({ ok: z.literal(true), avatar: z.string() });
/** `read_only_default` and `read_only_forced`: the administrator's settings for this type (box ticked and greyed out if imposed). */
export const schemaModeleAgent = z.object({
  name: z.string(),
  summary: z.string(),
  prompt: z.string(),
  tool_categories: z.array(z.string()),
  max_iters: entier,
  read_only_default: z.boolean(),
  read_only_forced: z.boolean(),
});
/** `read_only_policy` and `thinking_policy`: the administrator's settings per type, `custom` standing for personal agents; `user_browser_session_allowed`: false, the "web session" box is greyed out (absent: allowed). */
export const schemaReponseModelesAgents = z.object({
  templates: z.array(schemaModeleAgent),
  read_only_policy: schemaLectureSeuleAgents,
  thinking_policy: schemaReflexionAgents,
  user_browser_session_allowed: z.boolean().optional(),
});
/** User guide in Markdown; a missing or unreadable guide answers 503. */
export const schemaReponseAide = z.object({ content: z.string() });
