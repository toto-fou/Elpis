// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/git/famille.ts — famille `git` servie par l'hôte (llm_core/tools/git_tools.py) : 10 outils, définitions figées par le golden, compte de l'appel, identifiants (lus, jamais reçus) et PR par rappel au core. */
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
import { gitWrite } from "./ecriture";
import { gitQuery } from "./query";
import { gitRf } from "./rf";
import { gitAbandon, gitCommit, gitInspect, gitStartWork, gitSubmit, noRemoteRefusal } from "./work";
import type { PrPort } from "./work";

/** Ce que la famille demande au core : identifiants et hôtes des comptes git (présence sans lecture comprise), identité, profil réseau, PR. */
export type RappelGit = GitSource &
  PortProfilRappel &
  Partial<PrPort> & {
    identityForUsername(
      username: string,
    ): Promise<{ readonly user_id: number; readonly network_profile_id: string } | null>;
    identifiantGitDisponible?(compte: CallbackAccount, remoteUrl: string): Promise<boolean>;
  };

const SANS_RAPPEL: GitSource = {
  gitCredential: async () => null,
  connectorHosts: async () => [],
  connectorScopes: async () => [],
};

/** Outils de la famille `git`, dans l'ordre de `register` (git_tools.py), chacun sur le bac du compte de l'appel (panne de l'espace → `unexpected: …`). */
export function outilsGit(rappel: RappelGit | null = null): ToolDefinition[] {
  const g = goldenGit as Golden;
  const source: GitAccount["source"] = rappel ?? SANS_RAPPEL;
  const pr: PrPort | null = rappel?.ouvrirPr ? { ouvrirPr: rappel.ouvrirPr.bind(rappel) } : null;
  const surCompte =
    <A>(f: (c: GitAccount, a: A, ctx: ContexteAppel) => Promise<Dict>, remoteDAbord?: (a: A) => string) =>
    async (a: A, ctx: ContexteAppel): Promise<Dict> => {
      const username = getUsername(ctx);
      let c: GitAccount;
      try {
        c = new GitAccount(username, await Espace.pour(username), source, callerOf(ctx));
      } catch (e) {
        return gitError(`unexpected: ${strExc(e)}`);
      }
      if (remoteDAbord !== undefined && lireSousAgent(ctx.meta?.["subagent"])?.type === "pr") {
        const refus = await noRemoteRefusal(c, remoteDAbord(a));
        if (refus !== null) return refus;
      }
      return f(c, a, ctx);
    };
  const repoOf = (a: { readonly repo: string }): string => a.repo;
  return [
    typedToolFromGolden(g, "git_query", {
      arguments: gitQueryArgumentsSchema,
      traiter: surCompte((c, a) => gitQuery(c, a)),
    }),
    typedToolFromGolden(g, "git_write", {
      arguments: gitWriteArgumentsSchema,
      traiter: surCompte((c, a) => gitWrite(c, a)),
    }),
    typedToolFromGolden(g, "git_action", {
      arguments: gitActionArgumentsSchema,
      traiter: surCompte((c, a) => gitAction(c, a)),
    }),
    typedToolFromGolden(g, "git_rf", {
      arguments: gitRfArgumentsSchema,
      traiter: surCompte((c, a) => gitRf(c, a)),
    }),
    typedToolFromGolden(g, "git_inspect", {
      arguments: gitInspectArgumentsSchema,
      traiter: surCompte((c, a) => gitInspect(c, a)),
    }),
    typedToolFromGolden(g, "git_start_work", {
      arguments: gitStartWorkArgumentsSchema,
      traiter: surCompte<z.output<typeof gitStartWorkArgumentsSchema>>((c, a) => gitStartWork(c, a), repoOf),
    }),
    typedToolFromGolden(g, "git_commit", {
      arguments: gitCommitArgumentsSchema,
      traiter: surCompte<z.output<typeof gitCommitArgumentsSchema>>((c, a) => gitCommit(c, a), repoOf),
    }),
    typedToolFromGolden(g, "git_submit", {
      arguments: gitSubmitArgumentsSchema,
      traiter: surCompte((c, a) => gitSubmit(c, pr, a)),
    }),
    typedToolFromGolden(g, "git_abandon", {
      arguments: gitAbandonArgumentsSchema,
      traiter: surCompte((c, a) => gitAbandon(c, a)),
    }),
    typedToolFromGolden(g, "git_clone", {
      arguments: gitCloneArgumentsSchema,
      traiter: surCompte((c, a) => gitClone(c, a)),
    }),
  ];
}

/** Famille `git` de l'hôte (forme `FabriqueNative`) : espace de chaque appel = bac du compte sous le profil effectif. */
export function familleGit(o: { readonly rappel?: RappelGit | null } = {}): {
  famille: string;
  outils: readonly ToolDefinition[];
} {
  if (o.rappel) brancherRappelProfil(o.rappel);
  return { famille: "git", outils: outilsGit(o.rappel ?? null) };
}
