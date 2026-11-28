// SPDX-License-Identifier: MIT
/** apps/core/test/admin/http-inputs-characterization.test.ts — status and detail of the console routes (configuration, audit, security, LLM, integrations, executors, backup, overview, runs, images) for each body form, body field form and parameter form. */
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createUser, dependancesParDefaut } from "@elpis/auth";
import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { creerFamilleAdminAudit } from "../../src/admin/routes-audit";
import { creerFamilleAdminConfig } from "../../src/admin/routes-config";
import { creerFamilleAdminExecuteurs } from "../../src/admin/routes-executeurs";
import { creerFamilleAdminImages } from "../../src/admin/routes-images";
import { creerFamilleAdminIntegrations } from "../../src/admin/routes-integrations";
import { creerFamilleAdminLlm } from "../../src/admin/routes-llm";
import { creerFamilleAdminRuns } from "../../src/admin/routes-runs";
import { creerFamilleSauvegarde } from "../../src/admin/routes-sauvegarde";
import { creerFamilleAdminSecurite } from "../../src/admin/routes-securite";
import { creerFamilleAdminVue } from "../../src/admin/routes-vue";
import { reglerSystemePourTests } from "../../src/prompts/systeme";
import { appTest, journalMuet } from "../aides";
import { journalDeTest } from "../audit-log/aides-journal";
import type { JournalDeTest } from "../audit-log/aides-journal";

const seen: { rag: unknown[]; voice: unknown[] } = { rag: [], voice: [] };

vi.mock("../../src/rag/client", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ping: async (...args: unknown[]) => {
    seen.rag.push(args);
    return { up: true };
  },
}));
vi.mock("../../src/admin/voix", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  testerVoix: async (data: unknown) => {
    seen.voice.push(JSON.stringify(data));
    return { ok: true };
  },
  modelesVoix: async (data: unknown) => {
    seen.voice.push(JSON.stringify(data));
    return { ok: true, models: [] };
  },
}));
vi.mock("../../src/relay/hotes", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  sandboxHostFor: async () => ({ url: "http://127.0.0.1:1", token: "t", name: "h" }),
}));
vi.mock("../../src/admin/pilote-bac", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  appelerHote: async () => [],
}));

/** A request: method, URL, then the body as JSON text or bytes (none when absent). */
type Case = readonly [
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  url: string,
  body?: string | Buffer,
];

const UNSAFE = "9007199254740993";
/** Bodies that are not a readable JSON object, sent to every JSON write route. */
const BODY_FORMS: Readonly<Record<string, string | Buffer | undefined>> = {
  absent: undefined,
  invalid: '{"x":',
  null: "null",
  list: "[]",
  nan: '{"x":NaN}',
  surrogate: '{"x":"\\ud800"}',
  latin1: Buffer.from([0x7b, 0x22, 0x78, 0x22, 0x3a, 0x22, 0xe9, 0x22, 0x7d]),
};
/** Path or query integer forms. */
const INT_FORMS = ["5", "%205%20", "%2B5", "5.0", "1_000", "abc", UNSAFE] as const;

let root: string;
let restore: () => void;
let undoPrompts: () => void;
let audit: JournalDeTest;
const none = async (): Promise<[]> => [];
let db: BaseDeTest;
let app: FastifyInstance;

/** `status detail`, a 422 as its `loc:type` items, a 200 as `200` plus the picked fields, a non-JSON reply as `text`. */
function outcome(r: LightMyRequestResponse, pick?: (body: Record<string, unknown>) => unknown): unknown {
  if (!(r.headers["content-type"] ?? "").toString().includes("json")) return `${r.statusCode} text`;
  const body = r.json<Record<string, unknown>>();
  if (r.statusCode === 422 && Array.isArray(body["detail"]))
    return [422, body["detail"].map((i: { loc: unknown[]; type: string }) => `${i.loc.join(".")}:${i.type}`)];
  if (r.statusCode >= 400) return [r.statusCode, body["detail"]];
  return pick ? [r.statusCode, pick(body)] : r.statusCode;
}

async function send(c: Case): Promise<LightMyRequestResponse> {
  const [method, url, body] = c;
  return app.inject({
    method,
    url,
    headers: { "content-type": "application/json", "x-elpis-console": "1", host: "testserver" },
    ...(body === undefined ? {} : { payload: body }),
  });
}

async function run(
  cases: Readonly<Record<string, Case>>,
  pick?: (body: Record<string, unknown>) => unknown,
  reset?: () => void,
): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const [label, c] of Object.entries(cases)) {
    reset?.();
    out[label] = outcome(await send(c), pick);
  }
  return out;
}

/** The body forms sent to one route. */
function bodyForms(method: Case[0], url: string): Record<string, Case> {
  return Object.fromEntries(Object.entries(BODY_FORMS).map(([k, b]) => [k, [method, url, b] as const]));
}

/** One case per body: a label to the JSON value sent. */
function bodies(
  method: Case[0],
  url: string,
  values: Readonly<Record<string, unknown>>,
): Record<string, Case> {
  return Object.fromEntries(
    Object.entries(values).map(([k, v]) => [k, [method, url, typeof v === "string" ? v : JSON.stringify(v)]]),
  );
}

/** One case per integer form in place of `{}` in the URL. */
function intForms(method: Case[0], url: string, body?: string): Record<string, Case> {
  return Object.fromEntries(INT_FORMS.map((f) => [f, [method, url.replace("{}", f), body] as const]));
}

