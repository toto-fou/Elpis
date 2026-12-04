// SPDX-License-Identifier: MIT
/** apps/core/src/accounts/access-revocation.ts — account access revocation for the routes: its outcome, and the report of one that did not complete (journal line with the cause, audit row). */
import { AccessRevocationError, revoquerTousAcces } from "@elpis/auth";
import type { DependancesJetons } from "@elpis/auth";
import type { FastifyRequest } from "fastify";

import { auditerRequete } from "../audit-log/auditer";
import type { Journal } from "../journal";

/** Action whose access revocation did not complete, as written in the audit row. */
export type RevocationTrigger =
  "password_change" | "password_reset" | "suspend" | "access_revoke" | "session_revoke" | "identity_unlink";

/** Account whose access is not fully revoked: tool tokens revoked (`null` when unknown) and the cause. */
export interface RevocationFailure {
  readonly userId: number;
  readonly tokens: number | null;
  readonly cause?: unknown;
}

export type AccessCut =
  | { readonly revoked: true; readonly tokens: number; readonly oauth: number }
  | { readonly revoked: false; readonly failure: RevocationFailure };

/** Tool tokens then OAuth grants of the account revoked; a failed OAuth step is returned, any other error propagates. */
export async function revokeAccountAccess(dep: DependancesJetons, uid: number): Promise<AccessCut> {
  try {
    return { revoked: true, ...(await revoquerTousAcces(dep, uid)) };
  } catch (e) {
    if (e instanceof AccessRevocationError) return { revoked: false, failure: e };
    throw e;
  }
}

/** Journal error with the cause, then the `auth.access.revoke.failed` audit row; the reply is the caller's. */
export function reportRevocationFailure(
  req: FastifyRequest,
  journal: Journal,
  trigger: RevocationTrigger,
  f: RevocationFailure,
): void {
  journal.error(
    { err: f.cause },
    `${trigger}: access of account ${f.userId} not fully revoked (tool tokens revoked: ${f.tokens ?? "unknown"})`,
  );
  auditerRequete(req, "auth.access.revoke.failed", {
    target_user_id: f.userId,
    trigger,
    tokens_revoked: f.tokens,
  });
}
