// SPDX-License-Identifier: MIT
/** apps/toolhost/test/url-ip/url-verdicts.test.ts — verdict or text of the host-side Git URL callers (`amont`, `repoGuard`, `montrer`) over the corpus shared with the core suite. */
import { parseRepoUrl } from "@elpis/sandbox/shared";
import { networkProfile } from "@elpis/sandbox/test";
import { differences, GOLDEN, MACHINE, resolveForSandbox } from "@elpis/security/test";
import { describe, expect, it } from "vitest";

import { repoGuard } from "../../src/files/git";
import { displayUrl } from "../../src/files/git-relay";

const OPEN = networkProfile();
const PROTECTED = networkProfile({ block_metadata: true, block_lan: true, block_host: true });
const sandbox = { machine: async () => MACHINE, resolve: resolveForSandbox };

// The place of an address is for the approvals: not recorded.
const guard = (profile: typeof OPEN) => async (u: string) => ({
  ...(await repoGuard(u, profile, undefined, sandbox)),
  local: undefined,
});

function relayRefusal(u: string): unknown {
  try {
    return parseRepoUrl(u);
  } catch (e) {
    if (e instanceof Error && "code" in e) return `!${String(e.code)}`;
    throw e;
  }
}

const COLUMNS: Readonly<Record<string, (u: string) => unknown>> = {
  "fichiers.amont": relayRefusal,
  "fichiers.gardeDepot": guard(OPEN),
  "fichiers.gardeDepot.protected": guard(PROTECTED),
  "fichiers.montrer": (u) => displayUrl(u, "https://git.example.com/"),
};

describe("host-side Git URL callers over the corpus", () => {
  it("the recorded columns of the host are exactly these", () => {
    expect(
      Object.keys(GOLDEN.columns)
        .filter((name) => name.startsWith("fichiers."))
        .sort(),
    ).toEqual(Object.keys(COLUMNS).sort());
  });

  for (const [name, f] of Object.entries(COLUMNS))
    it(name, async () => {
      expect(await differences(name, GOLDEN.urls, f)).toEqual([]);
    });
});