let writes = 0;
/** config.json replaced with a later modification time each time, so every reader rereads it. */
const writeConfig = (text: string): void => {
  const file = join(root, "config.json");
  writeFileSync(file, text);
  const t = 2_000_000_000 + ++writes;
  utimesSync(file, t, t);
  invalidateConfigCache();
};

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "elpis-http-inputs-"));
  audit = journalDeTest("admin");
  mkdirSync(join(root, "prompts"));
  writeFileSync(join(root, "prompts", "demo.md"), "demo\n");
  restore = surchargerConfig({
    CONFIG_JSON_PATH: join(root, "config.json"),
    PROJECT_ROOT: root,
    DB_PATH: join(root, "app.db"),
  });
  undoPrompts = reglerSystemePourTests({ dossierPrompts: () => join(root, "prompts") });
  writeConfig("{}");
  db = ouvrirBaseDeTest("sqlite");
  await initialiserBase(db.base);
  const admin = await createUser(db.base, "alice", "mdp-alice-1", { isAdmin: 1 });
  app = await appTest({
    mode: "admin",
    familles: [
      creerFamilleAdminConfig({ journal: journalMuet, fermerClientCompression: async () => {} }),
      creerFamilleAdminAudit({ journal: journalMuet }),
      creerFamilleAdminSecurite({
        base: db.base,
        auth: dependancesParDefaut(db.base),
        journal: journalMuet,
        revoquer: async () => null,
        diffuser: async () => true,
        cycleVie: { redemarrerMain: async () => false, programmerRechargement: () => undefined },
        sonderPort: async () => true,
      }),
      creerFamilleAdminLlm({ base: db.base, journal: journalMuet }),
      creerFamilleAdminIntegrations({ journal: journalMuet }),
      creerFamilleAdminExecuteurs({
        base: db.base,
        journal: journalMuet,
        synchroniserMiroir: async () => undefined,
        machine: async () => ({ adresses: [], reseaux: [] }),
      }),
      creerFamilleSauvegarde({ base: db.base, journal: journalMuet, env: {} }),
      creerFamilleAdminVue({
        base: db.base,
        journal: journalMuet,
        racine: root,
        sondes: {
          llm: none,
          connecteurs: none,
          compression: none,
          rag: none,
          vision: none,
          voix: none,
          images: none,
          mcp: none,
          bac: none,
          base: none,
        },
        faits: {
          kpis: async () => ({}),
          sauvegarde: async () => ({}),
          securite: async () => ({}),
          enAttente: async () => [],
        },
        cheminsRedemarrage: () => [],
        journalRecent: () => [],
      }),
      creerFamilleAdminRuns({ base: db.base }),
      creerFamilleAdminImages({ base: db.base }),
    ],
    gardes: {
      admin: (req) => {
        req.utilisateur = { id: admin, username: "alice" };
      },
      staff: (req) => {
        req.utilisateur = { id: admin, username: "alice" };
      },
    },
  });
});

afterAll(async () => {
  await app.close();
  audit.fermer();
  undoPrompts();
  restore();
  invalidateConfigCache();
  await db.fermer();
  rmSync(root, { recursive: true, force: true });
});

beforeEach(() => {
  seen.rag.length = 0;
  seen.voice.length = 0;
});

describe("configuration routes", () => {
  const reset = (): void => writeConfig('{"llm": {"compression": {"max_per_chat": 3}}}');
  const compression = (b: Record<string, unknown>): unknown => [
    b["enabled"],
    b["max_per_chat"],
    b["partial_target_ratio"],
    b["threshold_pct"],
    b["external_model"],
  ];

  it("POST compression-config", async () => {
    const url = "/api/admin/compression-config";
    expect(
      await run(
        {
          ...bodyForms("POST", url),
          ...bodies("POST", url, {
            empty: {},
            enabledText: { enabled: "yes" },
            enabledOne: { enabled: 1 },
            maxCleared: { max_per_chat: "" },
            maxText: { max_per_chat: "5" },
            maxFloat: { max_per_chat: 5.7 },
            maxOneDotZero: '{"max_per_chat": 1.0}',
            maxHuge: '{"max_per_chat": 100000000000000000000}',
            maxNull: { max_per_chat: null },
            maxValid: { max_per_chat: 7 },
            ratioCleared: { partial_target_ratio: "" },
            ratioText: { partial_target_ratio: "0.5" },
            pctCleared: { threshold_pct: "" },
            pctLow: { threshold_pct: 10 },
            modelNumber: { external_model: 5 },
            modelNull: { external_model: null },
            modelValid: { external_model: " m " },
          }),
        },
        compression,
        reset,
      ),
    ).toEqual({
      absent: [400, "JSON body requis"],
      invalid: [400, "JSON body requis"],
      null: "500 text",
      list: "500 text",
      nan: [200, [true, 3, 0.6, 0, ""]],
      surrogate: [200, [true, 3, 0.6, 0, ""]],
      latin1: [400, "JSON body requis"],
      empty: [200, [true, 3, 0.6, 0, ""]],
      enabledText: [200, [true, 3, 0.6, 0, ""]],
      enabledOne: [200, [true, 3, 0.6, 0, ""]],
      maxCleared: [200, [true, 3, 0.6, 0, ""]],
      maxText: [200, [true, 5, 0.6, 0, ""]],
      maxFloat: [200, [true, 5, 0.6, 0, ""]],
      maxOneDotZero: [200, [true, 1, 0.6, 0, ""]],
      maxHuge: [200, [true, 10, 0.6, 0, ""]],
      maxNull: [200, [true, 3, 0.6, 0, ""]],
      maxValid: [200, [true, 7, 0.6, 0, ""]],
      ratioCleared: [200, [true, 3, 0.6, 0, ""]],
      ratioText: [200, [true, 3, 0.5, 0, ""]],
      pctCleared: [200, [true, 3, 0.6, 0, ""]],
      pctLow: [200, [true, 3, 0.6, 30, ""]],
      modelNumber: "500 text",
      modelNull: [200, [true, 3, 0.6, 0, ""]],
      modelValid: [200, [true, 3, 0.6, 0, "m"]],
    });
  });

  it("GET and POST config-file, PATCH config", async () => {
    expect(
      await run(
        {
          getMain: ["GET", "/api/admin/config-file?type=main"],
          getAbsent: ["GET", "/api/admin/config-file"],
          getOther: ["GET", "/api/admin/config-file?type=x"],
          ...bodyForms("POST", "/api/admin/config-file"),
          ...bodies("POST", "/api/admin/config-file", {
            contentNumber: { type: "main", content: 5 },
            contentAbsent: { type: "main" },
            typeOther: { type: "x", content: "{}" },
            typeAbsent: { content: "{}" },
            valid: { type: "main", content: '{"a": 1}', extra: 1 },
          }),
        },
        undefined,
        reset,
      ),
    ).toEqual({
      getMain: 200,
      getAbsent: [422, ["query.type:missing"]],
      getOther: [400, "Unknown config type"],
      absent: [400, "Corps JSON invalide : Expecting value: line 1 column 1 (char 0)"],
      invalid: [400, "Corps JSON invalide : Expecting value: line 1 column 6 (char 5)"],
      null: "500 text",
      list: "500 text",
      nan: "500 text",
      surrogate: "500 text",
      latin1: "500 text",
      contentNumber: "500 text",
      contentAbsent: "500 text",
      typeOther: [400, "Unknown config type"],
      typeAbsent: [400, "Unknown config type"],
      valid: 200,
    });
    expect(
      await run(
        {
          ...bodyForms("PATCH", "/api/admin/config"),
          ...bodies("PATCH", "/api/admin/config", {
            changesAbsent: {},
            changesEmpty: { changes: [] },
            changesObject: { changes: {} },
            itemText: { changes: ["a"] },
            pathNumber: { changes: [{ path: 5, to: 1 }] },
            pathBad: { changes: [{ path: "a..b", to: 1 }] },
            deleteOne: { changes: [{ path: "app.name", delete: 1 }] },
            deleteText: { changes: [{ path: "app.name", delete: "yes" }] },
            fromAbsentOne: { changes: [{ path: "app.name", from_absent: 1, to: "x" }] },
            forceText: { changes: [{ path: "llm.compression.max_per_chat", from: 9, to: 4 }], force: "yes" },
            stale: { changes: [{ path: "llm.compression.max_per_chat", from: 9, to: 4 }] },
            valid: { changes: [{ path: "app.name", from_absent: true, to: "x" }], extra: 1 },
          }),
        },
        (b) => b["applied"],
        reset,
      ),
    ).toEqual({
      absent: [400, "Corps JSON invalide : Expecting value: line 1 column 1 (char 0)"],
      invalid: [400, "Corps JSON invalide : Expecting value: line 1 column 6 (char 5)"],
      null: [400, "Le contenu doit être un objet JSON."],
      list: [400, "Le contenu doit être un objet JSON."],
      nan: [400, "Aucune modification à enregistrer."],
      surrogate: [400, "Aucune modification à enregistrer."],
      latin1: "500 text",
      changesAbsent: [400, "Aucune modification à enregistrer."],
      changesEmpty: [400, "Aucune modification à enregistrer."],
      changesObject: [400, "Aucune modification à enregistrer."],
      itemText: [400, "Modification mal formée."],
      pathNumber: [400, "Chemin de réglage invalide : 5"],
      pathBad: [400, "Chemin de réglage invalide : 'a..b'"],
      deleteOne: [200, 1],
      deleteText: [200, 1],
      fromAbsentOne: [200, 1],
      forceText: [200, 1],
      stale: [409, "Modifié ailleurs entre-temps."],
      valid: [200, 1],
    });
  });
});

