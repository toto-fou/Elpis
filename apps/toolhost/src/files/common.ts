// SPDX-License-Identifier: MIT
/** apps/toolhost/src/files/common.ts — base of the host's file, Git and Office routes: the account's sandbox and agent, editor paths, agent refusals. */
import { bacDuCompte } from "@elpis/sandbox";

import { envInt } from "@elpis/config";
import type { NoeudArbre } from "@elpis/contracts";
import { toContainer } from "@elpis/security";
import { AgentClient, AgentError, parAgent as withFilesAgent, runProgram } from ".";
import type { GitSource, GrepFileHit, GrepHit, ListEntry, StatEntry } from ".";
import type { FastifyReply } from "fastify";

import { BAC_DU_COMPTE } from "../apercu-fichiers";
import type { BacDuCompte } from "../apercu-fichiers";
import type { Journal } from "../journal";

export { uidDe } from "../sandbox/routes-me";
export { mtimeS, relEditeur, statUn } from "../reponse-agent";
export { jsonReply } from "../base";

/** Sandbox of the account as seen by the write routes: the preview's one, with the full agent client (writes, git, archives). */
export interface FilesSandbox extends BacDuCompte {
  /** Agent of the account's own pages, or the assistant's: for what it asked itself (`assistant`), and to run git in a repository (`git`, relative to /work) it can write in, whose settings can name programs. */
  agent(uid: number, o?: { readonly assistant?: boolean; readonly git?: string }): Promise<AgentClient>;
  /** Stops the account's container (absent: these routes never stop the sandbox). */
  arreter?(uid: number): Promise<void>;
  run?: typeof runProgram;
}

/** Sandbox of the @elpis/sandbox registry (the account's Docker container, agent set by the composition). */
export const REGISTRY_SANDBOX: FilesSandbox = {
  racine: BAC_DU_COMPTE.racine,
  async agent(uid, { assistant = false, git } = {}) {
    const sandbox = await bacDuCompte(uid);
    const shared = assistant || (git !== undefined && !sandbox.isClosed(toContainer(git)));
    const a = shared ? sandbox.agent : sandbox.ownAgent;
    if (!(a instanceof AgentClient)) throw new AgentError("agent_unavailable", "file client missing");
    return a;
  },
  async arreter(uid) {
    await (await bacDuCompte(uid)).stop();
  },
  run: runProgram,
};

/** Callbacks to the core (`/api/internal/*`) these routes need; `CallbackClient` provides them. */
export interface FilesCallback extends GitSource {
  /** Quota of the account in megabytes, 0 without limit; `null` without a core, `undefined` when it does not answer. */
  accountQuota(uid: number): Promise<number | null | undefined>;
  /** What the core says of an account now: `null` when it refuses it, `undefined` when it does not answer. */
  accountOf(uid: number): Promise<{ readonly office_preview: boolean } | null | undefined>;
  /** Saves for the envelope's account the credential typed at the clone, for the repo host; true when saved. */
  saveGitCredential(
    account: { readonly user_id: number; readonly username: string },
    target: string,
    user: string,
    token: string,
    scope?: string | null,
  ): Promise<boolean>;
}

export interface FilesContext {
  readonly bac: FilesSandbox;
  readonly rappel: FilesCallback;
  readonly journal: Journal;
  /** Process stop: streams in flight closed, maintenance loops stopped. */
  readonly arret?: AbortSignal;
}

/** `await op`; an agent refusal becomes an editor HTTP error. */
export function viaAgent<T>(label: string, op: () => Promise<T>): Promise<T> {
  return withFilesAgent(undefined, label, op);
}

/** The one entry of a stat answer; an agent that answers another count is a failure (500). */
export function firstEntry(entries: readonly StatEntry[]): StatEntry {
  const [e] = entries;
  if (entries.length !== 1 || e === undefined)
    throw new Error(`stat of the agent: ${entries.length} entries for one requested`);
  return e;
}

/** Most entries the tree lists (`SANDBOX_TREE_MAX_ENTRIES`, 20,000 unless set), read when the module loads. */
export const TREE_MAX_ENTRIES = envInt(process.env, "SANDBOX_TREE_MAX_ENTRIES") ?? 20_000;

/** A grep hit that carries the match positions the request's `context` asks the agent for. */
type ContextHit = GrepHit & { match_start: number; match_end: number };

/** The hit with its match positions, or a failure when the agent sent a file name or a hit without them. */
export function contextHit(h: GrepHit | GrepFileHit): ContextHit {
  if (!("line" in h) || h.match_start === undefined || h.match_end === undefined)
    throw new AgentError("bad_response", "grep hit without match positions");
  return { ...h, match_start: h.match_start, match_end: h.match_end };
}

/** Sets the no-cache headers on the reply. */
export function noCache(reply: FastifyReply): FastifyReply {
  return reply.headers({
    "cache-control": "no-cache, no-store, must-revalidate",
    pragma: "no-cache",
    expires: "0",
  });
}

/** Node of the explorer tree. */
export type FileNode = NoeudArbre;

/** Order of the editor's tree: folders first, then names without case, then exact names. */
export function treeOrder(a: FileNode, b: FileNode): number {
  const [x, y] = [a.name.toLowerCase(), b.name.toLowerCase()];
  return (
    Number(a.type !== "folder") - Number(b.type !== "folder") ||
    (x < y ? -1 : x > y ? 1 : 0) ||
    (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
  );
}

/** Explorer tree from the agent's list (links neither listed nor followed), folders first then names without case. */
export function buildTree(entries: readonly ListEntry[]): FileNode[] {
  const nodes = new Map<string, FileNode>();
  for (const e of entries) {
    if (e.kind === "link") continue;
    const path = e.path;
    const i = path.lastIndexOf("/");
    const item: FileNode = {
      name: path.slice(i + 1),
      path: path,
      type: e.kind === "dir" ? "folder" : "file",
    };
    if (e.kind === "dir") item.children = [];
    else item.size = Number(e.size);
    nodes.set(path, item);
  }
  const roots: FileNode[] = [];
  for (const [path, item] of nodes) {
    const i = path.lastIndexOf("/");
    const parent = i >= 0 ? path.slice(0, i) : "";
    if (!parent) roots.push(item);
    else nodes.get(parent)?.children?.push(item);
  }
  const sortItems = (items: FileNode[]): void => {
    items.sort(treeOrder);
    for (const i of items) if (i.children) sortItems(i.children);
  };
  sortItems(roots);
  return roots;
}
