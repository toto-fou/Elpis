// SPDX-License-Identifier: MIT
/** packages/sandbox/src/agent.ts — contract between the sandbox (life cycle) and the client of the container's agent (apps/toolhost/src/files/agent.ts): state, start, archive, extraction, errors. */
import type { Dict } from "@elpis/common";

import type { ProfilReseau } from "./profils";

/** Sandbox status as reported by the agent. */
export interface EtatBac {
  readonly exists: boolean;
  readonly running: boolean;
  readonly container_id: string | null;
  readonly container_name: string | null;
  readonly image: string | null;
  readonly started_at: string | null;
  readonly error: string | null;
}

/** What the agent client asks of the sandbox (`UserSandbox`). */
export interface BacPourAgent {
  /** `P/work`, mounted on `/work`; the agent socket is under `P/.elpis-agent`, in its folder `socketFolder` if given. */
  readonly sandboxPath: string;
  readonly socketFolder?: string;
  /** Network profile of the account at this moment (its Git rule decides what the relay reaches). */
  networkProfile(): Promise<ProfilReseau>;
  status(): Promise<EtatBac>;
  ensureRunning(): Promise<EtatBac>;
  startAgent(replace: boolean): Promise<void>;
}

/** `AgentError`: stable `code`, HTTP `status` (0 = transport), `data` of the refusal. */
export interface ErreurAgent extends Error {
  readonly name: "AgentError";
  readonly code: string;
  readonly status: number;
  readonly data: Dict;
}

/** The counts of an archive's plan and end report, as the agent client has already read them (`bytes` stays under the request's byte bound). */
export interface ArchiveCounts {
  readonly files: number;
  readonly bytes: number;
}

/** What follows the plan of an archive besides bytes: progress, an entry (raw format) or a file cut short. */
export type ArchiveFrame =
  | (ArchiveCounts & { readonly progress: true; readonly current: string })
  | {
      readonly entry: string;
      readonly kind: "file" | "dir";
      /** Decimal text, as the agent sends the integers of `stat` that can pass 2^53. */
      readonly size: string;
      readonly mtime_ns: string;
      readonly mode: number;
    }
  | { readonly incomplete: string };

/** Report of an extraction as the agent client has read it. */
export interface ExtractReport extends ArchiveCounts {
  readonly conflicts: number;
  readonly conflict_paths: readonly string[];
}

/** Streamed archive: `debut` (the plan), then bytes or frames; `fin` (the report) once read in full. */
export interface ArchiveAgent extends AsyncIterable<Buffer | ArchiveFrame> {
  readonly debut: ArchiveCounts;
  readonly fin: ArchiveCounts | null;
  fermer(): Promise<void>;
}

export interface OptionsArchive {
  readonly maxBytes: number;
  readonly maxFiles: number;
  readonly format?: "zip" | "tgz" | "raw";
  readonly base?: string;
  readonly prefix?: string;
  readonly dirs?: boolean;
  readonly walk?: boolean;
  readonly strict?: boolean;
  readonly deadlineS?: number;
  readonly activity?: boolean;
}

/** Body sent to the agent (which requires its size): bytes, a host file, a stream of known size, or a bare stream copied first. */
export type DonneesEnvoi =
  | Uint8Array
  | { readonly chemin: string; readonly debut?: number }
  | { readonly flux: AsyncIterable<Uint8Array>; readonly taille: number }
  | AsyncIterable<Uint8Array>;

export interface OptionsExtraction {
  readonly maxBytes: number;
  readonly maxFile: number;
  readonly maxMembers: number;
  readonly keep?: string;
  readonly leave?: string;
  readonly onSent?: (n: number) => void;
}

/** Agent client of ONE sandbox, as seen by the life cycle and the snapshots. */
export interface AgentBac {
  hello(): Promise<Dict>;
  archive(paths: readonly string[], options: OptionsArchive): Promise<ArchiveAgent>;
  extract(path: string, donnees: DonneesEnvoi, options: OptionsExtraction): Promise<ExtractReport>;
}

export type FabriqueAgent = (bac: BacPourAgent) => AgentBac;

let fabrique: FabriqueAgent | null = null;

/** Set by the host's composition (`(bac) => new AgentClient(bac)`); `null` to forget it. */
export function definirFabriqueAgent(f: FabriqueAgent | null): void {
  fabrique = f;
}

export function fabriqueAgent(): FabriqueAgent | null {
  return fabrique;
}

export function estErreurAgent(e: unknown): e is ErreurAgent {
  return e instanceof Error && e.name === "AgentError" && typeof (e as { code?: unknown }).code === "string";
}

/** Error conforming to `ErreurAgent`, for this module (missing agent) and the test doubles. */
export function erreurAgent(code: string, message = "", status = 0, data: Dict = {}): ErreurAgent {
  const e = new Error(message ? `${code}: ${message}` : code) as Error & {
    code: string;
    status: number;
    data: Dict;
  };
  e.name = "AgentError";
  e.message = message;
  e.code = code;
  e.status = status;
  e.data = data;
  return e as ErreurAgent;
}

/** Failures of the agent or the container, not a refusal about the path. */
export const PANNES_AGENT: readonly string[] = [
  "agent_unavailable",
  "container_down",
  "transport",
  "bad_response",
  "agent_outdated",
  "timeout",
];
