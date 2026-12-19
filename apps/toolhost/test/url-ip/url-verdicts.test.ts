// SPDX-License-Identifier: MIT
/** apps/toolhost/test/url-ip/url-verdicts.test.ts — verdict or text of the host-side Git URL callers (`amont`, `repoGuard`, `montrer`) over the corpus shared with the core suite. */
import { parseRepoUrl } from "@elpis/sandbox/shared";
import { differences, GOLDEN, MACHINE, resolve } from "@elpis/security/test";
import { describe, expect, it } from "vitest";

import { repoGuard } from "../../src/files/git";
import { montrer } from "../../src/files/relais-git";

const ACCOUNT = { user_id: 1, username: "u" };
const SOURCE = {
  gitCredential: () => Promise.resolve(null),
  connectorHosts: () => Promise.resolve(["git.corp.lan", "10.0.0.5:8443"]),
  connectorScopes: () => Promise.resolve([]),
};
const PROTECTED = { local: true, machine: true, metadata: true, allowed: new Set(["git.corp.lan"]) };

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
  "fichiers.gardeDepot": (u) => repoGuard(u, ACCOUNT, SOURCE, resolve, () => Promise.resolve(MACHINE)),
  "fichiers.gardeDepot.protected": (u) =>
    repoGuard(u, ACCOUNT, SOURCE, resolve, () => Promise.resolve(MACHINE), PROTECTED),
  "fichiers.montrer": (u) => montrer(u, "https://git.example.com/"),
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
