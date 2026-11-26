// SPDX-License-Identifier: MIT
/** apps/core/test/ops/silent-failures-executer.test.ts — a switchover that fails before its end clears the flag, records the error and reloads nothing. */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Dict } from "@elpis/common";
import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { cheminDrapeau, jobStatus, reinitialiserBascule, startJob } from "../../src/ops/bascule";
import type { Cible } from "../../src/ops/transfert";
import { journalMuet } from "../aides";

let dossier = "";
let restaurer: () => void;

beforeEach(() => {
  dossier = mkdtempSync(join(tmpdir(), "silent-executer-"));
  mkdirSync(join(dossier, "user_db"));
  writeFileSync(join(dossier, "config.json"), "{}");
  restaurer = surchargerConfig({
    CONFIG_JSON_PATH: join(dossier, "config.json"),
    DB_PATH: join(dossier, "user_db", "app.db"),
    DB_BACKEND: "sqlite",
    DB_GENERATION: 0,
  });
  invalidateConfigCache();
});
afterEach(() => {
  reinitialiserBascule();
  restaurer();
  invalidateConfigCache();
  rmSync(dossier, { recursive: true, force: true });
});

describe("executer abort", () => {
  it("a failing generations count aborts the switchover: error state, flag removed, no reload", async () => {
    const recharger = vi.fn();
    const dep = {
      journal: journalMuet,
      recharger,
      pauseGenerationsMs: 5,
      generations: () => Promise.reject(new Error("generations boom")),
    };
    expect(startJob("sqlite", { backend: "sqlite" } as Cible & Dict, dep)).toEqual({ ok: true });
    await vi.waitFor(() => expect(jobStatus()["state"]).toBe("error"), { timeout: 5_000 });
    expect(String(jobStatus()["error"])).toContain("generations boom");
    expect(existsSync(cheminDrapeau())).toBe(false);
    expect(recharger).not.toHaveBeenCalled();
  });
});
