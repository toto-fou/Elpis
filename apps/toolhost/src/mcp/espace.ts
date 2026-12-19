// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/espace.ts — the `/work` of an account through its sandbox agent: the fs, shell, git and desktop families never open the sandbox folder on the host. */
import { bacDeLOutil } from "@elpis/sandbox";
import type { PortProfilRappel, UserSandbox } from "@elpis/sandbox";
import type { Dict } from "@elpis/common";
import { AgentError, findRepos, pull, remoteUrl, run, runNetwork } from "../files";
import type {
  AgentClient,
  AgentListing,
  AgentRead,
  GitResult,
  ListEntry,
  NetworkOptions,
  StatEntry,
} from "../files";
import { foldConfusable, twinMessage } from "@elpis/mcp-tools";
import { userIdFor } from "@elpis/security";

type WrittenData = Parameters<AgentClient["write"]>[1];

/** A stat entry of a path that exists, is missing, or is a link the agent does not follow. */
export type FoundEntry = Exclude<StatEntry, { kind: "error" }>;

/** Space of an account: the process's sandbox (profile of `profilDuBac`) and its agent; replaceable by tests. */
type SpaceFactory = (username: string) => Promise<Espace>;

let profileCallback: PortProfilRappel | null = null;

/** Callback to the core giving main's effective network profile (the `_meta` of /mcp carries none); set by the composition. */
export function brancherRappelProfil(r: PortProfilRappel | null): void {
  profileCallback = r;
}

/** Sandbox of the account for a tool (id of the envelope, else of the database; effective profile). */
export async function bacDuCompteOutil(username: string): Promise<UserSandbox> {
  return bacDeLOutil(await userIdFor(username), username, profileCallback);
}

/** Sandbox of an account whose id is known (terminal): same effective profile as for a tool. */
export async function bacDuCompteConnu(uid: number, username: string): Promise<UserSandbox> {
  return bacDeLOutil(uid, username, profileCallback);
}

async function spaceOfSandbox(username: string): Promise<Espace> {
  const sandbox = await bacDuCompteOutil(username);
  return new Espace(sandbox.sandboxPath, sandbox.userId, sandbox.agent as AgentClient);
}

let factory: SpaceFactory = spaceOfSandbox;

/** Replaces the space factory (`null`: the account sandbox's). */
export function installerFabriqueEspace(f: SpaceFactory | null): void {
  factory = f ?? spaceOfSandbox;
}

export class Espace {
  /** `P/work` of the account: names and paths shown only, never opened. */
  readonly racine: string;
  readonly uid: number;
  readonly agent: AgentClient;

  constructor(root: string, uid: number, agent: AgentClient) {
    this.racine = root;
    this.uid = uid;
    this.agent = agent;
  }

  /** Sandbox of the account (id of the envelope, else of the database; effective profile) and its agent. */
  static pour(username: string): Promise<Espace> {
    return factory(username);
  }

  /** One entry; its refusal (link out of /work, rights…) thrown as `AgentError`. `Dict` keeps `e["size"]` readable where a caller does not narrow on `kind`. */
  async stat(rel: string, o: { hash?: boolean; hashMax?: number } = {}): Promise<FoundEntry> {
    const e = (await this.stats([rel], o))[0];
    if (e === undefined) throw new AgentError("bad_response", "stat reply without an entry");
    if (e.kind === "error") throw new AgentError(e.error || "io_error", e.message);
    return e;
  }

  stats(
    rels: Iterable<string>,
    o: { hash?: boolean; hashMax?: number } = {},
  ): ReturnType<AgentClient["stat"]> {
    return this.agent.stat(rels, { hash: o.hash ?? false, hashMax: o.hashMax ?? 64 << 20 });
  }

  lire(rel: string, o: Parameters<AgentClient["read"]>[1] = {}): Promise<AgentRead> {
    return this.agent.read(rel, o);
  }

  lirePlusieurs(
    rels: Iterable<string>,
    o: Parameters<AgentClient["readMany"]>[1] = {},
  ): Promise<Map<string, Buffer | null>> {
    return this.agent.readMany(rels, o);
  }

  ecrire(
    rel: string,
    data: WrittenData,
    o: Parameters<AgentClient["write"]>[2] = {},
  ): ReturnType<AgentClient["write"]> {
    return this.agent.write(rel, data, o);
  }

  lister(rel = "", o: Parameters<AgentClient["list"]>[1] = {}): Promise<AgentListing> {
    return this.agent.list(rel, o);
  }

  grep(
    rels: Iterable<string>,
    needle: string,
    o: Parameters<AgentClient["grep"]>[2] = {},
  ): ReturnType<AgentClient["grep"]> {
    return this.agent.grep(rels, needle, o);
  }

  /** Snapshot before a command (see `changements.ts`). */
  releveDebut(
    skip: Iterable<string>,
    o: Parameters<AgentClient["changesBegin"]>[1] = {},
  ): ReturnType<AgentClient["changesBegin"]> {
    return this.agent.changesBegin(skip, o);
  }

  releveFin(
    ident: string,
    o: Parameters<AgentClient["changesEnd"]>[1] = {},
  ): ReturnType<AgentClient["changesEnd"]> {
    return this.agent.changesEnd(ident, o);
  }

  fsop(op: string, args: Dict = {}): ReturnType<AgentClient["fsop"]> {
    return this.agent.fsop(op, args);
  }

  /** git run by the agent. */
  git(rel: string, args: Iterable<string>, o: Parameters<typeof run>[3] = {}): Promise<GitResult> {
    return run(this.agent, rel, args, o);
  }

  /** Network command through the authenticating relay. */
  gitReseau(rel: string, args: Iterable<string>, o: NetworkOptions): Promise<GitResult> {
    return runNetwork(this.agent, rel, args, o);
  }

  /** `git pull <mode> <remote> [<branch>]`: fetch through the relay, local merge. */
  gitPull(
    rel: string,
    remote: string,
    branch: string,
    mode: string,
    o: Omit<NetworkOptions, "url" | "pushRefs">,
  ): Promise<GitResult> {
    return pull(this.agent, rel, remote, branch, mode, o);
  }

  gitRemoteUrl(rel: string, remote: string, o: { push?: boolean } = {}): Promise<string> {
    return remoteUrl(this.agent, rel, remote, o);
  }

  gitDepots(o: Parameters<typeof findRepos>[1] = {}): Promise<string[]> {
    return findRepos(this.agent, o);
  }

  /** Warning when creating `rel` introduces a name that differs from a neighbor only by accents or case; never blocking. */
  async jumeauUnicode(rel: string, maxScan = 500): Promise<string | null> {
    const parts = rel.split("/").filter((c) => c);
    let i: number;
    let neighbors: ListEntry[];
    try {
      const entries = await this.stats(parts.map((_, k) => parts.slice(0, k + 1).join("/")));
      i = entries.findIndex((e) => e.kind === "missing");
      if (i < 0) return null;
      neighbors = (await this.lister(parts.slice(0, i).join("/"), { maxEntries: maxScan })).entries;
    } catch (e) {
      if (e instanceof AgentError) return null;
      throw e;
    }
    const name = parts[i] as string;
    const folded = foldConfusable(name);
    return twinMessage(
      neighbors
        .map((v) => v.path.split("/").pop() ?? "")
        .filter((n) => n !== name && foldConfusable(n) === folded)
        .map((n) => [n, name] as const),
    );
  }
}
