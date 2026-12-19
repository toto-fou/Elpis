// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/sandbox-schemas.ts — schemas of the editor sandbox routes (`/api/sandbox/*`, git connectors): the `@elpis/contracts` registry ones, under the editor names, and validated JSON reading. */
import { log } from "../../platform/log";
import {
  schemaEvenementInstantane as snapshotEventContractSchema,
  schemaRefusEnregistrement as saveRefusalContractSchema,
  gitMergePreviewResponseSchema,
  treeFoldersSchema,
  gitTreeResponseSchema,
  gitBranchesResponseSchema,
  gitCloneResponseSchema,
  sandboxReposResponseSchema,
  schemaReponseDepotsGit,
  schemaReponseDiagnostics,
  gitCommitDiffResponseSchema,
  gitDiffResponseSchema,
  gitFetchResponseSchema,
  schemaReponseDocx,
  schemaReponseEnregistrement,
  gitFileResponseSchema,
  schemaReponseFormatage,
  gitMergeResponseSchema,
  gitConflictsResponseSchema,
  gitRestoreCommitResponseSchema,
  schemaReponseHistoriqueFichier,
  schemaReponseHistoriqueSession,
  gitInitResponseSchema,
  schemaReponseInstantanes,
  gitLogResponseSchema,
  schemaReponseQuotaFichiers,
  schemaReponseRechercheBac,
  schemaReponseRechercheContenu,
  schemaReponseRemplacement,
  gitResolveResponseSchema,
  gitStatusResponseSchema,
  schemaReponseVerifierEtats,
} from "@elpis/contracts";
import type {
  GitOperation,
  SandboxGitCommit,
  EvenementInstantane as SnapshotEventContract,
  SandboxGitFile,
  Instantane,
  NoeudArbre as TreeNodeContract,
  schemaClicheHistorique,
} from "@elpis/contracts";
import { z } from "zod";

export type TreeNode = TreeNodeContract;
export const foldersSchema = treeFoldersSchema;
export const quotaSchema = schemaReponseQuotaFichiers;
export const grepSchema = schemaReponseRechercheContenu;
export const nameSearchSchema = schemaReponseRechercheBac;
export const replaceSchema = schemaReponseRemplacement;
export type SandboxSnapshot = Instantane;
export const snapshotsSchema = schemaReponseInstantanes;
export const snapshotEventSchema = snapshotEventContractSchema;
export type SnapshotEvent = SnapshotEventContract;

/** Text already read, decoded as validated JSON, or `null` (unreadable or out of shape); for a success whose body must never fail the action. */
export function decodeJson<S extends z.ZodType>(text: string, schema: S): z.infer<S> | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    log.warnThrottled(
      "editor:response body is not JSON",
      "[editor] response body is not JSON:",
      err instanceof Error ? err.name : "error",
    );
    return null;
  }
  const r = schema.safeParse(raw);
  return r.success ? r.data : null;
}

/** Body of an HTTP error (already decoded by the client) read against a schema, or `null`. */
export function readRaw<S extends z.ZodType>(raw: unknown, schema: S): z.infer<S> | null {
  const r = schema.safeParse(raw);
  return r.success ? r.data : null;
}

export const gitReposSchema = sandboxReposResponseSchema;
type GitFile = SandboxGitFile;
/** Git state as seen by the editor: outside a repo (`is_repo` false), the lists are empty. */
export interface GitStatus {
  is_repo: boolean;
  repo?: string;
  branch?: string | null;
  ahead: number;
  behind: number;
  remote_url?: string | null;
  staged: GitFile[];
  modified: GitFile[];
  untracked: GitFile[];
  conflicted: GitFile[];
  /** Operation the repo is stopped in: continued or aborted from the panel. */
  operation: GitOperation | null;
  truncated?: boolean;
}
export const gitStatusSchema = gitStatusResponseSchema.transform((s): GitStatus =>
  s.is_repo
    ? s
    : {
        is_repo: false,
        ahead: 0,
        behind: 0,
        staged: [],
        modified: [],
        untracked: [],
        conflicted: [],
        operation: null,
      },
);
export const gitBranchesSchema = gitBranchesResponseSchema;
export const gitTreeSchema = gitTreeResponseSchema;
export type GitCommit = SandboxGitCommit;
export const gitLogSchema = gitLogResponseSchema;
export const gitCommitDiffSchema = gitCommitDiffResponseSchema;
export const gitFileSchema = gitFileResponseSchema;
export const gitDiffSchema = gitDiffResponseSchema;
/** Repo creation: initialized (`init`) or cloned (`clone`). */
/** Clone first: the init shape would also accept it, minus `credentials_saved`. */
export const gitRepoCreatedSchema = z.union([gitCloneResponseSchema, gitInitResponseSchema]);
export const gitMergeSchema = gitMergeResponseSchema;
export const gitFetchSchema = gitFetchResponseSchema;
export const gitConflictsSchema = gitConflictsResponseSchema;
export const gitRestoredSchema = gitRestoreCommitResponseSchema;
export const gitResolutionSchema = gitResolveResponseSchema;
export const gitMergePreviewSchema = gitMergePreviewResponseSchema;
export const gitConnectorReposSchema = schemaReponseDepotsGit;
/** Raw reply of the completion server (`/api/llm/infill`): the text produced. */
export const completionSchema = z.looseObject({ content: z.unknown() });

export const docxSchema = schemaReponseDocx;
export const saveSchema = schemaReponseEnregistrement;
export const saveRefusalSchema = saveRefusalContractSchema;
export const formatSchema = schemaReponseFormatage;
export const lintSchema = schemaReponseDiagnostics;

/** Tab whose disk state differs: only one of the flags `missing`, `not_file`, `unreadable`, or the new fingerprint. */
export interface Stale {
  path: string;
  new_mtime?: number;
  size?: number;
  sha256?: string | null;
  missing?: boolean;
  not_file?: boolean;
  unreadable?: boolean;
}
export const checkSchema = schemaReponseVerifierEtats.transform((r) => ({
  stale: r.stale as Stale[],
  truncated: r.truncated,
}));

/** Version of a history file: snapshot, with the time and origin for versions (the original has none). */
export type HistoryVersion = z.infer<typeof schemaClicheHistorique> & { ts?: number; source?: string };
export const historySessionSchema = schemaReponseHistoriqueSession;
export type HistorySession = z.infer<typeof historySessionSchema>;
export const historyEntrySchema = schemaReponseHistoriqueFichier;
export type HistoryEntry = z.infer<typeof historyEntrySchema>;
