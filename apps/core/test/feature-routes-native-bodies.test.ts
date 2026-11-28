// SPDX-License-Identifier: MIT
/** apps/core/test/feature-routes-native-bodies.test.ts — the user-feature routes read their bodies with the contract schemas: every key a handler reads is in its schema, every field the interface sends reaches the handler, a wrong type is the 422 the interface decodes. */
import { writeFileSync } from "node:fs";

import { config, invalidateConfigCache } from "@elpis/config";
import {
  schemaCorpsAnalyseUrlGit,
  schemaCorpsConnecteurGit,
  schemaCorpsEcritureMemoire,
  schemaCorpsFiltreWebhook,
  schemaCorpsIdsPrompts,
  schemaCorpsLotAx,
  schemaCorpsMajConnecteurGit,
  schemaCorpsMajRoutine,
  schemaCorpsModelePrompt,
  schemaCorpsPartagePrompt,
  schemaCorpsPromotionSkill,
  schemaCorpsPrompt,
  schemaCorpsRoutine,
  schemaCorpsSkill,
  schemaErreur422,
  speakBodySchema,
} from "@elpis/contracts";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { z } from "zod";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { creerFamilleVoix } from "../src/voice/routes";
import type { MoteurVoix } from "../src/voice/routes";
import { appTest } from "./aides";
import { creerCompte, demarrerCore } from "./contracts/aides";
import type { CoreDeTest } from "./contracts/aides";

let core: CoreDeTest;
let ada = "";
let bob = "";
let root = "";

/** Every key each handler (and the validation it calls) reads from its body. */
const KEYS_READ: readonly (readonly [string, z.ZodObject, readonly string[]])[] = [
  ["POST /api/prompts", schemaCorpsPrompt, ["content", "title"]],
  ["POST /api/prompts/share", schemaCorpsPartagePrompt, ["prompt_id", "user_ids"]],
  ["POST /api/prompts/shared/delete-batch", schemaCorpsIdsPrompts, ["ids"]],
  ["POST|PUT /api/prompt-templates", schemaCorpsModelePrompt, ["name", "content", "title"]],
  ["POST /api/git/connectors/parse", schemaCorpsAnalyseUrlGit, ["url", "provider_type"]],
  [
    "POST /api/git/connectors",
    schemaCorpsConnecteurGit,
    ["provider_type", "host", "path", "token", "api_base", "label", "username"],
  ],
  [
    "PUT /api/git/connectors/:cid",
    schemaCorpsMajConnecteurGit,
    ["provider_type", "host", "path", "token", "api_base", "label", "username"],
  ],
  ...(["POST /api/routines", "PUT /api/routines/:routine_id"] as const).map(
    (route) =>
      [
        route,
        route.startsWith("POST") ? schemaCorpsRoutine : schemaCorpsMajRoutine,
        [
          "name",
          "cron_expr",
          "cron",
          "model",
          "connector_id",
          "system_prompt",
          "task_prompt",
          "mcp_servers",
          "active_mcp_servers",
          "skills",
          "thinking_mode",
          "enabled",
          "trigger_after_id",
          "trigger_after_on",
          "runs_keep",
          "notify_on",
          "notify_keep",
        ],
      ] as const,
  ),
  ["POST /api/routines/:routine_id/webhook/filter", schemaCorpsFiltreWebhook, ["events", "branch", "repo"]],
  [
    "POST|PUT /api/skills",
    schemaCorpsSkill,
    ["name", "description", "body", "tags", "domain", "scope", "raw_md", "filename"],
  ],
  ["POST /api/skills/promote", schemaCorpsPromotionSkill, ["name"]],
  ["PUT /api/memory/state/:kind", schemaCorpsEcritureMemoire, ["entries"]],
  ["POST /api/ax/bulk-*", schemaCorpsLotAx, ["sites", "include_credentials"]],
  ["POST /api/voice/speak", speakBodySchema, ["text", "auto"]],
];

async function call(method: string, url: string, cookie: string, body?: unknown) {
  const r = await core.app.inject({
    method: method as "POST",
    url,
    headers: { cookie, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { payload: typeof body === "string" ? body : JSON.stringify(body) }),
  });
  const json: unknown = r.headers["content-type"]?.toString().includes("json") ? r.json() : r.body;
  return { status: r.statusCode, json };
}

