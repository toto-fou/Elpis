// SPDX-License-Identifier: MIT
/** apps/core/test/feature-routes-http-forms.test.ts — how the user-feature routes (prompts, notifications, git, routines, webhooks, skills, skins, memory, AX, voice) answer the body, field and parameter forms of the HTTP-layer matrix, on the composed core. */
import { writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { config, invalidateConfigCache } from "@elpis/config";
import type { LightMyRequestResponse } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { creerCompte, demarrerCore } from "./contracts/aides";
import type { CoreDeTest } from "./contracts/aides";

let core: CoreDeTest;
let user = "";
let staff = "";
let root = "";

/** Raw bodies every JSON write route is sent: unreadable forms, non-object forms, a non-JSON Content-Type. */
const BODY_FORMS: readonly (readonly [string, string | Buffer, string?])[] = [
  ["empty", ""],
  ["null", "null"],
  ["list", "[]"],
  ["text", '"x"'],
  ["invalid", '{"x":'],
  ["not utf-8", Buffer.from([0x7b, 0x22, 0x78, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d])],
  ["utf-16", Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("{}", "utf16le")])],
  ["nan", '{"x":NaN}'],
  ["lone surrogate", '{"x":"\\ud800"}'],
  ["text/plain", "{}", "text/plain"],
];

/** Path forms of an integer parameter. */
const INT_PATH_FORMS = [
  "abc",
  "%2B1",
  "1.0",
  "%201",
  "1_0",
  "-1",
  "9007199254740993",
  "99999999999999999999",
];
/** Query forms of an integer parameter. */
const INT_QUERY_FORMS = ["5", "%2B5", "5.0", "%205", "1_000", "abc", "", "-5", "99999999999999999999"];
/** Query forms of a boolean parameter. */
const BOOL_QUERY_FORMS = ["true", "TRUE", "1", "yes", "on", "off", "0", "%20true", "maybe", ""];

/** One line per outcome: the status, then the `detail` text, the 422 items (`type loc: msg`) or the reply. */
function summary(r: LightMyRequestResponse): string {
  const type = String(r.headers["content-type"] ?? "");
  const text = r.body.replaceAll(root, "<root>").replace(/\b1[0-9]{9}(?:\.[0-9]+)?\b/gu, "0");
  if (!type.includes("json")) return `${r.statusCode} [${type}] ${text.slice(0, 120)}`;
  const body: unknown = JSON.parse(text);
  if (body !== null && typeof body === "object" && !Array.isArray(body)) {
    const keys = Object.keys(body);
    const detail: unknown = Reflect.get(body, "detail");
    if (keys.length === 1 && typeof detail === "string") return `${r.statusCode} ${detail}`;
    if (keys.length === 1 && Array.isArray(detail))
      return `${r.statusCode} ${detail
        .map((i: { type: string; loc: unknown[]; msg: string }) => `${i.type} ${i.loc.join(".")}: ${i.msg}`)
        .join(" ; ")}`;
  }
  return `${r.statusCode} ${text.slice(0, 200)}`;
}

async function send(
  method: string,
  url: string,
  cookie: string,
  payload?: string | Buffer,
  type = "application/json",
): Promise<string> {
  const headers: Record<string, string> = cookie ? { cookie } : {};
  if (payload !== undefined) headers["content-type"] = type;
  const r = await core.app.inject({
    method: method as "POST",
    url,
    headers,
    ...(payload === undefined ? {} : { payload }),
  });
  return summary(r);
}

/** Every raw body form, then every JSON body given, sent to one route. */
async function bodies(
  method: string,
  url: string,
  rows: Readonly<Record<string, unknown>>,
  cookie = user,
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [name, payload, type] of BODY_FORMS) out[name] = await send(method, url, cookie, payload, type);
  for (const [name, body] of Object.entries(rows))
    out[name] = await send(method, url, cookie, typeof body === "string" ? body : JSON.stringify(body));
  return out;
}

async function forms(
  values: readonly string[],
  call: (value: string) => Promise<string>,
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const v of values) out[v] = await call(v);
  return out;
}

/** A multipart body built from `[name, value, filename?]` parts. */
function multipart(parts: readonly (readonly [string, string, string?])[]): [Buffer, string] {
  const boundary = "feature-forms";
  const chunks = parts.map(([name, value, filename]) =>
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${name}"` +
        (filename === undefined ? "" : `; filename="${filename}"\r\nContent-Type: application/octet-stream`) +
        `\r\n\r\n${value}\r\n`,
    ),
  );
  return [
    Buffer.concat([...chunks, Buffer.from(`--${boundary}--\r\n`)]),
    `multipart/form-data; boundary=${boundary}`,
  ];
}

beforeAll(async () => {
  core = await demarrerCore("main");
  root = dirname(config.USER_SKILLS_DIR);
  writeFileSync(
    config.CONFIG_JSON_PATH,
    JSON.stringify({
      voice: {
        enabled: true,
        stt: { endpoint_url: "http://127.0.0.1:1" },
        tts: { endpoint_url: "http://127.0.0.1:1" },
      },
      skins: { user_custom: true },
    }),
  );
  invalidateConfigCache();
  await creerCompte(core.base, "ada", "mdp-de-ada-1");
  await creerCompte(core.base, "bob", "mdp-de-bob-1");
  await creerCompte(core.base, "root", "mdp-de-root-1", 1);
  user = await core.connecter("ada", "mdp-de-ada-1");
  staff = await core.connecter("root", "mdp-de-root-1");
});

afterAll(async () => {
  await core.fermer();
});

