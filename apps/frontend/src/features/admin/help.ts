// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/help.ts — chapter of the administration guide opened from each console page. */

/** Chapter (key `<!-- help: key -->` of the guide) of each page, or of one of its tabs (`page/tab`). */
export const CONSOLE_CHAPTERS: Readonly<Record<string, string>> = {
  overview: "admin",
  dashboard: "admin-monitoring",
  activity: "admin-monitoring",
  logs: "admin-monitoring",
  "logs/security": "admin-security-log",
  inference: "admin-models",
  compression: "admin-models",
  prompts: "admin-models",
  vision: "admin-tools",
  voice: "admin-media",
  images: "admin-media",
  mcp: "admin-tools",
  secrets: "admin-tools",
  "sandbox-agents": "admin-automation",
  routines: "admin-automation",
  accounts: "admin-accounts",
  groups: "admin-accounts",
  rights: "admin-rights",
  sessions: "admin-sessions",
  oidc: "admin-sso",
  https: "admin-https",
  "sandbox-limits": "admin-sandbox",
  "sandbox-network": "admin-sandbox",
  "sandbox-toolhosts": "admin-sandbox",
  "sandbox-containers": "admin-sandbox",
  instance: "admin-identity",
  appearance: "admin-identity",
  data: "admin-backup",
  "audit-logging": "admin-security-log",
  upkeep: "admin-upkeep",
};

/** Chapter of the page on screen, its tab first. */
export function consoleChapter(page: string, tab: string): string {
  return CONSOLE_CHAPTERS[`${page}/${tab}`] ?? CONSOLE_CHAPTERS[page] ?? "";
}
