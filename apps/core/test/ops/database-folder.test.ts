// SPDX-License-Identifier: MIT
/** apps/core/test/ops/database-folder.test.ts — the files kept beside the database (password and its pending copy, switchover flag, job record, schema lock) share the database's own folder when DB_PATH holds `..` after a link. */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { dbPassword, invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { generationPubliee, prendreVerrouSchema } from "@elpis/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { saved } from "../../src/admin/routes-base";
import { cheminDrapeau, cheminJob, pendingPassword, savePassword } from "../../src/ops/bascule";

/** `{T}/x/link` → `{T}/y/a`: the database `{T}/x/link/../db/app.db` is in `{T}/y/db` once the link is followed; `{T}/x/db` is what folding `..` on the text names. */
let T = "";
let undo: () => void = () => undefined;
const physicalFolder = (p: string): string => realpathSync.native(path.dirname(p)).replaceAll(T, "{T}");

beforeAll(() => {
  T = realpathSync.native(mkdtempSync(path.join(tmpdir(), "elpis-db-folder-")));
  mkdirSync(path.join(T, "x"));
  mkdirSync(path.join(T, "y", "a"), { recursive: true });
  mkdirSync(path.join(T, "y", "db"));
  symlinkSync(path.join(T, "y", "a"), path.join(T, "x", "link"));
  vi.stubEnv("APP_DB_PASSWORD", "");
  undo = surchargerConfig({
    DB_PATH: `${T}/x/link/../db/app.db`,
    CONFIG_JSON_PATH: path.join(T, "absent.json"),
  });
  invalidateConfigCache();
});

afterAll(() => {
  undo();
  invalidateConfigCache();
  vi.unstubAllEnvs();
  rmSync(T, { recursive: true, force: true });
});

describe("files beside a database whose path holds `..` after a link", () => {
  it("the password the switch saves is the one the connection reads and the console reports", () => {
    savePassword("pw-saved");
    expect([
      dbPassword(),
      saved({})["password_present"],
      readFileSync(path.join(T, "y", "db", ".db_password"), "utf8"),
    ]).toEqual(["pw-saved", true, "pw-saved"]);
  });

  it("the pending password is written and read in the database's folder", () => {
    savePassword("pw-pending", true);
    expect([pendingPassword(), existsSync(path.join(T, "y", "db", ".db_password.pending"))]).toEqual([
      "pw-pending",
      true,
    ]);
  });

  it("the switchover flag and the job record are in the database's folder; startup reads that flag", () => {
    writeFileSync(cheminDrapeau(), JSON.stringify({ generation: 3, since: 0, published: true }));
    expect([physicalFolder(cheminDrapeau()), physicalFolder(cheminJob()), generationPubliee()]).toEqual([
      "{T}/y/db",
      "{T}/y/db",
      3,
    ]);
  });

  it("the schema lock is taken in the database's folder", async () => {
    const lock = await prendreVerrouSchema();
    try {
      expect(lock === null ? null : physicalFolder(lock.chemin)).toBe("{T}/y/db");
    } finally {
      await lock?.rendre();
    }
  });

  it("nothing lands in the folder the path names before its link is followed", () => {
    expect(existsSync(path.join(T, "x", "db"))).toBe(false);
  });
});
