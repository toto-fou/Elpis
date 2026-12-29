// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/toolhost/bac-fichiers.ts — REST route contracts of the bac-fichiers domain. */
import * as fichiers from "../../bac-fichiers";
import { schemaOk } from "../../commun";
import { contracts } from "../../contrat";

export const routes = contracts("bac-fichiers", {
  "GET /api/sandbox/tree": fichiers.schemaReponseArbreBac,
  "POST /api/sandbox/tree": [fichiers.treeFoldersSchema, fichiers.treeFoldersBodySchema],
  "GET /api/sandbox/quota": fichiers.schemaReponseQuotaFichiers,
  "GET /api/sandbox/search": fichiers.schemaReponseRechercheBac,
  "GET /api/sandbox/read-docx": fichiers.schemaReponseDocx,
  "POST /api/sandbox/check-mtimes": [fichiers.schemaReponseVerifierEtats, fichiers.schemaCorpsVerifierEtats],
  "GET /api/sandbox/history": fichiers.schemaReponseHistoriqueSession,
  "GET /api/sandbox/history/file": fichiers.schemaReponseHistoriqueFichier,
  "POST /api/sandbox/save": [fichiers.schemaReponseEnregistrement, fichiers.schemaCorpsEnregistrement],
  "DELETE /api/sandbox/delete": schemaOk,
  "POST /api/sandbox/clear": fichiers.schemaReponseViderBac,
  "POST /api/sandbox/mkdir": [schemaOk, fichiers.schemaCorpsChemin],
  "POST /api/sandbox/rename": [schemaOk, fichiers.schemaCorpsRenommerFichier],
  "POST /api/sandbox/copy": [fichiers.schemaReponseCopieBac, fichiers.schemaCorpsCopie],
  "POST /api/sandbox/upload": fichiers.schemaReponseEnvoiBac,
  "POST /api/sandbox/upload-chunk": fichiers.schemaReponseMorceauBac,
  "DELETE /api/sandbox/upload-chunk": fichiers.schemaReponseAnnulerMorceauBac,
  "POST /api/sandbox/upload-precheck": [
    fichiers.schemaReponsePreControleEnvoi,
    fichiers.schemaCorpsPreControleEnvoi,
  ],
  "POST /api/sandbox/grep": [fichiers.schemaReponseRechercheContenu, fichiers.schemaCorpsRechercheContenu],
  "POST /api/sandbox/replace": [fichiers.schemaReponseRemplacement, fichiers.schemaCorpsRemplacement],
  "POST /api/sandbox/lint": [fichiers.schemaReponseDiagnostics, fichiers.schemaCorpsDiagnostics],
  "POST /api/sandbox/format": [fichiers.schemaReponseFormatage, fichiers.schemaCorpsDiagnostics],
  "POST /api/sandbox/download/job": [fichiers.downloadJobStartSchema, fichiers.downloadJobBodySchema],
  "POST /api/sandbox/import": fichiers.schemaReponseImportBac,
  "POST /api/sandbox/skills-mirror": fichiers.schemaReponseMiroirSkills,
});