describe("prompts", () => {
  it("POST /api/prompts", async () => {
    expect(
      await bodies("POST", "/api/prompts", {
        ok: { content: "x" },
        "extra key": { content: "x", title: "t", extra: 1 },
        "content absent": {},
        "content null": { content: null },
        "content number": { content: 5 },
        "content blank": { content: "  " },
        "title null": { content: "x", title: null },
        "title number": { content: "x", title: 5 },
      }),
    ).toMatchInlineSnapshot(`
      {
        "content absent": "422 invalid_type body.content: champ requis",
        "content blank": "400 Content required",
        "content null": "422 invalid_type body.content: type invalide (texte attendu)",
        "content number": "422 invalid_type body.content: type invalide (texte attendu)",
        "empty": "422 invalid_type body: champ requis",
        "extra key": "200 {"id":2,"ok":true}",
        "invalid": "400 Corps JSON invalide.",
        "list": "422 invalid_type body: type invalide (objet attendu)",
        "lone surrogate": "400 Corps JSON invalide.",
        "nan": "400 Corps JSON invalide.",
        "not utf-8": "400 Corps JSON invalide.",
        "null": "422 invalid_type body: type invalide (objet attendu)",
        "ok": "200 {"id":1,"ok":true}",
        "text": "422 invalid_type body: type invalide (objet attendu)",
        "text/plain": "422 invalid_type body.content: champ requis",
        "title null": "422 invalid_type body.title: type invalide (texte attendu)",
        "title number": "422 invalid_type body.title: type invalide (texte attendu)",
        "utf-16": "400 Corps JSON invalide.",
      }
    `);
  });

  it("DELETE /api/prompts/:prompt_id", async () => {
    expect(await forms(INT_PATH_FORMS, (id) => send("DELETE", `/api/prompts/${id}`, user)))
      .toMatchInlineSnapshot(`
        {
          "%201": "422 invalid_type path.prompt_id: type invalide (entier attendu)",
          "%2B1": "422 invalid_type path.prompt_id: type invalide (entier attendu)",
          "-1": "404 Prompt not found",
          "1.0": "422 invalid_type path.prompt_id: type invalide (entier attendu)",
          "1_0": "422 invalid_type path.prompt_id: type invalide (entier attendu)",
          "9007199254740993": "422 too_big path.prompt_id: hors bornes",
          "99999999999999999999": "422 too_big path.prompt_id: hors bornes",
          "abc": "422 invalid_type path.prompt_id: type invalide (entier attendu)",
        }
      `);
  });

  it("POST /api/prompts/share", async () => {
    expect(await send("POST", "/api/prompts", user, JSON.stringify({ content: "shared" }))).toBe(
      '200 {"id":3,"ok":true}',
    );
    expect(
      await bodies("POST", "/api/prompts/share", {
        ok: { prompt_id: 3, user_ids: [2] },
        "prompt_id text": { prompt_id: "3", user_ids: [2] },
        "prompt_id 1.0": '{"prompt_id": 3.0, "user_ids": [2]}',
        "prompt_id true": { prompt_id: true, user_ids: [2] },
        "prompt_id 0": { prompt_id: 0, user_ids: [2] },
        "prompt_id absent": { user_ids: [2] },
        "user_ids text": { prompt_id: 3, user_ids: "2" },
        "user_ids float": { prompt_id: 3, user_ids: [2.5] },
        "user_ids numeric text": { prompt_id: 3, user_ids: ["2"] },
        "user_ids empty": { prompt_id: 3, user_ids: [] },
        "user_ids unknown": { prompt_id: 3, user_ids: [99] },
      }),
    ).toMatchInlineSnapshot(`
      {
        "empty": "422 invalid_type body: champ requis",
        "invalid": "400 Corps JSON invalide.",
        "list": "422 invalid_type body: type invalide (objet attendu)",
        "lone surrogate": "400 Corps JSON invalide.",
        "nan": "400 Corps JSON invalide.",
        "not utf-8": "400 Corps JSON invalide.",
        "null": "422 invalid_type body: type invalide (objet attendu)",
        "ok": "200 {"ok":true,"shared_count":1}",
        "prompt_id 0": "400 Données manquantes",
        "prompt_id 1.0": "200 {"ok":true,"shared_count":1}",
        "prompt_id absent": "422 invalid_type body.prompt_id: champ requis",
        "prompt_id text": "422 invalid_type body.prompt_id: type invalide (nombre attendu)",
        "prompt_id true": "422 invalid_type body.prompt_id: type invalide (nombre attendu)",
        "text": "422 invalid_type body: type invalide (objet attendu)",
        "text/plain": "422 invalid_type body.prompt_id: champ requis ; invalid_type body.user_ids: champ requis",
        "user_ids empty": "400 Données manquantes",
        "user_ids float": "422 invalid_type body.user_ids.0: type invalide (entier attendu)",
        "user_ids numeric text": "422 invalid_type body.user_ids.0: type invalide (nombre attendu)",
        "user_ids text": "422 invalid_type body.user_ids: type invalide (liste attendu)",
        "user_ids unknown": "403 Destinataire(s) hors de votre périmètre : [99]",
        "utf-16": "400 Corps JSON invalide.",
      }
    `);
  });

  it("POST /api/prompts/shared/delete-batch", async () => {
    expect(
      await bodies("POST", "/api/prompts/shared/delete-batch", {
        ok: { ids: [1] },
        "ids absent": {},
        "ids null": { ids: null },
        "ids text": { ids: "x" },
        "ids numeric text": { ids: ["1"] },
        "ids float": { ids: [1.5] },
        "ids unsafe": '{"ids": [9007199254740993]}',
      }),
    ).toMatchInlineSnapshot(`
      {
        "empty": "422 invalid_type body: champ requis",
        "ids absent": "200 {"ok":true,"deleted":0}",
        "ids float": "422 invalid_type body.ids.0: type invalide (entier attendu)",
        "ids null": "422 invalid_type body.ids: type invalide (liste attendu)",
        "ids numeric text": "422 invalid_type body.ids.0: type invalide (nombre attendu)",
        "ids text": "422 invalid_type body.ids: type invalide (liste attendu)",
        "ids unsafe": "422 too_big body.ids.0: hors bornes",
        "invalid": "400 Corps JSON invalide.",
        "list": "422 invalid_type body: type invalide (objet attendu)",
        "lone surrogate": "400 Corps JSON invalide.",
        "nan": "400 Corps JSON invalide.",
        "not utf-8": "400 Corps JSON invalide.",
        "null": "422 invalid_type body: type invalide (objet attendu)",
        "ok": "200 {"ok":true,"deleted":0}",
        "text": "422 invalid_type body: type invalide (objet attendu)",
        "text/plain": "200 {"ok":true,"deleted":0}",
        "utf-16": "400 Corps JSON invalide.",
      }
    `);
  });

  it("POST /api/prompt-templates and PUT /api/prompt-templates/:template_id", async () => {
    expect(
      await bodies("POST", "/api/prompt-templates", {
        ok: { name: "a", content: "b" },
        "extra key": { name: "c", content: "b", title: "T", extra: 1 },
        "name absent": { content: "b" },
        "name number": { name: 5, content: "b" },
        "content absent": { name: "d" },
        "content number": { name: "d", content: 5 },
        "title null": { name: "e", content: "b", title: null },
      }),
    ).toMatchInlineSnapshot(`
      {
        "content absent": "422 invalid_type body.content: champ requis",
        "content number": "422 invalid_type body.content: type invalide (texte attendu)",
        "empty": "422 invalid_type body: champ requis",
        "extra key": "200 {"ok":true,"item":{"id":2,"name":"c","title":"T","content":"b","created_at":0,"updated_at":0}}",
        "invalid": "400 Corps JSON invalide.",
        "list": "422 invalid_type body: type invalide (objet attendu)",
        "lone surrogate": "400 Corps JSON invalide.",
        "name absent": "422 invalid_type body.name: champ requis",
        "name number": "422 invalid_type body.name: type invalide (texte attendu)",
        "nan": "400 Corps JSON invalide.",
        "not utf-8": "400 Corps JSON invalide.",
        "null": "422 invalid_type body: type invalide (objet attendu)",
        "ok": "200 {"ok":true,"item":{"id":1,"name":"a","title":"a","content":"b","created_at":0,"updated_at":0}}",
        "text": "422 invalid_type body: type invalide (objet attendu)",
        "text/plain": "422 invalid_type body.name: champ requis ; invalid_type body.content: champ requis",
        "title null": "422 invalid_type body.title: type invalide (texte attendu)",
        "utf-16": "400 Corps JSON invalide.",
      }
    `);
    expect(
      await forms(INT_PATH_FORMS, (id) =>
        send("PUT", `/api/prompt-templates/${id}`, user, JSON.stringify({ name: "a", content: "b" })),
      ),
    ).toMatchInlineSnapshot(`
      {
        "%201": "422 invalid_type path.template_id: type invalide (entier attendu)",
        "%2B1": "422 invalid_type path.template_id: type invalide (entier attendu)",
        "-1": "404 Template introuvable.",
        "1.0": "422 invalid_type path.template_id: type invalide (entier attendu)",
        "1_0": "422 invalid_type path.template_id: type invalide (entier attendu)",
        "9007199254740993": "422 too_big path.template_id: hors bornes",
        "99999999999999999999": "422 too_big path.template_id: hors bornes",
        "abc": "422 invalid_type path.template_id: type invalide (entier attendu)",
      }
    `);
    expect(
      await bodies("PUT", "/api/prompt-templates/1", {
        ok: { name: "a", content: "z" },
        "name number": { name: 5, content: "b" },
      }),
    ).toMatchInlineSnapshot(`
      {
        "empty": "422 invalid_type body: champ requis",
        "invalid": "400 Corps JSON invalide.",
        "list": "422 invalid_type body: type invalide (objet attendu)",
        "lone surrogate": "400 Corps JSON invalide.",
        "name number": "422 invalid_type body.name: type invalide (texte attendu)",
        "nan": "400 Corps JSON invalide.",
        "not utf-8": "400 Corps JSON invalide.",
        "null": "422 invalid_type body: type invalide (objet attendu)",
        "ok": "200 {"ok":true,"item":{"id":1,"name":"a","title":"a","content":"z","created_at":0,"updated_at":0}}",
        "text": "422 invalid_type body: type invalide (objet attendu)",
        "text/plain": "422 invalid_type body.name: champ requis ; invalid_type body.content: champ requis",
        "utf-16": "400 Corps JSON invalide.",
      }
    `);
  });
});