beforeAll(async () => {
  core = await demarrerCore("main");
  root = config.USER_SKILLS_DIR;
  await creerCompte(core.base, "ada", "mdp-de-ada-1");
  await creerCompte(core.base, "bob", "mdp-de-bob-1");
  await creerCompte(core.base, "root", "mdp-de-root-1", 1);
  ada = await core.connecter("ada", "mdp-de-ada-1");
  bob = await core.connecter("bob", "mdp-de-bob-1");
});

afterAll(async () => {
  await core.fermer();
});

describe("consumer keys", () => {
  it.each(KEYS_READ.map(([route, schema, keys]) => [route, schema, keys] as const))(
    "%s: every key the handler reads is in the schema",
    (_route, schema, keys) => {
      expect(Object.keys(schema.shape)).toEqual(expect.arrayContaining([...keys]));
    },
  );
});

describe("every field the interface sends reaches the handler; an unknown key is dropped", () => {
  it("prompts, shared prompts and templates", async () => {
    const saved = await call("POST", "/api/prompts", ada, { title: "Titre", content: "Texte", extra: 1 });
    expect(saved).toEqual({ status: 200, json: { id: 1, ok: true } });
    expect((await call("GET", "/api/prompts", ada)).json).toMatchObject({
      items: [{ id: 1, title: "Titre", content: "Texte" }],
    });
    expect(await call("POST", "/api/prompts/share", ada, { prompt_id: 1, user_ids: [2] })).toEqual({
      status: 200,
      json: { ok: true, shared_count: 1 },
    });
    const shared = (await call("GET", "/api/prompts/shared", bob)).json as { items: { id: number }[] };
    expect(shared.items).toHaveLength(1);
    expect(
      await call("POST", "/api/prompts/shared/delete-batch", bob, { ids: [shared.items[0]?.id] }),
    ).toEqual({ status: 200, json: { ok: true, deleted: 1 } });
    const created = await call("POST", "/api/prompt-templates", ada, {
      name: "/resume",
      title: "Résumé",
      content: "R",
    });
    expect(created.json).toMatchObject({ ok: true, item: { name: "resume", title: "Résumé", content: "R" } });
    expect(
      (await call("PUT", "/api/prompt-templates/1", ada, { name: "bilan", title: "Bilan", content: "B" }))
        .json,
    ).toMatchObject({ ok: true, item: { id: 1, name: "bilan", title: "Bilan", content: "B" } });
  });

  it("git connectors", async () => {
    expect(
      (
        await call("POST", "/api/git/connectors/parse", ada, {
          url: "https://gitlab.example/a/b",
          provider_type: "gitlab",
        })
      ).json,
    ).toEqual({
      ok: true,
      host: "gitlab.example",
      path: "a/b",
      detected_provider_type: "gitlab",
      api_base: "https://gitlab.example/api/v4",
      scheme: "https",
    });
    const body = {
      provider_type: "gitea",
      host: "git.example",
      path: "org",
      token: "jeton",
      api_base: "https://git.example/api/v1",
      label: "Forge",
      username: "ada",
      extra: 1,
    };
    expect(await call("POST", "/api/git/connectors", ada, body)).toEqual({
      status: 200,
      json: { ok: true, id: 1 },
    });
    const list = (await call("GET", "/api/git/connectors", ada)).json as { connectors: unknown[] };
    expect(list.connectors).toMatchObject([
      {
        id: 1,
        provider_type: "gitea",
        host: "git.example",
        path: "org",
        api_base: "https://git.example/api/v1",
        label: "Forge",
        username: "ada",
        has_token: true,
      },
    ]);
    const update = {
      label: "Forge 2",
      username: "bea",
      api_base: "https://git.example/api/v2",
      path: "org/depot",
    };
    expect(await call("PUT", "/api/git/connectors/1", ada, { ...update, token: "neuf" })).toEqual({
      status: 200,
      json: { ok: true },
    });
    const after = (await call("GET", "/api/git/connectors", ada)).json as { connectors: unknown[] };
    expect(after.connectors).toMatchObject([{ id: 1, ...update, has_token: true }]);
  });

  it("routines and their webhook filter", async () => {
    const body = {
      name: "Veille",
      cron_expr: "0 8 * * 1",
      model: "m",
      connector_id: null,
      system_prompt: "Sys",
      task_prompt: "Tâche",
      thinking_mode: true,
      enabled: false,
      mcp_servers: [{ id: "srv", name: "Serveur", type: "http", shared: true }],
      skills: [],
      trigger_after_id: null,
      trigger_after_on: "error",
      runs_keep: 3,
      notify_on: "error",
      notify_keep: 4,
      extra: 1,
    };
    expect(await call("POST", "/api/routines", ada, body)).toEqual({
      status: 200,
      json: { id: 1, ok: true },
    });
    expect((await call("GET", "/api/routines/1", ada)).json).toMatchObject({
      name: "Veille",
      cron_expr: "0 8 * * 1",
      model: "m",
      connector_id: null,
      system_prompt: "Sys",
      task_prompt: "Tâche",
      thinking_mode: true,
      enabled: false,
      mcp_snapshot: [{ id: "srv", shared: true, name: "Serveur", type: "http" }],
      skills: [],
      trigger_after_on: "error",
      runs_keep: 3,
      notify_on: "error",
      notify_keep: 4,
    });
    const update = {
      name: "Veille 2",
      cron: "0 9 * * 1",
      model: "",
      system_prompt: "S2",
      task_prompt: "T2",
      thinking_mode: false,
      enabled: true,
      active_mcp_servers: [{ manifest: "m.json", filter_categories: ["web", 1] }],
      skills: null,
      trigger_after_on: "always",
      runs_keep: "5",
      notify_on: "none",
      notify_keep: 0,
    };
    expect(await call("PUT", "/api/routines/1", ada, update)).toEqual({ status: 200, json: { ok: true } });
    expect((await call("GET", "/api/routines/1", ada)).json).toMatchObject({
      name: "Veille 2",
      cron_expr: "0 9 * * 1",
      model: null,
      system_prompt: "S2",
      task_prompt: "T2",
      thinking_mode: false,
      enabled: true,
      mcp_snapshot: [{ manifest: "m.json", filter_categories: ["web"] }],
      trigger_after_on: "always",
      runs_keep: 5,
      notify_on: "none",
      notify_keep: 0,
    });
    expect(
      await call("POST", "/api/routines/1/webhook/filter", ada, {
        events: [" Push "],
        branch: " main ",
        repo: "A/B",
      }),
    ).toEqual({
      status: 200,
      json: { ok: true, webhook_filter: { events: ["push"], branch: "main", repo: "A/B" } },
    });
    const enabled: Record<string, unknown> = {};
    for (const [label, extra] of [
      ["absent", {}],
      ["null", { enabled: null }],
      ["false", { enabled: false }],
      ["true", { enabled: true }],
    ] as const) {
      const { json } = await call("POST", "/api/routines", ada, { name: label, ...extra });
      const id = (json as { id: number }).id;
      enabled[label] = ((await call("GET", `/api/routines/${id}`, ada)).json as { enabled: unknown }).enabled;
    }
    expect(enabled).toEqual({ absent: true, null: false, false: false, true: true });
  });

  it("skills", async () => {
    const body = {
      name: "deploy",
      description: "D",
      body: "B",
      tags: "x, y",
      domain: "ops",
      scope: " User ",
      extra: 1,
    };
    expect(await call("POST", "/api/skills", ada, body)).toEqual({
      status: 200,
      json: { ok: true, name: "deploy", path: `${root}/ada/ops/deploy/SKILL.md`, source: "user" },
    });
    expect((await call("GET", "/api/skills/deploy", ada)).json).toMatchObject({
      name: "deploy",
      description: "D",
      body: "B",
      tags: ["x", "y"],
      domain: "ops",
    });
    expect(
      (
        await call("POST", "/api/skills", ada, {
          raw_md: "---\ndescription: R\n---\nCorps",
          filename: "notes/brut.md",
        })
      ).json,
    ).toMatchObject({ ok: true, name: "brut" });
    expect((await call("PUT", "/api/skills/deploy", ada, { body: "B2", tags: ["z"] })).json).toMatchObject({
      ok: true,
      name: "deploy",
    });
    expect((await call("GET", "/api/skills/deploy", ada)).json).toMatchObject({ body: "B2", tags: ["z"] });
  });

  it("memory and AX sites", async () => {
    expect(
      (await call("PUT", "/api/memory/state/user", ada, { entries: [" a ", "", "b"], extra: 1 })).json,
    ).toMatchObject({
      ok: true,
      state: { entries: ["a", "b"] },
    });
    const staff = await core.connecter("root", "mdp-de-root-1");
    expect(
      await call("POST", "/api/ax/bulk-delete", staff, { sites: ["a.example"], include_credentials: true }),
    ).toEqual({
      status: 200,
      json: { deleted: { nodes: 0, selectors: 0, transitions: 0, credentials: 0, sites_processed: 1 } },
    });
    expect(
      await call("POST", "/api/ax/bulk-mark-stale", staff, { sites: ["a.example", "b.example"] }),
    ).toEqual({
      status: 200,
      json: { marked: 0, sites_processed: 2 },
    });
  });
});

