// SPDX-License-Identifier: MIT
/** apps/core/test/temporary-folders.test.ts — the temporary folders of the tests live under the folder of the run and go with it. */
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import globalSetup from "../../../vitest.global-setup.mjs";
import { DOSSIER_MOTEUR } from "./moteur-environnement";

const before = process.env["VITEST_ELPIS_TMP"];

afterEach(() => {
  if (before === undefined) delete process.env["VITEST_ELPIS_TMP"];
  else process.env["VITEST_ELPIS_TMP"] = before;
});

describe("temporary folders of the tests", () => {
  it("the engine folder of this file is under the folder of the run", () => {
    expect(before).toBeTruthy();
    expect(DOSSIER_MOTEUR.startsWith(realpathSync(before ?? "") + path.sep)).toBe(true);
    expect(existsSync(DOSSIER_MOTEUR)).toBe(true);
  });

  it("the end of the run removes what a file stopped before its cleanup left", () => {
    const teardown = globalSetup();
    const run = process.env["VITEST_ELPIS_TMP"] ?? "";
    const left = path.join(run, "elpis-forgotten-engine-test", "user_db");
    mkdirSync(left, { recursive: true });
    expect([existsSync(run), existsSync(left)]).toEqual([true, true]);
    teardown();
    expect([existsSync(run), existsSync(left)]).toEqual([false, false]);
  });
});
