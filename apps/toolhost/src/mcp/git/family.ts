// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/git/family.ts — `git` family served by the host: 10 tools, account of the call, credentials (read, never received) and PRs through a callback to the core. */
import type { PortProfilRappel } from "@elpis/sandbox";
import type { Dict } from "@elpis/common";
import type { GitSource } from "../../files";
import { getUsername, servedTool } from "@elpis/mcp-tools";
import type { PublishedTool, ToolArgumentsSchema, ToolDefinition } from "@elpis/mcp-tools";
import type { z } from "zod";
import {
  gitAbandonTool,
  gitActionTool,
  gitCloneTool,
  gitCommitTool,
  gitInspectTool,
  gitQueryTool,
  gitRfTool,
  gitStartWorkTool,
  gitSubmitTool,
  gitWriteTool,
} from "./git-tools";
import { lireSousAgent } from "@elpis/security";

import { failureText } from "../agent-errors";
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
    published: PublishedTool<S>,
    run: (c: GitAccount, a: z.output<S>) => Promise<Dict>,
    remoteFirst?: (a: z.output<S>) => string,
  ): ToolDefinition =>
    servedTool(published, async (a, ctx) => {
      const username = getUsername(ctx);
      let c: GitAccount;
      try {
        c = new GitAccount(username, await Space.forUser(username), source, callerOf(ctx));
      } catch (e) {
        return gitError(`unexpected: ${failureText(e)}`);
      }
      if (remoteFirst !== undefined && lireSousAgent(ctx.meta?.["subagent"])?.type === "pr") {
        const refusal = await noRemoteRefusal(c, remoteFirst(a));
        if (refusal !== null) return refusal;
      }
      return run(c, a);
    });
  return [
    tool(gitQueryTool, gitQuery),
    tool(gitWriteTool, gitWrite),
    tool(gitActionTool, gitAction),
    tool(gitRfTool, gitRf),
    tool(gitInspectTool, gitInspect),
    tool(gitStartWorkTool, gitStartWork, (a) => a.repo),
    tool(gitCommitTool, gitCommit, (a) => a.repo),
    tool(gitSubmitTool, (c, a) => gitSubmit(c, pr, a)),
    tool(gitAbandonTool, gitAbandon),
    tool(gitCloneTool, gitClone),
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
