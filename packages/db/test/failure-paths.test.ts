// SPDX-License-Identifier: MIT
/** packages/db/test/failure-paths.test.ts — failures that used to be swallowed now surface or are traced (SQLite). */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { brancherJournal } from "@elpis/common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockConfig = vi.hoisted(() => ({ dbPath: "" }));

vi.mock("@elpis/config", async (original) => {
  const real = await original<{ config: typeof configReel }>();
  return {
    ...real,
    config: new Proxy(real.config, {
      get: (target, key, receiver) =>
        key === "DB_PATH" ? mockConfig.dbPath : Reflect.get(target, key, receiver),
    }),
    besideDatabase: (name: string) => `${dirname(mockConfig.dbPath)}/${name}`,
    configFile: () => ({ database: { generation: 3 } }),
  };
});

import { apresValidation, ouvrirBase, ouvrirSceauImages, tableColumns, walCheckpoint } from "../src/index";
import type { Base, Executeur } from "../src/index";
import { publishedGeneration } from "../src/startup";
import { schemaIncomplet } from "../src/schema";
import type { config as configReel } from "@elpis/config";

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

  it("a failing PRAGMA reaches the caller instead of reading as 'no column'", async () => {
    const failing = {
      dialecte: "sqlite",
      all: (sql: string) => Promise.reject(new Error(`failed: ${sql}`)),
    } as unknown as Executeur;
    await expect(tableColumns(failing, "t")).rejects.toThrow(/PRAGMA table_info/u);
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

  it("failing rollback: the original error wins and the rollback failure is warned about", async () => {
    const spy = vi
      .spyOn(base as unknown as { terminer: (s: unknown, valider: boolean) => Promise<void> }, "terminer")
      .mockRejectedValue(new Error("rollback failed"));
    await expect(
      base.transaction(async () => {
        throw new Error("original");
      }),
    ).rejects.toThrow("original");
    spy.mockRestore();
    expect(lines.some((l) => l.startsWith("WARNING") && l.includes("rollback of a failed transaction"))).toBe(
      true,
    );
  });

  it("failing ROLLBACK TO SAVEPOINT: the inner error wins and the failure is warned about", async () => {
    await expect(
      base.transaction(async () => {
        await base.transaction(async () => {
          const store = (
            base as unknown as {
              contexte: {
                getStore(): { session: { executer(sql: string, ...rest: unknown[]): Promise<unknown> } };
              };
            }
          ).contexte.getStore();
          const real = store.session.executer.bind(store.session);
          vi.spyOn(store.session, "executer").mockImplementation((sql, ...rest) =>
            sql.startsWith("ROLLBACK TO SAVEPOINT")
              ? Promise.reject(new Error("savepoint gone"))
              : real(sql, ...rest),
          );
          throw new Error("inner");
        });
      }),
    ).rejects.toThrow("inner");
    expect(lines.some((l) => l.startsWith("WARNING") && l.includes("rollback to savepoint failed"))).toBe(
      true,
    );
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
    expect(r).toEqual({ motif: "illisible avec la clé de chiffrement actuelle", cleAbsente: false });
  });
});

describe("generationPubliee", () => {
  let flagDir: string;

  beforeEach(() => {
    flagDir = mkdtempSync(join(tmpdir(), "elpis-db-flag-"));
    mockConfig.dbPath = join(flagDir, "app.db");
  });

  afterEach(() => {
    rmSync(flagDir, { recursive: true, force: true });
  });

  it("no switchover flag: config generation, no log", () => {
    expect(publishedGeneration()).toBe(3);
    expect(lines).toEqual([]);
  });

  it("published flag above the config generation wins", () => {
    writeFileSync(join(flagDir, ".db_maintenance"), JSON.stringify({ published: true, generation: 5 }));
    expect(publishedGeneration()).toBe(5);
  });

  it("unreadable flag: config generation and a warning", () => {
    writeFileSync(join(flagDir, ".db_maintenance"), "{not json");
    expect(publishedGeneration()).toBe(3);
    expect(lines.some((l) => l.startsWith("WARNING") && l.includes("switchover flag unreadable"))).toBe(true);
  });
});

describe("generationPubliee with a flag that is not written as the switchover writes it", () => {
  let flagDir: string;
  beforeEach(() => {
    flagDir = mkdtempSync(join(tmpdir(), "elpis-db-flag-"));
    mockConfig.dbPath = join(flagDir, "app.db");
  });
  afterEach(() => {
    rmSync(flagDir, { recursive: true, force: true });
  });

  it.each([
    ["no published key", { generation: 5 }, 3],
    ["published as text", { generation: 5, published: "true" }, 3],
    ["published as 1", { generation: 5, published: 1 }, 3],
    ["generation as text", { generation: "5", published: true }, 3],
    ["published and written", { generation: 5, published: true }, 5],
  ])("%s", (_label, flag, expected) => {
    writeFileSync(join(flagDir, ".db_maintenance"), JSON.stringify(flag));
    expect(publishedGeneration()).toBe(expected);
  });
});
