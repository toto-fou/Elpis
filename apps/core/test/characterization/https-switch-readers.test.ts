// SPDX-License-Identifier: MIT
/** apps/core/test/characterization/https-switch-readers.test.ts — what each reader of `security.https.enabled` in the app gives for each stored form: the switch the console, public addresses and the page check read, the bind host at start-up, and the sign-in gate of identity providers. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { httpsEnabled, invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

import { hotePourConfig } from "../../src/ecoute";
import { connexionSecurisee } from "../../src/identity/fournisseurs";

const root = mkdtempSync(join(tmpdir(), "elpis-https-readers-"));
const file = join(root, "config.json");
let restore: () => void = () => undefined;

beforeEach(() => {
  writeFileSync(file, "{}");
  restore = surchargerConfig({ CONFIG_JSON_PATH: file });
  invalidateConfigCache();
});

afterEach(() => {
  restore();
  invalidateConfigCache();
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

/** Stored form (`undefined`: absent) → [switch on, bind host, sign-in gate open]. */
const ROWS: [unknown, boolean, string, boolean][] = [
  [undefined, false, "0.0.0.0", false],
  [true, true, "127.0.0.1", true],
  [false, false, "0.0.0.0", false],
  ["false", true, "127.0.0.1", false],
  ["true", true, "127.0.0.1", false],
  [0, false, "0.0.0.0", false],
  [1, true, "127.0.0.1", false],
  ["yes", true, "127.0.0.1", false],
  [[], true, "127.0.0.1", false],
  [null, false, "0.0.0.0", false],
];

describe("readers of `security.https.enabled`", () => {
  it("per stored form", () => {
    const read = ROWS.map(([v]) => {
      const https = v === undefined ? {} : { enabled: v };
      writeFileSync(file, JSON.stringify({ security: { https } }));
      invalidateConfigCache();
      return [httpsEnabled(), hotePourConfig({ security: { https } }), connexionSecurisee(true)];
    });
    expect(read).toEqual(ROWS.map(([, on, host, gate]) => [on, host, gate]));
  });
});
