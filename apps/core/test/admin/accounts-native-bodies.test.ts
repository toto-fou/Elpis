// SPDX-License-Identifier: MIT
/** apps/core/test/admin/accounts-native-bodies.test.ts — the console's account, group, SSO, attachment, sub-agent, database and skin bodies read by their contract schemas: every key the handler reads is in the schema, what the console sends reaches the handler, a wrong type is the 422 the interface decodes. */
import { writeFileSync } from "node:fs";

import { ligneUtilisateur } from "@elpis/auth";
import {
  schemaCorpsAccesLlm,
  schemaCorpsCibleBase,
  schemaCorpsCreationCompte,
  schemaCorpsDetachement,
  schemaCorpsEtatSkins,
  schemaCorpsGroupe,
  schemaCorpsGroupesCompte,
  schemaCorpsMachinesCompte,
  schemaCorpsProfilReseau,
  schemaCorpsQuotaBac,
  schemaCorpsRattachementPrepare,
  schemaCorpsReglagesAgents,
  schemaCorpsReglagesAuth,
  schemaCorpsReinitialisationMotDePasse,
  schemaCorpsRoleCompte,
  schemaCorpsSecretFournisseur,
  schemaCorpsSkinEditeur,
  schemaErreur422,
} from "@elpis/contracts";
import { invalidateConfigCache } from "@elpis/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { call, openHarness } from "../accounts/http-harness";
import type { Call, Harness } from "../accounts/http-harness";
import { oidcValide } from "../identity/aides";

let h: Harness;

beforeAll(async () => {
  h = await openHarness();
  writeFileSync(h.configPath, JSON.stringify({ auth: { providers: [{ type: "oidc", ...oidcValide() }] } }));
  invalidateConfigCache();
});

afterAll(async () => {
  await h?.close();
});

function json(method: Call["method"], url: string, body: unknown): Call {
  return { method, url, body: JSON.stringify(body), as: "admin" };
}

async function send(c: Call): Promise<[number, unknown]> {
  const o = await call(h, h.console, c);
  return [o.status, o.json];
}

/** The 422 of one wrong-typed field, as the interface decodes it. */
async function wrongType(c: Call, loc: (string | number)[], expected: string): Promise<void> {
  const o = await call(h, h.console, c);
  expect(o.status).toBe(422);
  expect(schemaErreur422.safeParse(o.json).success).toBe(true);
  expect(o.json).toEqual({
    detail: [{ type: "invalid_type", loc, msg: `type invalide (${expected} attendu)`, input: null }],
  });
}

describe("consumer keys: every key a handler reads is in its body schema", () => {
  it.each([
    ["account creation", schemaCorpsCreationCompte, ["username", "password", "role"]],
    ["role", schemaCorpsRoleCompte, ["role"]],
    ["password reset", schemaCorpsReinitialisationMotDePasse, ["target_id", "new_password"]],
    ["desktop targets", schemaCorpsMachinesCompte, ["targets"]],
    ["engine access", schemaCorpsAccesLlm, ["engine_keys", "can_manage_models"]],
    ["sandbox quota", schemaCorpsQuotaBac, ["quota_mb"]],
    ["network profile", schemaCorpsProfilReseau, ["profile_id"]],
    ["group", schemaCorpsGroupe, ["name", "description"]],
    ["memberships", schemaCorpsGroupesCompte, ["group_ids"]],
    ["SSO settings", schemaCorpsReglagesAuth, ["public_url", "local"]],
    ["provider secret", schemaCorpsSecretFournisseur, ["secret"]],
    ["detach", schemaCorpsDetachement, ["new_password"]],
    [
      "prepared attachment",
      schemaCorpsRattachementPrepare,
      ["user_id", "expected", "waiver", "confirm_admin"],
    ],
    ["database target", schemaCorpsCibleBase, ["backend", "host", "name", "user", "port", "tls", "password"]],
    ["skin state", schemaCorpsEtatSkins, ["enabled", "default"]],
    [
      "skin editor",
      schemaCorpsSkinEditeur,
      [
        "id",
        "label",
        "description",
        "version",
        "author",
        "license",
        "darkBase",
        "swatch",
        "tokens",
        "brand",
        "css",
        "editeur_css",
        "update",
      ],
    ],
  ] as const)("%s", (_name, schema, keys) => {
    expect(Object.keys(schema.shape)).toEqual(expect.arrayContaining([...keys]));
  });

  it("sub-agents", () => {
    expect(Object.keys(schemaCorpsReglagesAgents.shape.agents.shape)).toEqual(
      expect.arrayContaining([
        "read_only",
        "max_tasks_per_turn",
        "max_child_tokens_per_turn",
        "thinking",
        "thinking_budget_tokens",
        "background_timeout_s",
        "user_browser_session_allowed",
      ]),
    );
  });
});

