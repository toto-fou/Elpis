// SPDX-License-Identifier: MIT
/** apps/core/test/admin/route-bodies.test.ts — console write routes read their bodies through the contract schemas: every key a handler reads is in its schema, the fields the interface sends reach the handler, a wrong type is the 422 the interface decodes. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  schemaChangementConfig,
  schemaCorpsCleImages,
  schemaCorpsCleSauvegarde,
  schemaCorpsCompressionConfig,
  schemaCorpsConnecteurPartage,
  schemaCorpsEcoute,
  schemaCorpsEnvoiSauvegarde,
  schemaCorpsEssaiImages,
  schemaCorpsEssaiVoix,
  schemaCorpsExecuteurs,
  schemaCorpsFichierConfig,
  schemaCorpsFournisseursAutorises,
  schemaCorpsHttps,
  schemaCorpsMajConnecteurPartage,
  schemaCorpsModelesVoix,
  schemaCorpsModificationConfig,
  schemaCorpsMotDePasseSauvegarde,
  schemaCorpsPlacement,
  schemaCorpsPromptSysteme,
  schemaCorpsReglagesJournal,
  schemaCorpsSauvegardeDistante,
  schemaCorpsVerificationJournal,
  schemaErreur422,
} from "@elpis/contracts";
import { configFile, invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { z } from "zod";

import { creerFamilleAdminConfig } from "../../src/admin/routes-config";
import { creerFamilleAdminLlm } from "../../src/admin/routes-llm";
import { creerFamilleSauvegarde } from "../../src/admin/routes-sauvegarde";
import { appTest, journalMuet } from "../aides";
import { journalDeTest } from "../audit-log/aides-journal";
import type { JournalDeTest } from "../audit-log/aides-journal";

/** Each body schema with every key its handler and the handler's callees read. */
const KEYS_READ: readonly (readonly [string, z.ZodObject, readonly string[]])[] = [
  [
    "compression",
    schemaCorpsCompressionConfig,
    [
      "enabled",
      "keep_recent_turns",
      "keep_bridge_turns",
      "external_model",
      "endpoint_url",
      "endpoint_model",
      "endpoint_timeout_sec",
      "max_per_chat",
      "buffer_tokens",
      "partial_target_ratio",
      "threshold_pct",
      "threshold_tokens",
    ],
  ],
  ["config file", schemaCorpsFichierConfig, ["type", "content"]],
  ["config patch", schemaCorpsModificationConfig, ["changes", "force"]],
  ["config change", schemaChangementConfig, ["path", "to", "delete", "from", "from_absent"]],
  ["audit verify", schemaCorpsVerificationJournal, ["from", "to"]],
  [
    "audit settings",
    schemaCorpsReglagesJournal,
    ["retention_days", "hold", "hold_reason", "forwarding_expected"],
  ],
  ["https", schemaCorpsHttps, ["enabled"]],
  ["listen", schemaCorpsEcoute, ["listen"]],
  [
    "connector create",
    schemaCorpsConnecteurPartage,
    ["provider_type", "api_key", "label", "base_url", "default_model", "models_json", "context_window"],
  ],
  [
    "connector update",
    schemaCorpsMajConnecteurPartage,
    ["api_key", "label", "base_url", "default_model", "models_json", "context_window", "enabled"],
  ],
  ["allowed providers", schemaCorpsFournisseursAutorises, ["allowed"]],
  ["voice models", schemaCorpsModelesVoix, ["section"]],
  ["system prompt", schemaCorpsPromptSysteme, ["content"]],
  ["executors", schemaCorpsExecuteurs, ["executors"]],
  ["placement", schemaCorpsPlacement, ["host_id"]],
  [
    "remote backup",
    schemaCorpsSauvegardeDistante,
    [
      "enabled",
      "connector",
      "scope",
      "host",
      "port",
      "user",
      "remote_path",
      "dest_path",
      "strict_host_key_checking",
      "schedule_enabled",
      "schedule_every",
      "schedule_unit",
      "key_path",
      "known_hosts",
      "timeout_sec",
      "last_send",
    ],
  ],
  ["backup key", schemaCorpsCleSauvegarde, ["key"]],
  ["backup password", schemaCorpsMotDePasseSauvegarde, ["password"]],
  ["backup send", schemaCorpsEnvoiSauvegarde, ["scope"]],
  ["image test", schemaCorpsEssaiImages, ["provider", "url", "model", "verify", "ca_pem", "api_key"]],
  ["image key", schemaCorpsCleImages, ["api_key", "url"]],
];

