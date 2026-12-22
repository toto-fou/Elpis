// SPDX-License-Identifier: MIT
/** packages/config/test/retired-path-keys.test.ts — data folder paths of config.json: read only when their variable is unset, warned once unless they hold the default, never with their value. */
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { brancherJournal } from "@elpis/common";

import { calculerReglages, reinitialiserCaches } from "../src/index";

let racine: string;
const warnings: string[] = [];

beforeEach(() => {
  reinitialiserCaches();
  warnings.length = 0;
  racine = realpathSync(mkdtempSync(path.join(tmpdir(), "elpis-retired-")));
  const none = (): void => {};
  brancherJournal(() => ({
    debug: none,
    info: none,
    warn: (...a: unknown[]): void => void warnings.push(a.join(" ")),
    error: none,
  }));
});

afterEach(() => {
  brancherJournal(null);
  reinitialiserCaches();
  rmSync(racine, { recursive: true, force: true });
});

const reglages = (env: Record<string, string>, file: unknown) =>
  calculerReglages(env, file, racine, path.join(racine, "config.json")).reglages;
const retired = (): string[] => warnings.filter((w) => w.includes("read until 0.5.0"));

describe("data folder paths of config.json", () => {
  it("another value is read while its variable is unset, warned once by key and variable; the default is not", () => {
    const file = {
      app: { sandbox_dir: "/srv/bacs-a", db_path: "donnees/app.db", memory_dir: "user_db/memoire" },
      office_preview: { cache_dir: "/srv/cache-a" },
    };
    const r = reglages({}, file);
    reglages({}, file);
    expect([r.SANDBOX_DIR, r.DB_PATH, r.MEMORY_DIR]).toEqual([
      "/srv/bacs-a",
      path.join(racine, "donnees", "app.db"),
      path.join(racine, "user_db", "memoire"),
    ]);
    expect(retired()).toEqual(
      [
        ["app.db_path", "APP_DB_PATH"],
        ["app.sandbox_dir", "APP_SANDBOX_DIR"],
        ["office_preview.cache_dir", "APP_OFFICE_CACHE_DIR"],
      ].map(
        ([key, variable]) =>
          `config.json › ${key}: read until 0.5.0 only; write ${variable} in .env (./elpis configure moves it)`,
      ),
    );
    for (const w of warnings) expect(w).not.toMatch(/srv|donnees/u);
  });

  it("the variable wins, the key is neither read nor warned", () => {
    const r = reglages({ APP_SANDBOX_DIR: "/srv/env" }, { app: { sandbox_dir: "/srv/file" } });
    expect(r.SANDBOX_DIR).toBe("/srv/env");
    expect(retired()).toEqual([]);
  });
});
