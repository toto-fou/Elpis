// SPDX-License-Identifier: MIT
/** apps/core/test/admin/last-admin.test.ts — the console refuses to delete, or to demote, the last local administrator. */
import { createUser, dependancesParDefaut } from "@elpis/auth";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { creerFamilleAdminComptes } from "../../src/admin/routes-comptes";
import { appTest, journalMuet } from "../aides";

let t: BaseDeTest;
let app: FastifyInstance;
let actor: number;
let sole: number;
let second: number;
const revoked: number[] = [];

beforeAll(async () => {
  t = ouvrirBaseDeTest("sqlite");
  await initialiserBase(t.base);
  actor = await createUser(t.base, "actor", "mdp-actor-12", {});
  sole = await createUser(t.base, "sole", "mdp-sole-123", { isAdmin: 1 });
  second = await createUser(t.base, "second", "mdp-second-1", {});
  app = await appTest({
    mode: "admin",
    familles: [
      creerFamilleAdminComptes({
        base: t.base,
        auth: dependancesParDefaut(t.base),
        journal: journalMuet,
        revoquer: async (uid) => {
          if (uid !== null) revoked.push(uid);
          return null;
        },
      }),
    ],
    gardes: {
      admin: (req) => {
        req.utilisateur = { id: actor, username: "actor" };
      },
    },
  });
});
afterAll(async () => {
  await app.close();
  await t.fermer();
});

describe("last local administrator", () => {
  it("cannot be deleted, and nothing is touched before the refusal (sessions stay open)", async () => {
    const r = await app.inject({ method: "DELETE", url: `/api/admin/users/${sole}` });
    expect([r.statusCode, r.json()]).toEqual([
      409,
      { detail: "Il doit rester au moins un administrateur actif avec un mot de passe local." },
    ]);
    expect(revoked).toEqual([]);
  });

  it("cannot be demoted", async () => {
    const r = await app.inject({
      method: "POST",
      url: `/api/admin/users/${sole}/role`,
      payload: { role: "user" },
    });
    expect(r.statusCode).toBe(409);
  });

  it("can be deleted or demoted once another local administrator exists", async () => {
    await t.base.run("UPDATE users SET is_admin=1 WHERE id=?", [second]);
    const r = await app.inject({
      method: "POST",
      url: `/api/admin/users/${sole}/role`,
      payload: { role: "user" },
    });
    expect(r.statusCode).toBe(200);
    const d = await app.inject({ method: "DELETE", url: `/api/admin/users/${second}` });
    expect(d.statusCode).toBe(409);
  });
});
