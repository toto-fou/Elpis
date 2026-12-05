// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/git/git-policy-schema.ts — `.git-tool-policy.json`, the file a repository may hold to protect more branches or keep fewer agent prefixes: each key read on its own, a key that does not read is ignored. */
import { z } from "zod";

/** The keys the policy file may set, each optional; any other key is left out. */
const policyFileSchema = z.object({
  protected_branches: z.unknown().optional(),
  allowed_agent_prefixes: z.unknown().optional(),
});
type PolicyKey = keyof z.infer<typeof policyFileSchema>;

/** A list of texts; `null` or absent: the key is not set. */
const textList = z.array(z.string()).nullish();

/** The lists the policy file sets (`null`: not set or unreadable) and the keys that do not read (`(root)`: the file is not an object). */
export interface GitPolicyFile {
  readonly protectedBranches: readonly string[] | null;
  readonly agentPrefixes: readonly string[] | null;
  readonly unreadable: readonly string[];
}

/** The decoded policy file read key by key; never throws. */
export function parseGitPolicyFile(raw: unknown): GitPolicyFile {
  const file = policyFileSchema.safeParse(raw);
  if (!file.success) return { protectedBranches: null, agentPrefixes: null, unreadable: ["(root)"] };
  const unreadable: string[] = [];
  const read = (key: PolicyKey): readonly string[] | null => {
    const r = textList.safeParse(file.data[key]);
    if (r.success) return r.data ?? null;
    unreadable.push(key);
    return null;
  };
  return {
    protectedBranches: read("protected_branches"),
    agentPrefixes: read("allowed_agent_prefixes"),
    unreadable,
  };
}
