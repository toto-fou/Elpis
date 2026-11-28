// SPDX-License-Identifier: MIT
/** apps/core/test/admin/error-outcomes.test.ts — status and body the console gives for the refusals it raises as errors: backup secrets, a config section of the wrong shape, an unreadable reply of the tool host. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { config, invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { controleSante, listerConteneurs } from "../../src/admin/executeurs";
import { creerCompte, demarrerCore } from "../contracts/aides";
import type { CoreDeTest } from "../contracts/aides";

vi.mock("../../src/relay/hotes", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  sandboxHostFor: async () => ({ url: "http://127.0.0.1:1", token: "t", name: "h" }),
}));
vi.mock("../../src/admin/pilote-bac", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  appelerHote: async () => [],
}));

let core: CoreDeTest;
let cookie = "";

beforeAll(async () => {
  core = await demarrerCore("admin");
  await creerCompte(core.base, "zoe", "mdp-de-zoe-1", 1);
  cookie = await core.connecter("zoe", "mdp-de-zoe-1");
});

afterAll(async () => {
  await core.fermer();
});

async function request(method: "GET" | "POST", url: string, body?: unknown) {
  const r = await core.app.inject({
    method: method,
    url,
    headers: { cookie, "x-elpis-console": "1" },
    ...(body === undefined ? {} : { payload: body as object }),
  });
  return { status: r.statusCode, body: r.body };
}

describe("backup secrets through the console", () => {
  it("a password with a line break or a lone surrogate: 400 with the sentence as detail", async () => {
    expect(await request("POST", "/api/admin/backup/remote/password", { password: "a\nb" })).toEqual({
      status: 400,
      body: '{"detail":"Le mot de passe ne peut pas contenir de saut de ligne"}',
    });
    const r = await request("POST", "/api/admin/backup/remote/password", { password: "pa\ud800ss" });
    expect(r.status).toBe(400);
    expect(JSON.parse(r.body)).toEqual({
      detail: "'utf-8' codec can't encode character '\\ud800' in position 2: surrogates not allowed",
    });
  });

  it("a key with a lone surrogate: 500, plain text", async () => {
    expect(
      await request("POST", "/api/admin/backup/remote/key", { key: "-----BEGIN PRIVATE KEY-----\n\ud800" }),
    ).toEqual({ status: 500, body: "Internal Server Error" });
  });
});

describe("config.json section of the wrong shape", () => {
  it("revoking every session when `security` is not an object: 500, config.json intact", async () => {
    const text = '{"security": 5}';
    writeFileSync(config.CONFIG_JSON_PATH, text);
    invalidateConfigCache();
    expect(await request("POST", "/api/admin/security/sessions/revoke-all")).toEqual({
      status: 500,
      body: "Internal Server Error",
    });
    expect(readFileSync(config.CONFIG_JSON_PATH, "utf-8")).toBe(text);
    writeFileSync(config.CONFIG_JSON_PATH, "{}");
    invalidateConfigCache();
  });

  it("revoking every session when `security.session` is not an object: 500", async () => {
    writeFileSync(config.CONFIG_JSON_PATH, '{"security": {"session": []}}');
    invalidateConfigCache();
    expect(await request("POST", "/api/admin/security/sessions/revoke-all")).toEqual({
      status: 500,
      body: "Internal Server Error",
    });
    writeFileSync(config.CONFIG_JSON_PATH, "{}");
    invalidateConfigCache();
  });
});

describe("tool host reply that is not an object", () => {
  const actor = { id: 1, username: "zoe" };

  it("health check and container list refuse it with the host sentence", async () => {
    await expect(controleSante(actor, "image:1")).rejects.toThrow("réponse de l'hôte illisible");
    await expect(listerConteneurs(actor)).rejects.toThrow("réponse de l'hôte illisible");
  });

  it("through the console: 500, plain text", async () => {
    expect(await request("GET", "/api/admin/sandbox/containers")).toEqual({
      status: 500,
      body: "Internal Server Error",
    });
  });
});

describe("backup download of a file dated before 1980", () => {
  it("answers 500, plain text", async () => {
    const dir = mkdtempSync(join(tmpdir(), "elpis-backup-old-"));
    mkdirSync(join(dir, "user_db"));
    const file = join(dir, "user_db", "old.txt");
    writeFileSync(file, "x");
    utimesSync(file, 100, 100);
    const undo = surchargerConfig({ PROJECT_ROOT: dir });
    try {
      expect(await request("GET", "/api/admin/backup?scope=db")).toEqual({
        status: 500,
        body: "Internal Server Error",
      });
    } finally {
      undo();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("backup download of a file with an impossible date", () => {
  it("400 with the out-of-bounds sentence, and no archive is served", async () => {
    const root = mkdtempSync(join(tmpdir(), "elpis-backup-date-"));
    mkdirSync(join(root, "user_db"));
    const file = join(root, "user_db", "far.txt");
    writeFileSync(file, "x");
    utimesSync(file, 1e13, 1e13);
    const undo = surchargerConfig({ PROJECT_ROOT: root });
    try {
      expect(await request("GET", "/api/admin/backup?scope=db")).toEqual({
        status: 400,
        body: '{"detail":"Paramètre hors bornes."}',
      });
    } finally {
      undo();
      rmSync(root, { recursive: true, force: true });
    }
  });
});
