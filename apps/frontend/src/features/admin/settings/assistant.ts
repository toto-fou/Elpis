// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/settings/assistant.ts — settings of the Assistant pages: MCP servers, subagents, routines, driven machines; and of the access given to other applications. */
import {
  BORNES_BUDGET_REFLEXION_AGENTS,
  BORNES_DELAI_FOND_AGENTS,
  BORNES_JETONS_ENFANTS_AGENTS,
  BORNES_TACHES_PAR_TOUR_AGENTS,
  ROUTINE_SLOTS_BOUNDS,
  ROUTINE_WAIT_MINUTES_BOUNDS,
} from "@elpis/contracts";

import { AT_MOST, AT_ONCE, DAYS, MINUTES, PERCENT, TOKENS } from "./setting";
import type { Setting } from "./setting";
import { rightOfAll } from "./users";

const limits = ([min, max]: readonly [number, number]) => ({ kind: "number", min, max }) as const;

export const toolServers: readonly Setting[] = [
  { field: "config:mcp.servers_off", label: "admin:settings.mcp.off", kind: "own" },
  {
    field: "config:mcp.tools_cache_ttl_sec",
    label: "admin:settings.mcp.refresh",
    hint: "admin:settings.mcp.refresh_help",
    advanced: true,
    kind: "number",
    min: 1,
    max: 86_400,
    unit: MINUTES,
    zero: "admin:settings.mcp.each_call",
  },
];

/** Settings of an MCP server shared with the accounts, `*` standing for its id. */
export const sharedServers: readonly Setting[] = [
  { field: "servers:new", label: "admin:mcp.new", kind: "own" },
  { field: "servers:*.url", label: "admin:settings.address", kind: "own" },
  { field: "servers:*.name", label: "admin:engines.name", kind: "own" },
  {
    field: "servers:*.auth_mode",
    label: "settings:mcp.fields.auth",
    kind: "choice",
    options: [
      { value: "", label: "settings:mcp.auth.none" },
      { value: "bearer", label: "settings:mcp.auth.bearer" },
      { value: "basic", label: "settings:mcp.auth.basic" },
      { value: "header", label: "settings:mcp.auth.api_key" },
      { value: "raw", label: "settings:mcp.auth.raw" },
    ],
  },
  { field: "servers:*.auth_user", label: "admin:mcp.identity", kind: "own" },
  { field: "servers:*.auth_secret", label: "settings:mcp.fields.secret", kind: "own" },
  { field: "servers:*.headers", label: "settings:mcp.fields.headers", kind: "own" },
  { field: "servers:*.type", label: "settings:mcp.fields.connection", kind: "own" },
  { field: "servers:*.enabled", label: "admin:mcp.on", kind: "own" },
];

export const subagents: readonly Setting[] = [
  { field: "agents:read_only", label: "admin:settings.agents.read_only", kind: "own" },
  { field: "agents:thinking.defaults", label: "admin:settings.agents.thinking", kind: "own" },
  {
    field: "agents:background_timeout_s",
    label: "admin:settings.agents.background",
    hint: "admin:settings.agents.background_help",
    advanced: true,
    ...limits(BORNES_DELAI_FOND_AGENTS),
    unit: MINUTES,
  },
  {
    field: "agents:max_tasks_per_turn",
    label: "admin:settings.agents.per_turn",
    hint: "admin:settings.agents.per_turn_help",
    advanced: true,
    ...limits(BORNES_TACHES_PAR_TOUR_AGENTS),
    unit: AT_MOST,
  },
  {
    field: "agents:max_child_tokens_per_turn",
    label: "admin:settings.agents.tokens",
    hint: "admin:settings.zero_unlimited",
    advanced: true,
    ...limits(BORNES_JETONS_ENFANTS_AGENTS),
    step: 1000,
    zero: "admin:settings.unlimited",
  },
  {
    field: "agents:thinking_budget_tokens",
    label: "admin:settings.agents.budget",
    hint: "admin:settings.agents.budget_help",
    advanced: true,
    ...limits(BORNES_BUDGET_REFLEXION_AGENTS),
    step: 512,
    unit: TOKENS,
  },
  {
    field: "agents:user_browser_session_allowed",
    label: "admin:settings.agents.web_session",
    hint: "admin:settings.agents.web_session_help",
    advanced: true,
    kind: "switch",
  },
];

export const routines: readonly Setting[] = [
  {
    field: "routines:slots_per_account",
    label: "admin:settings.per_account",
    ...limits(ROUTINE_SLOTS_BOUNDS),
    unit: AT_ONCE,
  },
  rightOfAll("routines"),
  {
    field: "routines:wait_max_minutes",
    label: "admin:settings.routines.wait",
    hint: "admin:settings.routines.wait_help",
    advanced: true,
    ...limits(ROUTINE_WAIT_MINUTES_BOUNDS),
    unit: { text: "admin:units.minute", seconds: 60 },
  },
  {
    field: "routines:public_webhooks",
    label: "admin:settings.routines.webhooks",
    hint: "admin:settings.routines.webhooks_help",
    advanced: true,
    kind: "switch",
  },
  {
    field: "routines:denied_tool_categories",
    label: "admin:settings.routines.denied",
    hint: "admin:settings.routines.denied_help",
    advanced: true,
    kind: "chips",
    options: (_read, { toolCategories }) => toolCategories.map((c) => ({ value: c.name, name: c.label })),
  },
];

