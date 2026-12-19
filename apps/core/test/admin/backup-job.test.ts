// SPDX-License-Identifier: MIT
/** apps/core/test/admin/backup-job.test.ts — the console's backup runs as a followed job: progress, one archive served once then removed, a cancel that leaves nothing behind, one backup at a time (real core). */
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { surchargerConfig } from "@elpis/config";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { creerCompte, demarrerCore } from "../contracts/aides";
import type { CoreDeTest } from "../contracts/aides";

let core: CoreDeTest;
let cookie = "";
let construction = "";
let sandboxes = "";
let tmpAvant: string | undefined;
let remettre: () => void;

const CONSOLE = { "x-elpis-console": "1" };

beforeAll(async () => {
  core = await demarrerCore("admin");
  await creerCompte(core.base, "zoe", "mdp-de-zoe-1", 1);
  cookie = await core.connecter("zoe", "mdp-de-zoe-1");
  construction = mkdtempSync(join(tmpdir(), "elpis-construction-"));
  sandboxes = mkdtempSync(join(tmpdir(), "elpis-sandboxes-"));
  mkdirSync(join(sandboxes, "zoe"));
  // Text that deflates slowly enough for a cancel to land during the build.
  for (let i = 0; i < 4; i++)
    writeFileSync(join(sandboxes, "zoe", `f${i}.txt`), randomBytes(8 * 1024 * 1024).toString("hex"));
  remettre = surchargerConfig({ SANDBOX_DIR: sandboxes });
  tmpAvant = process.env["TMPDIR"];
  process.env["TMPDIR"] = construction;
});

afterAll(async () => {
  if (tmpAvant === undefined) delete process.env["TMPDIR"];
  else process.env["TMPDIR"] = tmpAvant;
  remettre();
  await core.fermer();
  rmSync(construction, { recursive: true, force: true });
  rmSync(sandboxes, { recursive: true, force: true });
});

afterEach(async () => {
  await core.appeler("POST", "/api/admin/backup/job/cancel", { cookie, corps: {} });
  await finie();
});

type Tache = {
  state: string;
  cancelling: boolean;
  step: string;
  files: number;
  bytes: number;
  filename: string | null;
  size: number | null;
  error: string | null;
} | null;

const lire = async (): Promise<Tache> =>
  ((await core.appeler("GET", "/api/admin/backup/job", { cookie })) as { job: Tache }).job;

/** The job once it no longer runs. */
async function finie(): Promise<Tache> {
  for (let i = 0; i < 600; i++) {
    const t = await lire();
    if (t?.state !== "running") return t;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("backup still running");
}

describe("console backup job", () => {
  it("built on disk under $TMPDIR, followed, served once, then removed", async () => {
    expect(
      await core.appeler("POST", "/api/admin/backup/job", { cookie, corps: { scope: "sandboxes" } }),
    ).toMatchObject({
      ok: true,
      job: { state: "running", scope: "sandboxes" },
    });
    const t = await finie();
    expect(t).toMatchObject({
      state: "done",
      step: "fin de l'archive",
      files: 4,
      bytes: 4 * 16 * 1024 * 1024,
      error: null,
    });
    expect(t?.filename).toMatch(/^backup_sandboxes_\d+\.zip$/u);
    expect(readdirSync(construction)).toHaveLength(1);
    const r = await core.app.inject({
      method: "GET",
      url: "/api/admin/backup/job/archive",
      headers: { cookie, ...CONSOLE },
    });
    expect([r.statusCode, r.headers["content-type"], r.rawPayload.length]).toEqual([
      200,
      "application/zip",
      t?.size,
    ]);
    expect(r.headers["content-disposition"]).toBe(`attachment; filename="${t?.filename}"`);
    expect(readdirSync(construction)).toEqual([]);
    expect(await lire()).toBeNull();
  });

  it("a cancel stops the build and leaves no archive", async () => {
    await core.appeler("POST", "/api/admin/backup/job", { cookie, corps: { scope: "sandboxes" } });
    expect(await core.appeler("POST", "/api/admin/backup/job/cancel", { cookie, corps: {} })).toEqual({
      ok: true,
    });
    expect((await finie())?.state).toBe("cancelled");
    expect(readdirSync(construction)).toEqual([]);
  });

  it("right after a cancel the build says it is stopping, and a new one is refused with that reason until it has", async () => {
    await core.appeler("POST", "/api/admin/backup/job", { cookie, corps: { scope: "sandboxes" } });
    await core.appeler("POST", "/api/admin/backup/job/cancel", { cookie, corps: {} });
    const juste = await lire();
    const relance = await core.app.inject({
      method: "POST",
      url: "/api/admin/backup/job",
      headers: { cookie },
      payload: { scope: "sandboxes" },
    });
    expect([
      juste?.state === "cancelled" || juste?.cancelling === true,
      relance.statusCode === 200 ||
        relance.json<{ detail: string }>().detail ===
          "La sauvegarde annulée s'arrête : relancez dans un instant.",
    ]).toEqual([true, true]);
  });

  it("one backup at a time; no archive to serve without a finished one", async () => {
    await core.appeler("POST", "/api/admin/backup/job", { cookie, corps: { scope: "sandboxes" } });
    const second = await core.app.inject({
      method: "POST",
      url: "/api/admin/backup/job",
      headers: { cookie },
      payload: { scope: "sandboxes" },
    });
    expect([second.statusCode, second.json<{ detail: string }>().detail]).toEqual([
      409,
      "Une sauvegarde est déjà en cours : attendez sa fin ou annulez-la.",
    ]);
    const archive = await core.app.inject({
      method: "GET",
      url: "/api/admin/backup/job/archive",
      headers: { cookie, ...CONSOLE },
    });
    expect(archive.statusCode).toBe(404);
    const invalide = await core.app.inject({
      method: "POST",
      url: "/api/admin/backup/job",
      headers: { cookie },
      payload: { scope: "zzz" },
    });
    expect(invalide.statusCode).toBe(400);
  });
});
