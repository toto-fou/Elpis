// SPDX-License-Identifier: MIT
/** apps/core/test/ops/json-spelling.test.ts — bytes the operations code writes (config.json at restore, last send record, db-switch files) and what its readers make of odd JSON text. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { surchargerConfig } from "@elpis/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { cheminDrapeau, cheminJob, jobStatus, lireDrapeau } from "../../src/ops/bascule";
import { fermerToutesSessions } from "../../src/ops/restauration";
import {
  lastSendPath,
  recordLastSend,
  reglerSauvegardeDistantePourTests,
} from "../../src/ops/sauvegarde-distante";

let root: string;
let restore: () => void;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "elpis-ops-json-"));
  mkdirSync(join(root, "user_db"));
  writeFileSync(join(root, "config.json"), "{}");
  restore = surchargerConfig({
    PROJECT_ROOT: root,
    CONFIG_JSON_PATH: join(root, "config.json"),
    DB_PATH: join(root, "user_db", "app.db"),
  });
});

afterAll(() => {
  reglerSauvegardeDistantePourTests({ horloge: null });
  restore();
  rmSync(root, { recursive: true, force: true });
});

describe("config.json rewritten by the session cut of a restore", () => {
  const file = (): string => join(root, "restore-config.json");

  it("keeps non-ASCII text, writes the cut time and the other numbers as read, without a final newline", async () => {
    writeFileSync(file(), '{"app": {"name": "Élise", "ratio": 1.0, "big": 12345678901234567890}}\n');
    await fermerToutesSessions(file(), 1000);
    expect(readFileSync(file(), "utf-8")).toBe(
      '{\n  "app": {\n    "name": "Élise",\n    "ratio": 1.0,\n    "big": 12345678901234567890\n  },\n' +
        '  "security": {\n    "session": {\n      "global_min_ts": 1000.0\n    }\n  }\n}',
    );
  });

  it("reads a bare NaN and writes it back; refuses text that is not JSON and leaves the file", async () => {
    writeFileSync(file(), '{"x": NaN}');
    await fermerToutesSessions(file(), 1000.5);
    expect(readFileSync(file(), "utf-8")).toBe(
      '{\n  "x": NaN,\n  "security": {\n    "session": {\n      "global_min_ts": 1000.5\n    }\n  }\n}',
    );
    writeFileSync(file(), "{ broken");
    await expect(fermerToutesSessions(file(), 1000)).rejects.toThrow(SyntaxError);
    expect(readFileSync(file(), "utf-8")).toBe("{ broken");
  });
});

describe("last remote backup send record", () => {
  it("writes compact Python separators, non-ASCII as is, whole seconds as floats and a final newline", async () => {
    reglerSauvegardeDistantePourTests({ horloge: () => 1_764_000_000 });
    await recordLastSend(false, "sauvegarde-é.zip", "échec réseau", "manual");
    expect(readFileSync(lastSendPath(), "utf-8")).toBe(
      '{"at": 1764000000.0, "ok": false, "filename": "sauvegarde-é.zip", "error": "échec réseau", ' +
        '"trigger": "manual", "incomplete": false, "ok_at": 0.0}\n',
    );
  });
});

describe("db-switch files read back", () => {
  it("job state: numbers as plain values, unreadable text as idle", () => {
    writeFileSync(
      cheminJob(),
      '{"state": "done", "step": "é", "finished_at": 5.0, "n": 12345678901234567890}',
    );
    expect(jobStatus()).toEqual({ state: "done", step: "é", finished_at: 5, n: 12345678901234567000 });
    writeFileSync(cheminJob(), '{"state": "done", "x": NaN}');
    expect(jobStatus()).toEqual({ state: "done", x: Number.NaN });
    writeFileSync(cheminJob(), "{ broken");
    expect(jobStatus()).toEqual({ state: "idle" });
    rmSync(cheminJob());
  });

  it("maintenance flag: unreadable text has generation 0", () => {
    writeFileSync(cheminDrapeau(), "{ broken");
    expect(lireDrapeau()).toMatchObject({ generation: 0 });
    writeFileSync(cheminDrapeau(), '{"generation": 3.0, "since": 1.5, "published": true}');
    expect(lireDrapeau()).toMatchObject({ generation: 3, published: true });
    rmSync(cheminDrapeau());
  });
});
