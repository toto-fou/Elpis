// SPDX-License-Identifier: MIT
/** apps/toolhost/test/browser-retired-keys.test.ts — the start-up line that reports the retired `browser.mode` and `browser.sandbox_users` keys, for each form they are written in. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import type { Autorite } from "@elpis/browser";
import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { Journal } from "@elpis/http";
import { afterAll, describe, expect, it } from "vitest";

import { composer } from "../src/composition";
import type { CycleDeVie } from "../src/cycle";
import { injectionsNavigateurBac } from "../src/mcp/browser/bac";
import { configTest } from "./aides";

const folder = mkdtempSync(path.join(tmpdir(), "browser-retired-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const LINE =
  "[browser] config.json: browser.mode and browser.sandbox_users are ignored, the browser always runs in each account's sandbox";

/** config.json → whether the start-up step reports the retired keys. */
const ROWS: [unknown, boolean][] = [
  [{}, false],
  [{ browser: {} }, false],
  [{ browser: { mode: null } }, false],
  [{ browser: { mode: "sandbox" } }, true],
  [{ browser: { mode: "" } }, true],
  [{ browser: { mode: 5 } }, true],
  [{ browser: { mode: [] } }, true],
  [{ browser: { mode: {} } }, true],
  [{ browser: { sandbox_users: null } }, false],
  [{ browser: { sandbox_users: ["alice"] } }, true],
  [{ browser: { sandbox_users: "alice" } }, true],
  [{ browser: { sandbox_users: false } }, true],
  [{ browser: "x" }, false],
  [{ browser: [] }, false],
];

describe("retired browser placement keys", () => {
  it("reported at start-up for any value but null", async () => {
    const file = path.join(folder, "config.json");
    const restore = surchargerConfig({ CONFIG_JSON_PATH: file });
    const lines: string[] = [];
    const journal = new Journal({ niveau: "trace", sortie: (l) => lines.push(l) });
    const steps = new Map<string, () => unknown>();
    const cycle = {
      auDemarrage: (nom: string, executer: () => unknown) => steps.set(nom, executer),
      alArret: () => undefined,
      signalArret: new AbortController().signal,
    } as unknown as CycleDeVie;
    const c = composer(configTest(), { journal, cycle });
    injectionsNavigateurBac.autorite = {} as Autorite;
    try {
      const reported = ROWS.map(([content]) => {
        writeFileSync(file, JSON.stringify(content));
        invalidateConfigCache();
        lines.length = 0;
        steps.get("autorité du relais du navigateur des bacs")?.();
        return lines.some((l) => l.includes(LINE));
      });
      expect(reported).toEqual(ROWS.map(([, r]) => r));
    } finally {
      injectionsNavigateurBac.autorite = null;
      await c.fermer();
      restore();
      invalidateConfigCache();
    }
  });
});
