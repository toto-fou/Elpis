// SPDX-License-Identifier: MIT
/** apps/frontend/test/root/e2e-contract.test.ts — what the browser scripts of tests/frontend read from the page: the prefix of the root's provide keys. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { CHROME_KEY, LOGIN_KEY } from "../../src/app/root/domain";

const LIB = join(import.meta.dirname, "..", "..", "..", "..", "tests", "frontend", "lib", "acces-racine.js");

describe("root provide keys", () => {
  it("start with the prefix window.__racine() looks for", () => {
    const prefix = /startsWith\('([^']+)'\)/u.exec(readFileSync(LIB, "utf8"))?.[1];
    expect(prefix).toBeDefined();
    for (const key of [CHROME_KEY, LOGIN_KEY]) expect(key.description?.startsWith(prefix ?? "?")).toBe(true);
  });
});