describe("notifications", () => {
  it("query and path parameters", async () => {
    expect(await forms(INT_QUERY_FORMS, (v) => send("GET", `/api/notifications?limit=${v}`, user)))
      .toMatchInlineSnapshot(`
        {
          "": "422 invalid_type query.limit: type invalide (entier attendu)",
          "%205": "422 invalid_type query.limit: type invalide (entier attendu)",
          "%2B5": "422 invalid_type query.limit: type invalide (entier attendu)",
          "-5": "200 {"items":[],"unread":0}",
          "1_000": "422 invalid_type query.limit: type invalide (entier attendu)",
          "5": "200 {"items":[],"unread":0}",
          "5.0": "422 invalid_type query.limit: type invalide (entier attendu)",
          "99999999999999999999": "422 too_big query.limit: hors bornes",
          "abc": "422 invalid_type query.limit: type invalide (entier attendu)",
        }
      `);
    expect(await forms(INT_QUERY_FORMS, (v) => send("GET", `/api/notifications?before=${v}`, user)))
      .toMatchInlineSnapshot(`
        {
          "": "422 invalid_type query.before: type invalide (entier attendu)",
          "%205": "422 invalid_type query.before: type invalide (entier attendu)",
          "%2B5": "422 invalid_type query.before: type invalide (entier attendu)",
          "-5": "200 {"items":[],"unread":0}",
          "1_000": "422 invalid_type query.before: type invalide (entier attendu)",
          "5": "200 {"items":[],"unread":0}",
          "5.0": "422 invalid_type query.before: type invalide (entier attendu)",
          "99999999999999999999": "422 too_big query.before: hors bornes",
          "abc": "422 invalid_type query.before: type invalide (entier attendu)",
        }
      `);
    expect(await send("GET", "/api/notifications?limit=1&limit=abc", user)).toMatchInlineSnapshot(
      `"422 invalid_type query.limit: type invalide (entier attendu)"`,
    );
    expect(await forms(INT_PATH_FORMS, (id) => send("PATCH", `/api/notifications/${id}/read`, user)))
      .toMatchInlineSnapshot(`
        {
          "%201": "422 invalid_type path.notif_id: type invalide (entier attendu)",
          "%2B1": "422 invalid_type path.notif_id: type invalide (entier attendu)",
          "-1": "200 {"ok":true,"unread":0}",
          "1.0": "422 invalid_type path.notif_id: type invalide (entier attendu)",
          "1_0": "422 invalid_type path.notif_id: type invalide (entier attendu)",
          "9007199254740993": "422 too_big path.notif_id: hors bornes",
          "99999999999999999999": "422 too_big path.notif_id: hors bornes",
          "abc": "422 invalid_type path.notif_id: type invalide (entier attendu)",
        }
      `);
  });
});

describe("git", () => {
  it("POST /api/git/connectors/parse", async () => {
    expect(
      await bodies("POST", "/api/git/connectors/parse", {
        ok: { url: "https://github.com/a/b" },
        "url absent": {},
        "url null": { url: null },
        "url number": { url: 5 },
        "provider_type number": { url: "https://github.com/a/b", provider_type: 5 },
      }),
    ).toMatchInlineSnapshot(`
      {
        "empty": "422 invalid_type body: champ requis",
        "invalid": "400 Corps JSON invalide.",
        "list": "422 invalid_type body: type invalide (objet attendu)",
        "lone surrogate": "400 Corps JSON invalide.",
        "nan": "400 Corps JSON invalide.",
        "not utf-8": "400 Corps JSON invalide.",
        "null": "422 invalid_type body: type invalide (objet attendu)",
        "ok": "200 {"ok":true,"host":"github.com","path":"a/b","detected_provider_type":"github","api_base":"https://api.github.com","scheme":"https"}",
        "provider_type number": "422 invalid_type body.provider_type: type invalide (texte attendu)",
        "text": "422 invalid_type body: type invalide (objet attendu)",
        "text/plain": "200 {"ok":false}",
        "url absent": "200 {"ok":false}",
        "url null": "200 {"ok":false}",
        "url number": "422 invalid_type body.url: type invalide (texte attendu)",
        "utf-16": "400 Corps JSON invalide.",
      }
    `);
  });

  it("POST /api/git/connectors and PUT /api/git/connectors/:cid", async () => {
    const base = { provider_type: "github", host: "github.com", token: "tok" };
    expect(
      await bodies("POST", "/api/git/connectors", {
        ok: base,
        "extra key": { ...base, host: "gitlab.example", provider_type: "gitlab", extra: 1 },
        "provider_type number": { ...base, provider_type: 5 },
        "host number": { ...base, host: 5 },
        "token number": { ...base, token: 5 },
        "token absent": { provider_type: "github", host: "github.com" },
        "path null": { ...base, host: "a.example", path: null },
        "path number": { ...base, host: "b.example", path: 5 },
        "label null": { ...base, host: "c.example", label: null },
        "api_base number": { ...base, host: "d.example", api_base: 5 },
      }),
    ).toMatchInlineSnapshot(`
      {
        "api_base number": "422 invalid_type body.api_base: type invalide (texte attendu)",
        "empty": "422 invalid_type body: champ requis",
        "extra key": "200 {"ok":true,"id":2}",
        "host number": "422 invalid_type body.host: type invalide (texte attendu)",
        "invalid": "400 Corps JSON invalide.",
        "label null": "200 {"ok":true,"id":4}",
        "list": "422 invalid_type body: type invalide (objet attendu)",
        "lone surrogate": "400 Corps JSON invalide.",
        "nan": "400 Corps JSON invalide.",
        "not utf-8": "400 Corps JSON invalide.",
        "null": "422 invalid_type body: type invalide (objet attendu)",
        "ok": "200 {"ok":true,"id":1}",
        "path null": "200 {"ok":true,"id":3}",
        "path number": "422 invalid_type body.path: type invalide (texte attendu)",
        "provider_type number": "422 invalid_type body.provider_type: type invalide (texte attendu)",
        "text": "422 invalid_type body: type invalide (objet attendu)",
        "text/plain": "422 invalid_type body.provider_type: champ requis ; invalid_type body.host: champ requis ; invalid_type body.token: champ requis",
        "token absent": "422 invalid_type body.token: champ requis",
        "token number": "422 invalid_type body.token: type invalide (texte attendu)",
        "utf-16": "400 Corps JSON invalide.",
      }
    `);
    expect(
      await forms(INT_PATH_FORMS, (id) =>
        send("PUT", `/api/git/connectors/${id}`, user, JSON.stringify({ label: "x" })),
      ),
    ).toMatchInlineSnapshot(`
      {
        "%201": "422 invalid_type path.cid: type invalide (entier attendu)",
        "%2B1": "422 invalid_type path.cid: type invalide (entier attendu)",
        "-1": "404 Account not found or nothing to change",
        "1.0": "422 invalid_type path.cid: type invalide (entier attendu)",
        "1_0": "422 invalid_type path.cid: type invalide (entier attendu)",
        "9007199254740993": "422 too_big path.cid: hors bornes",
        "99999999999999999999": "422 too_big path.cid: hors bornes",
        "abc": "422 invalid_type path.cid: type invalide (entier attendu)",
      }
    `);
    expect(
      await bodies("PUT", "/api/git/connectors/1", {
        ok: { label: "renamed" },
        "label number": { label: 5 },
        "label null": { label: null },
        "token number": { token: 5 },
        "path null": { path: null },
        "host null": { host: null },
      }),
    ).toMatchInlineSnapshot(`
      {
        "empty": "422 invalid_type body: champ requis",
        "host null": "200 {"ok":true}",
        "invalid": "400 Corps JSON invalide.",
        "label null": "200 {"ok":true}",
        "label number": "422 invalid_type body.label: type invalide (texte attendu)",
        "list": "422 invalid_type body: type invalide (objet attendu)",
        "lone surrogate": "400 Corps JSON invalide.",
        "nan": "400 Corps JSON invalide.",
        "not utf-8": "400 Corps JSON invalide.",
        "null": "422 invalid_type body: type invalide (objet attendu)",
        "ok": "200 {"ok":true}",
        "path null": "404 Account not found or nothing to change",
        "text": "422 invalid_type body: type invalide (objet attendu)",
        "text/plain": "404 Account not found or nothing to change",
        "token number": "422 invalid_type body.token: type invalide (texte attendu)",
        "utf-16": "400 Corps JSON invalide.",
      }
    `);
  });
});

