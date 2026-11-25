// SPDX-License-Identifier: MIT
/** frontend/test/racine/exports-composables.test.ts — deux composables aplatis dans la racine (racine.ts) n'exportent pas le même nom : le dernier spreadé écraserait l'autre en silence. */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "../../src");

// Modules mis à plat ensemble dans l'objet de la racine ; en ajouter un ici en même temps que son spread.
const COMPOSABLES = [
  "features/chat/coeur/chat.ts",
  "features/reglages/reglages.ts",
  "features/editor/editeur.ts",
  "features/auth/auth.ts",
  "features/routines/routines.ts",
  "features/skills/skills.ts",
  "features/studio/menu.ts",
  "features/studio/automatisation.ts",
  "features/mascotte/mascotte.ts",
];

// Collision préexistante, jamais lue à plat (la racine y accède nommément) : ne rien ajouter sans la même démonstration.
const COLLISIONS_TOLEREES = new Set(["resetOnLogout"]);

const CLE = /(?:^|[\s,{])([A-Za-z_$][\w$]*)\s*(?:,|:|\})/g;

/** Clés du dernier `return { … };` du fichier : la surface publique du composable. */
function exporte(chemin: string): Set<string> {
  const src = readFileSync(chemin, "utf8");
  const retrait = src.includes("\n    return {") ? "    " : "  ";
  const i = src.lastIndexOf(`\n${retrait}return {`);
  if (i < 0) return new Set();
  const j = src.indexOf(`\n${retrait}};`, i);
  if (j < 0) return new Set();
  const corps = src.slice(i, j).replace(/\/\/[^\n]*/g, "");
  return new Set([...corps.matchAll(CLE)].map((m) => m[1] ?? ""));
}

const presents = COMPOSABLES.filter((n) => existsSync(join(SRC, n)));

function parNom(): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const n of presents) for (const k of exporte(join(SRC, n))) out.set(k, [...(out.get(k) ?? []), n]);
  return out;
}

describe("exports des composables de la racine", () => {
  it("les composables scannés existent", () => {
    expect(COMPOSABLES.filter((n) => !existsSync(join(SRC, n)))).toEqual([]);
  });

  it("chaque composable expose une surface lisible", () => {
    for (const n of presents)
      expect(exporte(join(SRC, n)).size, `${n} : aucun export détecté`).toBeGreaterThan(0);
  });

  it("aucun nom exporté par plusieurs composables", () => {
    const doublons = [...parNom()]
      .filter(([k, v]) => v.length > 1 && !COLLISIONS_TOLEREES.has(k))
      .map(([k, v]) => `${k} : ${v.join(", ")}`);
    expect(doublons).toEqual([]);
  });

  it("les collisions tolérées existent encore", () => {
    const noms = parNom();
    expect([...COLLISIONS_TOLEREES].filter((k) => (noms.get(k)?.length ?? 0) <= 1)).toEqual([]);
  });
});
