// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/admin-history.ts — console: the settings changed from it, as the security log keeps them. */
import { z } from "zod";

import { entier } from "./commun";

/** `path`: key in config.json, `engines.<id>.…` for a shared engine, `prompts.<name>` for a prompt, `rights.<holder>.<right>` for a right. A secret is masked, a long value kept as `{ len, sha256 }`, an absent one is `null`. */
export const settingChangeSchema = z.object({ path: z.string(), before: z.unknown(), after: z.unknown() });
export type SettingChange = z.infer<typeof settingChangeSchema>;

/** What was saved at once, the most recent first; `more`: changes the log had no room for. */
export const settingsHistorySchema = z.object({
  saves: z.array(
    z.object({
      at: z.number(),
      by: z.string().nullable(),
      changes: z.array(settingChangeSchema),
      more: entier,
    }),
  ),
  /** Present names of the groups and accounts whose rights changed (`group:3`); one that is gone has none. */
  names: z.record(z.string(), z.string()),
  /** Where to read on, further back; `null` once the whole log is read. */
  cursor: z.string().nullable(),
});
export type SettingsHistory = z.infer<typeof settingsHistorySchema>;
