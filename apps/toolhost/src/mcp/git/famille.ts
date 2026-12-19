// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/git/famille.ts — `git` family served by the host: 10 tools, definitions frozen by the golden file, account of the call, credentials (read, never received) and PRs through a callback to the core. */
import type { PortProfilRappel } from "@elpis/sandbox";
import type { Dict } from "@elpis/common";
import type { CallbackAccount, GitSource } from "../../files";
import { getUsername, typedToolFromGolden } from "@elpis/mcp-tools";
import type { ContexteAppel, Golden, ToolDefinition } from "@elpis/mcp-tools";
import type { z } from "zod";
import {
  gitAbandonArgumentsSchema,
  gitActionArgumentsSchema,
  gitCloneArgumentsSchema,
  gitCommitArgumentsSchema,
  gitInspectArgumentsSchema,
  gitQueryArgumentsSchema,
  gitRfArgumentsSchema,
  gitStartWorkArgumentsSchema,
  gitSubmitArgumentsSchema,
  gitWriteArgumentsSchema,
} from "./git-arguments-schema";
import goldenGit from "./git.golden.json" with { type: "json" };
import { lireSousAgent } from "@elpis/security";

import { brancherRappelProfil, Espace } from "../espace";
import { gitAction } from "./action";
import { gitClone } from "./clone";
import { callerOf, GitAccount, gitError, strExc } from "./common";
import { gitWrite } from "./write";
import { gitQuery } from "./query";
import { gitRf } from "./rf";
import { gitAbandon, gitCommit, gitInspect, gitStartWork, gitSubmit, noRemoteRefusal } from "./work";
import type { PrPort } from "./work";

/** What the family asks of the core: credentials and hosts of the git accounts (presence without reading included), identity, network profile, PR. */
export type RappelGit = GitSource &
  PortProfilRappel &
  Partial<PrPort> & {
    identityForUsername(
      username: string,
    ): Promise<{ readonly user_id: number; readonly network_profile_id: string } | null>;
    identifiantGitDisponible?(account: CallbackAccount, remoteUrl: string): Promise<boolean>;
  };

const NO_CALLBACK: GitSource = {
  gitCredential: async () => null,
  connectorScopes: async () => [],
};

/** Tools of the `git` family, in registration order, each on the sandbox of the call's account (space failure → `unexpected: …`). */
export function outilsGit(callback: RappelGit | null = null): ToolDefinition[] {
  const g = goldenGit as Golden;
  const source: GitAccount["source"] = callback ?? NO_CALLBACK;
  const pr: PrPort | null = callback?.ouvrirPr ? { ouvrirPr: callback.ouvrirPr.bind(callback) } : null;
  const onAccount =
    <A>(f: (c: GitAccount, a: A, ctx: ContexteAppel) => Promise<Dict>, remoteFirst?: (a: A) => string) =>
    async (a: A, ctx: ContexteAppel): Promise<Dict> => {
      const username = getUsername(ctx);
      let c: GitAccount;
      try {
        c = new GitAccount(username, await Espace.pour(username), source, callerOf(ctx));
      } catch (e) {
        return gitError(`unexpected: ${strExc(e)}`);
      }
      if (remoteFirst !== undefined && lireSousAgent(ctx.meta?.["subagent"])?.type === "pr") {
        const refusal = await noRemoteRefusal(c, remoteFirst(a));
        if (refusal !== null) return refusal;
      }
      return f(c, a, ctx);
    };
  const repoOf = (a: { readonly repo: string }): string => a.repo;
  return [
    typedToolFromGolden(g, "git_query", {
      arguments: gitQueryArgumentsSchema,
      traiter: onAccount((c, a) => gitQuery(c, a)),
    }),
    typedToolFromGolden(g, "git_write", {
      arguments: gitWriteArgumentsSchema,
      traiter: onAccount((c, a) => gitWrite(c, a)),
    }),
    typedToolFromGolden(g, "git_action", {
      arguments: gitActionArgumentsSchema,
      traiter: onAccount((c, a) => gitAction(c, a)),
    }),
    typedToolFromGolden(g, "git_rf", {
      arguments: gitRfArgumentsSchema,
      traiter: onAccount((c, a) => gitRf(c, a)),
    }),
    typedToolFromGolden(g, "git_inspect", {
      arguments: gitInspectArgumentsSchema,
      traiter: onAccount((c, a) => gitInspect(c, a)),
    }),
    typedToolFromGolden(g, "git_start_work", {
      arguments: gitStartWorkArgumentsSchema,
      traiter: onAccount<z.output<typeof gitStartWorkArgumentsSchema>>((c, a) => gitStartWork(c, a), repoOf),
    }),
    typedToolFromGolden(g, "git_commit", {
      arguments: gitCommitArgumentsSchema,
      traiter: onAccount<z.output<typeof gitCommitArgumentsSchema>>((c, a) => gitCommit(c, a), repoOf),
    }),
    typedToolFromGolden(g, "git_submit", {
      arguments: gitSubmitArgumentsSchema,
      traiter: onAccount((c, a) => gitSubmit(c, pr, a)),
    }),
    typedToolFromGolden(g, "git_abandon", {
      arguments: gitAbandonArgumentsSchema,
      traiter: onAccount((c, a) => gitAbandon(c, a)),
    }),
    typedToolFromGolden(g, "git_clone", {
      arguments: gitCloneArgumentsSchema,
      traiter: onAccount((c, a) => gitClone(c, a)),
    }),
  ];
}

/** Host `git` family (`FabriqueNative` shape): the space of each call is the account's sandbox under the effective profile. */
export function familleGit(o: { readonly rappel?: RappelGit | null } = {}): {
  famille: string;
  outils: readonly ToolDefinition[];
} {
  if (o.rappel) brancherRappelProfil(o.rappel);
  return { famille: "git", outils: outilsGit(o.rappel ?? null) };
}
