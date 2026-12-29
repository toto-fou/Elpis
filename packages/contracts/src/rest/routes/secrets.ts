// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/secrets.ts — REST route contracts of the secrets domain. */
import * as secrets from "../secrets";
import { schemaOk } from "../commun";
import { contracts } from "../contrat";

export const routes = contracts("secrets", {
  "GET /api/secrets": secrets.schemaReponseSecrets,
  "POST /api/secrets": [secrets.schemaReponseSecret, secrets.schemaCorpsCreationSecret],
  "PUT /api/secrets/:secret_id": [secrets.schemaReponseSecret, secrets.schemaCorpsMajSecret],
  "POST /api/secrets/:secret_id/rotate": [secrets.schemaReponseSecret, secrets.schemaCorpsRotationSecret],
  "POST /api/secrets/:secret_id/verify": secrets.schemaReponseSecret,
  "DELETE /api/secrets/:secret_id": schemaOk,
  "GET /api/chats/:chat_id/secrets": secrets.schemaReponseSecretsChat,
  "PUT /api/chats/:chat_id/secrets": [secrets.schemaReponseSecretsChat, secrets.schemaCorpsSecretsChat],
});
