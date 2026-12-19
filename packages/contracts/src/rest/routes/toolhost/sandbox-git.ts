// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/toolhost/sandbox-git.ts — REST route contracts of the sandbox-git domain. */
import * as git from "../../sandbox-git";
import { schemaOk } from "../../commun";
import { t } from "../../contrat";
import type { ContratToolhost } from "../../contrat";

const G = "/api/sandbox/git";

export const routes: readonly ContratToolhost[] = [
  t("sandbox-git", "GET", `${G}/repos`, git.sandboxReposResponseSchema),
  t("sandbox-git", "GET", `${G}/status`, git.gitStatusResponseSchema),
  t("sandbox-git", "GET", `${G}/branches`, git.gitBranchesResponseSchema),
  t("sandbox-git", "GET", `${G}/log`, git.gitLogResponseSchema),
  t("sandbox-git", "GET", `${G}/diff`, git.gitDiffResponseSchema),
  t("sandbox-git", "GET", `${G}/commit-diff`, git.gitCommitDiffResponseSchema),
  t("sandbox-git", "GET", `${G}/show-file`, git.gitFileResponseSchema),
  t("sandbox-git", "GET", `${G}/tree`, git.gitTreeResponseSchema),
  t("sandbox-git", "GET", `${G}/merge-preview`, git.gitMergePreviewResponseSchema),
  t("sandbox-git", "POST", `${G}/init`, git.gitInitResponseSchema, git.gitInitBodySchema),
  t("sandbox-git", "POST", `${G}/clone`, git.gitCloneResponseSchema, git.gitCloneBodySchema),
  t("sandbox-git", "POST", `${G}/stage`, schemaOk, git.gitPathsBodySchema),
  t("sandbox-git", "POST", `${G}/unstage`, schemaOk, git.gitPathsBodySchema),
  t("sandbox-git", "POST", `${G}/discard`, schemaOk, git.gitPathsBodySchema),
  t("sandbox-git", "POST", `${G}/commit`, git.gitMessageResponseSchema, git.gitCommitBodySchema),
  t("sandbox-git", "POST", `${G}/checkout`, git.gitMessageResponseSchema, git.gitCheckoutBodySchema),
  t("sandbox-git", "POST", `${G}/fetch`, git.gitFetchResponseSchema, git.gitFetchBodySchema),
  t("sandbox-git", "POST", `${G}/pull`, git.gitReplayResponseSchema, git.gitPullBodySchema),
  t("sandbox-git", "POST", `${G}/push`, git.gitMessageResponseSchema, git.gitPushBodySchema),
  t("sandbox-git", "POST", `${G}/merge`, git.gitMergeResponseSchema, git.gitMergeBodySchema),
  t("sandbox-git", "POST", `${G}/abort`, schemaOk, git.gitRepoBodySchema),
  t("sandbox-git", "POST", `${G}/continue`, git.gitContinueResponseSchema, git.gitRepoBodySchema),
  t("sandbox-git", "POST", `${G}/merge-resolve`, git.gitResolveResponseSchema, git.gitResolveBodySchema),
  t("sandbox-git", "POST", `${G}/rebase`, git.gitReplayResponseSchema, git.gitRebaseBodySchema),
  t("sandbox-git", "POST", `${G}/stash`, git.gitStashResponseSchema, git.gitStashBodySchema),
  t("sandbox-git", "POST", `${G}/remote`, schemaOk, git.gitRemoteBodySchema),
  t("sandbox-git", "POST", `${G}/config`, schemaOk, git.gitConfigBodySchema),
  t("sandbox-git", "POST", `${G}/revert-last`, git.gitMessageResponseSchema, git.gitRepoBodySchema),
  t(
    "sandbox-git",
    "POST",
    `${G}/restore-commit`,
    git.gitRestoreCommitResponseSchema,
    git.gitRestoreCommitBodySchema,
  ),
];
