// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/sandbox-git.ts — Git of the sandbox served by the tool host (`/api/sandbox/git/*`): repositories, status, branches, log, diffs, writes, merge, stash. */
import { z } from "zod";

import { schemaNoeudArbre } from "./bac-fichiers";
import { entier, schemaOk } from "./commun";

export const sandboxReposResponseSchema = z.object({
  repos: z.array(z.object({ path: z.string(), name: z.string(), branch: z.string() })),
});

const gitFileEntrySchema = z.object({
  path: z.string(),
  status: z.string().optional(),
  add: entier.optional(),
  del: entier.optional(),
});
export type SandboxGitFile = z.infer<typeof gitFileEntrySchema>;
/** Operation a repository is stopped in, until it is continued or aborted. */
const gitOperationSchema = z.enum(["merge", "rebase", "cherry-pick", "revert", "stash"]);
export type GitOperation = z.infer<typeof gitOperationSchema>;
/** Outside a repository: `{is_repo: false}` alone. */
export const gitStatusResponseSchema = z.union([
  z.object({ is_repo: z.literal(false) }),
  z.object({
    is_repo: z.literal(true),
    repo: z.string(),
    branch: z.string(),
    ahead: entier,
    behind: entier,
    remote_url: z.string(),
    staged: z.array(gitFileEntrySchema),
    modified: z.array(gitFileEntrySchema),
    untracked: z.array(gitFileEntrySchema),
    conflicted: z.array(gitFileEntrySchema),
    operation: gitOperationSchema.nullable(),
    truncated: z.boolean(),
  }),
]);
export const gitBranchesResponseSchema = z.object({
  current: z.string(),
  local: z.array(z.string()),
  remote: z.array(z.string()),
});
export const gitCommitSchema = z.object({
  hash: z.string(),
  short: z.string(),
  author: z.string(),
  email: z.string(),
  timestamp: entier,
  message: z.string(),
});
export type SandboxGitCommit = z.infer<typeof gitCommitSchema>;
export const gitLogResponseSchema = z.object({ commits: z.array(gitCommitSchema) });
export const gitDiffResponseSchema = z.object({ diff: z.string(), truncated: z.boolean() });
export const gitCommitDiffResponseSchema = z.object({
  files: z.array(z.object({ status: z.string(), path: z.string() })),
  diff: z.string(),
  message: z.string(),
  author: z.string(),
  timestamp: entier,
  truncated: z.boolean(),
});
export const gitFileResponseSchema = z.object({ content: z.string() });
export const gitTreeResponseSchema = z.object({ items: z.array(schemaNoeudArbre), truncated: z.boolean() });
export const gitMergePreviewResponseSchema = z.object({
  branch: z.string(),
  commits: z.array(z.object({ short: z.string(), message: z.string(), author: z.string() })),
  files: z.array(z.object({ path: z.string(), add: entier, del: entier })),
  total_add: entier,
  total_del: entier,
});

/** Common fields: `repo` (folder of the repository, absent = the sandbox root). */
const repoField = { repo: z.string().optional() };
export const gitInitBodySchema = z.object({
  dir: z.string().optional(),
  user_name: z.string().optional(),
  user_email: z.string().optional(),
});
export const gitCloneBodySchema = z.object({
  url: z.string(),
  dir: z.string().optional(),
  cred_user: z.string().optional(),
  cred_token: z.string().optional(),
  cred_scope: z.string().optional(),
  provider_type: z.string().optional(),
});
export const gitPathsBodySchema = z.object({ ...repoField, paths: z.array(z.string()).optional() });
export const gitCommitBodySchema = z.object({ ...repoField, message: z.string() });
export const gitCheckoutBodySchema = z.object({
  ...repoField,
  branch: z.string(),
  create: z.boolean().optional(),
  /** `branch` is a remote one (`origin/x`): the local branch of the same name is used, created to follow it. */
  track: z.boolean().optional(),
});
export const gitRepoBodySchema = z.object({ ...repoField });
export const gitPushBodySchema = z.object({
  ...repoField,
  remote: z.string().optional(),
  branch: z.string().optional(),
  force: z.boolean().optional(),
  cred_user: z.string().optional(),
  cred_token: z.string().optional(),
});
export const gitPullBodySchema = z.object({
  ...repoField,
  rebase: z.boolean().optional(),
  cred_user: z.string().optional(),
  cred_token: z.string().optional(),
});
export const gitFetchBodySchema = z.object({
  ...repoField,
  cred_user: z.string().optional(),
  cred_token: z.string().optional(),
});
export const gitMergeBodySchema = z.object({
  ...repoField,
  branch: z.string(),
  strategy: z.enum(["", "ours", "theirs"]).optional(),
});
export const gitResolveBodySchema = z.object({
  ...repoField,
  strategy: z.enum(["current", "incoming"]),
  files: z.array(z.string()).optional(),
});
export const gitRebaseBodySchema = z.object({
  ...repoField,
  branch: z.string(),
});
export const gitStashBodySchema = z.object({
  ...repoField,
  action: z.enum(["push", "pop", "list", "drop"]).optional(),
  message: z.string().optional(),
});
export const gitRemoteBodySchema = z.object({
  ...repoField,
  url: z.string(),
  name: z.string().optional(),
});
export const gitConfigBodySchema = z.object({
  ...repoField,
  "user.name": z.string().optional(),
  "user.email": z.string().optional(),
});
export const gitRestoreCommitBodySchema = z.object({
  ...repoField,
  hash: z.string(),
  force: z.boolean().optional(),
});

export const gitInitResponseSchema = z.object({ ok: z.literal(true), repo: z.string(), message: z.string() });
export const gitCloneResponseSchema = z.object({
  ok: z.literal(true),
  repo: z.string(),
  message: z.string(),
  credentials_saved: z.boolean(),
});
export const gitMessageResponseSchema = z.object({ ok: z.literal(true), message: z.string() });
export const gitFetchResponseSchema = z.object({
  ok: z.literal(true),
  /** Remotes left aside: `scheme` (not http(s)), `urls` (no address, or several), else the text of their failure. */
  skipped: z.array(z.object({ remote: z.string(), reason: z.string() })),
});
/** An action stopped on conflicts, with the files to resolve. */
export const gitConflictsResponseSchema = z.object({
  ok: z.literal(false),
  conflicts: z.literal(true),
  conflicted_files: z.array(z.string()),
  message: z.string(),
});
/** Merge done, or stopped on conflicts. */
export const gitMergeResponseSchema = z.union([
  z.object({ ok: z.literal(true), conflicts: z.literal(false), message: z.string() }),
  gitConflictsResponseSchema,
]);
/** Pull or rebase: git's message, or the conflicts it stopped on. */
export const gitReplayResponseSchema = z.union([gitMessageResponseSchema, gitConflictsResponseSchema]);
export const gitContinueResponseSchema = z.union([schemaOk, gitConflictsResponseSchema]);
export const gitResolveResponseSchema = z.object({
  ok: z.literal(true),
  resolved: entier,
  all_resolved: z.boolean(),
  /** Files still in conflict, those of the next commit of a rebase included. */
  conflicted_files: z.array(z.string()),
});
/** Stash: list of the stashes (`action: "list"`) or git's message. */
export const gitStashResponseSchema = z.union([
  z.object({ ok: z.literal(true), stashes: z.array(z.string()) }),
  gitMessageResponseSchema,
  gitConflictsResponseSchema,
]);
export const gitRestoreCommitResponseSchema = z.object({
  ok: z.literal(true),
  message: z.string(),
  previous_head: z.string(),
  backup_ref: z.string(),
});
