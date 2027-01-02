// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/admin-folders.ts — console: where the application keeps what it holds, and the space each takes on the disk. */
import { z } from "zod";

import { entier } from "./commun";

const folderId = z.enum([
  "database",
  "sandboxes",
  "memory",
  "skills",
  "user_skills",
  "history",
  "skins",
  "prompts",
  "backups",
  "config",
  "mcp",
  "env",
  "vault_key",
  "logs",
  "audit",
  "program",
]);
export type FolderId = z.infer<typeof folderId>;

/** `bytes` is `null` until it is measured; `partial`: the console cannot read everything in the folder. */
export const foldersSchema = z.object({
  folders: z.array(z.object({ id: folderId, bytes: entier.nullable(), partial: z.boolean() })),
});
export type FolderSize = z.infer<typeof foldersSchema>["folders"][number];

/** What has no file on this server is left out; `variable`: name in `.env` that moves it. */
export const placesSchema = z.object({
  server: z.string(),
  /** Free space of the disk that holds the data. */
  free_bytes: entier,
  places: z.array(z.object({ id: folderId, path: z.string(), variable: z.string().optional() })),
});
export type Places = z.infer<typeof placesSchema>;
