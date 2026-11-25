// SPDX-License-Identifier: MIT
/** apps/core/test/contracts/mounted-routes.test.ts — every route of the REST registry is mounted by the core in at least one mode (main or admin). */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { CONTRATS_REST } from "@elpis/contracts";

const mounted = (mode: "main" | "admin"): string[] =>
  readFileSync(join(import.meta.dirname, `../characterization/routes-${mode}.txt`), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => line.replace(/ \[[^\]]*\]$/u, ""));

describe("REST registry against the mounted routes", () => {
  it("every contract route is mounted in main or admin mode", () => {
    const all = new Set([...mounted("main"), ...mounted("admin")]);
    expect(CONTRATS_REST.map((r) => `${r.methode} ${r.chemin}`).filter((k) => !all.has(k))).toEqual([]);
  });
});
