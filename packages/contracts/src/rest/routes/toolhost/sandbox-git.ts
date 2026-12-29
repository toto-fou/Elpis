// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/toolhost/sandbox-git.ts — REST route contracts of the sandbox-git domain. */
import * as git from "../../sandbox-git";
import { schemaOk } from "../../commun";
import { contracts } from "../../contrat";

export const routes = contracts("sandbox-git", {
  "GET /api/sandbox/git/repos": git.sandboxReposResponseSchema,
  "GET /api/sandbox/git/status": git.gitStatusResponseSchema,
  "GET /api/sandbox/git/branches": git.gitBranchesResponseSchema,
  "GET /api/sandbox/git/log": git.gitLogResponseSchema,
  "GET /api/sandbox/git/diff": git.gitDiffResponseSchema,
  "GET /api/sandbox/git/commit-diff": git.gitCommitDiffResponseSchema,
  "GET /api/sandbox/git/show-file": git.gitFileResponseSchema,
  "GET /api/sandbox/git/tree": git.gitTreeResponseSchema,
  "GET /api/sandbox/git/merge-preview": git.gitMergePreviewResponseSchema,
  "POST /api/sandbox/git/init": [git.gitInitResponseSchema, git.gitInitBodySchema],
  "POST /api/sandbox/git/clone": [git.gitCloneResponseSchema, git.gitCloneBodySchema],
  "POST /api/sandbox/git/stage": [schemaOk, git.gitPathsBodySchema],
  "POST /api/sandbox/git/unstage": [schemaOk, git.gitPathsBodySchema],
  "POST /api/sandbox/git/discard": [schemaOk, git.gitPathsBodySchema],
  "POST /api/sandbox/git/commit": [git.gitMessageResponseSchema, git.gitCommitBodySchema],
  "POST /api/sandbox/git/checkout": [git.gitMessageResponseSchema, git.gitCheckoutBodySchema],
  "POST /api/sandbox/git/fetch": [git.gitFetchResponseSchema, git.gitFetchBodySchema],
  "POST /api/sandbox/git/pull": [git.gitReplayResponseSchema, git.gitPullBodySchema],
  "POST /api/sandbox/git/push": [git.gitMessageResponseSchema, git.gitPushBodySchema],
  "POST /api/sandbox/git/merge": [git.gitMergeResponseSchema, git.gitMergeBodySchema],
  "POST /api/sandbox/git/abort": [schemaOk, git.gitRepoBodySchema],
  "POST /api/sandbox/git/continue": [git.gitContinueResponseSchema, git.gitRepoBodySchema],
  "POST /api/sandbox/git/merge-resolve": [git.gitResolveResponseSchema, git.gitResolveBodySchema],
  "POST /api/sandbox/git/rebase": [git.gitReplayResponseSchema, git.gitRebaseBodySchema],
  "POST /api/sandbox/git/stash": [git.gitReplayResponseSchema, git.gitStashBodySchema],
  "POST /api/sandbox/git/remote": [schemaOk, git.gitRemoteBodySchema],
  "POST /api/sandbox/git/revert-last": [git.gitMessageResponseSchema, git.gitRepoBodySchema],
  "POST /api/sandbox/git/restore-commit": [
    git.gitRestoreCommitResponseSchema,
    git.gitRestoreCommitBodySchema,
  ],
});
