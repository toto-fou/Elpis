// SPDX-License-Identifier: MIT
/** apps/core/test/cli/office-doctor.test.ts — `exploitation.mjs office` (./elpis doctor): the Office previews isolation check, one "level<TAB>text" line per check and the exit code. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { officeDoctorCommand } from "../../src/cli/office-doctor";

let dir: string;
let restore: () => void;

function writeConfig(content: Record<string, unknown>): void {
  writeFileSync(join(dir, "config.json"), JSON.stringify(content));
  invalidateConfigCache();
}

function run(): { code: number; lines: string[] } {
  const out: string[] = [];
  const code = officeDoctorCommand({ sortie: (t) => out.push(t), erreur: () => undefined });
  return { code, lines: out };
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "elpis-doctor-"));
  restore = surchargerConfig({
    CONFIG_JSON_PATH: join(dir, "config.json"),
    DB_PATH: join(dir, "user_db", "app.db"),
  });
});

afterAll(() => {
  restore();
  rmSync(dir, { recursive: true, force: true });
});

describe("./elpis doctor: office command", () => {
  it("Office previews without isolation: one warning line and exit code 1", () => {
    writeConfig({});
    expect(run()).toEqual({ code: 0, lines: [] });
    const warning =
      'warn\taperçus Office : SANS isolation (office_preview.isolation = "none" : à retirer, bubblewrap requis)\n';
    writeConfig({ office_preview: { isolation: "none" } });
    expect(run()).toEqual({ code: 1, lines: [warning] });
    writeConfig({ office_preview: { isolation: " None\n" } });
    expect(run()).toEqual({ code: 1, lines: [warning] });
    writeConfig({ office_preview: { isolation: ["none"] } });
    expect(run()).toEqual({ code: 0, lines: [] });
  });

  it("a config.json left with a rag section changes nothing", () => {
    writeConfig({ rag: { service_url: "http://127.0.0.1:8000", store_dir: "/srv/rag" } });
    expect(run()).toEqual({ code: 0, lines: [] });
  });
});
