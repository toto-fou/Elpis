// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/voix.ts — REST route contracts of the voix domain. */
import * as voix from "../voix";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("voix", "GET", "/api/voice/status", voix.schemaReponseEtatVoix),
  c("voix", "POST", "/api/voice/transcribe", voix.schemaReponseTranscription),
];
