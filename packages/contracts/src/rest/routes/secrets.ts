// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/secrets.ts — REST route contracts of the secrets domain. */
import * as secrets from "../secrets";
import { schemaOk } from "../commun";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("secrets", "GET", "/api/secrets", secrets.schemaReponseSecrets),
  c("secrets", "POST", "/api/secrets", secrets.schemaReponseSecret, secrets.schemaCorpsCreationSecret),
  c("secrets", "PUT", "/api/secrets/:secret_id", secrets.schemaReponseSecret, secrets.schemaCorpsMajSecret),
  c(
    "secrets",
    "POST",
    "/api/secrets/:secret_id/rotate",
    secrets.schemaReponseSecret,
    secrets.schemaCorpsRotationSecret,
  ),
  c("secrets", "POST", "/api/secrets/:secret_id/verify", secrets.schemaReponseSecret),
  c("secrets", "DELETE", "/api/secrets/:secret_id", schemaOk),
  c("secrets", "GET", "/api/chats/:chat_id/secrets", secrets.schemaReponseSecretsChat),
  c(
    "secrets",
    "PUT",
    "/api/chats/:chat_id/secrets",
    secrets.schemaReponseSecretsChat,
    secrets.schemaCorpsSecretsChat,
  ),
  c("admin-secrets", "GET", "/api/admin/secrets", secrets.schemaReponseSecrets),
  c(
    "admin-secrets",
    "POST",
    "/api/admin/secrets/:secret_id/rotate",
    secrets.schemaReponseSecret,
    secrets.schemaCorpsRotationSecret,
  ),
  c("admin-secrets", "DELETE", "/api/admin/secrets/:secret_id", schemaOk),
];
