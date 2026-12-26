// SPDX-License-Identifier: MIT
/** apps/toolhost/test/files-limits-characterization.test.ts — the length limits of the editor's search and replace (query, glob, replacement), with characters beyond U+FFFF, through the routes and a sandbox agent without container. */
import { AgentClient } from "../src/files";
import { BacTest, PYTHON } from "./files/aides";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { arreterFilsCalcul } from "../src/files/calcul-execution";
import { configTest, dossierTemporaire, entetes, hoteTest } from "./aides";
import type { HoteTest } from "./aides";

const SMILE = "\u{1F600}";

// prettier-ignore
const ROWS: [route: string, body: Record<string, unknown>, outcome: number | string][] = [
  ["grep", { query: "a".repeat(1000) }, 200],
  ["grep", { query: "a".repeat(1001) }, "Query too long (max 1000 characters)"],
  // behaviour change: limits count UTF-16 units (a character beyond U+FFFF counts 2)
  ["grep", { query: SMILE.repeat(600) }, "Query too long (max 1000 characters)"],
  ["grep", { query: SMILE.repeat(500) }, 200],
  ["grep", { query: SMILE.repeat(1001) }, "Query too long (max 1000 characters)"],
  ["grep", { query: "a", glob: "a".repeat(200) }, 200],
  ["grep", { query: "a", glob: "a".repeat(201) }, "invalid glob"],
  ["grep", { query: "a", glob: SMILE.repeat(150) }, "invalid glob"],
  ["replace", { query: SMILE.repeat(600), replacement: "x" }, "Query too long (max 1000 characters)"],
  ["replace", { query: "a".repeat(1001), replacement: "x" }, "Query too long (max 1000 characters)"],
  ["replace", { query: "a", replacement: "x".repeat(10000) }, 200],
  ["replace", { query: "a", replacement: "x".repeat(10001) }, "Replacement text too long (10,000 characters max)"],
  ["replace", { query: "a", replacement: SMILE.repeat(6000) }, "Replacement text too long (10,000 characters max)"],
];

describe.skipIf(!PYTHON)("search and replace limits (sandbox agent without container)", () => {
  let tmp = "";
  let cleanUp: () => void = () => undefined;
  let bac: BacTest;
  let agent: AgentClient;
  let h: HoteTest;

  beforeAll(async () => {
    [tmp, cleanUp] = dossierTemporaire("elpis-files-limits-");
    bac = new BacTest(tmp, "hugo");
    await bac.startAgent(false);
    agent = new AgentClient(bac);
  }, 60_000);

  afterAll(async () => {
    await arreterFilsCalcul();
    await bac?.arreter();
    cleanUp();
  });

  beforeEach(async () => {
    h = await hoteTest(configTest(), {
      filesSandbox: { racine: async () => bac.sandboxPath, agent: async () => agent },
    });
  });

  afterEach(async () => {
    await h.fermer();
  });

  it.each(ROWS)("%s %#", async (route, body, outcome) => {
    const r = await h.app.inject({
      method: "POST",
      url: `/api/sandbox/${route}`,
      headers: { ...entetes(), "content-type": "application/json" },
      payload: JSON.stringify(route === "replace" ? { dry_run: true, ...body } : body),
    });
    expect(r.statusCode === 200 ? 200 : (r.json() as { detail: string }).detail).toBe(outcome);
  });
});
