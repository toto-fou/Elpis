// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/settings/index.ts — every setting of the console, page by page: what a page shows, what the search finds and what the save bar names. */
import type { Right } from "@elpis/contracts";

import { t } from "../../../platform/i18n";
import type { BlockId } from "../state";
import { identity, language, loginPage, skins, welcome } from "./appearance";
import { externalAccess, machines, routines, sharedServers, subagents, toolServers } from "./assistant";
import { retention, securityLog } from "./data";
import { beta } from "./beta";
import { compression, engines, images, sharedEngines, video, voice } from "./models";
import { RIGHT_KEYS } from "./rights";
import { containers, jobs, network, resources } from "./sandbox";
import type { Field, Setting } from "./setting";
import { accounts, grantedRights, passwords, rights, sessions } from "./users";

export * from "./rights";
export * from "./setting";

export const SETTINGS: Readonly<Record<string, readonly Setting[]>> = {
  inference: engines,
  compression,
  voice,
  images,
  video,
  mcp: toolServers,
  "sandbox-agents": subagents,
  routines,
  vision: machines,
  "sandbox-limits": resources,
  "sandbox-network": network,
  "sandbox-jobs": jobs,
  "sandbox-containers": containers,
  rights,
  "password-policy": passwords,
  sessions,
  "external-access": externalAccess,
  identity,
  welcome,
  "login-page": loginPage,
  skins,
  language,
  beta,
  retention,
  "audit-logging": securityLog,
};
/** The page of each setting, the first one when several draw it; that of a right is the table of them all. */
export const PAGE_OF = new Map<Setting, string>(rights.map((setting) => [setting, "rights"]));
for (const [page, settings] of Object.entries(SETTINGS))
  for (const setting of settings) if (!PAGE_OF.has(setting)) PAGE_OF.set(setting, page);

/** Where config.json keeps the fields, by their start: the first that fits. The other blocks are kept elsewhere, the log names them the same way. */
const SECTIONS = [
  ["config:", ""],
  ["compression:threshold_", "llm.compaction.threshold_"],
  ["compression:", "llm.compression."],
  ["rights:", "rights."],
  ["accounts:", "accounts."],
  ["exec:", "executors."],
  ["agents:", "agents."],
  ["routines:", "routines."],
  ["audit:", "security.audit."],
  ["engines:", "engines."],
  ["servers:", "mcp_servers."],
  ["prompts:", "prompts."],
] as const;
/** Key of a setting as the log names it. */
export function fileKey(field: Field): string {
  const [start, section] = SECTIONS.find(([prefix]) => field.startsWith(prefix)) ?? ["", ""];
  return section + field.slice(start.length);
}
/** Key of a setting in config.json; empty for what the database holds. */
export function keyInFile(field: Field): string {
  const right = /^rights:everyone\.(\w+)$/u.exec(field)?.[1];
  return right ? (RIGHT_KEYS[right as Right] ?? "") : fileKey(field);
}

const BY_KEY = new Map(
  [...Object.values(SETTINGS), sharedEngines, sharedServers, grantedRights, accounts]
    .flat()
    .flatMap((s) =>
      [s.field, ...Object.keys(s.along ?? {})].map((field) => [fileKey(field as Field), s] as const),
    ),
);

/** The setting of a row; the pages name only those of the table. */
export function settingOf(field: Field): Setting {
  const found = BY_KEY.get(fileKey(field));
  if (!found) throw new Error(`No setting for ${field}`);
  return found;
}

/** The setting a key of config.json belongs to: its own, or the one drawn by a page that holds it, and what is left of the key under it. */
export function settingOfKey(key: string): { readonly setting: Setting; readonly part: string } | undefined {
  const known = key.replace(/^(engines|mcp_servers|accounts|rights)\.(?:(?:group|user):)?\d+/u, "$1.*");
  for (let end = known.length; end > 0; end = known.lastIndexOf(".", end - 1)) {
    const setting = BY_KEY.get(known.slice(0, end));
    if (setting) return { setting, part: known.slice(end + 1) };
  }
  return undefined;
}
/** The setting a changed value belongs to. */
export const settingAt = (store: BlockId, path: string): Setting | undefined =>
  settingOfKey(fileKey(`${store}:${path}`))?.setting;

/** The name of a value: that of its setting, else its key. */
export function settingName(store: BlockId, path: string): string {
  const setting = settingAt(store, path);
  return setting ? t(setting.label) : path;
}