describe("what the console sends reaches the handler; an unknown key is dropped", () => {
  it("account creation, role and password reset", async () => {
    expect(
      await send(
        json("POST", "/api/admin/users/new", {
          username: "dave",
          password: " Dave-pass-12 ",
          role: "moderator",
          x: 1,
        }),
      ),
    ).toEqual([200, { ok: true }]);
    const dave = await ligneUtilisateur(h.t.base, 5);
    expect([dave?.username, Number(dave?.is_admin)]).toEqual(["dave", 2]);
    expect(await send(json("POST", "/api/admin/users/5/role", { role: "user" }))).toEqual([
      200,
      { ok: true, role: "user" },
    ]);
    expect(Number((await ligneUtilisateur(h.t.base, 5))?.is_admin)).toBe(0);
    expect(
      await send(json("POST", "/api/admin/reset-password", { target_id: 5, new_password: "Dave-pass-34" })),
    ).toEqual([200, { ok: true }]);
    expect(Number((await ligneUtilisateur(h.t.base, 5))?.must_change_pwd)).toBe(1);
  });

  it("engine access, sandbox quota, network profile and desktop targets", async () => {
    const [, access] = await send(
      json("PUT", "/api/admin/users/4/llm-access", { engine_keys: ["*"], can_manage_models: true }),
    );
    expect(access).toMatchObject({ ok: true, engine_keys: ["*"], can_manage_models: true });
    expect(await send(json("POST", "/api/admin/users/4/sandbox-quota", { quota_mb: 250 }))).toEqual([
      200,
      { ok: true, quota_mb: 250 },
    ]);
    const [, profile] = await send(
      json("POST", "/api/admin/users/4/network-profile", { profile_id: "isolated" }),
    );
    expect(profile).toMatchObject({ ok: true, forced_network_profile_id: "isolated" });
    const [, cleared] = await send(json("POST", "/api/admin/users/4/network-profile", { profile_id: null }));
    expect(cleared).toMatchObject({ ok: true, forced_network_profile_id: "" });
    expect(await send(json("PUT", "/api/admin/users/4/desktop-targets", { targets: [] }))).toEqual([
      200,
      { ok: true, changed: [], desktop_targets: [] },
    ]);
  });

  it("groups and memberships", async () => {
    expect(await send(json("POST", "/api/admin/groups", { name: " Dev ", description: " d " }))).toEqual([
      200,
      { ok: true, id: 1 },
    ]);
    expect(await send(json("PUT", "/api/admin/groups/1", { name: "Dev2" }))).toEqual([200, { ok: true }]);
    const [, groups] = await send({ method: "GET", url: "/api/admin/groups", as: "admin" });
    expect((groups as { groups: unknown[] }).groups).toMatchObject([
      { id: 1, name: "Dev2", description: "" },
    ]);
    expect(await send(json("PUT", "/api/admin/users/4/groups", { group_ids: [1, 1] }))).toEqual([
      200,
      { ok: true, group_ids: [1] },
    ]);
  });

  it("SSO settings, provider label, secret and prepared attachment", async () => {
    const [status, view] = await send(json("PUT", "/api/admin/auth/settings", { local: { mode: "all" } }));
    expect([status, (view as { local: unknown }).local]).toEqual([200, { mode: "all" }]);
    const [, updated] = await send(json("PUT", "/api/admin/auth/providers/sso", { label: "Annuaire" }));
    expect((updated as { providers: { label: string }[] }).providers[0]?.label).toBe("Annuaire");
    const [, withSecret] = await send(
      json("PUT", "/api/admin/auth/providers/sso/secret", { secret: "s3cret" }),
    );
    expect((withSecret as { providers: { has_secret: boolean }[] }).providers[0]?.has_secret).toBe(true);
    const [prelinkStatus, prelink] = await send(
      json("POST", "/api/admin/auth/providers/sso/prelinks", { user_id: 4, expected: "carol", waiver: true }),
    );
    expect([prelinkStatus, prelink]).toMatchObject([
      200,
      { username: "carol", expected: "carol", waiver: true },
    ]);
  });

  it("sub-agents and database target", async () => {
    const [, agents] = await send(
      json("POST", "/api/admin/agents", {
        agents: { max_tasks_per_turn: 7, user_browser_session_allowed: false },
      }),
    );
    expect((agents as { config: unknown }).config).toMatchObject({
      max_tasks_per_turn: 7,
      user_browser_session_allowed: false,
    });
    const [, saved] = await send(
      json("POST", "/api/admin/database/save", {
        backend: "postgresql",
        host: " h ",
        name: "n",
        user: "u",
        port: null,
        tls: "require",
      }),
    );
    expect((saved as { saved: unknown }).saved).toMatchObject({
      backend: "postgres",
      host: "h",
      port: 5432,
      name: "n",
      user: "u",
      tls: "require",
    });
  });

  it("skin editor and skin state", async () => {
    const editor = {
      id: "neige",
      label: "Neige",
      description: "",
      darkBase: false,
      swatch: ["#111111", "#eeeeee", "#3366ff"],
      tokens: { light: { "--accent": "#3366ff" }, dark: {} },
      css: "",
      editeur_css: "",
      brand: null,
      update: false,
    };
    const [status, written] = await send(json("POST", "/api/admin/skins", editor));
    expect([status, (written as { skin: { label: string } }).skin.label]).toEqual([200, "Neige"]);
    const [stateStatus, state] = await send(json("PUT", "/api/admin/skins", { enabled: { neige: true } }));
    expect(stateStatus).toBe(200);
    expect((state as { skins: { id: string; enabled: boolean }[] }).skins).toContainEqual(
      expect.objectContaining({ id: "neige", enabled: true }),
    );
  });
});

