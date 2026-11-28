// SPDX-License-Identifier: MIT
/** apps/core/test/admin/config-routes-characterization.test.ts — replies, disk bytes and audit lines of the configuration routes for ordinary files. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Dict } from "@elpis/common";
import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { creerFamilleAdminConfig } from "../../src/admin/routes-config";
import { journalDeTest } from "../audit-log/aides-journal";
import type { JournalDeTest } from "../audit-log/aides-journal";
import { appTest, journalMuet } from "../aides";

/** A file holding path secrets (generated markers), a machine list without a token and a visible scrape token. */
const WITH_SECRETS: Dict = {
  llama: { url: "http://llm.test", api_key: "marker-llama" },
  rag: { embed: { model: "m1", api_key: "marker-embed" }, service_token: "marker-service" },
  app: { session_secret: "marker-session", max_upload_mb: 50 },
  voice: { stt: { endpoint_url: "http://stt.test", token: "marker-stt" } },
  mcp: { local_client_tokens: { "marker-client": "alice" } },
  desktop: { targets: [{ name: "win-01", agent_url: "http://10.0.0.5:8765", agent_token: "" }] },
  metrics: { scrape_token: "shown-scrape" },
};

const MASKED_VIEW =
  '{\n  "llama": {\n    "url": "http://llm.test",\n    "api_key": "********"\n  },\n  "rag": {\n    "embed": {\n      "model": "m1",\n      "api_key": "********"\n    },\n    "service_token": "********"\n  },\n  "app": {\n    "session_secret": "********",\n    "max_upload_mb": 50\n  },\n  "voice": {\n    "stt": {\n      "endpoint_url": "http://stt.test",\n      "token": "********"\n    }\n  },\n  "mcp": {\n    "local_client_tokens": "********"\n  },\n  "desktop": {\n    "targets": [\n      {\n        "name": "win-01",\n        "agent_url": "http://10.0.0.5:8765",\n        "agent_token": ""\n      }\n    ]\n  },\n  "metrics": {\n    "scrape_token": "shown-scrape"\n  }\n}';

const WRITTEN_BACK =
  '{\n  "llama": {\n    "url": "http://llm.test",\n    "api_key": "marker-llama"\n  },\n  "rag": {\n    "embed": {\n      "model": "m1",\n      "api_key": "marker-embed"\n    },\n    "service_token": "marker-service"\n  },\n  "app": {\n    "session_secret": "marker-session",\n    "max_upload_mb": 50\n  },\n  "voice": {\n    "stt": {\n      "endpoint_url": "http://stt.test",\n      "token": "marker-stt"\n    }\n  },\n  "mcp": {\n    "local_client_tokens": {\n      "marker-client": "alice"\n    }\n  },\n  "desktop": {\n    "targets": [\n      {\n        "name": "win-01",\n        "agent_url": "http://10.0.0.5:8765",\n        "agent_token": ""\n      }\n    ]\n  },\n  "metrics": {\n    "scrape_token": "shown-scrape"\n  }\n}';

