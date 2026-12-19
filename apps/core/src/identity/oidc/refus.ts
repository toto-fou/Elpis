// SPDX-License-Identifier: MIT
/** apps/core/src/identity/oidc/refus.ts — refus d'une connexion SSO : un code d'une liste fermée pour le navigateur, la cause réelle pour le journal serveur et l'audit. */
import type { CodeErreurConnexion } from "@elpis/contracts";

/** Sign-in without the second factor it needs: the code for the browser, and its two causes for the journal. */
export const SECOND_FACTOR_MISSING = {
  code: "mfa_required",
  adminUnproven: "admin_without_mfa",
  claimsUnproven: "acr_amr",
} as const;

/** Refus porté d'un bout à l'autre du parcours ; `cause` ne quitte jamais le serveur. */
export class RefusOidc extends Error {
  readonly code: CodeErreurConnexion;
  readonly cause_: string;
  readonly uid: number | null;

  constructor(code: CodeErreurConnexion, cause: string, uid: number | null = null) {
    super(cause);
    this.name = "RefusOidc";
    this.code = code;
    this.cause_ = cause;
    this.uid = uid;
  }
}
