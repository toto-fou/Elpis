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
  it("a password with a line break: 400 with the sentence as detail; a lone surrogate: the unreadable-body 400", async () => {
    expect(await request("POST", "/api/admin/backup/remote/password", { password: "a\nb" })).toEqual({
      status: 400,
      body: '{"detail":"Le mot de passe ne peut pas contenir de saut de ligne"}',
    });
    const r = await request("POST", "/api/admin/backup/remote/password", { password: "pa\ud800ss" });
    expect(r.status).toBe(400);
    expect(JSON.parse(r.body)).toEqual({ detail: "Corps JSON invalide." });
  });

  it("a key with a lone surrogate: the unreadable-body 400", async () => {
    expect(
      await request("POST", "/api/admin/backup/remote/key", { key: "-----BEGIN PRIVATE KEY-----\n\ud800" }),
    ).toEqual({ status: 400, body: '{"detail":"Corps JSON invalide."}' });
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

/** The console's backup of `scope` run to its end: the job as last read. */
async function sauvegarde(
  scope: string,
): Promise<{ state: string; error: string | null; filename: string | null }> {
  expect((await request("POST", "/api/admin/backup/job", { scope })).status).toBe(200);
  for (;;) {
    const { job } = JSON.parse((await request("GET", "/api/admin/backup/job")).body) as {
      job: { state: string; error: string | null; filename: string | null };
    };
    if (job.state !== "running") return job;
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe("backup of a file dated before 1980", () => {
  it("the job fails with the reason, and no archive is served", async () => {
    const dir = mkdtempSync(join(tmpdir(), "elpis-backup-old-"));
    mkdirSync(join(dir, "user_db"));
    const file = join(dir, "user_db", "old.txt");
    writeFileSync(file, "x");
    utimesSync(file, 100, 100);
    const undo = surchargerConfig({ PROJECT_ROOT: dir });
    try {
      expect(await sauvegarde("db")).toMatchObject({
        state: "error",
        error: "Sauvegarde impossible : ZIP does not support timestamps before 1980",
        filename: null,
      });
      expect((await request("GET", "/api/admin/backup/job/archive")).status).toBe(404);
    } finally {
      undo();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("backup of a file with an impossible date", () => {
  it("the job fails with the out-of-bounds sentence, and no archive is served", async () => {
    const root = mkdtempSync(join(tmpdir(), "elpis-backup-date-"));
    mkdirSync(join(root, "user_db"));
    const file = join(root, "user_db", "far.txt");
    writeFileSync(file, "x");
    utimesSync(file, 1e13, 1e13);
    const undo = surchargerConfig({ PROJECT_ROOT: root });
    try {
      expect(await sauvegarde("db")).toMatchObject({
        state: "error",
        error: "Sauvegarde impossible : un fichier porte une date hors bornes.",
      });
      expect((await request("GET", "/api/admin/backup/job/archive")).status).toBe(404);
    } finally {
      undo();
      rmSync(root, { recursive: true, force: true });
    }
  });
});