describe("routines", () => {
  it("POST /api/routines", async () => {
    expect(
      await bodies("POST", "/api/routines", {
        ok: { name: "A" },
        "extra key": { name: "A", extra: 1 },
        "name absent": {},
        "name null": { name: null },
        "name number": { name: 5 },
        "cron_expr null": { name: "A", cron_expr: null },
        "cron number": { name: "A", cron: 5 },
        "model null": { name: "A", model: null },
        "model number": { name: "A", model: 5 },
        "system_prompt null": { name: "A", system_prompt: null },
        "connector_id empty text": { name: "A", connector_id: "" },
        "connector_id zero text": { name: "A", connector_id: "0" },
        "connector_id false": { name: "A", connector_id: false },
        "connector_id spaced": { name: "A", connector_id: " 5 " },
        "trigger_after_id text": { name: "A", trigger_after_id: "1" },
        "trigger_after_id 1_0": { name: "A", trigger_after_id: "1_0" },
        "trigger_after_id float": { name: "A", trigger_after_id: 2.5 },
        "trigger_after_id true": { name: "A", trigger_after_id: true },
        "trigger_after_id unsafe text": { name: "A", trigger_after_id: "99999999999999999999" },
        "trigger_after_id unsafe": '{"name": "A", "trigger_after_id": 99999999999999999999}',
        "trigger_after_on spaced": { name: "A", trigger_after_on: " Always " },
        "trigger_after_on number": { name: "A", trigger_after_on: 1 },
        "trigger_after_on null": { name: "A", trigger_after_on: null },
        "thinking_mode 0": { name: "A", thinking_mode: 0 },
        "thinking_mode text": { name: "A", thinking_mode: "x" },
        "thinking_mode null": { name: "A", thinking_mode: null },
        "enabled null": { name: "A", enabled: null },
        "enabled empty text": { name: "A", enabled: "" },
        "mcp_servers null": { name: "A", mcp_servers: null },
        "mcp_servers text": { name: "A", mcp_servers: "x" },
        "mcp_servers item number": { name: "A", mcp_servers: [1] },
        "mcp_servers id number": { name: "A", mcp_servers: [{ id: 5, name: "n", shared: 1 }] },
        "skills null": { name: "A", skills: null },
        "skills text": { name: "A", skills: "a" },
        "skills item number": { name: "A", skills: [1] },
        "runs_keep text": { name: "A", runs_keep: " 5 " },
        "runs_keep 2.0": '{"name": "A", "runs_keep": 2.0}',
        "runs_keep true": { name: "A", runs_keep: true },
        "runs_keep empty text": { name: "A", runs_keep: "" },
        "runs_keep plus text": { name: "A", runs_keep: "+5" },
        "notify_keep huge": '{"name": "A", "notify_keep": 1000000000000000000000000000000}',
        "notify_on upper": { name: "A", notify_on: "ALL" },
        "notify_on number": { name: "A", notify_on: 3 },
        "agents_enabled list": { name: "A", agents_enabled: [1] },
      }),
    ).toMatchInlineSnapshot(`
      {
        "agents_enabled list": "200 {"id":20,"ok":true}",
        "connector_id empty text": "200 {"id":6,"ok":true}",
        "connector_id false": "422 invalid_union body.connector_id: valeur invalide",
        "connector_id spaced": "400 connector_id invalide",
        "connector_id zero text": "200 {"id":7,"ok":true}",
        "cron number": "422 invalid_type body.cron: type invalide (texte attendu)",
        "cron_expr null": "200 {"id":3,"ok":true}",
        "empty": "422 invalid_type body: champ requis",
        "enabled empty text": "422 invalid_type body.enabled: type invalide (booléen attendu)",
        "enabled null": "200 {"id":12,"ok":true}",
        "extra key": "200 {"id":2,"ok":true}",
        "invalid": "400 Corps JSON invalide.",
        "list": "422 invalid_type body: type invalide (objet attendu)",
        "lone surrogate": "400 Corps JSON invalide.",
        "mcp_servers id number": "200 {"id":14,"ok":true}",
        "mcp_servers item number": "422 invalid_type body.mcp_servers.0: type invalide (objet attendu)",
        "mcp_servers null": "200 {"id":13,"ok":true}",
        "mcp_servers text": "422 invalid_type body.mcp_servers: type invalide (liste attendu)",
        "model null": "200 {"id":4,"ok":true}",
        "model number": "422 invalid_type body.model: type invalide (texte attendu)",
        "name absent": "422 invalid_type body.name: champ requis",
        "name null": "422 invalid_type body.name: type invalide (texte attendu)",
        "name number": "422 invalid_type body.name: type invalide (texte attendu)",
        "nan": "400 Corps JSON invalide.",
        "not utf-8": "400 Corps JSON invalide.",
        "notify_keep huge": "422 too_big body.notify_keep: hors bornes",
        "notify_on number": "422 invalid_type body.notify_on: type invalide (texte attendu)",
        "notify_on upper": "200 {"id":19,"ok":true}",
        "null": "422 invalid_type body: type invalide (objet attendu)",
        "ok": "200 {"id":1,"ok":true}",
        "runs_keep 2.0": "200 {"id":17,"ok":true}",
        "runs_keep empty text": "200 {"id":18,"ok":true}",
        "runs_keep plus text": "400 runs_keep : entier attendu",
        "runs_keep text": "200 {"id":16,"ok":true}",
        "runs_keep true": "422 invalid_union body.runs_keep: valeur invalide",
        "skills item number": "422 invalid_type body.skills.0: type invalide (texte attendu)",
        "skills null": "200 {"id":15,"ok":true}",
        "skills text": "422 invalid_type body.skills: type invalide (liste attendu)",
        "system_prompt null": "200 {"id":5,"ok":true}",
        "text": "422 invalid_type body: type invalide (objet attendu)",
        "text/plain": "422 invalid_type body.name: champ requis",
        "thinking_mode 0": "422 invalid_type body.thinking_mode: type invalide (booléen attendu)",
        "thinking_mode null": "200 {"id":11,"ok":true}",
        "thinking_mode text": "422 invalid_type body.thinking_mode: type invalide (booléen attendu)",
        "trigger_after_id 1_0": "400 trigger_after_id invalide",
        "trigger_after_id float": "422 invalid_union body.trigger_after_id: valeur invalide",
        "trigger_after_id text": "200 {"id":8,"ok":true}",
        "trigger_after_id true": "422 invalid_union body.trigger_after_id: valeur invalide",
        "trigger_after_id unsafe": "422 too_big body.trigger_after_id: hors bornes",
        "trigger_after_id unsafe text": "400 trigger_after_id invalide",
        "trigger_after_on null": "200 {"id":10,"ok":true}",
        "trigger_after_on number": "422 invalid_type body.trigger_after_on: type invalide (texte attendu)",
        "trigger_after_on spaced": "200 {"id":9,"ok":true}",
        "utf-16": "400 Corps JSON invalide.",
      }
    `);
  });

  it("PUT /api/routines/:routine_id and the runs parameters", async () => {
    expect(await forms(INT_PATH_FORMS, (id) => send("PUT", `/api/routines/${id}`, user, JSON.stringify({}))))
      .toMatchInlineSnapshot(`
        {
          "%201": "422 invalid_type path.routine_id: type invalide (entier attendu)",
          "%2B1": "422 invalid_type path.routine_id: type invalide (entier attendu)",
          "-1": "404 Routine introuvable",
          "1.0": "422 invalid_type path.routine_id: type invalide (entier attendu)",
          "1_0": "422 invalid_type path.routine_id: type invalide (entier attendu)",
          "9007199254740993": "422 too_big path.routine_id: hors bornes",
          "99999999999999999999": "422 too_big path.routine_id: hors bornes",
          "abc": "422 invalid_type path.routine_id: type invalide (entier attendu)",
        }
      `);
    expect(
      await bodies("PUT", "/api/routines/1", {
        ok: { name: "B" },
        "name null": { name: null },
        "enabled 1": { enabled: 1 },
        "thinking_mode null": { thinking_mode: null },
        "model empty": { model: "" },
        "connector_id empty text": { connector_id: "" },
        "runs_keep 2.0": '{"runs_keep": 2.0}',
        "mcp_servers null": { mcp_servers: null },
        "agents_enabled list": { agents_enabled: [1] },
      }),
    ).toMatchInlineSnapshot(`
      {
        "agents_enabled list": "200 {"ok":true}",
        "connector_id empty text": "200 {"ok":true}",
        "empty": "422 invalid_type body: champ requis",
        "enabled 1": "422 invalid_type body.enabled: type invalide (booléen attendu)",
        "invalid": "400 Corps JSON invalide.",
        "list": "422 invalid_type body: type invalide (objet attendu)",
        "lone surrogate": "400 Corps JSON invalide.",
        "mcp_servers null": "200 {"ok":true}",
        "model empty": "200 {"ok":true}",
        "name null": "422 invalid_type body.name: type invalide (texte attendu)",
        "nan": "400 Corps JSON invalide.",
        "not utf-8": "400 Corps JSON invalide.",
        "null": "422 invalid_type body: type invalide (objet attendu)",
        "ok": "200 {"ok":true}",
        "runs_keep 2.0": "200 {"ok":true}",
        "text": "422 invalid_type body: type invalide (objet attendu)",
        "text/plain": "200 {"ok":true}",
        "thinking_mode null": "200 {"ok":true}",
        "utf-16": "400 Corps JSON invalide.",
      }
    `);
    expect(
      await forms(INT_QUERY_FORMS, (v) => send("GET", `/api/routines/1/runs?limit=${v}&offset=${v}`, user)),
    ).toMatchInlineSnapshot(`
      {
        "": "422 invalid_type query.limit: type invalide (entier attendu) ; invalid_type query.offset: type invalide (entier attendu)",
        "%205": "422 invalid_type query.limit: type invalide (entier attendu) ; invalid_type query.offset: type invalide (entier attendu)",
        "%2B5": "422 invalid_type query.limit: type invalide (entier attendu) ; invalid_type query.offset: type invalide (entier attendu)",
        "-5": "200 {"items":[]}",
        "1_000": "422 invalid_type query.limit: type invalide (entier attendu) ; invalid_type query.offset: type invalide (entier attendu)",
        "5": "200 {"items":[]}",
        "5.0": "422 invalid_type query.limit: type invalide (entier attendu) ; invalid_type query.offset: type invalide (entier attendu)",
        "99999999999999999999": "422 too_big query.limit: hors bornes ; too_big query.offset: hors bornes",
        "abc": "422 invalid_type query.limit: type invalide (entier attendu) ; invalid_type query.offset: type invalide (entier attendu)",
      }
    `);
  });

  it("POST /api/routines/:routine_id/webhook/filter", async () => {
    expect(
      await bodies("POST", "/api/routines/1/webhook/filter", {
        ok: { events: ["Push"], branch: "main", repo: "a/b" },
        "events absent": {},
        "events null": { events: null },
        "events text": { events: "push" },
        "events item kinds": { events: [1, true, null, "", "x"] },
        "branch number": { branch: 5 },
        "repo list": { repo: ["a"] },
        "branch null": { branch: null },
      }),
    ).toMatchInlineSnapshot(`
      {
        "branch null": "200 {"ok":true,"webhook_filter":{"events":[],"branch":"","repo":""}}",
        "branch number": "422 invalid_type body.branch: type invalide (texte attendu)",
        "empty": "422 invalid_type body: champ requis",
        "events absent": "200 {"ok":true,"webhook_filter":{"events":[],"branch":"","repo":""}}",
        "events item kinds": "422 invalid_type body.events.0: type invalide (texte attendu) ; invalid_type body.events.1: type invalide (texte attendu) ; invalid_type body.events.2: type invalide (texte attendu)",
        "events null": "200 {"ok":true,"webhook_filter":{"events":[],"branch":"","repo":""}}",
        "events text": "422 invalid_type body.events: type invalide (liste attendu)",
        "invalid": "400 Corps JSON invalide.",
        "list": "422 invalid_type body: type invalide (objet attendu)",
        "lone surrogate": "400 Corps JSON invalide.",
        "nan": "400 Corps JSON invalide.",
        "not utf-8": "400 Corps JSON invalide.",
        "null": "422 invalid_type body: type invalide (objet attendu)",
        "ok": "200 {"ok":true,"webhook_filter":{"events":["push"],"branch":"main","repo":"a/b"}}",
        "repo list": "422 invalid_type body.repo: type invalide (texte attendu)",
        "text": "422 invalid_type body: type invalide (objet attendu)",
        "text/plain": "200 {"ok":true,"webhook_filter":{"events":[],"branch":"","repo":""}}",
        "utf-16": "400 Corps JSON invalide.",
      }
    `);
  });

  it("POST /api/webhooks/routines/:routine_id (outside senders)", async () => {
    expect(
      await forms([...INT_PATH_FORMS, "1?token=", "1?token=a&token=b"], (id) =>
        send("POST", `/api/webhooks/routines/${id}`, "", "{}"),
      ),
    ).toMatchInlineSnapshot(`
      {
        "%201": "422 invalid_type path.routine_id: type invalide (entier attendu)",
        "%2B1": "422 invalid_type path.routine_id: type invalide (entier attendu)",
        "-1": "202 {"ok":true}",
        "1.0": "422 invalid_type path.routine_id: type invalide (entier attendu)",
        "1?token=": "202 {"ok":true}",
        "1?token=a&token=b": "202 {"ok":true}",
        "1_0": "422 invalid_type path.routine_id: type invalide (entier attendu)",
        "9007199254740993": "202 {"ok":true}",
        "99999999999999999999": "202 {"ok":true}",
        "abc": "422 invalid_type path.routine_id: type invalide (entier attendu)",
      }
    `);
    expect(await send("POST", "/api/webhooks/routines/1", "", "[".repeat(1500))).toMatchInlineSnapshot(
      `"202 {"ok":true}"`,
    );
  });
});