describe("audit routes", () => {
  it("search, export and verify parameters; settings bodies", async () => {
    expect(
      await run({
        ...intForms("GET", "/api/admin/audit/events?limit={}"),
        fromBad: ["GET", "/api/admin/audit/events?from=2026-13-01"],
        formatOther: ["POST", "/api/admin/audit/export?format=x"],
        ...Object.fromEntries(
          Object.entries(bodyForms("POST", "/api/admin/audit/verify")).map(([k, c]) => [`verify-${k}`, c]),
        ),
        ...bodies("POST", "/api/admin/audit/verify", {
          verifyFromNumber: { from: 5 },
          verifyFromEmpty: { from: "" },
          verifyBadDate: { from: "2026-02-31" },
        }),
      }),
    ).toEqual({
      "5": 200,
      "%205%20": 200,
      "%2B5": 200,
      "5.0": 200,
      "1_000": 200,
      abc: [422, ["query.limit:int_parsing"]],
      "9007199254740993": [400, "Paramètre hors bornes."],
      fromBad: [400, "Dates attendues au format AAAA-MM-JJ."],
      formatOther: [400, "Format csv ou jsonl."],
      "verify-absent": 200,
      "verify-invalid": 200,
      "verify-null": 200,
      "verify-list": 200,
      "verify-nan": 200,
      "verify-surrogate": 200,
      "verify-latin1": 200,
      verifyFromNumber: 200,
      verifyFromEmpty: 200,
      verifyBadDate: [400, "Dates attendues au format AAAA-MM-JJ."],
    });
    const url = "/api/admin/audit/settings";
    expect(
      await run(
        {
          ...bodyForms("PUT", url),
          ...bodies("PUT", url, {
            empty: {},
            daysText: { retention_days: "400" },
            daysFloat: { retention_days: 400.5 },
            daysOneDotZero: '{"retention_days": 400.0}',
            daysHuge: `{"retention_days": ${UNSAFE}}`,
            daysLow: { retention_days: 1 },
            holdText: { hold: "yes" },
            holdNoReason: { hold: true },
            reasonNumber: { hold_reason: 5 },
            forwardingOne: { forwarding_expected: 1 },
            valid: {
              retention_days: 400,
              hold: true,
              hold_reason: " r ",
              forwarding_expected: true,
              extra: 1,
            },
          }),
        },
        (b) => [b["retention_days"], b["hold"], b["hold_reason"], b["forwarding_expected"]],
        () => writeConfig("{}"),
      ),
    ).toEqual({
      absent: [400, "Corps JSON invalide : Expecting value: line 1 column 1 (char 0)"],
      invalid: [400, "Corps JSON invalide : Expecting value: line 1 column 6 (char 5)"],
      null: [400, "Le contenu doit être un objet JSON."],
      list: [400, "Le contenu doit être un objet JSON."],
      nan: [200, [365, false, "", false]],
      surrogate: [200, [365, false, "", false]],
      latin1: "500 text",
      empty: [200, [365, false, "", false]],
      daysText: [400, "Durée de conservation : un nombre de jours entre 180 et 1095."],
      daysFloat: [400, "Durée de conservation : un nombre de jours entre 180 et 1095."],
      daysOneDotZero: [400, "Durée de conservation : un nombre de jours entre 180 et 1095."],
      daysHuge: [400, "Durée de conservation : un nombre de jours entre 180 et 1095."],
      daysLow: [400, "Durée de conservation : un nombre de jours entre 180 et 1095."],
      holdText: [400, "hold : vrai ou faux attendu."],
      holdNoReason: [400, "Le gel demande un motif (incident, enquête, demande d'une autorité…)."],
      reasonNumber: [400, "hold_reason : texte attendu."],
      forwardingOne: [400, "forwarding_expected : vrai ou faux attendu."],
      valid: [200, [400, true, "r", true]],
    });
  });
});

