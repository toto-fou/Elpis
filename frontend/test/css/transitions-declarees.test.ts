// SPDX-License-Identifier: MIT
/** frontend/test/css/transitions-declarees.test.ts — chaque transition Vue nommée du markup a ses classes CSS (enter/leave-active, move pour un groupe) et est neutralisée sous prefers-reduced-motion (WCAG 2.3.3). */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";

const RACINE = join(import.meta.dirname, "../..");
const BALISE = /<(transition(?:-group)?)\b[^>]*?\bname\s*=\s*["']([A-Za-z0-9_-]+)["']/gi;

function lire(chemin: string): string {
  return existsSync(chemin) ? readFileSync(chemin, "utf8") : "";
}

/** CSS applicatif : feuille principale, skins, feuilles des pages (`src/styles`) et blocs <style> des pages. */
function feuilles(): string {
  const dossier = (d: string): string[] =>
    existsSync(d)
      ? readdirSync(d)
          .filter((f) => f.endsWith(".css"))
          .sort()
          .map((f) => join(d, f))
      : [];
  const morceaux = [
    join(RACINE, "css", "style.css"),
    ...dossier(join(RACINE, "css", "skins")),
    ...dossier(join(RACINE, "src", "styles")),
  ].map(lire);
  for (const page of ["index.html", "admin.html"]) {
    for (const m of lire(join(RACINE, page)).matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g))
      morceaux.push(m[1] ?? "");
  }
  return morceaux.join("\n");
}

function markup(): string[] {
  return (readdirSync(RACINE, { recursive: true, encoding: "utf8" }) as string[])
    .filter((f) => !/(^|[\\/])(vendor|dist|node_modules)[\\/]/.test(f))
    .filter((f) => /\.(html|vue)$/.test(f))
    .sort()
    .map((f) => join(RACINE, f))
    .filter((p) => statSync(p).isFile());
}

function transitionsUtilisees(): Map<string, { groupe: boolean; fichiers: string[] }> {
  const trouve = new Map<string, { groupe: boolean; fichiers: string[] }>();
  for (const f of markup()) {
    for (const m of readFileSync(f, "utf8").matchAll(BALISE)) {
      const nom = m[2] ?? "";
      const e = trouve.get(nom) ?? { groupe: false, fichiers: [] };
      e.groupe = e.groupe || (m[1] ?? "").toLowerCase().endsWith("-group");
      e.fichiers.push(relative(RACINE, f));
      trouve.set(nom, e);
    }
  }
  return trouve;
}

/** Étendues des blocs `@media (prefers-reduced-motion: reduce)`, accolades comptées. */
function blocsReduits(css: string): [number, number][] {
  const etendues: [number, number][] = [];
  for (const m of css.matchAll(/@media[^{]*prefers-reduced-motion[^{]*\{/g)) {
    let i = m.index + m[0].length;
    let prof = 1;
    while (i < css.length && prof) {
      if (css[i] === "{") prof++;
      else if (css[i] === "}") prof--;
      i++;
    }
    etendues.push([m.index, i]);
  }
  return etendues;
}

let css: string;
let horsReduit: string;
let reduit: string;
let transitions: Map<string, { groupe: boolean; fichiers: string[] }>;

beforeAll(() => {
  css = feuilles();
  const blocs = blocsReduits(css);
  reduit = blocs.map(([a, b]) => css.slice(a, b)).join("\n");
  let pos = 0;
  const reste: string[] = [];
  for (const [a, b] of blocs) {
    reste.push(css.slice(pos, a));
    pos = b;
  }
  reste.push(css.slice(pos));
  horsReduit = reste.join("\n");
  transitions = transitionsUtilisees();
});

describe("transitions Vue nommées", () => {
  it("le markup déclare bien des transitions (garde-fou)", () => {
    expect(transitions.size).toBeGreaterThanOrEqual(5);
  });

  it("chaque transition a enter-active et leave-active hors du bloc reduced-motion", () => {
    const manquantes: string[] = [];
    for (const [nom, info] of [...transitions].sort()) {
      for (const phase of ["enter-active", "leave-active"]) {
        if (!horsReduit.includes(`.${nom}-${phase}`))
          manquantes.push(`.${nom}-${phase} (dans ${info.fichiers[0]})`);
      }
    }
    expect(manquantes, "classes vides posées par Vue : rien n'animera").toEqual([]);
  });

  it("chaque transition-group a sa classe move", () => {
    const manquantes = [...transitions]
      .filter(([nom, info]) => info.groupe && !horsReduit.includes(`.${nom}-move`))
      .map(([nom]) => `.${nom}-move`);
    expect(manquantes).toEqual([]);
  });

  it("chaque transition est neutralisée sous prefers-reduced-motion", () => {
    expect(reduit, "bloc @media (prefers-reduced-motion: reduce) introuvable").not.toBe("");
    const oubliees = [...transitions.keys()]
      .sort()
      .filter((nom) => !reduit.includes(`.${nom}-enter-active`) && !reduit.includes(`.${nom}-leave-active`));
    expect(oubliees).toEqual([]);
  });
});