describe("skills", () => {
  it("query parameters", async () => {
    expect(
      await forms(["user", "USER", "%20user%20", "x", ""], (v) =>
        send("GET", `/api/skills?scope=${v}`, user),
      ),
    ).toMatchInlineSnapshot(`
      {
        "": "200 {"skills":[],"count":0}",
        "%20user%20": "200 {"skills":[],"count":0}",
        "USER": "200 {"skills":[],"count":0}",
        "user": "200 {"skills":[],"count":0}",
        "x": "400 scope doit être user, learned ou global",
      }
    `);
    expect(await send("GET", "/api/skills/file", user)).toMatchInlineSnapshot(
      `"422 invalid_type query.id: champ requis"`,
    );
    expect(await send("GET", "/api/skills/none?scope=x", user)).toMatchInlineSnapshot(
      `"400 scope doit être user, learned ou global"`,
    );
    expect(await send("DELETE", "/api/skills/none", user)).toMatchInlineSnapshot(
      `"404 skill introuvable : none"`,
    );
  });

  it("POST /api/skills and PUT /api/skills/:name", async () => {
    expect(
      await bodies("POST", "/api/skills", {
        ok: { name: "a", body: "b" },
        "extra key": { name: "a2", body: "b", extra: 1 },
        "name number": { name: 5, body: "b" },
        "name null": { name: null, body: "b" },
        "body number": { name: "c", body: 5 },
        "tags text": { name: "d", body: "b", tags: "x, y" },
        "tags item number": { name: "e", body: "b", tags: ["x", 1] },
        "scope number": { name: "f", body: "b", scope: 5 },
        "scope spaced": { name: "g", body: "b", scope: " USER " },
        "scope null": { name: "h", body: "b", scope: null },
        "description number": { name: "i", body: "b", description: 5 },
        "domain null": { name: "j", body: "b", domain: null },
        "raw_md number": { name: "k", body: "b", raw_md: 5 },
        "raw_md ok": { raw_md: "---\nname: l\n---\nbody" },
        "filename number": { raw_md: "body only", filename: 5 },
      }),
    ).toMatchInlineSnapshot(`
      {
        "body number": "422 invalid_type body.body: type invalide (texte attendu)",
        "description number": "422 invalid_type body.description: type invalide (texte attendu)",
        "domain null": "200 {"ok":true,"name":"j","path":"<root>/user_skills/ada/j/SKILL.md","source":"user"}",
        "empty": "422 invalid_type body: champ requis",
        "extra key": "200 {"ok":true,"name":"a2","path":"<root>/user_skills/ada/a2/SKILL.md","source":"user"}",
        "filename number": "422 invalid_type body.filename: type invalide (texte attendu)",
        "invalid": "400 Corps JSON invalide.",
        "list": "422 invalid_type body: type invalide (objet attendu)",
        "lone surrogate": "400 Corps JSON invalide.",
        "name null": "400 champ 'name' requis",
        "name number": "422 invalid_type body.name: type invalide (texte attendu)",
        "nan": "400 Corps JSON invalide.",
        "not utf-8": "400 Corps JSON invalide.",
        "null": "422 invalid_type body: type invalide (objet attendu)",
        "ok": "200 {"ok":true,"name":"a","path":"<root>/user_skills/ada/a/SKILL.md","source":"user"}",
        "raw_md number": "422 invalid_type body.raw_md: type invalide (texte attendu)",
        "raw_md ok": "200 {"ok":true,"name":"l","path":"<root>/user_skills/ada/l/SKILL.md","source":"user"}",
        "scope null": "200 {"ok":true,"name":"h","path":"<root>/user_skills/ada/h/SKILL.md","source":"user"}",
        "scope number": "422 invalid_type body.scope: type invalide (texte attendu)",
        "scope spaced": "200 {"ok":true,"name":"g","path":"<root>/user_skills/ada/g/SKILL.md","source":"user"}",
        "tags item number": "422 invalid_union body.tags: valeur invalide",
        "tags text": "200 {"ok":true,"name":"d","path":"<root>/user_skills/ada/d/SKILL.md","source":"user"}",
        "text": "422 invalid_type body: type invalide (objet attendu)",
        "text/plain": "400 champ 'name' requis",
        "utf-16": "400 Corps JSON invalide.",
      }
    `);
    expect(
      await bodies("PUT", "/api/skills/a", {
        ok: { body: "changed" },
        "name number": { name: 5, body: "b" },
        "body absent": {},
      }),
    ).toMatchInlineSnapshot(`
      {
        "body absent": "400 champ 'body' requis",
        "empty": "422 invalid_type body: champ requis",
        "invalid": "400 Corps JSON invalide.",
        "list": "422 invalid_type body: type invalide (objet attendu)",
        "lone surrogate": "400 Corps JSON invalide.",
        "name number": "422 invalid_type body.name: type invalide (texte attendu)",
        "nan": "400 Corps JSON invalide.",
        "not utf-8": "400 Corps JSON invalide.",
        "null": "422 invalid_type body: type invalide (objet attendu)",
        "ok": "200 {"ok":true,"name":"a","path":"<root>/user_skills/ada/a/SKILL.md","source":"user"}",
        "text": "422 invalid_type body: type invalide (objet attendu)",
        "text/plain": "400 champ 'body' requis",
        "utf-16": "400 Corps JSON invalide.",
      }
    `);
  });

  it("POST /api/skills/promote", async () => {
    expect(
      await bodies(
        "POST",
        "/api/skills/promote",
        { "name absent": {}, "name number": { name: 5 }, unknown: { name: "none" } },
        staff,
      ),
    ).toMatchInlineSnapshot(`
      {
        "empty": "422 invalid_type body: champ requis",
        "invalid": "400 Corps JSON invalide.",
        "list": "422 invalid_type body: type invalide (objet attendu)",
        "lone surrogate": "400 Corps JSON invalide.",
        "name absent": "422 invalid_type body.name: champ requis",
        "name number": "422 invalid_type body.name: type invalide (texte attendu)",
        "nan": "400 Corps JSON invalide.",
        "not utf-8": "400 Corps JSON invalide.",
        "null": "422 invalid_type body: type invalide (objet attendu)",
        "text": "422 invalid_type body: type invalide (objet attendu)",
        "text/plain": "422 invalid_type body.name: champ requis",
        "unknown": "409 skill learned introuvable : none",
        "utf-16": "400 Corps JSON invalide.",
      }
    `);
  });

  it("multipart imports", async () => {
    const post = async (
      url: string,
      parts: readonly (readonly [string, string, string?])[],
    ): Promise<string> => {
      const [payload, type] = multipart(parts);
      return send("POST", url, user, payload, type);
    };
    expect({
      "no file": await post("/api/skills/import", [["x", "1"]]),
      "file as text": await post("/api/skills/import", [["file", "zip"]]),
      "not a zip": await post("/api/skills/import", [["file", "zip", "a.zip"]]),
      "scope x": await post("/api/skills/import?scope=x", [["file", "zip", "a.zip"]]),
      "overwrite maybe": await post("/api/skills/import?overwrite=maybe", [["file", "zip", "a.zip"]]),
      "overwrite maybe, no file": await post("/api/skills/import?overwrite=maybe", []),
      "not multipart": await send("POST", "/api/skills/import", user, "{}"),
      "folder empty": await post("/api/skills/import-folder", []),
      "folder paths as files": await post("/api/skills/import-folder", [
        ["files", "x", "a.md"],
        ["paths", "p", "p.txt"],
      ]),
      "folder files as text": await post("/api/skills/import-folder", [
        ["files", "x"],
        ["paths", "a.md"],
      ]),
      "folder mismatched": await post("/api/skills/import-folder", [["files", "x", "a.md"]]),
    }).toMatchInlineSnapshot(`
      {
        "file as text": "422 invalid_type body.file: type invalide (objet attendu)",
        "folder empty": "422 invalid_type body.files: champ requis ; invalid_type body.paths: champ requis",
        "folder files as text": "422 invalid_type body.files.0: type invalide (objet attendu)",
        "folder mismatched": "422 invalid_type body.paths: champ requis",
        "folder paths as files": "422 invalid_type body.paths.0: type invalide (texte attendu)",
        "no file": "422 invalid_type body.file: champ requis",
        "not a zip": "400 fichier invalide : ce n'est pas une archive .zip",
        "not multipart": "422 invalid_type body.file: champ requis",
        "overwrite maybe": "422 invalid_type query.overwrite: type invalide (booléen attendu)",
        "overwrite maybe, no file": "422 invalid_type query.overwrite: type invalide (booléen attendu)",
        "scope x": "400 scope doit être user, learned ou global",
      }
    `);
    expect(
      await forms(BOOL_QUERY_FORMS, (v) =>
        post(`/api/skills/import?overwrite=${v}`, [["file", "zip", "a.zip"]]),
      ),
    ).toMatchInlineSnapshot(`
      {
        "": "422 invalid_type query.overwrite: type invalide (booléen attendu)",
        "%20true": "422 invalid_type query.overwrite: type invalide (booléen attendu)",
        "0": "400 fichier invalide : ce n'est pas une archive .zip",
        "1": "400 fichier invalide : ce n'est pas une archive .zip",
        "TRUE": "400 fichier invalide : ce n'est pas une archive .zip",
        "maybe": "422 invalid_type query.overwrite: type invalide (booléen attendu)",
        "off": "400 fichier invalide : ce n'est pas une archive .zip",
        "on": "400 fichier invalide : ce n'est pas une archive .zip",
        "true": "400 fichier invalide : ce n'est pas une archive .zip",
        "yes": "400 fichier invalide : ce n'est pas une archive .zip",
      }
    `);
  });
});

