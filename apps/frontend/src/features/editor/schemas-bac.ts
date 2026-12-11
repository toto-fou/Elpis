// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/schemas-bac.ts — schémas des routes du bac de l'éditeur (`/api/sandbox/*`, connecteurs git) : ceux du registre `@elpis/contracts`, sous les noms de l'éditeur, plus la lecture JSON validée. */
import { journal } from "../../platform/journal";
import {
  schemaEvenementInstantane as schemaEvenementInstantaneContrat,
  schemaRefusEnregistrement as schemaRefusEnregistrementContrat,
  schemaReponseApercuFusionGit,
  schemaReponseArbreBac,
  treeFoldersSchema,
  schemaReponseArbreGit,
  schemaReponseBranchesGit,
  schemaReponseClonerGit,
  schemaReponseDepotsBac,
  schemaReponseDepotsGit,
  schemaReponseDiagnostics,
  schemaReponseDiffCommitGit,
  schemaReponseDiffGit,
  schemaReponseDocx,
  schemaReponseEnregistrement,
  schemaReponseFichierGit,
  schemaReponseFormatage,
  schemaReponseFusionGit,
  schemaReponseHistoriqueFichier,
  schemaReponseHistoriqueSession,
  schemaReponseInitGit,
  schemaReponseInstantanes,
  schemaReponseJournalGit,
  schemaReponseQuotaFichiers,
  schemaReponseRechercheBac,
  schemaReponseRechercheContenu,
  schemaReponseRemplacement,
  schemaReponseResoudreFusionGit,
  schemaReponseStatutGit,
  schemaReponseVerifierEtats,
} from "@elpis/contracts";
import type {
  CommitGitBac,
  EvenementInstantane as EvenementInstantaneContrat,
  FichierGitBac,
  Instantane,
  NoeudArbre as NoeudArbreContrat,
  schemaClicheHistorique,
} from "@elpis/contracts";
import { z } from "zod";

export type NoeudArbre = NoeudArbreContrat;
export const schemaArbre = schemaReponseArbreBac;
export const schemaDossiers = treeFoldersSchema;
export const schemaQuota = schemaReponseQuotaFichiers;
export const schemaGrep = schemaReponseRechercheContenu;
export const schemaRechercheNoms = schemaReponseRechercheBac;
export const schemaRemplacement = schemaReponseRemplacement;
export type InstantaneBac = Instantane;
export const schemaInstantanes = schemaReponseInstantanes;
export const schemaEvenementInstantane = schemaEvenementInstantaneContrat;
export type EvenementInstantane = EvenementInstantaneContrat;

/** Texte déjà lu décodé en JSON validé, ou `null` (illisible ou hors forme) ; pour un succès dont le corps ne doit jamais faire échouer l'action. */
export function decoderJson<S extends z.ZodType>(texte: string, schema: S): z.infer<S> | null {
  let brut: unknown;
  try {
    brut = JSON.parse(texte);
  } catch (err) {
    journal.warnThrottled(
      "editor:response body is not JSON",
      "[editor] response body is not JSON:",
      err instanceof Error ? err.name : "error",
    );
    return null;
  }
  const r = schema.safeParse(brut);
  return r.success ? r.data : null;
}

/** Corps d'une erreur HTTP (déjà décodé par le client) lu selon un schéma, ou `null`. */
export function lireBrut<S extends z.ZodType>(brut: unknown, schema: S): z.infer<S> | null {
  const r = schema.safeParse(brut);
  return r.success ? r.data : null;
}

export const schemaGitDepots = schemaReponseDepotsBac;
type FichierGit = FichierGitBac;
/** État git vu de l'éditeur : hors dépôt (`is_repo` faux), les listes sont vides. */
export interface StatutGit {
  is_repo: boolean;
  repo?: string;
  branch?: string | null;
  ahead: number;
  behind: number;
  remote_url?: string | null;
  staged: FichierGit[];
  modified: FichierGit[];
  untracked: FichierGit[];
  conflicted: FichierGit[];
  truncated?: boolean;
}
export const schemaGitStatut = schemaReponseStatutGit.transform((s): StatutGit =>
  s.is_repo
    ? s
    : { is_repo: false, ahead: 0, behind: 0, staged: [], modified: [], untracked: [], conflicted: [] },
);
export const schemaGitBranches = schemaReponseBranchesGit;
export const schemaGitArbre = schemaReponseArbreGit;
export type CommitGit = CommitGitBac;
export const schemaGitJournal = schemaReponseJournalGit;
export const schemaGitDiffCommit = schemaReponseDiffCommitGit;
export const schemaGitFichier = schemaReponseFichierGit;
export const schemaGitDiff = schemaReponseDiffGit;
/** Création d'un dépôt : initialisé (`init`) ou cloné (`clone`). */
/** Le clone d'abord : la forme de l'init l'accepterait aussi, en lui retirant `credentials_saved`. */
export const schemaGitDepotCree = z.union([schemaReponseClonerGit, schemaReponseInitGit]);
export const schemaGitFusion = schemaReponseFusionGit;
export const schemaGitResolution = schemaReponseResoudreFusionGit;
export const schemaGitApercuFusion = schemaReponseApercuFusionGit;
export const schemaGitDepotsConnecteur = schemaReponseDepotsGit;
/** Réponse brute du serveur de complétion (`/api/llm/infill`) : le texte produit. */
export const schemaCompletion = z.looseObject({ content: z.unknown() });

export const schemaDocx = schemaReponseDocx;
export const schemaEnregistrement = schemaReponseEnregistrement;
export const schemaRefusEnregistrement = schemaRefusEnregistrementContrat;
export const schemaFormatage = schemaReponseFormatage;
export const schemaLint = schemaReponseDiagnostics;

/** Onglet dont l'état disque diffère : un seul des drapeaux `missing`, `not_file`, `unreadable`, ou la nouvelle empreinte. */
export interface Perime {
  path: string;
  new_mtime?: number;
  size?: number;
  sha256?: string | null;
  missing?: boolean;
  not_file?: boolean;
  unreadable?: boolean;
}
export const schemaVerification = schemaReponseVerifierEtats.transform((r) => ({
  stale: r.stale as Perime[],
  truncated: r.truncated,
}));

/** Version d'un fichier de l'historique : cliché, avec l'instant et l'origine pour les versions (l'original n'en a pas). */
export type VersionHistorique = z.infer<typeof schemaClicheHistorique> & { ts?: number; source?: string };
export const schemaSessionHistorique = schemaReponseHistoriqueSession;
export type SessionHistorique = z.infer<typeof schemaSessionHistorique>;
export const schemaEntreeHistorique = schemaReponseHistoriqueFichier;
export type EntreeHistorique = z.infer<typeof schemaEntreeHistorique>;
