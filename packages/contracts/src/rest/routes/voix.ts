// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/voix.ts — REST route contracts of the voix domain. */
import * as voix from "../voix";
import { contracts } from "../contrat";

export const routes = contracts("voix", {
  "GET /api/voice/status": voix.schemaReponseEtatVoix,
  "POST /api/voice/transcribe": voix.schemaReponseTranscription,
});
