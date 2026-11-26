// SPDX-License-Identifier: MIT
/** apps/core/test/cli/silent-failures.test.ts — the launcher keeps its safe defaults for an unreadable config.json and says so on stderr. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { brancherJournal } from "@elpis/common";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ecoute, httpsActif } from "../../src/cli/lanceur";

const warns: string[] = [];
let dossier = "";

beforeEach(() => {
  warns.length = 0;
  dossier = mkdtempSync(join(tmpdir(), "silent-cli-"));
  brancherJournal(() => ({
    debug: () => undefined,
    info: () => undefined,
    warn: (...a) => warns.push(a.join(" ")),
    error: () => undefined,
  }));
});
afterEach(() => {
  brancherJournal(null);
  rmSync(dossier, { recursive: true, force: true });
});

describe("launcher settings", () => {
  it("a corrupt config.json keeps the loopback defaults and is reported", () => {
    const chemin = join(dossier, "config.json");
    writeFileSync(chemin, "{not json");
    const s = { env: { APP_CONFIG_PATH: chemin } };
    expect(ecoute(s)).toBe("127.0.0.1");
    expect(httpsActif(s)).toBe(false);
    expect(warns.join("\n")).toContain("[launcher] read listen setting");
  });

  it("a missing config.json is the normal first-run case: defaults without a warning", () => {
    const s = { env: { APP_CONFIG_PATH: join(dossier, "absent.json") } };
    expect(ecoute(s)).toBe("127.0.0.1");
    expect(warns).toEqual([]);
  });
});