describe("security routes", () => {
  it("revocation path, HTTPS and listen bodies", async () => {
    const reset = (): void => writeConfig('{"security": {"https": {"enabled": true}}}');
    expect(
      await run(
        {
          ...intForms("POST", "/api/admin/security/sessions/revoke-user/{}"),
          ...Object.fromEntries(
            Object.entries(bodyForms("POST", "/api/admin/security/https")).map(([k, c]) => [`https-${k}`, c]),
          ),
          ...bodies("POST", "/api/admin/security/https", {
            httpsText: { enabled: "yes" },
            httpsOne: { enabled: 1 },
            httpsFalse: { enabled: false, extra: 1 },
          }),
        },
        (b) => b["enabled"],
        reset,
      ),
    ).toEqual({
      "5": [404, "Utilisateur introuvable"],
      "%205%20": [404, "Utilisateur introuvable"],
      "%2B5": [404, "Utilisateur introuvable"],
      "5.0": [404, "Utilisateur introuvable"],
      "1_000": [404, "Utilisateur introuvable"],
      abc: [422, ["path.user_id:int_parsing"]],
      "9007199254740993": [400, "Paramètre hors bornes."],
      "https-absent": [200, false],
      "https-invalid": [200, false],
      "https-null": [200, false],
      "https-list": [200, false],
      "https-nan": [200, false],
      "https-surrogate": [200, false],
      "https-latin1": [200, false],
      httpsText: [200, true],
      httpsOne: [200, true],
      httpsFalse: [200, false],
    });
    expect(
      await run(
        {
          ...bodyForms("POST", "/api/admin/security/listen"),
          ...bodies("POST", "/api/admin/security/listen", {
            number: { listen: 5 },
            spaced: { listen: " LAN " },
            other: { listen: "wan" },
            valid: { listen: "lan", extra: 1 },
          }),
        },
        (b) => b["listen"],
        () => writeConfig("{}"),
      ),
    ).toEqual({
      absent: [400, "listen : « local » ou « lan »"],
      invalid: [400, "listen : « local » ou « lan »"],
      null: [400, "listen : « local » ou « lan »"],
      list: [400, "listen : « local » ou « lan »"],
      nan: [400, "listen : « local » ou « lan »"],
      surrogate: [400, "listen : « local » ou « lan »"],
      latin1: [400, "listen : « local » ou « lan »"],
      number: [400, "listen : « local » ou « lan »"],
      spaced: [200, "lan"],
      other: [400, "listen : « local » ou « lan »"],
      valid: [200, "lan"],
    });
  });
});

