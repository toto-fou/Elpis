// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/session.ts — REST route contracts of the session domain. */
import * as identite from "../identite";
import * as session from "../session";
import { schemaOk } from "../commun";
import { contracts } from "../contrat";

export const routes = contracts("session", {
  "GET /api/health": session.schemaReponseSante,
  "GET /api/me-lite": session.schemaReponseMoi,
  "GET /api/auth/check": null,
  "POST /api/login-lite": [session.schemaReponseConnexion, session.schemaCorpsConnexion],
  "POST /api/logout-lite": identite.schemaReponseDeconnexion,
  "POST /api/auth/oidc/:id/start": [identite.schemaReponseDepartOidc, identite.schemaCorpsDepartOidc],
  "GET /api/auth/oidc/link-proof": identite.schemaReponsePreuveLien,
  "POST /api/auth/oidc/link-proof": [identite.schemaReponsePreuveLienReussie, identite.schemaCorpsPreuveLien],
  "POST /api/users/change-password": [schemaOk, session.schemaCorpsChangementMotDePasse],
  "GET /api/users/lite": session.schemaReponseComptesLite,
});
