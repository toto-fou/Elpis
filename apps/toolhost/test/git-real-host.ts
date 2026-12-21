// SPDX-License-Identifier: MIT
/** apps/toolhost/test/git-real-host.ts — the Git routes on a real sandbox agent and a real git, without a container; and an upstream repository they reach through the relay. */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import path from "node:path";

import type { Dict } from "@elpis/common";
import { vi } from "vitest";

import { creerAppToolhost } from "../src/app";
import { AgentClient, arreterRelais, forgetLegacySeen } from "../src/files";
import { RAPPEL_ABSENT } from "../src/files/commun";
import type { RappelFichiers } from "../src/files/commun";
import { gitRoutes } from "../src/git/routes";
import { Espace } from "../src/mcp/espace";
import { gitAction } from "../src/mcp/git/action";
import { GitAccount } from "../src/mcp/git/common";
import { gitActionArgumentsSchema, gitQueryArgumentsSchema } from "../src/mcp/git/git-arguments-schema";
import type { GitActionArguments, GitQueryArguments } from "../src/mcp/git/git-arguments-schema";
import { gitQuery } from "../src/mcp/git/query";
import { configTest, entetes, journalMuet } from "./aides";
import { BacTest, dossierTemporaire } from "./files/aides";
import { demarrerAmont, git } from "./files/amont-git";

export interface RealHost {
  /** Folder of the test; the sandbox root (/work) is inside. */
  readonly root: string;
  readonly work: string;
  readonly agent: AgentClient;
  /** Request of the account `alice` to a Git route. */
  call(method: "GET" | "POST", route: string, data: Dict): Promise<{ status: number; body: Dict }>;
  close(): Promise<void>;
}

/** `callback`: what the core answers, nothing by default; `sandboxIn`: another sandbox than a running one. */
export async function realHost(
  callback: Partial<RappelFichiers> = {},
  sandboxIn = (root: string): BacTest => new BacTest(root, "alice"),
): Promise<RealHost> {
  const [root, cleanup] = dossierTemporaire("elpis-git-real-");
  const sandbox = sandboxIn(root);
  const work = sandbox.sandboxPath;
  forgetLegacySeen();
  const agent = new AgentClient(sandbox);
  const app = await creerAppToolhost({
    tc: configTest(),
    familles: [
      {
        nom: "git",
        routes: gitRoutes({
          bac: { racine: async () => work, agent: async () => agent },
          rappel: { ...RAPPEL_ABSENT, ...callback },
          journal: journalMuet,
        }),
      },
    ],
    journal: journalMuet,
  });
  return {
    root,
    work,
    agent,
    async call(method, route, data) {
      const query = method === "GET" ? `?${new URLSearchParams(data as Record<string, string>)}` : "";
      const r = await app.inject({
        method,
        url: `/api/sandbox/git/${route}${query}`,
        headers: {
          ...entetes(1, "alice"),
          ...(method === "POST" ? { "content-type": "application/json" } : {}),
        },
        ...(method === "POST" ? { payload: JSON.stringify(data) } : {}),
      });
      return { status: r.statusCode, body: r.json() as Dict };
    },
    async close() {
      await app.close();
      await sandbox.arreter();
      await arreterRelais();
      cleanup();
    },
  };
}

/** Account of the agent's tools on that host; its settings are undone by `vi.unstubAllEnvs()`. */
export function agentAccount(host: RealHost): GitAccount {
  vi.stubEnv("APP_FILE_HISTORY_DIR", path.join(host.root, "history"));
  vi.stubEnv("FSTOOLS_FLOCK", "0");
  return new GitAccount("alice", new Espace(host.work, 1, host.agent), RAPPEL_ABSENT);
}

/** `git_action` on the repository `p`, the other arguments at their defaults. */
export const agentAction = (c: GitAccount, a: Partial<GitActionArguments>): Promise<Dict> =>
  gitAction(c, gitActionArgumentsSchema.parse({ repo: "p", ...a }));

/** `git_query` on the repository `p`, the other arguments at their defaults. */
export const agentQuery = (c: GitAccount, a: Partial<GitQueryArguments>): Promise<Dict> =>
  gitQuery(c, gitQueryArgumentsSchema.parse({ repo: "p", ...a }));

export function writeFile(repo: string, name: string, text: string): void {
  mkdirSync(path.dirname(path.join(repo, name)), { recursive: true });
  writeFileSync(path.join(repo, name), text);
}

export function readFile(repo: string, name: string): string | null {
  const file = path.join(repo, name);
  return existsSync(file) ? readFileSync(file, "utf-8") : null;
}

export const headOf = (repo: string): string => git(repo, "rev-parse", "HEAD").trim();

/** Writes files (`null`: removes one), commits everything, and gives the new head. */
export function commitFiles(repo: string, files: Record<string, string | null>, message: string): string {
  for (const [name, text] of Object.entries(files))
    if (text === null) rmSync(path.join(repo, name));
    else writeFile(repo, name, text);
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", message);
  return headOf(repo);
}

/** Private address of the machine: the relay refuses the loopback, the local network is allowed. */
export const LAN_ADDRESS: string | null =
  Object.values(networkInterfaces())
    .flatMap((list) => list ?? [])
    .find(
      (a) =>
        a.family === "IPv4" &&
        !a.internal &&
        /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/u.test(a.address),
    )?.address ?? null;

export interface Upstream {
  /** Public repository over HTTP, one commit on `main`; another bare repository put next to it is served too. */
  readonly url: string;
  readonly bare: string;
  /** Method, path and `Authorization` of each request received. */
  readonly seen: readonly (readonly [string, string, string | undefined])[];
  /** Commit of another contributor on a branch of `bare` (the upstream by default), created from the default one if it is new. */
  publish(branch: string, files: Record<string, string>, bare?: string): string;
  close(): Promise<void>;
}

/** `closed`: the upstream asks for the credentials of `amont-git.ts`. */
export async function upstream(root: string, closed = false): Promise<Upstream> {
  const served = await demarrerAmont(root, closed, LAN_ADDRESS ?? "");
  const bare = path.join(served.racine, "depot.git");
  return {
    url: served.url,
    bare,
    seen: served.vus,
    publish(branch, files, to = bare) {
      const known = git(to, "branch", "--list", branch).trim() !== "";
      git(served.src, "fetch", "-q", to, known ? branch : "HEAD");
      git(served.src, "checkout", "-q", "--detach", "FETCH_HEAD");
      const hash = commitFiles(served.src, files, `on ${branch}`);
      git(served.src, "push", "-q", to, `HEAD:refs/heads/${branch}`);
      return hash;
    },
    close: () => served.fermer(),
  };
}

/** Clone `name` of an upstream in the sandbox, then reached through the relay. */
export function cloneOf(host: RealHost, up: Upstream, name = "p", ...options: string[]): string {
  git(host.work, "clone", "-q", ...options, up.bare, name);
  const repo = path.join(host.work, name);
  git(repo, "remote", "set-url", "origin", up.url);
  return repo;
}
