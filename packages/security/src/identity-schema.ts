// SPDX-License-Identifier: MIT
/** packages/security/src/identity-schema.ts — the payload of a signed identity envelope and the `_meta` of a tool call, the two messages our services build to carry an identity. */
import { z } from "zod";

import { lireSousAgent } from "./sous-agent";

const username = z
  .string()
  .transform((s) => s.trim())
  .pipe(z.string().min(1));
const textOrEmpty = z
  .string()
  .nullish()
  .transform((v) => v ?? "");
/** Closed reader: a sub-agent block that does not read lowers the privilege (type `custom`, isolated browser session) and never refuses the message. */
const subagent = z
  .unknown()
  .optional()
  .transform((v) => lireSousAgent(v));

/** Body of an `x-elpis-identity` envelope, as `identityToDict` writes it; the signer always writes the six base fields, the forced profile and the sub-agent block only when set. */
export const identityPayloadSchema = z.object({
  user_id: z.int().positive(),
  username,
  roles: z
    .array(z.string())
    .nullish()
    .transform((v) => v ?? []),
  network_profile_id: textOrEmpty,
  chat_id: textOrEmpty,
  is_admin: z
    .boolean()
    .nullish()
    .transform((v) => v ?? false),
  forced_network_profile_id: z
    .string()
    .nullish()
    .transform((v) => v ?? null),
  subagent,
});

const callUserIdForms = z.union([
  z.int(),
  z
    .string()
    .regex(/^(?:0|-?[1-9]\d*)$/u)
    .transform(Number)
    .pipe(z.int()),
]);
/** The core sends integer text, in-process callers a JSON integer; absent or unreadable reads 0, and the tool host then asks the core for the id by the account name. */
const callUserId = z
  .unknown()
  .optional()
  .transform((v) => {
    const r = callUserIdForms.safeParse(v);
    return r.success ? r.data : 0;
  });

/** `_meta` of a tool call: only the account, the conversation, the network profile and the sub-agent are read; roles, administrator flag and forced profile never come from it. */
export const callMetaSchema = z.object({
  username,
  user_id: callUserId,
  network_profile_id: textOrEmpty,
  chat_id: textOrEmpty,
  subagent,
});