describe("LLM routes", () => {
  it("connectors, allowed providers, scheduling mode, traffic", async () => {
    const create = "/api/admin/llm/connectors";
    expect(
      await run({
        ...Object.fromEntries(Object.entries(bodyForms("POST", create)).map(([k, c]) => [`create-${k}`, c])),
        ...bodies("POST", create, {
          typeAbsent: {},
          typeNumber: { provider_type: 5 },
          keyNumber: { provider_type: "llamacpp", base_url: "http://h/v1", api_key: 5 },
          labelNumber: { provider_type: "llamacpp", base_url: "http://h/v1", label: 5 },
          windowFloat: { provider_type: "llamacpp", base_url: "http://h/v1", context_window: 1.5 },
          windowText: { provider_type: "llamacpp", base_url: "http://h/v1", context_window: "x" },
          windowHuge: `{"provider_type": "llamacpp", "base_url": "http://h/v1", "context_window": ${UNSAFE}}`,
        }),
        ...Object.fromEntries(
          Object.entries(intForms("PUT", "/api/admin/llm/connectors/{}", "{}")).map(([k, c]) => [
            `put-${k}`,
            c,
          ]),
        ),
        ...Object.fromEntries(
          Object.entries(intForms("DELETE", "/api/admin/llm/connectors/{}")).map(([k, c]) => [
            `delete-${k}`,
            c,
          ]),
        ),
        ...Object.fromEntries(
          Object.entries(intForms("POST", "/api/admin/llm/connectors/{}/test")).map(([k, c]) => [
            `test-${k}`,
            c,
          ]),
        ),
        putEnabledText: ["PUT", "/api/admin/llm/connectors/77", '{"enabled": "yes"}'],
        ...Object.fromEntries(
          Object.entries(bodyForms("PUT", "/api/admin/llm/allowed-providers")).map(([k, c]) => [
            `allowed-${k}`,
            c,
          ]),
        ),
        ...bodies("PUT", "/api/admin/llm/allowed-providers", {
          allowedText: { allowed: "openai" },
          allowedNumbers: { allowed: [5, "openai"] },
          allowedValid: { allowed: ["openai", "nope"], extra: 1 },
        }),
        ...Object.fromEntries(
          Object.entries(bodyForms("POST", "/api/admin/llm-scheduling-mode")).map(([k, c]) => [
            `mode-${k}`,
            c,
          ]),
        ),
        ...bodies("POST", "/api/admin/llm-scheduling-mode", {
          modeNumber: { mode: 5 },
          modeSpaced: { mode: " AUTO " },
          modeOther: { mode: "fast" },
          modeValid: { mode: "classic", extra: 1 },
        }),
        ...Object.fromEntries(
          Object.entries(intForms("GET", "/api/admin/llm-traffic?limit={}")).map(([k, c]) => [
            `traffic-${k}`,
            c,
          ]),
        ),
        trafficUser: ["GET", "/api/admin/llm-traffic?user_id=abc"],
        detailUnsafe: ["GET", `/api/admin/llm-traffic/${UNSAFE}`],
        detailMissing: ["GET", "/api/admin/llm-traffic/5"],
      }),
    ).toEqual({
      "create-absent": [400, "Corps JSON invalide : Expecting value: line 1 column 1 (char 0)"],
      "create-invalid": [400, "Corps JSON invalide : Expecting value: line 1 column 6 (char 5)"],
      "create-null": "500 text",
      "create-list": "500 text",
      "create-nan": [
        400,
        "provider_type invalide (['anthropic', 'openai', 'mistral', 'groq', 'openrouter', 'deepseek', 'moonshot', 'opencode', 'llamacpp', 'vllm', 'sglang', 'generic'])",
      ],
      "create-surrogate": [
        400,
        "provider_type invalide (['anthropic', 'openai', 'mistral', 'groq', 'openrouter', 'deepseek', 'moonshot', 'opencode', 'llamacpp', 'vllm', 'sglang', 'generic'])",
      ],
      "create-latin1": "500 text",
      typeAbsent: [
        400,
        "provider_type invalide (['anthropic', 'openai', 'mistral', 'groq', 'openrouter', 'deepseek', 'moonshot', 'opencode', 'llamacpp', 'vllm', 'sglang', 'generic'])",
      ],
      typeNumber: [
        400,
        "provider_type invalide (['anthropic', 'openai', 'mistral', 'groq', 'openrouter', 'deepseek', 'moonshot', 'opencode', 'llamacpp', 'vllm', 'sglang', 'generic'])",
      ],
      keyNumber: "500 text",
      labelNumber: 200,
      windowFloat: 200,
      windowText: [400, "context_window doit être un entier"],
      windowHuge: [400, "context_window hors bornes (0-10000000)"],
      "put-5": [404, "Connecteur introuvable ou rien à modifier"],
      "put-%205%20": [404, "Connecteur introuvable ou rien à modifier"],
      "put-%2B5": [404, "Connecteur introuvable ou rien à modifier"],
      "put-5.0": [404, "Connecteur introuvable ou rien à modifier"],
      "put-1_000": [404, "Connecteur introuvable ou rien à modifier"],
      "put-abc": [422, ["path.cid:int_parsing"]],
      "put-9007199254740993": [400, "Paramètre hors bornes."],
      "delete-5": [404, "Connecteur introuvable"],
      "delete-%205%20": [404, "Connecteur introuvable"],
      "delete-%2B5": [404, "Connecteur introuvable"],
      "delete-5.0": [404, "Connecteur introuvable"],
      "delete-1_000": [404, "Connecteur introuvable"],
      "delete-abc": [422, ["path.cid:int_parsing"]],
      "delete-9007199254740993": [400, "Paramètre hors bornes."],
      "test-5": [404, "Connecteur introuvable"],
      "test-%205%20": [404, "Connecteur introuvable"],
      "test-%2B5": [404, "Connecteur introuvable"],
      "test-5.0": [404, "Connecteur introuvable"],
      "test-1_000": [404, "Connecteur introuvable"],
      "test-abc": [422, ["path.cid:int_parsing"]],
      "test-9007199254740993": [400, "Paramètre hors bornes."],
      putEnabledText: [404, "Connecteur introuvable ou rien à modifier"],
      "allowed-absent": [400, "Corps JSON invalide : Expecting value: line 1 column 1 (char 0)"],
      "allowed-invalid": [400, "Corps JSON invalide : Expecting value: line 1 column 6 (char 5)"],
      "allowed-null": "500 text",
      "allowed-list": "500 text",
      "allowed-nan": [400, "'allowed' doit être une liste de provider_type"],
      "allowed-surrogate": [400, "'allowed' doit être une liste de provider_type"],
      "allowed-latin1": "500 text",
      allowedText: [400, "'allowed' doit être une liste de provider_type"],
      allowedNumbers: 200,
      allowedValid: 200,
      "mode-absent": [400, "Body JSON requis"],
      "mode-invalid": [400, "Body JSON requis"],
      "mode-null": "500 text",
      "mode-list": "500 text",
      "mode-nan": [400, "mode doit être auto, classic ou optimized"],
      "mode-surrogate": [400, "mode doit être auto, classic ou optimized"],
      "mode-latin1": [400, "Body JSON requis"],
      modeNumber: "500 text",
      modeSpaced: 200,
      modeOther: [400, "mode doit être auto, classic ou optimized"],
      modeValid: 200,
      "traffic-5": 200,
      "traffic-%205%20": 200,
      "traffic-%2B5": 200,
      "traffic-5.0": 200,
      "traffic-1_000": 200,
      "traffic-abc": [422, ["query.limit:int_parsing"]],
      "traffic-9007199254740993": [400, "Paramètre hors bornes."],
      trafficUser: [422, ["query.user_id:int_parsing"]],
      detailUnsafe: [400, "Paramètre hors bornes."],
      detailMissing: [404, "échange introuvable"],
    });
  });
});

describe("integration routes", () => {
  it("RAG and voice tests, system prompt write, manifest export", async () => {
    const rag = await run(
      {
        ...bodyForms("POST", "/api/admin/rag-service/test"),
        ...bodies("POST", "/api/admin/rag-service/test", {
          urlNumber: { url: 5 },
          tokenNull: { token: null },
          tokenMask: { token: "********" },
          timeoutText: { timeout: "10" },
          timeoutCleared: { timeout: "" },
          valid: { url: " http://rag ", token: "t", timeout: 99, extra: 1 },
        }),
      },
      (b) => b["ok"],
    );
    expect({ rag, seen: [...seen.rag] }).toEqual({
      rag: {
        absent: [200, true],
        invalid: [200, true],
        null: "500 text",
        list: "500 text",
        nan: [200, true],
        surrogate: [200, true],
        latin1: [200, true],
        urlNumber: "500 text",
        tokenNull: [200, true],
        tokenMask: [200, true],
        timeoutText: [200, true],
        timeoutCleared: [200, true],
        valid: [200, true],
      },
      seen: [
        [null, null, 5],
        [null, null, 5],
        [null, null, 5],
        [null, null, 5],
        [null, null, 5],
        [null, null, 5],
        [null, null, 5],
        [null, null, 10],
        [null, null, 5],
        ["http://rag", "t", 30],
      ],
    });
    const voice = await run(
      {
        ...bodyForms("POST", "/api/admin/voice/test"),
        modelsList: ["POST", "/api/admin/voice/models", "[]"],
        modelsSection: ["POST", "/api/admin/voice/models", '{"section": "STT", "endpoint_url": "u"}'],
        valid: ["POST", "/api/admin/voice/test", '{"enabled": true, "stt": {"endpoint_url": "u"}}'],
      },
      (b) => b["ok"],
    );
    expect({ voice, seen: [...seen.voice] }).toEqual({
      voice: {
        absent: [200, true],
        invalid: [200, true],
        null: [200, true],
        list: [200, true],
        nan: [200, true],
        surrogate: [200, true],
        latin1: [200, true],
        modelsList: [200, true],
        modelsSection: [200, true],
        valid: [200, true],
      },
      seen: [
        "{}",
        "{}",
        "{}",
        "{}",
        '{"x":null}',
        '{"x":"\\ud800"}',
        "{}",
        "{}",
        '{"section":"STT","endpoint_url":"u"}',
        '{"enabled":true,"stt":{"endpoint_url":"u"}}',
      ],
    });
    expect(
      await run(
        {
          ...bodyForms("PUT", "/api/admin/system-prompts/demo"),
          ...bodies("PUT", "/api/admin/system-prompts/demo", {
            contentNumber: { content: 5 },
            contentBlank: { content: "  " },
            valid: { content: "new", extra: 1 },
          }),
          missingCategory: ["PUT", "/api/admin/system-prompts/none", "{x"],
          ...intForms("GET", "/api/admin/mcp/manifest/export?with_token={}"),
        },
        (b) => b["size_chars"] ?? b["with_token"],
        () => writeFileSync(join(root, "prompts", "demo.md"), "demo\n"),
      ),
    ).toEqual({
      "5": [200, false],
      absent: [400, "Corps JSON invalide : Expecting value: line 1 column 1 (char 0)"],
      invalid: [400, "Corps JSON invalide : Expecting value: line 1 column 6 (char 5)"],
      null: "500 text",
      list: "500 text",
      nan: [400, "body.content must be a string"],
      surrogate: [400, "body.content must be a string"],
      latin1: "500 text",
      contentNumber: [400, "body.content must be a string"],
      contentBlank: [400, "content is empty — use DELETE if you really want to remove this category"],
      valid: [200, 4],
      missingCategory: [404, "none.md not found"],
      "%205%20": [200, false],
      "%2B5": [200, false],
      "5.0": [200, false],
      "1_000": [200, false],
      abc: [422, ["query.with_token:int_parsing"]],
      "9007199254740993": [400, "Paramètre hors bornes."],
    });
  });
});

