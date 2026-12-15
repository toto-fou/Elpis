// SPDX-License-Identifier: MIT
/** apps/frontend/test/css/stylesheets.test.ts — feuilles écrites à la main : aucun commentaire refermé par mégarde (un chemin en « *\/ »), accolades équilibrées ; le navigateur avalerait sinon les règles suivantes. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";
import { readSheet } from "./sheet";

const CSS = join(import.meta.dirname, "../../css");
const SKINS = readdirSync(join(CSS, "skins"), { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .flatMap((d) =>
    readdirSync(join(CSS, "skins", d.name))
      .filter((f) => f.endsWith(".css"))
      .map((f) => join("skins", d.name, f)),
  );
const FEUILLES = ["style.css", "editeur.css", ...SKINS];

describe("feuilles CSS", () => {
  it("couvre les feuilles des skins", () => {
    expect(SKINS).toContain(join("skins", "elpis", "skin.css"));
    expect(SKINS).toContain(join("skins", "ardoise", "editeur.css"));
  });

  it.each(FEUILLES)("%s : commentaires fermés une seule fois, accolades équilibrées", (nom) => {
    const sans = readSheet(join(CSS, nom)).replace(/\/\*[\s\S]*?\*\//g, "");
    expect(sans).not.toContain("*/");
    expect(sans).not.toContain("/*");
    expect(sans.split("{").length).toBe(sans.split("}").length);
  });

  it.each(SKINS)("%s : chaque url() mène à un fichier livré, jamais à un serveur", (nom) => {
    const sans = readFileSync(join(CSS, nom), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of sans.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) {
      const cible = m[1] ?? "";
      if (cible.startsWith("data:")) continue;
      expect(cible, nom).not.toMatch(/^(?:[a-z]+:)?\/\//i);
      expect(existsSync(join(CSS, dirname(nom), cible)), `${nom} : ${cible}`).toBe(true);
    }
  });

  it.each(SKINS.filter((n) => !n.endsWith("polices.css")))(
    "%s : aucune police ici, un export doit se réimporter",
    (nom) => {
      expect(readFileSync(join(CSS, nom), "utf8")).not.toContain("@font-face");
    },
  );

  it("un menu ou une fenêtre qui s'estompe en sortant ne capte plus les clics", () => {
    const sans = readSheet(join(CSS, "style.css")).replace(/\/\*[\s\S]*?\*\//g, "");
    const regles = [...sans.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
    for (const classe of [".popover-leave-active", ".modal-leave-active"]) {
      const regle = regles.find(
        (m) =>
          (m[1] ?? "").split(",").some((s) => s.trim() === classe) &&
          /pointer-events:\s*none/.test(m[2] ?? ""),
      );
      expect(regle, classe).toBeDefined();
    }
  });

  it("la règle de la carte d'état SSO OpenID Connect reste sur cette carte : aucun en-tête de carte de la console n'est visé par sa position", () => {
    const sans = readSheet(join(CSS, "style.css")).replace(/\/\*[\s\S]*?\*\//g, "");
    const selecteurs = [...sans.matchAll(/([^{}]+)\{[^{}]*\}/g)].flatMap((m) =>
      (m[1] ?? "").split(",").map((x) => x.trim()),
    );
    expect(selecteurs.filter((x) => /\.adm-card__head:(?:first|last|only)-child/.test(x))).toEqual([]);
    expect(selecteurs).toContain("#ent-etat > .adm-card__head");
  });

  it("le garde-fou voit un chemin qui referme un commentaire", () => {
    const sans = "/* skins/*/skin.css reste */ a{}".replace(/\/\*[\s\S]*?\*\//g, "");
    expect(sans).toContain("*/");
  });
});