describe("personal skins", () => {
  const light = {
    "--app-bg": "#f1f5f9",
    "--surface": "#ffffff",
    "--text-900": "#0f172a",
    "--text-600": "#475569",
    "--border": "#e2e8f0",
    "--accent": "#2563eb",
    "--rail-bg": "#0f172a",
    "--rail-text": "#cbd5e1",
  };
  const dark = {
    "--app-bg": "#1e1e1e",
    "--surface": "#252526",
    "--text-900": "#f8fafc",
    "--text-600": "#cbd5e1",
    "--border": "rgba(255, 255, 255, 0.10)",
    "--accent": "#60a5fa",
    "--rail-bg": "#0b1120",
    "--rail-text": "#cbd5e1",
  };
  const skin = { id: "ardoise-perso", label: "Ardoise", tokens: { light, dark } };
  it("POST /api/skins/perso/verifier and POST /api/skins/perso", async () => {
    const verify = await bodies("POST", "/api/skins/perso/verifier", {
      "overwrite text": { ...skin, overwrite: "yes" },
      "overwrite null": { ...skin, overwrite: null },
      "unknown key": { ...skin, extra: 1 },
    });
    expect(Object.fromEntries(Object.entries(verify).map(([k, v]) => [k, v.slice(0, 160)])))
      .toMatchInlineSnapshot(`
        {
          "empty": "422 invalid_type body: champ requis",
          "invalid": "400 Corps JSON invalide.",
          "list": "200 {"ok":false,"erreurs":["Habillage : objet JSON attendu."],"avertissements":[],"contrastes":[],"css":""}",
          "lone surrogate": "400 Corps JSON invalide.",
          "nan": "400 Corps JSON invalide.",
          "not utf-8": "400 Corps JSON invalide.",
          "null": "200 {"ok":false,"erreurs":["Habillage : objet JSON attendu."],"avertissements":[],"contrastes":[],"css":""}",
          "overwrite null": "422 invalid_type body.overwrite: type invalide (booléen attendu)",
          "overwrite text": "422 invalid_type body.overwrite: type invalide (booléen attendu)",
          "text": "200 {"ok":false,"erreurs":["Habillage : objet JSON attendu."],"avertissements":[],"contrastes":[],"css":""}",
          "text/plain": "200 {"ok":false,"erreurs":["tokens : objet {light, dark} attendu.","Jetons clairs requis manquants : --app-bg, --surface, --text-900, --text-600, --border, --ac",
          "unknown key": "200 {"ok":false,"erreurs":["Clé « extra » inconnue."],"avertissements":[],"contrastes":[],"css":""}",
          "utf-16": "400 Corps JSON invalide.",
        }
      `);
    const save = await bodies("POST", "/api/skins/perso", {
      ok: skin,
      "overwrite text": { ...skin, overwrite: "yes" },
      "overwrite true": { ...skin, overwrite: true },
    });
    expect(Object.fromEntries(Object.entries(save).map(([k, v]) => [k, v.slice(0, 160)])))
      .toMatchInlineSnapshot(`
        {
          "empty": "422 invalid_type body: champ requis",
          "invalid": "400 Corps JSON invalide.",
          "list": "400 {"detail":{"ok":false,"erreurs":["Habillage : objet JSON attendu."],"avertissements":[],"contrastes":[],"css":""}}",
          "lone surrogate": "400 Corps JSON invalide.",
          "nan": "400 Corps JSON invalide.",
          "not utf-8": "400 Corps JSON invalide.",
          "null": "400 {"detail":{"ok":false,"erreurs":["Habillage : objet JSON attendu."],"avertissements":[],"contrastes":[],"css":""}}",
          "ok": "200 {"ok":true,"remplace":false,"skin":{"id":"ardoise-perso","label":"Ardoise","desc":"","darkBase":false,"sw":["#0f172a","#f1f5f9","#2563eb"],"builtin":false,"",
          "overwrite text": "422 invalid_type body.overwrite: type invalide (booléen attendu)",
          "overwrite true": "200 {"ok":true,"remplace":true,"skin":{"id":"ardoise-perso","label":"Ardoise","desc":"","darkBase":false,"sw":["#0f172a","#f1f5f9","#2563eb"],"builtin":false,"p",
          "text": "400 {"detail":{"ok":false,"erreurs":["Habillage : objet JSON attendu."],"avertissements":[],"contrastes":[],"css":""}}",
          "text/plain": "400 {"detail":{"ok":false,"erreurs":["tokens : objet {light, dark} attendu.","Jetons clairs requis manquants : --app-bg, --surface, --text-900, --text-600, --bo",
          "utf-16": "400 Corps JSON invalide.",
        }
      `);
  });
});