describe("a wrong-typed field is the 422 the interface decodes, the input never echoed", () => {
  const rows: readonly (readonly [string, string, unknown, string, string])[] = [
    ["POST", "/api/prompts", { content: 5 }, "content", "type invalide (texte attendu)"],
    [
      "POST",
      "/api/prompts/share",
      { prompt_id: "1", user_ids: [2] },
      "prompt_id",
      "type invalide (nombre attendu)",
    ],
    ["POST", "/api/prompts/shared/delete-batch", { ids: "1" }, "ids", "type invalide (liste attendu)"],
    ["POST", "/api/prompt-templates", { name: 5, content: "b" }, "name", "type invalide (texte attendu)"],
    ["POST", "/api/git/connectors/parse", { url: 5 }, "url", "type invalide (texte attendu)"],
    [
      "POST",
      "/api/git/connectors",
      { provider_type: "github", host: "h", token: 5 },
      "token",
      "type invalide (texte attendu)",
    ],
    ["PUT", "/api/git/connectors/1", { label: 5 }, "label", "type invalide (texte attendu)"],
    ["POST", "/api/routines", { name: 5 }, "name", "type invalide (texte attendu)"],
    ["PUT", "/api/routines/1", { enabled: "oui" }, "enabled", "type invalide (booléen attendu)"],
    ["POST", "/api/routines/1/webhook/filter", { branch: 5 }, "branch", "type invalide (texte attendu)"],
    ["POST", "/api/skills", { name: "a", body: 5 }, "body", "type invalide (texte attendu)"],
    ["PUT", "/api/memory/state/user", { entries: "a" }, "entries", "type invalide (liste attendu)"],
  ];
  it.each(rows)("%s %s", async (method, url, body, field, msg) => {
    const r = await call(method, url, ada, body);
    expect(r.status).toBe(422);
    expect(schemaErreur422.safeParse(r.json).success).toBe(true);
    expect(r.json).toEqual({ detail: [{ type: "invalid_type", loc: ["body", field], msg, input: null }] });
  });
});

