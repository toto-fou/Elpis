// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/session.ts — REST route contracts of the session domain. */
import * as identite from "../identite";
import * as session from "../session";
import { schemaOk } from "../commun";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("session", "GET", "/api/health", session.schemaReponseSante),
  c("session", "GET", "/api/me-lite", session.schemaReponseMoi),
  c("session", "GET", "/api/auth/check", null),
  c("session", "POST", "/api/login-lite", session.schemaReponseConnexion, session.schemaCorpsConnexion),
  c("session", "POST", "/api/logout-lite", identite.schemaReponseDeconnexion),
  c(
    "session",
    "POST",
    "/api/auth/oidc/:id/start",
    identite.schemaReponseDepartOidc,
    identite.schemaCorpsDepartOidc,
  ),
  c("session", "GET", "/api/auth/oidc/link-proof", identite.schemaReponsePreuveLien),
  c(
    "session",
    "POST",
    "/api/auth/oidc/link-proof",
    identite.schemaReponsePreuveLienReussie,
    identite.schemaCorpsPreuveLien,
  ),
  c("session", "POST", "/api/users/change-password", schemaOk, session.schemaCorpsChangementMotDePasse),
  c("session", "GET", "/api/users/lite", session.schemaReponseComptesLite),
];