describe("configuration routes: ordinary files", () => {
  let app: FastifyInstance;
  let j: JournalDeTest;
  let folder: string;
  let file: string;
  let restore: () => void;

  const write = (text: string): void => {
    writeFileSync(file, text);
    invalidateConfigCache();
  };
  const disk = (): string => readFileSync(file, "utf8");
  const call = (method: "GET" | "POST" | "PATCH", url: string, payload?: unknown) =>
    app.inject({
      method,
      url,
      ...(payload === undefined
        ? {}
        : { headers: { "content-type": "application/json" }, payload: JSON.stringify(payload) }),
    });
  const patch = (changes: Dict[], force?: boolean) =>
    call("PATCH", "/api/admin/config", force ? { changes, force } : { changes });
  const saveFile = (content: string) => call("POST", "/api/admin/config-file", { type: "main", content });

  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), "elpis-config-routes-"));
    file = join(folder, "config.json");
    restore = surchargerConfig({ CONFIG_JSON_PATH: file });
    j = journalDeTest("admin");
    app = await appTest({
      mode: "admin",
      familles: [creerFamilleAdminConfig({ journal: journalMuet, fermerClientCompression: async () => {} })],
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
    restore();
    invalidateConfigCache();
    j.fermer();
    rmSync(folder, { recursive: true, force: true });
  });

  beforeEach(() => write(JSON.stringify(WITH_SECRETS)));

  it("the file page returns a file without secrets byte for byte", async () => {
    const text =
      '{"llm": {"compaction": {"threshold_tokens": 6000}},\n "desktop": {"targets": []}, "n": 1.0}';
    write(text);
    const r = await call("GET", "/api/admin/config-file?type=main");
    expect([r.statusCode, r.body]).toEqual([200, JSON.stringify({ content: text })]);
  });

  it("the file page re-serializes a file holding secrets with each secret masked", async () => {
    const r = await call("GET", "/api/admin/config-file?type=main");
    expect([r.statusCode, r.body]).toEqual([200, JSON.stringify({ content: `${MASKED_VIEW}\n` })]);
  });

  it("the file page masks the secret keys of a file that does not parse", async () => {
    write(
      '{"rag": {"service_token": "marker-a", "embed": {"api_key": ["marker-b"]}}, "metrics": {"scrape_token": "s"}, "x": ',
    );
    const r = await call("GET", "/api/admin/config-file?type=main");
    expect([r.statusCode, r.body]).toEqual([
      200,
      JSON.stringify({
        content:
          '{"rag": {"service_token": "********", "embed": {"api_key": "********"}}, "metrics": {"scrape_token": "s"}, "x": ',
      }),
    ]);
  });

  it("a leaf change and a typed secret are written, answered and audited with the secret masked", async () => {
    const r = await patch([
      { path: "rag.embed.model", from: "m1", to: "m2" },
      { path: "voice.stt.token", from: "********", to: "marker-typed" },
      { path: "llama.api_key", from: "********", to: "********" },
    ]);
    expect([r.statusCode, r.body]).toEqual([200, '{"ok":true,"applied":3}']);
    expect(disk()).toBe(
      `${WRITTEN_BACK.replace('"model": "m1"', '"model": "m2"').replace('"marker-stt"', '"marker-typed"')}\n`,
    );
    expect(j.derniere("admin.config.patch").details).toEqual({
      force: false,
      changes: [
        { path: "rag.embed.model", before: "m1", after: "m2" },
        { path: "voice.stt.token", before: "********", after: "********" },
      ],
    });
    expect(j.brut()).not.toContain("marker-");
  });

  it("a stale leaf change is answered with the disk value and nothing is written", async () => {
    const before = disk();
    const r = await patch([
      { path: "rag.embed.model", from: "m0", to: "m2" },
      { path: "llama.timeout", from: 5, to: 6 },
      { path: "llama.url", from_absent: true, to: "http://x" },
    ]);
    expect([r.statusCode, r.body]).toEqual([
      409,
      '{"detail":"Modifié ailleurs entre-temps.","conflicts":[{"path":"rag.embed.model","current":"m1","absent":false},{"path":"llama.timeout","current":null,"absent":true},{"path":"llama.url","current":"http://llm.test"}]}',
    ]);
    expect(disk()).toBe(before);
  });

  it("refusals of a change: a section owned elsewhere, an installation-managed key, a missing value", async () => {
    const before = disk();
    const owned = await patch([{ path: "security.listen", to: "lan" }]);
    const managed = await patch([{ path: "app.session_secret", from: "********", to: "marker-x" }]);
    const missing = await patch([{ path: "llama.url" }]);
    expect([owned.statusCode, owned.body]).toEqual([
      400,
      '{"detail":"Réglé par un autre écran : security.listen.","paths":["security.listen"]}',
    ]);
    expect([managed.statusCode, managed.body]).toEqual([
      400,
      '{"detail":"Géré par l\'installation, pas par la console : app.session_secret.","paths":["app.session_secret"]}',
    ]);
    expect([missing.statusCode, missing.body]).toEqual([
      400,
      '{"detail":"Valeur manquante pour llama.url."}',
    ]);
    expect(disk()).toBe(before);
  });

  it("a save of the file page keeps every masked secret from the disk and audits what changed", async () => {
    const r = await saveFile(MASKED_VIEW.replace('"max_upload_mb": 50', '"max_upload_mb": 60'));
    expect([r.statusCode, r.body]).toEqual([200, '{"ok":true}']);
    expect(disk()).toBe(`${WRITTEN_BACK.replace('"max_upload_mb": 50', '"max_upload_mb": 60')}\n`);
    expect(j.derniere("admin.config.file_save").details).toEqual({
      changes: [{ path: "app.max_upload_mb", before: 50, after: 60 }],
    });
    expect(j.brut()).not.toContain("marker-");
  });

  it("over a file that does not parse: a change is refused, a save without masks replaces the file", async () => {
    write('{"llama": {"api_key": "marker-z", }');
    const p = await patch([{ path: "llama.url", to: "http://x" }]);
    expect([p.statusCode, p.body]).toEqual([
      500,
      '{"detail":"config.json est illisible : corrigez-le avant d\'enregistrer."}',
    ]);
    const s = await saveFile('{"llama": {"api_key": "marker-retyped", "url": "http://x"}}');
    expect([s.statusCode, s.body]).toEqual([200, '{"ok":true}']);
    expect(disk()).toBe('{\n  "llama": {\n    "api_key": "marker-retyped",\n    "url": "http://x"\n  }\n}\n');
  });
});
