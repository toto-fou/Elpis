// SPDX-License-Identifier: MIT
/** apps/core/test/git/token-unreadable.test.ts — a git connector whose vault token cannot be decrypted is listed as unreadable, not as having no token. */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { createUser } from "@elpis/auth";
import { brancherJournal } from "@elpis/common";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { configurerCoffre } from "@elpis/security";

import { createConnector, listConnectors } from "../../src/git/connectors";

const warn = vi.fn();
brancherJournal(() => ({ debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() }));

const setVaultKey = (key: string): void =>
  configurerCoffre({ cleEnv: key, systeme: "/nonexistent/vault.key", repli: "/nonexistent/.vault.key" });

describe("git connector token state", () => {
  let t: BaseDeTest;
  let uid = 0;
  beforeAll(async () => {
    setVaultKey(randomBytes(32).toString("base64"));
    t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    uid = await createUser(t.base, "alice", "mdp-alice", { isAdmin: 0 });
  });
  afterAll(async () => t.fermer());

  it("lists a readable token as present, then as unreadable once the vault key changed", async () => {
    await createConnector(
      t.base,
      uid,
      "gitea",
      "forge.lan",
      { token: "tok-1", username: "u" },
      { userId: uid, username: "alice" },
    );
    expect((await listConnectors(t.base, uid))[0]).toMatchObject({
      has_token: true,
      token_unreadable: false,
    });
    setVaultKey(randomBytes(32).toString("base64"));
    const [c] = await listConnectors(t.base, uid);
    expect(c).toMatchObject({ has_token: false, token_unreadable: true });
    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(/\[git\] connector \d+ \(forge\.lan\) token unreadable/),
    );
    expect(JSON.stringify(warn.mock.calls)).not.toContain("tok-1");
  });
});