describe("executor routes", () => {
  it("save body, container and placement paths, placement bodies", async () => {
    expect(
      await run(
        {
          ...bodyForms("POST", "/api/admin/executors"),
          ...bodies("POST", "/api/admin/executors", {
            executorsList: { executors: [] },
            executorsAbsent: {},
            valid: { executors: { force_user_docker: true }, extra: 1 },
          }),
          ...Object.fromEntries(
            Object.entries(intForms("POST", "/api/admin/sandbox/containers/{}/stop")).map(([k, c]) => [
              `stop-${k}`,
              c,
            ]),
          ),
          ...Object.fromEntries(
            Object.entries(intForms("POST", "/api/admin/toolhosts/placements/{}", '{"host_id": "nope"}')).map(
              ([k, c]) => [`place-${k}`, c],
            ),
          ),
          ...Object.fromEntries(
            Object.entries(bodyForms("POST", "/api/admin/toolhosts/placements/5")).map(([k, c]) => [
              `placeBody-${k}`,
              c,
            ]),
          ),
          ...bodies("POST", "/api/admin/toolhosts/placements/5/migrate", {
            hostNumber: { host_id: 5 },
            hostAbsent: {},
            hostSpaced: { host_id: " nope " },
          }),
        },
        (b) =>
          b["config"] === undefined ? b["ok"] : (b["config"] as Record<string, unknown>)["force_user_docker"],
        () => writeConfig("{}"),
      ),
    ).toEqual({
      absent: [400, "Corps JSON invalide : Expecting value: line 1 column 1 (char 0)"],
      invalid: [400, "Corps JSON invalide : Expecting value: line 1 column 6 (char 5)"],
      null: [400, "Body invalide : besoin de {executors: {...}}"],
      list: [400, "Body invalide : besoin de {executors: {...}}"],
      nan: [400, "Body invalide : besoin de {executors: {...}}"],
      surrogate: [400, "Body invalide : besoin de {executors: {...}}"],
      latin1: "500 text",
      executorsList: [400, "Body invalide : besoin de {executors: {...}}"],
      executorsAbsent: [400, "Body invalide : besoin de {executors: {...}}"],
      valid: [200, true],
      "stop-5": [404, "User 5 introuvable"],
      "stop-%205%20": [404, "User 5 introuvable"],
      "stop-%2B5": [404, "User 5 introuvable"],
      "stop-5.0": [404, "User 5 introuvable"],
      "stop-1_000": [404, "User 1000 introuvable"],
      "stop-abc": [422, ["path.user_id:int_parsing"]],
      "stop-9007199254740993": [400, "Paramètre hors bornes."],
      "place-5": [404, "hôte inconnu : nope"],
      "place-%205%20": [404, "hôte inconnu : nope"],
      "place-%2B5": [404, "hôte inconnu : nope"],
      "place-5.0": [404, "hôte inconnu : nope"],
      "place-1_000": [404, "hôte inconnu : nope"],
      "place-abc": [422, ["path.user_id:int_parsing"]],
      "place-9007199254740993": [400, "Paramètre hors bornes."],
      "placeBody-absent": [400, "Corps JSON invalide : Expecting value: line 1 column 1 (char 0)"],
      "placeBody-invalid": [400, "Corps JSON invalide : Expecting value: line 1 column 6 (char 5)"],
      "placeBody-null": [404, "hôte inconnu : "],
      "placeBody-list": [404, "hôte inconnu : "],
      "placeBody-nan": [404, "hôte inconnu : "],
      "placeBody-surrogate": [404, "hôte inconnu : "],
      "placeBody-latin1": "500 text",
      hostNumber: [404, "hôte inconnu : 5"],
      hostAbsent: [404, "hôte inconnu : "],
      hostSpaced: [404, "hôte inconnu : nope"],
    });
  });
});