describe("voice reply", () => {
  it("the text and `auto` reach the engine; a reply read without a click needs the account's setting", async () => {
    const dir = config.CONFIG_JSON_PATH;
    writeFileSync(
      dir,
      JSON.stringify({
        voice: { enabled: true, stt: { endpoint_url: "http://stt" }, tts: { endpoint_url: "http://tts" } },
      }),
    );
    invalidateConfigCache();
    const t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    await t.base.run(
      "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin, settings_json) VALUES(?,?,?,?,0,?)",
      ["ada", "s", "h", 0, '{"voice_reply_enabled": false}'],
    );
    const read: string[] = [];
    const moteur: MoteurVoix = {
      transcribe: async () => ({ text: "", avg_logprob: null, no_speech_prob: null }),
      synthesize: async (text) => {
        read.push(text);
        return [new Uint8Array([1]), "audio/wav"];
      },
    };
    const app = await appTest({
      familles: [creerFamilleVoix({ base: t.base, moteur })],
      gardes: { session: (req) => void (req.utilisateur = { id: 1, username: "ada" }) },
    });
    try {
      const speak = (body: string) =>
        app.inject({
          method: "POST",
          url: "/api/voice/speak",
          headers: { "content-type": "application/json" },
          payload: body,
        });
      const ok = await speak(JSON.stringify({ text: "Bonjour.", auto: false, extra: 1 }));
      expect([ok.statusCode, ok.headers["content-type"]]).toEqual([200, "audio/wav"]);
      expect(read).toEqual(["Bonjour."]);
      const auto = await speak(JSON.stringify({ text: "Encore.", auto: true }));
      expect([auto.statusCode, auto.json()]).toEqual([
        403,
        { detail: "La réponse vocale est désactivée dans vos paramètres." },
      ]);
      const wrong = await speak(JSON.stringify({ text: 5 }));
      expect([wrong.statusCode, wrong.json()]).toEqual([
        422,
        {
          detail: [
            {
              type: "invalid_type",
              loc: ["body", "text"],
              msg: "type invalide (texte attendu)",
              input: null,
            },
          ],
        },
      ]);
      expect(read).toEqual(["Bonjour."]);
    } finally {
      await app.close();
      await t.fermer();
    }
  });
});
