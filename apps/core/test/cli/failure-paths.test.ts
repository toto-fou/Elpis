// SPDX-License-Identifier: MIT
/** apps/core/test/cli/failure-paths.test.ts — a column lookup failing mid-copy aborts the transfer and clears the target. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import Database from "better-sqlite3";

import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { initialiserBase, ouvrirBase } from "@elpis/db";
import type { Base } from "@elpis/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const columns = vi.hoisted(() => ({ fail: false }));

vi.mock("@elpis/db", async (original) => {
  const real = await original<{ tableColumns: typeof tableColumnsReel }>();
  return {
    ...real,
    tableColumns: (x: Parameters<typeof real.tableColumns>[0], table: string) =>
      columns.fail ? Promise.reject(new Error("PRAGMA table_info failed")) : real.tableColumns(x, table),
  };
});

import { cibleActive } from "../../src/ops/bascule";
import { transferer } from "../../src/ops/transfert";
import type { tableColumns as tableColumnsReel } from "@elpis/db";

describe("transferer", () => {
  let dossier: string;
  let restaurer: () => void;
  let base: Base;

  beforeAll(async () => {
    dossier = mkdtempSync(join(tmpdir(), "elpis-transfer-failure-"));
    writeFileSync(join(dossier, "config.json"), "{}");
    restaurer = surchargerConfig({
      CONFIG_JSON_PATH: join(dossier, "config.json"),
      DB_PATH: join(dossier, "user_db", "app.db"),
      DB_BACKEND: "sqlite",
      DB_GENERATION: 0,
    });
    invalidateConfigCache();
    base = ouvrirBase({ backend: "sqlite", path: join(dossier, "user_db", "app.db") });
    await initialiserBase(base);
  });

  afterAll(async () => {
    await base.fermer();
    restaurer();
    invalidateConfigCache();
    rmSync(dossier, { recursive: true, force: true });
  });

  it("a failing column lookup aborts the copy and leaves the target without tables", async () => {
    const cible = { backend: "sqlite" as const, path: join(dossier, "cible.db") };
    columns.fail = true;
    try {
      await expect(transferer(cibleActive(), cible)).rejects.toThrow(/PRAGMA table_info failed/u);
    } finally {
      columns.fail = false;
    }
    const db = new Database(cible.path, { readonly: true });
    try {
      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
        .all();
      expect(tables).toEqual([]);
    } finally {
      db.close();
    }
  });
});