describe("backup routes", () => {
  const multipart = (parts: readonly [name: string, value: string, file?: string][]): Buffer =>
    Buffer.from(
      parts
        .map(
          ([n, v, f]) =>
            `--B\r\nContent-Disposition: form-data; name="${n}"${f ? `; filename="${f}"` : ""}\r\n\r\n${v}\r\n`,
        )
        .join("") + "--B--\r\n",
    );
  const restoreRequest = async (body: Buffer): Promise<unknown> =>
    outcome(
      await app.inject({
        method: "POST",
        url: "/api/admin/restore",
        headers: { "content-type": "multipart/form-data; boundary=B" },
        payload: body,
      }),
    );

  it("download scope, remote config bodies, key and password bodies, send body, restore form", async () => {
    expect(
      await run(
        {
          scopeOther: ["GET", "/api/admin/backup?scope=x"],
          ...Object.fromEntries(
            Object.entries(bodyForms("POST", "/api/admin/backup/remote")).map(([k, c]) => [`remote-${k}`, c]),
          ),
          ...bodies("POST", "/api/admin/backup/remote", {
            portCleared: { port: "" },
            portText: { port: "2222" },
            portFloat: { port: 22.5 },
            everyCleared: { schedule_every: "" },
            enabledText: { enabled: "yes", connector: "sftp" },
            connectorNumber: { connector: 5 },
            keyPath: { key_path: "/srv/k", known_hosts: "/srv/kh", host: "h", extra: 1 },
          }),
          ...Object.fromEntries(
            Object.entries(bodyForms("POST", "/api/admin/backup/remote/key")).map(([k, c]) => [
              `key-${k}`,
              c,
            ]),
          ),
          keyNumber: ["POST", "/api/admin/backup/remote/key", '{"key": 5}'],
          keyText: ["POST", "/api/admin/backup/remote/key", '{"key": "abc"}'],
          ...Object.fromEntries(
            Object.entries(bodyForms("POST", "/api/admin/backup/remote/password")).map(([k, c]) => [
              `password-${k}`,
              c,
            ]),
          ),
          passwordNumber: ["POST", "/api/admin/backup/remote/password", '{"password": 5}'],
          passwordLong: [
            "POST",
            "/api/admin/backup/remote/password",
            JSON.stringify({ password: "a".repeat(1025) }),
          ],
          ...Object.fromEntries(
            Object.entries(bodyForms("POST", "/api/admin/backup/remote/send")).map(([k, c]) => [
              `send-${k}`,
              c,
            ]),
          ),
          sendScopeNumber: ["POST", "/api/admin/backup/remote/send", '{"scope": 5}'],
        },
        (b) =>
          b["config"] === undefined
            ? (b["error"] ?? b["ok"])
            : ["port", "schedule_every", "enabled", "connector", "key_path", "known_hosts", "host"].map(
                (k) => {
                  const v = (b["config"] as Record<string, unknown>)[k];
                  return typeof v === "string" ? v.replace(root, "<root>") : v;
                },
              ),
        () => writeConfig("{}"),
      ),
    ).toEqual({
      scopeOther: [400, "scope invalide"],
      "remote-absent": [400, "Corps JSON invalide : Expecting value: line 1 column 1 (char 0)"],
      "remote-invalid": [400, "Corps JSON invalide : Expecting value: line 1 column 6 (char 5)"],
      "remote-null": [
        200,
        [22, 1, false, "sftp", "<root>/user_db/.backup_ssh_key", "<root>/user_db/.backup_known_hosts", ""],
      ],
      "remote-list": [
        200,
        [22, 1, false, "sftp", "<root>/user_db/.backup_ssh_key", "<root>/user_db/.backup_known_hosts", ""],
      ],
      "remote-nan": [
        200,
        [22, 1, false, "sftp", "<root>/user_db/.backup_ssh_key", "<root>/user_db/.backup_known_hosts", ""],
      ],
      "remote-surrogate": [
        200,
        [22, 1, false, "sftp", "<root>/user_db/.backup_ssh_key", "<root>/user_db/.backup_known_hosts", ""],
      ],
      "remote-latin1": "500 text",
      portCleared: [
        200,
        [22, 1, false, "sftp", "<root>/user_db/.backup_ssh_key", "<root>/user_db/.backup_known_hosts", ""],
      ],
      portText: [
        200,
        [2222, 1, false, "sftp", "<root>/user_db/.backup_ssh_key", "<root>/user_db/.backup_known_hosts", ""],
      ],
      portFloat: [
        200,
        [22, 1, false, "sftp", "<root>/user_db/.backup_ssh_key", "<root>/user_db/.backup_known_hosts", ""],
      ],
      everyCleared: [
        200,
        [22, 1, false, "sftp", "<root>/user_db/.backup_ssh_key", "<root>/user_db/.backup_known_hosts", ""],
      ],
      enabledText: [400, "Hôte invalide (caractères autorisés : lettres, chiffres, . _ -)"],
      connectorNumber: [
        200,
        [22, 1, false, "sftp", "<root>/user_db/.backup_ssh_key", "<root>/user_db/.backup_known_hosts", ""],
      ],
      keyPath: [200, [22, 1, false, "sftp", "/srv/k", "/srv/kh", "h"]],
      "key-absent": [400, "Corps JSON invalide : Expecting value: line 1 column 1 (char 0)"],
      "key-invalid": [400, "Corps JSON invalide : Expecting value: line 1 column 6 (char 5)"],
      "key-null": [400, "Clé privée invalide (format PEM/OpenSSH attendu)"],
      "key-list": [400, "Clé privée invalide (format PEM/OpenSSH attendu)"],
      "key-nan": [400, "Clé privée invalide (format PEM/OpenSSH attendu)"],
      "key-surrogate": [400, "Clé privée invalide (format PEM/OpenSSH attendu)"],
      "key-latin1": "500 text",
      keyNumber: [400, "Clé privée invalide (format PEM/OpenSSH attendu)"],
      keyText: [400, "Clé privée invalide (format PEM/OpenSSH attendu)"],
      "password-absent": [400, "Corps JSON invalide : Expecting value: line 1 column 1 (char 0)"],
      "password-invalid": [400, "Corps JSON invalide : Expecting value: line 1 column 6 (char 5)"],
      "password-null": [400, "Mot de passe invalide"],
      "password-list": [400, "Mot de passe invalide"],
      "password-nan": [400, "Mot de passe invalide"],
      "password-surrogate": [400, "Mot de passe invalide"],
      "password-latin1": "500 text",
      passwordNumber: [400, "Mot de passe invalide"],
      passwordLong: [400, "Mot de passe invalide"],
      "send-absent": [200, "Hôte invalide (caractères autorisés : lettres, chiffres, . _ -)"],
      "send-invalid": [200, "Hôte invalide (caractères autorisés : lettres, chiffres, . _ -)"],
      "send-null": [200, "Hôte invalide (caractères autorisés : lettres, chiffres, . _ -)"],
      "send-list": [200, "Hôte invalide (caractères autorisés : lettres, chiffres, . _ -)"],
      "send-nan": [200, "Hôte invalide (caractères autorisés : lettres, chiffres, . _ -)"],
      "send-surrogate": [200, "Hôte invalide (caractères autorisés : lettres, chiffres, . _ -)"],
      "send-latin1": [200, "Hôte invalide (caractères autorisés : lettres, chiffres, . _ -)"],
      sendScopeNumber: [200, "Hôte invalide (caractères autorisés : lettres, chiffres, . _ -)"],
    });
    expect({
      noFile: await restoreRequest(multipart([["scope", "full"]])),
      fileAsText: await restoreRequest(multipart([["file", "x"]])),
      scopeAsFile: await restoreRequest(
        multipart([
          ["file", "zip", "a.zip"],
          ["scope", "x", "s.txt"],
        ]),
      ),
      scopeOther: await restoreRequest(
        multipart([
          ["file", "zip", "a.zip"],
          ["scope", "x"],
        ]),
      ),
    }).toEqual({
      noFile: [422, ["body.file:missing"]],
      fileAsText: [422, ["body.file:value_error"]],
      scopeAsFile: [422, ["body.scope:string_type"]],
      scopeOther: [400, "scope invalide"],
    });
  });
});

