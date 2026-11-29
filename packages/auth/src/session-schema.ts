// SPDX-License-Identifier: MIT
/** packages/auth/src/session-schema.ts — what a session cookie payload holds (written when a session opens, signed by the cookie) and the account floor of a session. */
import { z } from "zod";

/** The account id of a session: a positive integer. */
export const sessionUserIdSchema = z.int().positive();

/** Keys that decide whether an open session still stands; a key that is present with another form refuses the session. */
export const sessionStateSchema = z.object({
  _login_ts: z.number().positive(),
  /** Absent in a session older than the frozen expiry: no constraint. */
  _exp: z.number().optional(),
  _sid: z.string().nullish(),
  _auth: z.string().nullish(),
  _last_activity_ts: z.number().nullish(),
});
export type SessionState = z.infer<typeof sessionStateSchema>;

/** `users.session_min_ts`: sessions opened before it are refused; null is no floor. */
export const sessionFloorSchema = z.number().nullish();
