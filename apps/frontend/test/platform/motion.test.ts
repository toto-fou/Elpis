// SPDX-License-Identifier: MIT
/** apps/frontend/test/platform/motion.test.ts — animations de l'interface : le choix du compte l'emporte sur le poste dans le code et dans les feuilles, il est gardé par le navigateur, et « système » ne touche à rien. */
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  storedMotionChoice,
  MOTION_STORAGE_KEY,
  setMotion,
  readMotionChoice,
  reducedMotion,
  reducedMotionFor,
} from "../../src/platform/motion";

const FEUILLE = `
  .volet { transition: width 260ms }
  @media (prefers-reduced-motion: reduce) { .volet { transition: none } }
  @media (prefers-reduced-motion: no-preference) { .menu { transform: translateY(6px) } }
  @media (min-width: 640px) { .large { display: block } }
  @supports (display: block) { @media (prefers-reduced-motion: reduce) { .anime { animation: none } } }
  @media screen and (prefers-reduced-motion) { .ecran { animation: none } }
`;

let ecouteurs: (() => void)[] = [];

/** Poste qui demande, ou non, moins de mouvement ; `basculer` rejoue le changement du réglage du poste. */
function poste(reduit: boolean): { basculer(v: boolean): void } {
  const liste = {
    matches: reduit,
    addEventListener: (_: string, f: () => void) => ecouteurs.push(f),
    removeEventListener: (_: string, f: () => void) => {
      ecouteurs = ecouteurs.filter((e) => e !== f);
    },
  };
  vi.stubGlobal("matchMedia", () => liste);
  return {
    basculer(v) {
      liste.matches = v;
      for (const f of [...ecouteurs]) f();
    },
  };
}

function poserFeuille(css = FEUILLE): HTMLStyleElement {
  const s = document.createElement("style");
  s.textContent = css;
  document.head.append(s);
  return s;
}

/** Textes des requêtes média de la page, groupes compris, dans l'ordre des feuilles. */
function medias(): string[] {
  const lus: string[] = [];
  const visiter = (regles: CSSRuleList): void => {
    for (const r of Array.from(regles)) {
      if (r instanceof CSSMediaRule) lus.push(r.media.mediaText);
      const filles = (r as Partial<CSSGroupingRule>).cssRules;
      if (filles?.length) visiter(filles);
    }
  };
  for (const f of Array.from(document.styleSheets)) visiter(f.cssRules);
  return lus;
}

const ORIGINE = [
  "(prefers-reduced-motion: reduce)",
  "(prefers-reduced-motion: no-preference)",
  "(min-width: 640px)",
  "(prefers-reduced-motion: reduce)",
  "screen and (prefers-reduced-motion)",
];
const INVERSE = [
  "(prefers-reduced-motion: no-preference)",
  "(prefers-reduced-motion: reduce)",
  "(min-width: 640px)",
  "(prefers-reduced-motion: no-preference)",
  "screen and (prefers-reduced-motion: no-preference)",
];

afterEach(() => {
  setMotion("system");
  document.head.querySelectorAll("style").forEach((s) => s.remove());
  localStorage.clear();
  ecouteurs = [];
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("choix du compte", () => {
  it("toute valeur hors liste suit le poste", () => {
    expect(["system", "full", "reduced"].map(readMotionChoice)).toEqual(["system", "full", "reduced"]);
    for (const v of [undefined, null, "", "Full", "none", 1, true, {}])
      expect(readMotionChoice(v)).toBe("system");
  });

  it("l'emporte sur le poste, qui ne décide que pour « système »", () => {
    for (const reduit of [true, false]) {
      poste(reduit);
      expect(reducedMotionFor("system")).toBe(reduit);
      expect(reducedMotionFor("full")).toBe(false);
      expect(reducedMotionFor("reduced")).toBe(true);
      setMotion("full");
      expect(reducedMotion()).toBe(false);
      setMotion("reduced");
      expect(reducedMotion()).toBe(true);
      setMotion("system");
      expect(reducedMotion()).toBe(reduit);
    }
  });

  it("sans requête média disponible : mouvement complet, rien ne casse", () => {
    vi.stubGlobal("matchMedia", () => {
      throw new Error("indisponible");
    });
    expect(reducedMotion()).toBe(false);
    expect(() => setMotion("reduced")).not.toThrow();
    expect(reducedMotion()).toBe(true);
  });
});

describe("mémoire du navigateur", () => {
  it("garde le dernier choix appliqué ; « système » l'efface", () => {
    poste(false);
    expect(storedMotionChoice()).toBe("system");
    setMotion("full");
    expect(localStorage.getItem(MOTION_STORAGE_KEY)).toBe("full");
    expect(storedMotionChoice()).toBe("full");
    setMotion("reduced");
    expect(storedMotionChoice()).toBe("reduced");
    setMotion("system");
    expect(localStorage.getItem(MOTION_STORAGE_KEY)).toBeNull();
  });

  it("valeur illisible ou stockage refusé : suit le poste, rien ne casse", () => {
    poste(false);
    localStorage.setItem(MOTION_STORAGE_KEY, "turbo");
    expect(storedMotionChoice()).toBe("system");
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("refusé");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("refusé");
    });
    expect(storedMotionChoice()).toBe("system");
    expect(() => setMotion("full")).not.toThrow();
    expect(reducedMotion()).toBe(false);
  });
});

