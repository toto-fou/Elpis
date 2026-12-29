// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/agent-types.ts — the subagent types of the console with their label and help; also read by admin-fields.mts, which unfolds the rows repeated over them. */
export const AGENT_TYPES = {
  explore: { label: "admin:subagents.types.explore", hint: "admin:subagents.types.explore_help" },
  implement: { label: "admin:subagents.types.implement", hint: "admin:subagents.types.implement_help" },
  verify: { label: "admin:subagents.types.verify", hint: "admin:subagents.types.verify_help" },
  web: { label: "admin:subagents.types.web", hint: "admin:subagents.types.web_help" },
  pr: { label: "admin:subagents.types.pr", hint: "admin:subagents.types.pr_help" },
  custom: { label: "admin:subagents.types.custom", hint: "admin:subagents.types.custom_help" },
} as const;
