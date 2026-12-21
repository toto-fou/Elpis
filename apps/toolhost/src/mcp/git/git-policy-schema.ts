// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/git/git-policy-schema.ts — `.git-tool-policy.json`, the file a repository may hold to protect more branches or keep fewer agent prefixes: each key read on its own, a key that does not read is ignored. */
import { readOne } from "@elpis/common";
import { z } from "zod";

const textList = z.array(z.string()).nullish();

/** The lists the decoded policy file sets (`null`: not set, or unreadable); never throws. */
export function parseGitPolicyFile(raw: unknown): {
  protectedBranches: readonly string[] | null;
  agentPrefixes: readonly string[] | null;
} {
  const file = readOne(z.looseObject({}), raw, "[git] repository policy file ignored") ?? {};
  const read = (key: string): readonly string[] | null =>
    readOne(textList, file[key], `[git] repository policy key ignored: ${key}`) ?? null;
  return { protectedBranches: read("protected_branches"), agentPrefixes: read("allowed_agent_prefixes") };
}
