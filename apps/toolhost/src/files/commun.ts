// SPDX-License-Identifier: MIT
/** apps/toolhost/src/files/commun.ts — base of the host's file, Git and Office routes: the account's sandbox and agent, editor paths, agent refusals. */
import { bacDuCompte } from "@elpis/sandbox";

import { envInt } from "@elpis/config";
import { AgentClient, AgentError, parAgent as withFilesAgent } from ".";
import type { GitSource, GrepFileHit, GrepHit, ListEntry, StatEntry } from ".";
import type { FastifyReply } from "fastify";

import { BAC_DU_COMPTE } from "../apercu-fichiers";
import type { BacDuCompte } from "../apercu-fichiers";
import type { Journal } from "../journal";

export { uidDe } from "../sandbox/routes-me";
export { mtimeS, relEditeur, statUn } from "../reponse-agent";
export { reponseJson } from "../socle";

/** Sandbox of the account as seen by the write routes: the preview's one, with the full agent client (writes, git, archives). */
export interface BacFichiers extends BacDuCompte {
  agent(uid: number): Promise<AgentClient>;
  /** Stops the account's container (absent: these routes never stop the sandbox). */
  arreter?(uid: number): Promise<void>;
}

/** Sandbox of the @elpis/sandbox registry (the account's Docker container, agent set by the composition). */
export const BAC_REGISTRE: BacFichiers = {
  racine: BAC_DU_COMPTE.racine,
  async agent(uid) {
    const a = (await bacDuCompte(uid)).agent;
    if (!(a instanceof AgentClient)) throw new AgentError("agent_unavailable", "client de fichiers absent");
    return a;
  },
  async arreter(uid) {
    await (await bacDuCompte(uid)).stop();
  },
};

/** Callbacks to the core (`/api/internal/*`) these routes need; `ClientRappel` provides them. */
export interface RappelFichiers extends GitSource {
  /** `sandbox_quota_mb` of the account settings, `null` without override; `undefined`: unknown (core unreachable). */
  quotaCompte(uid: number): Promise<number | null | undefined>;
  /** Saves for the envelope's account the credential typed at the clone, for the repo host; true when saved. */
  enregistrerIdentifiantGit(
    account: { readonly user_id: number; readonly username: string },
    target: string,
    user: string,
    token: string,
    scope?: string | null,
  ): Promise<boolean>;
  /** Connectors created, `-1` when the import failed, `IMPORT_KEPT` when hosts were refused (file kept). */
  importAncien(
    account: { readonly user_id: number; readonly username: string },
    data: Buffer,
  ): Promise<number>;
}

/** Without a reachable core: like an empty database (`{}`), nothing saved or imported. */
export const RAPPEL_ABSENT: RappelFichiers = {
  quotaCompte: () => Promise.resolve(null),
  enregistrerIdentifiantGit: () => Promise.resolve(false),
  importAncien: () => Promise.resolve(-1),
  gitCredential: () => Promise.resolve(null),
  connectorScopes: () => Promise.resolve([]),
};

export interface ContexteFichiers {
  readonly bac: BacFichiers;
  readonly rappel: RappelFichiers;
  readonly journal: Journal;
  /** Process stop: streams in flight closed, maintenance loops stopped. */
  readonly arret?: AbortSignal;
}

/** `await op`; an agent refusal becomes an editor HTTP error. */
export function parAgent<T>(label: string, op: () => Promise<T>): Promise<T> {
  return withFilesAgent(undefined, label, op);
}

/** The one entry of a stat answer; an agent that answers another count is a failure (500). */
export function une(entries: readonly StatEntry[]): StatEntry {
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
export function sansCache(reply: FastifyReply): FastifyReply {
  return reply.headers({
    "cache-control": "no-cache, no-store, must-revalidate",
    pragma: "no-cache",
    expires: "0",
  });
}

/** Node of the explorer tree. */
export interface Noeud {
  name: string;
  path: string;
  type: "folder" | "file";
  children?: Noeud[];
  size?: number;
}

/** Order of the editor's tree: folders first, then names without case, then exact names. */
export function treeOrder(a: Noeud, b: Noeud): number {
  const [x, y] = [a.name.toLowerCase(), b.name.toLowerCase()];
  return (
    Number(a.type !== "folder") - Number(b.type !== "folder") ||
    (x < y ? -1 : x > y ? 1 : 0) ||
    (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
  );
}

/** Explorer tree from the agent's list (links neither listed nor followed), folders first then names without case. */
export function arbre(entries: readonly ListEntry[]): Noeud[] {
  const nodes = new Map<string, Noeud>();
  for (const e of entries) {
    if (e.kind === "link") continue;
    const path = e.path;
    const i = path.lastIndexOf("/");
    const item: Noeud = {
      name: path.slice(i + 1),
      path: path,
      type: e.kind === "dir" ? "folder" : "file",
    };
    if (e.kind === "dir") item.children = [];
    else item.size = Number(e.size);
    nodes.set(path, item);
  }
  const roots: Noeud[] = [];
  for (const [path, item] of nodes) {
    const i = path.lastIndexOf("/");
    const parent = i >= 0 ? path.slice(0, i) : "";
    if (!parent) roots.push(item);
    else nodes.get(parent)?.children?.push(item);
  }
  const sortItems = (items: Noeud[]): void => {
    items.sort(treeOrder);
    for (const i of items) if (i.children) sortItems(i.children);
  };
  sortItems(roots);
  return roots;
}
