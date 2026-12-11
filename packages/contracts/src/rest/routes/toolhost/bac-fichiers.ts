// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/toolhost/bac-fichiers.ts — REST route contracts of the bac-fichiers domain. */
import * as fichiers from "../../bac-fichiers";
import { schemaOk } from "../../commun";
import { t } from "../../contrat";
import type { ContratToolhost } from "../../contrat";

export const routes: readonly ContratToolhost[] = [
  t("bac-fichiers", "GET", "/api/sandbox/tree", fichiers.schemaReponseArbreBac),
  t("bac-fichiers", "POST", "/api/sandbox/tree", fichiers.treeFoldersSchema, fichiers.treeFoldersBodySchema),
  t("bac-fichiers", "GET", "/api/sandbox/quota", fichiers.schemaReponseQuotaFichiers),
  t("bac-fichiers", "GET", "/api/sandbox/search", fichiers.schemaReponseRechercheBac),
  t("bac-fichiers", "GET", "/api/sandbox/read-docx", fichiers.schemaReponseDocx),
  t(
    "bac-fichiers",
    "POST",
    "/api/sandbox/check-mtimes",
    fichiers.schemaReponseVerifierEtats,
    fichiers.schemaCorpsVerifierEtats,
  ),
  t("bac-fichiers", "GET", "/api/sandbox/history", fichiers.schemaReponseHistoriqueSession),
  t("bac-fichiers", "GET", "/api/sandbox/history/file", fichiers.schemaReponseHistoriqueFichier),
  t(
    "bac-fichiers",
    "POST",
    "/api/sandbox/save",
    fichiers.schemaReponseEnregistrement,
    fichiers.schemaCorpsEnregistrement,
  ),
  t("bac-fichiers", "DELETE", "/api/sandbox/delete", schemaOk),
  t("bac-fichiers", "POST", "/api/sandbox/clear", fichiers.schemaReponseViderBac),
  t("bac-fichiers", "POST", "/api/sandbox/mkdir", schemaOk, fichiers.schemaCorpsChemin),
  t("bac-fichiers", "POST", "/api/sandbox/rename", schemaOk, fichiers.schemaCorpsRenommerFichier),
  t("bac-fichiers", "POST", "/api/sandbox/copy", fichiers.schemaReponseCopieBac, fichiers.schemaCorpsCopie),
  t("bac-fichiers", "POST", "/api/sandbox/upload", fichiers.schemaReponseEnvoiBac),
  t("bac-fichiers", "POST", "/api/sandbox/upload-chunk", fichiers.schemaReponseMorceauBac),
  t("bac-fichiers", "DELETE", "/api/sandbox/upload-chunk", fichiers.schemaReponseAnnulerMorceauBac),
  t(
    "bac-fichiers",
    "POST",
    "/api/sandbox/upload-precheck",
    fichiers.schemaReponsePreControleEnvoi,
    fichiers.schemaCorpsPreControleEnvoi,
  ),
  t(
    "bac-fichiers",
    "POST",
    "/api/sandbox/grep",
    fichiers.schemaReponseRechercheContenu,
    fichiers.schemaCorpsRechercheContenu,
  ),
  t(
    "bac-fichiers",
    "POST",
    "/api/sandbox/replace",
    fichiers.schemaReponseRemplacement,
    fichiers.schemaCorpsRemplacement,
  ),
  t(
    "bac-fichiers",
    "POST",
    "/api/sandbox/lint",
    fichiers.schemaReponseDiagnostics,
    fichiers.schemaCorpsDiagnostics,
  ),
  t(
    "bac-fichiers",
    "POST",
    "/api/sandbox/format",
    fichiers.schemaReponseFormatage,
    fichiers.schemaCorpsDiagnostics,
  ),
  t(
    "bac-fichiers",
    "POST",
    "/api/sandbox/download/job",
    fichiers.downloadJobStartSchema,
    fichiers.downloadJobBodySchema,
  ),
  t("bac-fichiers", "POST", "/api/sandbox/import", fichiers.schemaReponseImportBac),
  t("bac-fichiers", "POST", "/api/sandbox/skills-mirror", fichiers.schemaReponseMiroirSkills),
];