describe("memory", () => {
  it("PUT /api/memory/state/:kind and the parameters", async () => {
    const put = await bodies("PUT", "/api/memory/state/user", {
      ok: { entries: ["a"] },
      "extra key": { entries: ["b"], extra: 1 },
      "entries absent": {},
      "entries text": { entries: "a" },
      "entries item kinds": { entries: ["c", 5, null, true, 1.5, { x: 1 }, " d "] },
      "entries empty": { entries: [] },
    });
    expect(
      Object.fromEntries(Object.entries(put).map(([k, v]) => [k, v.replace(/"last_modified":[0-9.]+/u, "")])),
    ).toMatchInlineSnapshot(`
      {
        "empty": "422 invalid_type body: champ requis",
        "entries absent": "422 invalid_type body.entries: champ requis",
        "entries empty": "200 {"ok":true,"state":{"exists":false,"path":"<root>/sandboxes/ada/memory/USER.md","limit":1375,"chars":0,"usage_pct":0,"entries":[],"entry_ids":[],"last_modified":null}}",
        "entries item kinds": "422 invalid_type body.entries.1: type invalide (texte attendu) ; invalid_type body.entries.2: type invalide (texte attendu) ; invalid_type body.entries.3: type invalide (texte attendu) ; invalid_type body.entries.4: type invalide (texte attendu) ; invalid_type body.entries.5: type invalide (texte attendu)",
        "entries text": "422 invalid_type body.entries: type invalide (liste attendu)",
        "extra key": "200 {"ok":true,"state":{"exists":true,"path":"<root>/sandboxes/ada/memory/USER.md","limit":1375,"chars":1,"usage_pct":0.1,"n_entries":1,"entries":["b"],"entry_ids":["e9d7"],}}",
        "invalid": "400 Corps JSON invalide.",
        "list": "422 invalid_type body: type invalide (objet attendu)",
        "lone surrogate": "400 Corps JSON invalide.",
        "nan": "400 Corps JSON invalide.",
        "not utf-8": "400 Corps JSON invalide.",
        "null": "422 invalid_type body: type invalide (objet attendu)",
        "ok": "200 {"ok":true,"state":{"exists":true,"path":"<root>/sandboxes/ada/memory/USER.md","limit":1375,"chars":1,"usage_pct":0.1,"n_entries":1,"entries":["a"],"entry_ids":["86f7"],}}",
        "text": "422 invalid_type body: type invalide (objet attendu)",
        "text/plain": "422 invalid_type body.entries: champ requis",
        "utf-16": "400 Corps JSON invalide.",
      }
    `);
    expect(await send("PUT", "/api/memory/state/x", user, "{}")).toMatchInlineSnapshot(
      `"404 magasin inconnu"`,
    );
    expect(
      await forms(INT_QUERY_FORMS, async (v) =>
        (await send("GET", `/api/memory/audit?limit=${v}`, user)).slice(0, 80),
      ),
    ).toMatchInlineSnapshot(`
      {
        "": "422 invalid_type query.limit: type invalide (entier attendu)",
        "%205": "422 invalid_type query.limit: type invalide (entier attendu)",
        "%2B5": "422 invalid_type query.limit: type invalide (entier attendu)",
        "-5": "200 {"username":"ada","count":1,"summary":{"add":0,"replace":0,"remove":0,"rewri",
        "1_000": "422 invalid_type query.limit: type invalide (entier attendu)",
        "5": "200 {"username":"ada","count":3,"summary":{"add":0,"replace":0,"remove":0,"rewri",
        "5.0": "422 invalid_type query.limit: type invalide (entier attendu)",
        "99999999999999999999": "422 too_big query.limit: hors bornes",
        "abc": "422 invalid_type query.limit: type invalide (entier attendu)",
      }
    `);
    expect(await forms(["ABCD", "zz", "%20abcd"], (op) => send("GET", `/api/memory/ops/${op}`, user)))
      .toMatchInlineSnapshot(`
      {
        "%20abcd": "404 écriture inconnue (journal effacé ou trop ancien)",
        "ABCD": "404 écriture inconnue (journal effacé ou trop ancien)",
        "zz": "404 écriture inconnue",
      }
    `);
  });
});