describe("a wrong-typed field is the 422 the interface decodes, the value never echoed", () => {
  it.each([
    ["/api/admin/users/new", "POST", { username: "eve", password: 12345678 }, ["body", "password"], "texte"],
    [
      "/api/admin/reset-password",
      "POST",
      { target_id: "4", new_password: "x" },
      ["body", "target_id"],
      "nombre",
    ],
    ["/api/admin/users/4/sandbox-quota", "POST", { quota_mb: "5" }, ["body", "quota_mb"], "nombre"],
    [
      "/api/admin/users/4/llm-access",
      "PUT",
      { can_manage_models: "oui" },
      ["body", "can_manage_models"],
      "booléen",
    ],
    ["/api/admin/users/4/groups", "PUT", { group_ids: "12" }, ["body", "group_ids"], "liste"],
    ["/api/admin/groups", "POST", { name: 5 }, ["body", "name"], "texte"],
    ["/api/admin/auth/providers/sso/secret", "PUT", { secret: 12 }, ["body", "secret"], "texte"],
    ["/api/admin/users/4/identity/detach", "POST", { new_password: 5 }, ["body", "new_password"], "texte"],
    [
      "/api/admin/agents",
      "POST",
      { agents: { user_browser_session_allowed: "no" } },
      ["body", "agents", "user_browser_session_allowed"],
      "booléen",
    ],
    [
      "/api/admin/database/save",
      "POST",
      { backend: "postgres", host: 5, name: "n", user: "u" },
      ["body", "host"],
      "texte",
    ],
    ["/api/admin/skins", "PUT", { default: 5 }, ["body", "default"], "texte"],
  ] as const)("%s", async (url, method, body, loc, expected) => {
    await wrongType(json(method, url, body), [...loc], expected);
  });

  it("an unknown key of the SSO settings or of the secret body is refused, the secret not echoed", async () => {
    const o = await call(
      h,
      h.console,
      json("PUT", "/api/admin/auth/providers/sso/secret", { secret: "hidden-value", x: 1 }),
    );
    expect([o.status, o.text.includes("hidden-value")]).toEqual([422, false]);
    expect((await call(h, h.console, json("PUT", "/api/admin/auth/settings", { x: 1 }))).status).toBe(422);
  });

  it("a cleared sub-agent number keeps its own 400", async () => {
    expect(await send(json("POST", "/api/admin/agents", { agents: { max_tasks_per_turn: "" } }))).toEqual([
      400,
      { detail: "agents.max_tasks_per_turn doit être un entier" },
    ]);
  });
});

describe("console parameters", () => {
  it("delete_sandbox is a boolean word; any other text is a 422 before anything is deleted", async () => {
    expect(
      await send({ method: "DELETE", url: "/api/admin/users/9999?delete_sandbox=yes", as: "admin" }),
    ).toEqual([404, { detail: "Utilisateur introuvable" }]);
    expect(
      await send({ method: "DELETE", url: "/api/admin/users/9999?delete_sandbox=%20true", as: "admin" }),
    ).toEqual([
      422,
      {
        detail: [
          {
            type: "invalid_type",
            loc: ["query", "delete_sandbox"],
            msg: "type invalide (booléen attendu)",
            input: null,
          },
        ],
      },
    ]);
  });

  it("a prepared attachment's ids: one 422 for the path", async () => {
    expect(
      await send({ method: "DELETE", url: "/api/admin/auth/providers/sso/prelinks/5.0", as: "admin" }),
    ).toEqual([
      422,
      {
        detail: [
          {
            type: "invalid_type",
            loc: ["path", "prelink_id"],
            msg: "type invalide (entier attendu)",
            input: null,
          },
        ],
      },
    ]);
  });
});