describe("overview and runs routes", () => {
  it("query parameter forms", async () => {
    expect(
      await run(
        {
          ...Object.fromEntries(
            Object.entries(intForms("GET", "/api/admin/overview?refresh={}")).map(([k, c]) => [
              `refresh-${k}`,
              c,
            ]),
          ),
          ...Object.fromEntries(
            Object.entries(intForms("GET", "/api/admin/logs/recent?limit={}")).map(([k, c]) => [
              `logs-${k}`,
              c,
            ]),
          ),
          sinceNan: ["GET", "/api/admin/logs/recent?since_ts=nan"],
          sinceText: ["GET", "/api/admin/logs/recent?since_ts=abc"],
          sinceSpaced: ["GET", "/api/admin/logs/recent?since_ts=%201.5%20"],
          ...Object.fromEntries(
            Object.entries(intForms("GET", "/api/admin/runs/accounts?hours={}")).map(([k, c]) => [
              `hours-${k}`,
              c,
            ]),
          ),
          runsUser: ["GET", "/api/admin/runs?user_id=abc"],
          runsLimit: ["GET", "/api/admin/runs?limit=5.0"],
          runsCount: ["GET", "/api/admin/runs?count=abc"],
          timelineBad: ["GET", "/api/admin/runs/bad/timeline"],
        },
        (b) => {
          const f = b["filters_applied"] as Record<string, unknown> | undefined;
          return f ? [f["limit"], f["since_ts"]] : (b["hours"] ?? b["role"] ?? b["limit"]);
        },
      ),
    ).toEqual({
      "refresh-5": [200, "admin"],
      "refresh-%205%20": [200, "admin"],
      "refresh-%2B5": [200, "admin"],
      "refresh-5.0": [200, "admin"],
      "refresh-1_000": [200, "admin"],
      "refresh-abc": [422, ["query.refresh:int_parsing"]],
      "refresh-9007199254740993": [400, "Paramètre hors bornes."],
      "logs-5": [200, [5, null]],
      "logs-%205%20": [200, [5, null]],
      "logs-%2B5": [200, [5, null]],
      "logs-5.0": [200, [500, null]],
      "logs-1_000": [200, [1000, null]],
      "logs-abc": [200, [500, null]],
      "logs-9007199254740993": [200, [5000, null]],
      sinceNan: "500 text",
      sinceText: [200, [500, null]],
      sinceSpaced: [200, [500, 1.5]],
      "hours-5": [200, 5],
      "hours-%205%20": [200, 5],
      "hours-%2B5": [200, 5],
      "hours-5.0": [200, 5],
      "hours-1_000": [200, 720],
      "hours-abc": [422, ["query.hours:int_parsing"]],
      "hours-9007199254740993": [400, "Paramètre hors bornes."],
      runsUser: [422, ["query.user_id:int_parsing"]],
      runsLimit: [200, 5],
      runsCount: [422, ["query.count:int_parsing"]],
      timelineBad: [404, "Exécution introuvable"],
    });
  });
});

describe("image routes", () => {
  it("test, models and key bodies", async () => {
    expect(
      await run(
        {
          ...Object.fromEntries(
            Object.entries(bodyForms("POST", "/api/admin/image/test")).map(([k, c]) => [`test-${k}`, c]),
          ),
          testUrlNumber: ["POST", "/api/admin/image/test", '{"url": 5}'],
          modelsVerifyText: ["POST", "/api/admin/image/models", '{"url": "", "verify": "0"}'],
          ...Object.fromEntries(
            Object.entries(bodyForms("PUT", "/api/admin/image/key")).map(([k, c]) => [`key-${k}`, c]),
          ),
          keyNumber: ["PUT", "/api/admin/image/key", '{"api_key": 5}'],
          keyNoUrl: ["PUT", "/api/admin/image/key", '{"api_key": "k"}'],
          keyCleared: ["PUT", "/api/admin/image/key", '{"api_key": "", "extra": 1}'],
        },
        (b) => [b["ok"], b["error"] ?? null, b["has_key"] ?? null],
      ),
    ).toEqual({
      "test-absent": [200, [false, "Aucune adresse renseignée.", false]],
      "test-invalid": [200, [false, "Aucune adresse renseignée.", false]],
      "test-null": [200, [false, "Aucune adresse renseignée.", false]],
      "test-list": [200, [false, "Aucune adresse renseignée.", false]],
      "test-nan": [200, [false, "Aucune adresse renseignée.", false]],
      "test-surrogate": [200, [false, "Aucune adresse renseignée.", false]],
      "test-latin1": [200, [false, "Aucune adresse renseignée.", false]],
      testUrlNumber: [
        200,
        [
          false,
          "Moteur d'images injoignable. Vérifiez Administration › Modèles et services › Images.",
          false,
        ],
      ],
      modelsVerifyText: [200, [false, "Aucune adresse renseignée.", null]],
      "key-absent": [200, [true, null, false]],
      "key-invalid": [200, [true, null, false]],
      "key-null": [200, [true, null, false]],
      "key-list": [200, [true, null, false]],
      "key-nan": [200, [true, null, false]],
      "key-surrogate": [200, [true, null, false]],
      "key-latin1": [200, [true, null, false]],
      keyNumber: [400, "Renseignez d'abord l'adresse du moteur."],
      keyNoUrl: [400, "Renseignez d'abord l'adresse du moteur."],
      keyCleared: [200, [true, null, false]],
    });
  });
});
