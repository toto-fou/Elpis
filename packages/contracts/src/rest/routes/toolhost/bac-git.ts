// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/toolhost/bac-git.ts — REST route contracts of the bac-git domain. */
import * as git from "../../bac-git";
import { schemaOk } from "../../commun";
import { t } from "../../contrat";
import type { ContratToolhost } from "../../contrat";

const G = "/api/sandbox/git";

export const routes: readonly ContratToolhost[] = [
  t("bac-git", "GET", `${G}/repos`, git.schemaReponseDepotsBac),
  t("bac-git", "GET", `${G}/status`, git.schemaReponseStatutGit),
  t("bac-git", "GET", `${G}/branches`, git.schemaReponseBranchesGit),
  t("bac-git", "GET", `${G}/log`, git.schemaReponseJournalGit),
  t("bac-git", "GET", `${G}/diff`, git.schemaReponseDiffGit),
  t("bac-git", "GET", `${G}/commit-diff`, git.schemaReponseDiffCommitGit),
  t("bac-git", "GET", `${G}/show-file`, git.schemaReponseFichierGit),
  t("bac-git", "GET", `${G}/tree`, git.schemaReponseArbreGit),
  t("bac-git", "GET", `${G}/merge-preview`, git.schemaReponseApercuFusionGit),
  t("bac-git", "POST", `${G}/init`, git.schemaReponseInitGit, git.schemaCorpsInitGit),
  t("bac-git", "POST", `${G}/clone`, git.schemaReponseClonerGit, git.schemaCorpsClonerGit),
  t("bac-git", "POST", `${G}/stage`, schemaOk, git.schemaCorpsCheminsGit),
  t("bac-git", "POST", `${G}/unstage`, schemaOk, git.schemaCorpsCheminsGit),
  t("bac-git", "POST", `${G}/discard`, schemaOk, git.schemaCorpsCheminsGit),
  t("bac-git", "POST", `${G}/commit`, git.schemaReponseMessageGit, git.schemaCorpsCommitGit),
  t("bac-git", "POST", `${G}/checkout`, git.schemaReponseMessageGit, git.schemaCorpsBrancheGit),
  t("bac-git", "POST", `${G}/fetch`, git.schemaReponseRecupererGit, git.schemaCorpsDepotGit),
  t("bac-git", "POST", `${G}/pull`, git.schemaReponseMessageGit, git.schemaCorpsTirerGit),
  t("bac-git", "POST", `${G}/push`, git.schemaReponseMessageGit, git.schemaCorpsPousserGit),
  t("bac-git", "POST", `${G}/merge`, git.schemaReponseFusionGit, git.schemaCorpsFusionGit),
  t("bac-git", "POST", `${G}/merge-abort`, schemaOk, git.schemaCorpsDepotGit),
  t(
    "bac-git",
    "POST",
    `${G}/merge-resolve`,
    git.schemaReponseResoudreFusionGit,
    git.schemaCorpsResoudreFusionGit,
  ),
  t("bac-git", "POST", `${G}/rebase`, git.schemaReponseMessageGit, git.schemaCorpsRebaseGit),
  t("bac-git", "POST", `${G}/stash`, git.schemaReponseRemisageGit, git.schemaCorpsRemisageGit),
  t("bac-git", "POST", `${G}/remote`, schemaOk, git.schemaCorpsRemoteGit),
  t("bac-git", "POST", `${G}/config`, schemaOk, git.schemaCorpsConfigGit),
  t("bac-git", "POST", `${G}/revert-last`, git.schemaReponseMessageGit, git.schemaCorpsDepotGit),
  t(
    "bac-git",
    "POST",
    `${G}/restore-commit`,
    git.schemaReponseRestaurerCommitGit,
    git.schemaCorpsRestaurerCommitGit,
  ),
];
