// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/admin-securite.ts — console: sessions (revocations), HTTPS and listen mode. */
import { z } from "zod";

import { entier, horodatage } from "./commun";

export const schemaConsoleSessionsResponse = z.object({
  session_cfg: z.object({
    max_age_sec: entier,
    idle_timeout_sec: entier,
    cookie_name: z.string(),
    same_site: z.string(),
    https_only: z.boolean(),
    global_min_ts: horodatage,
  }),
  revoked_users: z.array(z.object({ user_id: entier, username: z.string(), session_min_ts: horodatage })),
});
export const schemaGlobalRevocationResponse = z.object({ ok: z.literal(true), global_min_ts: horodatage });
export const schemaAccountRevocationResponse = z.object({
  ok: z.literal(true),
  user_id: entier,
  session_min_ts: horodatage,
  username: z.string(),
});

const schemaHttpsPorts = z.record(z.string(), z.unknown());
/** Service accounts under the systemd units: separate, chosen single account, fallback single account (root not reachable); absent: no units. */
export const SERVICE_ACCOUNT_MODES = ["separes", "unique", "repli"] as const;
export const schemaHttpsStatusResponse = z.object({
  enabled: z.boolean(),
  ports: schemaHttpsPorts,
  caddy: z.object({ main: z.boolean(), admin: z.boolean() }),
  current_scheme: z.enum(["http", "https"]),
  urls: z.record(z.string(), z.unknown()),
  listen: z.string(),
  client_local: z.boolean(),
  service_accounts: z.enum(SERVICE_ACCOUNT_MODES).optional(),
  /** The one the installed front end shows; absent when it cannot be read. */
  certificate: z.object({ issuer: z.string(), valid_to: z.number() }).optional(),
});
export type HttpsStatusResponse = z.infer<typeof schemaHttpsStatusResponse>;
export const schemaHttpsBody = z.object({ enabled: z.boolean() });
/** `main_restarted` false: the restart could not be started from this process. */
export const schemaHttpsToggleResponse = z.object({
  ok: z.boolean(),
  enabled: z.boolean(),
  urls: z.record(z.string(), z.unknown()),
  main_restarted: z.boolean(),
});
export const schemaListenBody = z.object({ listen: z.enum(["local", "lan"]) });
export const schemaListenResponse = z.object({
  ok: z.boolean(),
  listen: z.enum(["local", "lan"]),
  main_restarted: z.boolean(),
});
