// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/git/family.ts — `git` family served by the host: 10 tools, definitions frozen by the golden file, account of the call, credentials (read, never received) and PRs through a callback to the core. */
import type { PortProfilRappel } from "@elpis/sandbox";
import type { Dict } from "@elpis/common";
import type { GitSource } from "../../files";
import { getUsername, typedToolFromGolden } from "@elpis/mcp-tools";
import type { Golden, ToolArgumentsSchema, ToolDefinition } from "@elpis/mcp-tools";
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

import { errorTextInEnglish } from "../english";
import { setProfileCallback, Space } from "../space";
import { gitAction } from "./action";
import { gitClone } from "./clone";
import { callerOf, GitAccount, gitError } from "./common";
import { gitWrite } from "./write";
import { gitQuery } from "./query";
import { gitRf } from "./rf";
import { gitAbandon, gitCommit, gitInspect, gitStartWork, gitSubmit, noRemoteRefusal } from "./work";
import type { PrPort } from "./work";

/** What the family asks of the core: credentials and hosts of the git accounts (presence without reading included), identity, network profile, PR. */
export type GitCallback = GitSource &
  PortProfilRappel &
  Partial<PrPort> & {
    identityForUsername(
      username: string,
    ): Promise<{ readonly user_id: number; readonly network_profile_id: string } | null>;
  };

const NO_CALLBACK: GitSource = {
  gitCredential: async () => null,
  connectorScopes: async () => [],
};

/** Tools of the `git` family, in registration order, each on the sandbox of the call's account (space failure → `unexpected: …`); `remoteFirst`: repository whose remote a `pr` sub-agent needs before anything else. */
export function gitTools(callback: GitCallback | null = null): ToolDefinition[] {
  const source: GitAccount["source"] = callback ?? NO_CALLBACK;
  const pr: PrPort | null = callback?.openPr ? { openPr: callback.openPr.bind(callback) } : null;
  const tool = <S extends ToolArgumentsSchema>(
    name: string,
    schema: S,
    run: (c: GitAccount, a: z.output<S>) => Promise<Dict>,
    remoteFirst?: (a: z.output<S>) => string,
  ): ToolDefinition =>
    typedToolFromGolden(goldenGit as Golden, name, {
      arguments: schema,
      traiter: async (a, ctx) => {
        const username = getUsername(ctx);
        let c: GitAccount;
        try {
          c = new GitAccount(username, await Space.forUser(username), source, callerOf(ctx));
        } catch (e) {
          return gitError(`unexpected: ${errorTextInEnglish(e)}`);
        }
        if (remoteFirst !== undefined && lireSousAgent(ctx.meta?.["subagent"])?.type === "pr") {
          const refusal = await noRemoteRefusal(c, remoteFirst(a));
          if (refusal !== null) return refusal;
        }
        return run(c, a);
      },
    });
  return [
    tool("git_query", gitQueryArgumentsSchema, gitQuery),
    tool("git_write", gitWriteArgumentsSchema, gitWrite),
    tool("git_action", gitActionArgumentsSchema, gitAction),
    tool("git_rf", gitRfArgumentsSchema, gitRf),
    tool("git_inspect", gitInspectArgumentsSchema, gitInspect),
    tool("git_start_work", gitStartWorkArgumentsSchema, gitStartWork, (a) => a.repo),
    tool("git_commit", gitCommitArgumentsSchema, gitCommit, (a) => a.repo),
    tool("git_submit", gitSubmitArgumentsSchema, (c, a) => gitSubmit(c, pr, a)),
    tool("git_abandon", gitAbandonArgumentsSchema, gitAbandon),
    tool("git_clone", gitCloneArgumentsSchema, gitClone),
  ];
}

/** Host `git` family (`FabriqueNative` shape): the space of each call is the account's sandbox under the effective profile. */
export function gitFamily(o: { readonly rappel?: GitCallback | null } = {}): {
  famille: string;
  outils: readonly ToolDefinition[];
} {
  if (o.rappel) setProfileCallback(o.rappel);
  return { famille: "git", outils: gitTools(o.rappel ?? null) };
}