describe("feuilles de style", () => {
  it("« système », ou un choix d'accord avec le poste : aucune requête média touchée, aucune veille posée", () => {
    poserFeuille();
    const veilles = vi.spyOn(MutationObserver.prototype, "observe");
    const ecoutes = vi.spyOn(document, "addEventListener");
    for (const [reduit, choix] of [
      [true, "system"],
      [false, "system"],
      [true, "reduced"],
      [false, "full"],
    ] as const) {
      poste(reduit);
      setMotion(choix);
      expect(medias()).toEqual(ORIGINE);
    }
    expect(veilles).not.toHaveBeenCalled();
    expect(ecoutes).not.toHaveBeenCalled();
  });

  it("la veille des feuilles à venir n'existe que pendant l'inversion", () => {
    poste(true);
    poserFeuille();
    const veilles = vi.spyOn(MutationObserver.prototype, "observe");
    const fins = vi.spyOn(MutationObserver.prototype, "disconnect");
    const ecoutes = vi.spyOn(document, "addEventListener");
    const retraits = vi.spyOn(document, "removeEventListener");
    setMotion("full");
    setMotion("full");
    expect(veilles).toHaveBeenCalledTimes(1);
    expect(ecoutes.mock.calls.map(([type]) => type)).toEqual(["load"]);
    setMotion("reduced");
    expect(fins).toHaveBeenCalledTimes(1);
    expect(retraits.mock.calls.map(([type]) => type)).toEqual(["load"]);
    expect(medias()).toEqual(ORIGINE);
  });

  it("« complètes » sur un poste qui réduit, « réduites » sur un poste qui ne réduit pas : requêtes inversées, les autres intactes", () => {
    poserFeuille();
    for (const [reduit, choix] of [
      [true, "full"],
      [false, "reduced"],
    ] as const) {
      poste(reduit);
      setMotion(choix);
      expect(medias()).toEqual(INVERSE);
      setMotion(choix);
      expect(medias()).toEqual(INVERSE);
      setMotion("system");
      expect(medias()).toEqual(ORIGINE);
    }
  });

  it("une feuille posée après coup est inversée à son tour, une seule fois", async () => {
    poste(true);
    poserFeuille();
    setMotion("full");
    poserFeuille("@media (prefers-reduced-motion: reduce) { .skin { transition: none } }");
    await new Promise((r) => setTimeout(r, 0));
    expect(medias()).toEqual([...INVERSE, "(prefers-reduced-motion: no-preference)"]);
    document.title = "autre mutation de la tête";
    await new Promise((r) => setTimeout(r, 0));
    expect(medias()).toEqual([...INVERSE, "(prefers-reduced-motion: no-preference)"]);
    setMotion("system");
    expect(medias()).toEqual([...ORIGINE, "(prefers-reduced-motion: reduce)"]);
  });

  it("une feuille liée est inversée à son chargement", () => {
    poste(true);
    setMotion("full");
    const lien = document.createElement("link");
    document.head.append(lien);
    const s = document.createElement("style");
    s.textContent = "@media (prefers-reduced-motion: reduce) { .a { transition: none } }";
    document.body.append(s);
    try {
      expect(medias()).toEqual(["(prefers-reduced-motion: reduce)"]);
      lien.dispatchEvent(new Event("load"));
      expect(medias()).toEqual(["(prefers-reduced-motion: no-preference)"]);
    } finally {
      s.remove();
      lien.remove();
    }
  });

  it("le réglage du poste change en cours de route : les feuilles suivent", () => {
    const p = poste(true);
    poserFeuille();
    setMotion("full");
    expect(medias()).toEqual(INVERSE);
    p.basculer(false);
    expect(medias()).toEqual(ORIGINE);
    expect(reducedMotion()).toBe(false);
    p.basculer(true);
    expect(medias()).toEqual(INVERSE);
    expect(reducedMotion()).toBe(false);
  });
});
