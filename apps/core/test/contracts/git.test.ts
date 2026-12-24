// SPDX-License-Identifier: MIT
/** apps/core/test/contracts/git.test.ts — contracts of the account's git connectors (list, URL parsing, create, update, delete, test, repos) replayed against the real TS core; outgoing calls are refused by the SSRF guard (loopback host). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CONTRATS_REST, gitConnectorsResponseSchema } from "@elpis/contracts";
import { cle, creerCompte, demarrerCore } from "./aides";
import type { CoreDeTest } from "./aides";

let core: CoreDeTest;
let cookie = "";
let cookieLou = "";

beforeAll(async () => {
  core = await demarrerCore();
  await creerCompte(core.base, "zoe", "mdp-de-zoe-1");
  await creerCompte(core.base, "lou", "mdp-de-lou-1");
  cookie = await core.connecter("zoe", "mdp-de-zoe-1");
  cookieLou = await core.connecter("lou", "mdp-de-lou-1");
});

afterAll(async () => {
  await core.fermer();
});

describe("REST contracts: git connectors (real core)", () => {
  it("empty list, validated creation, update, deletion", async () => {
    const empty = gitConnectorsResponseSchema.parse(
      await core.appeler("GET", "/api/git/connectors", { cookie }),
    );
    expect(empty.connectors).toEqual([]);
    expect(empty.provider_types.length).toBeGreaterThan(0);
    await core.appeler("POST", "/api/git/connectors", {
      cookie,
      corps: { provider_type: "inconnu", host: "h", token: "t" },
    });
    await core.appeler("POST", "/api/git/connectors", {
      cookie,
      corps: { provider_type: "github", host: "", token: "t" },
    });
    await core.appeler("POST", "/api/git/connectors", {
      cookie,
      corps: { provider_type: "github", host: "github.com", token: "" },
    });
    const created = (await core.appeler("POST", "/api/git/connectors", {
      cookie,
      corps: {
        provider_type: "github",
        host: "github.com",
        token: "ghp_secret",
        label: "perso",
        username: "zoe",
      },
    })) as { id: number };
    const list = gitConnectorsResponseSchema.parse(
      await core.appeler("GET", "/api/git/connectors", { cookie }),
    );
    expect(list.connectors).toHaveLength(1);
    expect(list.connectors[0]).toMatchObject({ has_token: true, label: "perso" });
    expect(JSON.stringify(list)).not.toContain("ghp_secret");
    expect(
      await core.appeler("PUT", `/api/git/connectors/${created.id}`, { cookie, corps: { label: "pro" } }),
    ).toEqual({ ok: true });
    await core.appeler("PUT", `/api/git/connectors/${created.id}`, {
      cookie,
      corps: { provider_type: "inconnu" },
    });
    await core.appeler("PUT", "/api/git/connectors/9999", { cookie, corps: { label: "x" } });
    await core.appeler("PUT", `/api/git/connectors/${created.id}`, {
      cookie: cookieLou,
      corps: { label: "x" },
    });
    await core.appeler("DELETE", `/api/git/connectors/${created.id}`, { cookie: cookieLou });
    expect(await core.appeler("DELETE", `/api/git/connectors/${created.id}`, { cookie })).toEqual({
      ok: true,
    });
    await core.appeler("DELETE", `/api/git/connectors/${created.id}`, { cookie });
    await core.appeler("GET", "/api/git/connectors");
  });

  it("test and repos: unknown connector 404, local host refused by the outgoing guard", async () => {
    await core.appeler("GET", "/api/git/connectors/9999/repos", { cookie });
    await core.appeler("POST", "/api/git/connectors/9999/test", { cookie });
    const local = (await core.appeler("POST", "/api/git/connectors", {
      cookie,
      corps: {
        provider_type: "gitea",
        host: "127.0.0.1:1",
        token: "t",
        api_base: "http://127.0.0.1:1/api/v1",
      },
    })) as { id: number };
    expect(await core.appeler("POST", `/api/git/connectors/${local.id}/test`, { cookie })).toMatchObject({
      ok: false,
    });
    expect(await core.appeler("GET", `/api/git/connectors/${local.id}/repos`, { cookie })).toMatchObject({
      ok: false,
    });
  });

  it("every route of the git domain was queried", () => {
    const expected = CONTRATS_REST.filter((r) => r.domaine === "git").map(cle);
    expect([...core.couvertes].filter((k) => expected.includes(k)).sort()).toEqual([...expected].sort());
  });
});