describe("consumer keys", () => {
  it.each(KEYS_READ)("%s: every key the handler reads is in the schema", (_name, schema, keys) => {
    expect(Object.keys(schema.shape)).toEqual(expect.arrayContaining([...keys]));
  });

  it("the voice forms keep every key they hold (the test reads the whole voice section)", () => {
    const form = { enabled: true, stt: { endpoint_url: "u" }, tts: {} };
    expect(schemaCorpsEssaiVoix.parse(form)).toEqual(form);
    expect(schemaCorpsModelesVoix.parse({ section: "tts", endpoint_url: "u" })).toEqual({
      section: "tts",
      endpoint_url: "u",
    });
  });
});

describe("what the interface sends reaches the handlers", () => {
  let root: string;
  let restore: () => void;
  let db: BaseDeTest;
  let app: FastifyInstance;
  let audit: JournalDeTest;
  const file = (): string => join(root, "config.json");
  const send = (method: "GET" | "POST" | "PATCH" | "PUT", url: string, body?: unknown) =>
    app.inject({
      method,
      url,
      headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
    });

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "elpis-route-bodies-"));
    audit = journalDeTest("admin");
    restore = surchargerConfig({ CONFIG_JSON_PATH: file(), PROJECT_ROOT: root });
    writeFileSync(file(), "{}");
    invalidateConfigCache();
    db = ouvrirBaseDeTest("sqlite");
    await initialiserBase(db.base);
    app = await appTest({
      mode: "admin",
      familles: [
        creerFamilleAdminConfig({ journal: journalMuet, fermerClientCompression: async () => {} }),
        creerFamilleAdminLlm({ base: db.base }),
        creerFamilleSauvegarde({ base: db.base, journal: journalMuet, env: {} }),
      ],
      gardes: {
        admin: (req) => {
          req.utilisateur = { id: 1, username: "root" };
        },
        staff: (req) => {
          req.utilisateur = { id: 1, username: "root" };
        },
      },
    });
  });

  afterAll(async () => {
    await app.close();
    audit.fermer();
    restore();
    invalidateConfigCache();
    await db.fermer();
    rmSync(root, { recursive: true, force: true });
  });

  it("compression: the whole form is read, an unknown key dropped", async () => {
    const r = await send("POST", "/api/admin/compression-config", {
      enabled: false,
      keep_recent_turns: 8,
      keep_bridge_turns: 3,
      external_model: " ext ",
      endpoint_url: "http://c:9/v1/chat/completions",
      endpoint_model: "cm",
      endpoint_timeout_sec: 45,
      max_per_chat: 4,
      buffer_tokens: 100,
      partial_target_ratio: 0.4,
      threshold_pct: 50,
      threshold_tokens: 9000,
      extra: 1,
    });
    expect([r.statusCode, r.json()]).toEqual([
      200,
      {
        enabled: false,
        keep_recent_turns: 8,
        keep_bridge_turns: 3,
        external_model: "ext",
        endpoint_url: "http://c:9/v1/chat/completions",
        endpoint_model: "cm",
        endpoint_timeout_sec: 45,
        max_per_chat: 4,
        buffer_tokens: 100,
        partial_target_ratio: 0.4,
        threshold_pct: 50,
        threshold_tokens: 9000,
      },
    ]);
  });

  it("field changes: to, from, delete, from_absent and force reach the writer", async () => {
    writeFileSync(file(), JSON.stringify({ app: { name: "a", old: 1 } }));
    invalidateConfigCache();
    const r = await send("PATCH", "/api/admin/config", {
      changes: [
        { path: "app.name", from: "stale", to: "b" },
        { path: "app.old", delete: true },
        { path: "app.max_upload_mb", from_absent: true, to: 2.0 },
      ],
      force: true,
    });
    expect([r.statusCode, r.json()]).toEqual([200, { ok: true, applied: 3 }]);
    expect(readFileSync(file(), "utf-8")).toBe(
      '{\n  "app": {\n    "name": "b",\n    "max_upload_mb": 2\n  }\n}\n',
    );
  });

  it("a config.json keeping the removed queue keys: read by the console, a change saved, the old keys left as written", async () => {
    const legacy = {
      llama: { model: "m", max_models: 2, max_concurrency: 4 },
      llm: { scheduling_mode: "optimized", max_requests_per_user: 3 },
    };
    writeFileSync(file(), JSON.stringify(legacy));
    invalidateConfigCache();
    expect(configFile().llm.max_requests_per_user).toBe(3);
    const read = await send("GET", "/api/admin/config-file?type=main");
    expect(read.statusCode).toBe(200);
    expect(JSON.parse(read.json<{ content: string }>().content)).toEqual(legacy);
    const r = await send("PATCH", "/api/admin/config", {
      changes: [{ path: "llama.model", from: "m", to: "n" }],
    });
    expect([r.statusCode, r.json()]).toEqual([200, { ok: true, applied: 1 }]);
    expect(JSON.parse(readFileSync(file(), "utf-8"))).toEqual({
      llama: { model: "n", max_models: 2, max_concurrency: 4 },
      llm: { scheduling_mode: "optimized", max_requests_per_user: 3 },
    });
  });

  it("remote backup: the form the console shows is written, key path and known hosts included", async () => {
    writeFileSync(file(), "{}");
    invalidateConfigCache();
    const shown = (await send("GET", "/api/admin/backup/remote")).json<Record<string, unknown>>();
    const r = await send("POST", "/api/admin/backup/remote", {
      ...shown,
      host: "backup.lan",
      port: 2222,
      key_path: "/srv/backup/key",
      known_hosts: "/srv/backup/known_hosts",
      schedule_every: "",
    });
    expect(r.statusCode).toBe(200);
    const stored = (
      JSON.parse(readFileSync(file(), "utf-8")) as { backup: { remote: Record<string, unknown> } }
    ).backup.remote;
    expect([
      stored["host"],
      stored["port"],
      stored["key_path"],
      stored["known_hosts"],
      stored["schedule_every"],
    ]).toEqual(["backup.lan", 2222, "/srv/backup/key", "/srv/backup/known_hosts", 1]);
    expect(Object.keys(stored)).not.toContain("next_run_at");
  });

  it("a shared connector: every field the drawer sends is stored", async () => {
    const r = await send("POST", "/api/admin/llm/connectors", {
      provider_type: "llamacpp",
      base_url: "http://llm.lan:8080/v1",
      label: "Local",
      default_model: "m1",
      models_json: "m1,m2",
      context_window: 32768,
    });
    expect(r.statusCode).toBe(200);
    const listed = (await send("GET", "/api/admin/llm/connectors")).json<{
      connectors: Record<string, unknown>[];
    }>();
    const row = listed.connectors[0] ?? {};
    expect([
      row["provider_type"],
      row["base_url"],
      row["label"],
      row["default_model"],
      row["models_json"],
      row["context_window"],
    ]).toEqual(["llamacpp", "http://llm.lan:8080/v1", "Local", "m1", "m1,m2", 32768]);
  });

  it("a wrong-typed field is a 422 the interface decodes, with the French message and no input echoed", async () => {
    const text = await send("POST", "/api/admin/compression-config", { external_model: 5 });
    expect(text.statusCode).toBe(422);
    expect(schemaErreur422.safeParse(text.json()).success).toBe(true);
    expect(text.json()).toEqual({
      detail: [
        {
          type: "invalid_type",
          loc: ["body", "external_model"],
          msg: "type invalide (texte attendu)",
          input: null,
        },
      ],
    });
    const number = await send("PATCH", "/api/admin/config", {
      changes: [{ path: "a.b", to: 1, delete: "yes" }],
    });
    expect(number.json()).toEqual({
      detail: [
        {
          type: "invalid_type",
          loc: ["body", "changes", 0, "delete"],
          msg: "type invalide (booléen attendu)",
          input: null,
        },
      ],
    });
    const absent = await send("PATCH", "/api/admin/config");
    expect([absent.statusCode, absent.json()]).toEqual([
      422,
      { detail: [{ type: "invalid_type", loc: ["body"], msg: "champ requis", input: null }] },
    ]);
  });
});