const FROM_CHAT_MODEL = "llm-chat";
export const machines: readonly Setting[] = [
  { field: "config:desktop.targets", label: "admin:settings.machines.list", kind: "own" },
  {
    field: "config:vision.endpoint_url",
    label: "admin:settings.machines.vision",
    hint: "admin:settings.machines.vision_help",
    kind: "text",
    placeholder: "admin:settings.machines.vision_example",
  },
  {
    field: "config:vision.model",
    label: "admin:settings.model",
    advanced: true,
    when: (read) => read("config:vision.format") === FROM_CHAT_MODEL,
    kind: "text",
    placeholder: "admin:settings.model_read",
  },
  {
    field: "config:vision.format",
    label: "admin:settings.machines.format",
    advanced: true,
    kind: "choice",
    options: [
      { value: "omniparser", name: "OmniParser" },
      { value: "florence", name: "Florence-2" },
      { value: "grounding-dino", name: "Grounding DINO" },
      { value: "nvidia-locate-anything", name: "NVIDIA LocateAnything" },
      { value: FROM_CHAT_MODEL, label: "admin:settings.machines.format_chat" },
      { value: "custom", label: "admin:settings.machines.format_custom" },
    ],
  },
  {
    field: "config:vision.prompt",
    label: "admin:settings.machines.hint",
    hint: "admin:settings.machines.hint_help",
    advanced: true,
    kind: "area",
    prose: true,
    placeholder: "admin:settings.machines.hint_default",
  },
  {
    field: "config:vision.passes",
    label: "admin:settings.machines.passes",
    hint: "admin:settings.machines.passes_help",
    advanced: true,
    when: (read) => read("config:vision.format") === FROM_CHAT_MODEL,
    kind: "choice",
    options: [{ value: 1 }, { value: 2 }],
  },
  {
    field: "config:desktop.screenshot_format",
    label: "admin:settings.machines.captures",
    advanced: true,
    kind: "choice",
    options: [
      { value: "png", name: "PNG" },
      { value: "jpeg", name: "JPEG" },
    ],
  },
  {
    field: "config:desktop.screenshot_quality",
    label: "admin:settings.machines.quality",
    advanced: true,
    when: (read) => read("config:desktop.screenshot_format") === "jpeg",
    kind: "number",
    min: 40,
    max: 95,
    unit: PERCENT,
  },
];

export const externalAccess: readonly Setting[] = [
  {
    field: "config:mcp.tokens.tools_enabled",
    label: "admin:nav.pages.external_access.label",
    kind: "switch",
  },
  {
    field: "config:mcp.tokens.tools_families",
    label: "admin:settings.external.families",
    hint: "admin:settings.external.families_help",
    kind: "chips",
    joined: true,
    options: [
      { value: "fs", label: "admin:settings.external.files" },
      { value: "shell", label: "admin:settings.external.commands" },
      { value: "git", name: "Git" },
      { value: "desktop", label: "admin:settings.external.machines" },
      { value: "browser", label: "admin:settings.external.browser" },
      { value: "skill_run", name: "Skills" },
    ],
  },
  {
    field: "config:mcp.tokens.max_days",
    label: "admin:settings.external.token_life",
    hint: "admin:settings.zero_unlimited",
    advanced: true,
    kind: "number",
    min: 1,
    max: 3650,
    unit: DAYS,
    zero: "admin:settings.unlimited",
  },
  {
    field: "config:mcp.tokens.max_per_user",
    label: "admin:settings.external.per_account",
    advanced: true,
    kind: "number",
    min: 1,
    max: 1000,
    unit: AT_MOST,
  },
  {
    field: "config:mcp.oauth.enabled",
    label: "admin:settings.external.oauth",
    hint: "admin:settings.external.oauth_help",
    advanced: true,
    kind: "switch",
  },
  {
    field: "config:mcp.oauth.access_ttl_s",
    label: "admin:settings.external.oauth_access",
    hint: "admin:settings.external.oauth_access_help",
    advanced: true,
    when: (read) => read("config:mcp.oauth.enabled") === true,
    kind: "number",
    min: 300,
    max: 86_400,
    unit: MINUTES,
  },
  {
    field: "config:mcp.oauth.refresh_days",
    label: "admin:settings.external.oauth_grant",
    hint: "admin:settings.external.oauth_grant_help",
    advanced: true,
    when: (read) => read("config:mcp.oauth.enabled") === true,
    kind: "number",
    min: 1,
    max: 3650,
    unit: DAYS,
  },
  {
    field: "config:mcp.oauth.dcr_enabled",
    label: "admin:settings.external.unknown_clients",
    hint: "admin:settings.external.unknown_clients_help",
    advanced: true,
    when: (read) => read("config:mcp.oauth.enabled") === true,
    kind: "switch",
  },
];
