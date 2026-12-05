// SPDX-License-Identifier: MIT
/** apps/toolhost/test/git-policy-file.test.ts — `.git-tool-policy.json` read key by key: the lists it sets, the keys it ignores, and the proof that no value makes the reader throw or change its input. */
import { describe, expect, it } from "vitest";

import { parseGitPolicyFile } from "../src/mcp/git/git-policy-schema";
import { arbitraryValue, pick, seeded } from "./seeded";

describe("parseGitPolicyFile", () => {
  const ROWS: readonly [unknown, string[] | null, string[] | null, string[]][] = [
    [{ protected_branches: ["a"], allowed_agent_prefixes: ["agent/"] }, ["a"], ["agent/"], []],
    [{}, null, null, []],
    [{ protected_branches: null, allowed_agent_prefixes: null }, null, null, []],
    [{ protected_branches: [], allowed_agent_prefixes: [] }, [], [], []],
    [{ protected_branches: "a" }, null, null, ["protected_branches"]],
    [{ protected_branches: ["a", 5] }, null, null, ["protected_branches"]],
    [{ allowed_agent_prefixes: { a: 1 } }, null, null, ["allowed_agent_prefixes"]],
    [{ protected_branches: 1, allowed_agent_prefixes: ["x"] }, null, ["x"], ["protected_branches"]],
    [{ other: 1, protected_branches: ["a"] }, ["a"], null, []],
    [[], null, null, ["(root)"]],
    [null, null, null, ["(root)"]],
    ["text", null, null, ["(root)"]],
  ];
  it.each(ROWS)("%j", (raw, protectedBranches, agentPrefixes, unreadable) => {
    expect(parseGitPolicyFile(raw)).toEqual({ protectedBranches, agentPrefixes, unreadable });
  });

  it("proof: 10,000 arbitrary files give lists of texts, never throw and are never modified", () => {
    const random = seeded(4417);
    const keys = ["protected_branches", "allowed_agent_prefixes", "__proto__", "x"];
    for (let i = 0; i < 10_000; i++) {
      const raw: unknown =
        random() < 0.5
          ? arbitraryValue(random)
          : Object.fromEntries([0, 1].map(() => [pick(random, keys), arbitraryValue(random, 1)]));
      const before = JSON.stringify(raw);
      const read = parseGitPolicyFile(raw);
      expect(JSON.stringify(raw)).toBe(before);
      for (const list of [read.protectedBranches, read.agentPrefixes])
        expect(list === null || list.every((b) => typeof b === "string")).toBe(true);
      expect(
        read.unreadable.every((k) => ["(root)", "protected_branches", "allowed_agent_prefixes"].includes(k)),
      ).toBe(true);
    }
  });
});
