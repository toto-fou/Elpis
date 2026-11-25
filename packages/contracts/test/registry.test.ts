// SPDX-License-Identifier: MIT
/** packages/contracts/test/registry.test.ts — the REST registries are assembled from one route module per domain, and path resolution cannot be ambiguous. */
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { CONTRATS_REST, CONTRATS_REST_TOOLHOST } from "../src/index";

const ROUTES_DIR = join(import.meta.dirname, "../src/rest/routes");
const modules = (dir: string): string[] =>
  readdirSync(dir)
    .filter((f) => f.endsWith(".ts"))
    .map((f) => f.slice(0, -3))
    .sort();
const domains = (list: readonly { domaine: string }[]): string[] =>
  [...new Set(list.map((r) => r.domaine))].sort();

/** Two parameterised paths of one method overlap when some concrete URL matches both. */
function overlap(a: string, b: string): boolean {
  const x = a.split("/");
  const y = b.split("/");
  return x.length === y.length && x.every((s, i) => s.startsWith(":") || y[i]?.startsWith(":") || s === y[i]);
}

describe.each([
  ["core", CONTRATS_REST, ROUTES_DIR],
  ["toolhost", CONTRATS_REST_TOOLHOST, join(ROUTES_DIR, "toolhost")],
] as const)("%s registry", (_name, list, dir) => {
  it("has one route module per domain, named exactly as the domain", () => {
    expect(modules(dir)).toEqual(domains(list));
  });

  it("lists each (method, path) once", () => {
    const keys = list.map((r) => `${r.methode} ${r.chemin}`);
    expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([]);
  });

  it("has no two parameterised paths of one method that can match the same URL", () => {
    const clash: string[] = [];
    const param = list.filter((r) => r.chemin.includes(":"));
    param.forEach((r, i) => {
      for (const s of param.slice(i + 1))
        if (r.methode === s.methode && overlap(r.chemin, s.chemin))
          clash.push(`${r.methode} ${r.chemin} ~ ${s.chemin}`);
    });
    expect(clash).toEqual([]);
  });
});
