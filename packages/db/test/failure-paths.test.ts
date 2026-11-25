// SPDX-License-Identifier: MIT
/** packages/db/test/failure-paths.test.ts — failures that used to be swallowed now surface or are traced (SQLite). */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { brancherJournal } from "@elpis/commun";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { apresValidation, ouvrirBase, ouvrirSceauImages, tableColumns, walCheckpoint } from "../src/index";
import type { Base } from "../src/index";
import { schemaIncomplet } from "../src/schema";

let dir: string;
let base: Base;
let lines: string[];

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "elpis-db-failures-"));
  base = ouvrirBase({ backend: "sqlite", path: join(dir, "app.db"), lockTimeoutMs: 2000 });
  await base.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, nom TEXT)");
  lines = [];
  const note =
    (level: string) =>
    (...args: unknown[]): void => {
      lines.push(`${level} ${args.map(String).join(" ")}`);
    };
  brancherJournal(() => ({
    debug: note("DEBUG"),
    info: note("INFO"),
    warn: note("WARNING"),
    error: note("ERROR"),
  }));
});

afterEach(() => {
  brancherJournal(null);
  rmSync(dir, { recursive: true, force: true });
});

describe("tableColumns", () => {
  it("lists the columns, and an empty list for a missing table (not an error)", async () => {
    expect(await tableColumns(base, "t")).toEqual(["id", "nom"]);
    expect(await tableColumns(base, "missing")).toEqual([]);
  });

  it("a database failure now reaches the caller instead of reading as 'no column'", async () => {
    await base.fermer();
    await expect(tableColumns(base, "t")).rejects.toBeInstanceOf(Error);
  });
});

describe("traced fallbacks", () => {
  it("schemaIncomplet: a failing check is taken as incomplete and warned about", async () => {
    await base.fermer();
    expect(await schemaIncomplet(base)).toBe(true);
    expect(lines.some((l) => l.startsWith("WARNING") && l.includes("schema check failed"))).toBe(true);
  });

  it("walCheckpoint: a failing checkpoint does not throw and is warned about", async () => {
    await base.fermer();
    await expect(walCheckpoint(base)).resolves.toBeUndefined();
    expect(lines.some((l) => l.startsWith("WARNING") && l.includes("WAL checkpoint"))).toBe(true);
  });

  it("after-commit callback that throws: the transaction stays committed and the failure is warned about", async () => {
    await base.transaction(async () => {
      await base.run("INSERT INTO t(nom) VALUES ('kept')");
      apresValidation(base, () => {
        throw new Error("callback failed");
      });
    });
    expect(await base.all("SELECT nom FROM t")).toEqual([{ nom: "kept" }]);
    expect(lines.some((l) => l.startsWith("WARNING") && l.includes("after-commit callback"))).toBe(true);
  });

  it("failed transaction: the original error wins, the rollback stays silent when it succeeds", async () => {
    await expect(
      base.transaction(async () => {
        await base.run("INSERT INTO t(nom) VALUES ('lost')");
        throw new Error("original");
      }),
    ).rejects.toThrow("original");
    expect(await base.all("SELECT nom FROM t")).toEqual([]);
    expect(lines).toEqual([]);
  });
});

describe("ouvrirSceauImages", () => {
  const fernetOf = (clear: string) => ({ ouvrir: () => ({ clair: clear }) });

  it("a decrypted seal that is not JSON is reported as unreadable, not thrown", () => {
    const r = ouvrirSceauImages("token", fernetOf("not json"));
    expect(r).toMatchObject({ cleAbsente: false });
    expect("motif" in r).toBe(true);
  });
});
