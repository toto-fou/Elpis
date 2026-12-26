// SPDX-License-Identifier: MIT
/** apps/frontend/test/root/composable-exports.test.ts — two composables flattened into the root (racine.ts) never export the same name: the last one spread would silently overwrite the other. */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "../../src");

// Modules flattened together into the root object; add one here at the same time as its spread.
const COMPOSABLES = [
  "features/chat/core/chat.ts",
  "features/settings/settings.ts",
  "features/editor/editor.ts",
  "features/editor/git.ts",
  "features/auth/auth.ts",
  "features/routines/routines.ts",
  "features/skills/skills.ts",
  "features/mascot/mascot.ts",
];

// Pre-existing collision, never read flat (the root reaches it by name): add nothing without the same proof.
const TOLERATED_COLLISIONS = new Set(["resetOnLogout"]);

const KEY = /(?:^|[\s,{])([\p{L}_$][\p{L}\p{N}_$]*)\s*(?:,|:|\})/gu;

/** Keys of the file's `const surface = { … };`, or of its last `return { … };`: the composable's public surface. */
function exported(path: string): Set<string> {
  const src = readFileSync(path, "utf8");
  const indent = src.includes("\n    return {") ? "    " : "  ";
  const surface = src.indexOf("\n  const surface = {");
  const i = surface < 0 ? src.lastIndexOf(`\n${indent}return {`) : surface;
  if (i < 0) return new Set();
  const j = src.indexOf(`\n${indent}};`, i);
  if (j < 0) return new Set();
  const body = src.slice(i, j).replace(/\/\/[^\n]*/g, "");
  return new Set([...body.matchAll(KEY)].map((m) => m[1] ?? ""));
}

const present = COMPOSABLES.filter((n) => existsSync(join(SRC, n)));

function byName(): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const n of present) for (const k of exported(join(SRC, n))) out.set(k, [...(out.get(k) ?? []), n]);
  return out;
}

describe("root composable exports", () => {
  it("the scanned composables exist", () => {
    expect(COMPOSABLES.filter((n) => !existsSync(join(SRC, n)))).toEqual([]);
  });

  it("each composable exposes a readable surface", () => {
    for (const n of present)
      expect(exported(join(SRC, n)).size, `${n}: no export detected`).toBeGreaterThan(0);
  });

  it("no name is exported by several composables", () => {
    const duplicates = [...byName()]
      .filter(([k, v]) => v.length > 1 && !TOLERATED_COLLISIONS.has(k))
      .map(([k, v]) => `${k}: ${v.join(", ")}`);
    expect(duplicates).toEqual([]);
  });

  it("the tolerated collisions still exist", () => {
    const names = byName();
    expect([...TOLERATED_COLLISIONS].filter((k) => (names.get(k)?.length ?? 0) <= 1)).toEqual([]);
  });
});