describe("AX memory", () => {
  it("POST /api/ax/bulk-delete and /api/ax/bulk-mark-stale", async () => {
    const rows = {
      ok: { sites: ["a.example"] },
      "extra key": { sites: ["a.example"], extra: 1 },
      "sites absent": {},
      "sites text": { sites: "a" },
      "sites item number": { sites: [1] },
      "sites empty": { sites: [] },
      "include_credentials text": { sites: ["a.example"], include_credentials: "yes" },
      "include_credentials 1": { sites: ["a.example"], include_credentials: 1 },
      "include_credentials word": { sites: ["a.example"], include_credentials: "maybe" },
      "include_credentials null": { sites: ["a.example"], include_credentials: null },
    };
    expect(await bodies("POST", "/api/ax/bulk-delete", rows, staff)).toMatchInlineSnapshot(`
      {
        "empty": "422 invalid_type body: champ requis",
        "extra key": "200 {"deleted":{"nodes":0,"selectors":0,"transitions":0,"credentials":0,"sites_processed":1}}",
        "include_credentials 1": "422 invalid_type body.include_credentials: type invalide (booléen attendu)",
        "include_credentials null": "422 invalid_type body.include_credentials: type invalide (booléen attendu)",
        "include_credentials text": "422 invalid_type body.include_credentials: type invalide (booléen attendu)",
        "include_credentials word": "422 invalid_type body.include_credentials: type invalide (booléen attendu)",
        "invalid": "400 Corps JSON invalide.",
        "list": "422 invalid_type body: type invalide (objet attendu)",
        "lone surrogate": "400 Corps JSON invalide.",
        "nan": "400 Corps JSON invalide.",
        "not utf-8": "400 Corps JSON invalide.",
        "null": "422 invalid_type body: type invalide (objet attendu)",
        "ok": "200 {"deleted":{"nodes":0,"selectors":0,"transitions":0,"credentials":0,"sites_processed":1}}",
        "sites absent": "422 invalid_type body.sites: champ requis",
        "sites empty": "400 No sites provided",
        "sites item number": "422 invalid_type body.sites.0: type invalide (texte attendu)",
        "sites text": "422 invalid_type body.sites: type invalide (liste attendu)",
        "text": "422 invalid_type body: type invalide (objet attendu)",
        "text/plain": "422 invalid_type body.sites: champ requis",
        "utf-16": "400 Corps JSON invalide.",
      }
    `);
    expect(
      await bodies(
        "POST",
        "/api/ax/bulk-mark-stale",
        { ok: rows.ok, "sites text": rows["sites text"] },
        staff,
      ),
    ).toMatchInlineSnapshot(`
      {
        "empty": "422 invalid_type body: champ requis",
        "invalid": "400 Corps JSON invalide.",
        "list": "422 invalid_type body: type invalide (objet attendu)",
        "lone surrogate": "400 Corps JSON invalide.",
        "nan": "400 Corps JSON invalide.",
        "not utf-8": "400 Corps JSON invalide.",
        "null": "422 invalid_type body: type invalide (objet attendu)",
        "ok": "200 {"marked":0,"sites_processed":1}",
        "sites text": "422 invalid_type body.sites: type invalide (liste attendu)",
        "text": "422 invalid_type body: type invalide (objet attendu)",
        "text/plain": "422 invalid_type body.sites: champ requis",
        "utf-16": "400 Corps JSON invalide.",
      }
    `);
  });

  it("query parameters", async () => {
    expect(
      await forms(BOOL_QUERY_FORMS, (v) =>
        send("DELETE", `/api/ax/sites/a.example?include_credentials=${v}`, staff),
      ),
    ).toMatchInlineSnapshot(`
      {
        "": "422 invalid_type query.include_credentials: type invalide (booléen attendu)",
        "%20true": "422 invalid_type query.include_credentials: type invalide (booléen attendu)",
        "0": "200 {"deleted":{"nodes":0,"selectors":0,"transitions":0,"credentials":0}}",
        "1": "200 {"deleted":{"nodes":0,"selectors":0,"transitions":0,"credentials":0}}",
        "TRUE": "200 {"deleted":{"nodes":0,"selectors":0,"transitions":0,"credentials":0}}",
        "maybe": "422 invalid_type query.include_credentials: type invalide (booléen attendu)",
        "off": "200 {"deleted":{"nodes":0,"selectors":0,"transitions":0,"credentials":0}}",
        "on": "200 {"deleted":{"nodes":0,"selectors":0,"transitions":0,"credentials":0}}",
        "true": "200 {"deleted":{"nodes":0,"selectors":0,"transitions":0,"credentials":0}}",
        "yes": "200 {"deleted":{"nodes":0,"selectors":0,"transitions":0,"credentials":0}}",
      }
    `);
    expect(await forms(["", "wipe", "WIPE"], (v) => send("DELETE", `/api/ax/all?confirm=${v}`, staff)))
      .toMatchInlineSnapshot(`
      {
        "": "400 confirmation required : pass confirm=WIPE",
        "WIPE": "200 {"deleted":{"nodes":0,"selectors":0,"transitions":0,"credentials":0}}",
        "wipe": "400 confirmation required : pass confirm=WIPE",
      }
    `);
  });
});

describe("voice", () => {
  it("POST /api/voice/speak", async () => {
    expect(
      await bodies("POST", "/api/voice/speak", {
        "text empty": { text: "" },
        "text number": { text: 0 },
        "text null": { text: null },
        "text list": { text: [] },
        "auto text": { text: "", auto: "yes" },
        "auto true": { text: "", auto: true },
        "extra key": { text: "", extra: 1 },
      }),
    ).toMatchInlineSnapshot(`
      {
        "auto text": "422 invalid_type body.auto: type invalide (booléen attendu)",
        "auto true": "403 La réponse vocale est désactivée dans vos paramètres.",
        "empty": "422 invalid_type body: champ requis",
        "extra key": "400 Rien à lire dans ce texte.",
        "invalid": "400 Corps JSON invalide.",
        "list": "422 invalid_type body: type invalide (objet attendu)",
        "lone surrogate": "400 Corps JSON invalide.",
        "nan": "400 Corps JSON invalide.",
        "not utf-8": "400 Corps JSON invalide.",
        "null": "422 invalid_type body: type invalide (objet attendu)",
        "text": "422 invalid_type body: type invalide (objet attendu)",
        "text empty": "400 Rien à lire dans ce texte.",
        "text list": "422 invalid_type body.text: type invalide (texte attendu)",
        "text null": "400 Rien à lire dans ce texte.",
        "text number": "422 invalid_type body.text: type invalide (texte attendu)",
        "text/plain": "400 Rien à lire dans ce texte.",
        "utf-16": "400 Corps JSON invalide.",
      }
    `);
  });

  it("POST /api/voice/transcribe", async () => {
    const post = async (parts: readonly (readonly [string, string, string?])[]): Promise<string> => {
      const [payload, type] = multipart(parts);
      return send("POST", "/api/voice/transcribe", user, payload, type);
    };
    expect({
      "no file": await post([["x", "1"]]),
      "file as text": await post([["file", "wav"]]),
      "file empty text": await post([["file", ""]]),
      file: await post([["file", "wav", "a.wav"]]),
      "not multipart": await send("POST", "/api/voice/transcribe", user, "{}"),
    }).toMatchInlineSnapshot(`
      {
        "file": "403 La dictée est désactivée dans vos paramètres.",
        "file as text": "422 invalid_type body.file: type invalide (objet attendu)",
        "file empty text": "422 invalid_type body.file: type invalide (objet attendu)",
        "no file": "422 invalid_type body.file: champ requis",
        "not multipart": "422 invalid_type body.file: champ requis",
      }
    `);
  });
});
