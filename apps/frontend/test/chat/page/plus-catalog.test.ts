// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/page/plus-catalog.test.ts — « + » en catalogue : entrées et raccourcis « / », sous-menus Skills, Prompts et Gabarits (préparés à l'ouverture, squelettes avant la première lecture), Secrets attachés sous « Conversation », mode plan, compactage, puce Images ; l'alerte de contexte propose Compacter d'abord. */
import { nextTick } from "vue";
import type { InjectionKey } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import ContextAlert from "../../../src/components/chat/page/ContextAlert.vue";
import PlusCatalog from "../../../src/components/chat/page/PlusCatalog.vue";
import ComposerChips from "../../../src/components/chat/page/ComposerChips.vue";
import {
  COMPOSER_DOMAIN_KEY,
  IMAGE_DOMAIN_KEY,
  MODELS_DOMAIN_KEY,
  PAGE_DOMAIN_KEY,
} from "../../../src/features/chat/page/domains";
import { secret } from "../../secrets/helpers";
import { appelsDe, demonter, etat, monter, noms } from "./montage";

afterEach(demonter);

const cle = (k: InjectionKey<unknown>): InjectionKey<object> => k as InjectionKey<object>;

function composeur(extra: Record<string, unknown> = {}) {
  return etat({
    showComposerPlus: true,
    showSharedPrompts: false,
    inboxCount: 2,
    imageAvailable: true,
    imageMode: false,
    isStreaming: false,
    currentChatId: "c1",
    planMode: false,
    pinnedSkills: [{ name: "revue-code" }],
    catalogueSkills: [
      { name: "revue-code", description: "Relire" },
      { name: "migration-sql" },
      { name: "revue-code" },
    ],
    cataloguePrompts: [
      { id: 1, title: "Résumé", content: "Résume ce fil." },
      { id: "s2", title: "Reçu", content: "Partagé.", shared: true },
    ],
    templatesAll: [{ name: "bug", title: "Rapport de bug", content: "{{x}}" }],
    sharedPromptsList: [],
    sharedSelected: [],
    sharedSelectMode: false,
    ...extra,
  });
}

function monterCatalogue(comp = composeur(), p = etat({ inputMessage: "Bonjour", inputRef: null })) {
  const hote = monter(PlusCatalog, [
    [cle(COMPOSER_DOMAIN_KEY), comp],
    [cle(PAGE_DOMAIN_KEY), p],
  ]);
  return { hote, comp, p };
}

const texte = (el: Element | null | undefined): string => (el?.textContent ?? "").replace(/\s+/g, " ").trim();

describe("catalogue du « + »", () => {
  it("joindre, partages reçus, insérer (avec la commande « / »), conversation ; ni Images ni Collections", () => {
    const { hote } = monterCatalogue();
    const menu = hote.querySelector('[role="menu"]') as HTMLElement;
    const entrees = [...menu.querySelectorAll("[role^='menuitem']")].map((e) =>
      [...e.children].map(texte).filter(Boolean).join(" "),
    );
    expect(entrees).toEqual([
      "Joindre un fichier",
      "Partages reçus 2",
      "Skills /skills",
      "Prompts /prompt",
      "Gabarits /template",
      "Secrets /secret",
      "Mode plan /plan",
      "Compacter /compact",
    ]);
    expect(texte(menu)).not.toMatch(/Images|Collections/);
  });

  it("Secrets › sous « Conversation » : attachés cochés, la case attache ou détache ; liste relue à l'ouverture", async () => {
    const a = secret(1, { name: "intranet-admin" });
    const b = secret(2, { name: "proxy-basic", kind: "http-auth" });
    const { hote } = monterCatalogue(composeur({ secretsMenu: [a, b], secretsAttaches: [a] }));
    const titres = [...hote.querySelectorAll('[role="menu"] > [aria-hidden="true"]')].map(texte);
    expect(titres).toEqual(["Insérer", "Conversation"]);
    (hote.querySelector('[data-sous="secrets"]') as HTMLElement).click();
    await nextTick();
    expect(noms()).toEqual(["openSecretsMenu"]);
    const cases = [
      ...hote.querySelectorAll('[data-sous-menu="secrets"] [role="menuitemcheckbox"]'),
    ] as HTMLElement[];
    expect(cases.map(texte)).toEqual(["intranet-admin", "proxy-basic"]);
    expect(cases.map((c) => c.getAttribute("aria-checked"))).toEqual(["true", "false"]);
    expect(cases[1]?.title).toBe("http-auth · https://intranet.example.lan:8443 · user=admin");
    cases[1]?.click();
    cases[0]?.click();
    expect(appelsDe("toggleSecret").map(([s]) => (s as { id: number }).id)).toEqual([2, 1]);
  });

  it("Secrets › : squelettes avant la première lecture, puis « Aucun secret attachable »", async () => {
    const comp = composeur({ secretsMenu: null, secretsAttaches: [] });
    const { hote } = monterCatalogue(comp);
    (hote.querySelector('[data-sous="secrets"]') as HTMLElement).click();
    await nextTick();
    const sous = () => hote.querySelector('[data-sous-menu="secrets"]');
    expect(texte(sous())).toBe("Chargement…");
    (comp as unknown as { secretsMenu: unknown }).secretsMenu = [];
    await nextTick();
    expect(texte(sous())).toBe("Aucun secret attachable");
  });

  it("Skills › : sous-menu d'un niveau, skills cochables (épingler et retirer), flèche gauche pour revenir", async () => {
    const { hote, comp } = monterCatalogue();
    const skills = hote.querySelector('[data-sous="skills"]') as HTMLElement;
    skills.focus();
    skills.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await nextTick();
    await nextTick();
    expect(noms()).toContain("preloadCatalogue");
    const sous = hote.querySelector('[data-sous-menu="skills"]') as HTMLElement;
    expect(sous.getAttribute("role")).toBe("menu");
    const cases = [...sous.querySelectorAll('[role="menuitemcheckbox"]')] as HTMLElement[];
    expect(cases.map(texte)).toEqual(["revue-code", "migration-sql"]);
    expect(cases.map((c) => c.getAttribute("aria-checked"))).toEqual(["true", "false"]);
    expect(document.activeElement).toBe(cases[0]);
    cases[1]?.click();
    expect((comp as unknown as { pinnedSkills: { name: string }[] }).pinnedSkills.map((s) => s.name)).toEqual(
      ["revue-code", "migration-sql"],
    );
    cases[0]?.click();
    expect(appelsDe("removePinnedSkill")).toEqual([["revue-code"]]);
    sous.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    await nextTick();
    await nextTick();
    expect(hote.querySelector('[data-sous-menu="skills"]:not([inert])')).toBeNull();
    expect(document.activeElement).toBe(skills);
  });

  it("Prompts › ajoute au brouillon sans l'écraser ; Gabarits › ouvre le gabarit ; le menu se ferme", async () => {
    const { hote, comp, p } = monterCatalogue();
    (hote.querySelector('[data-sous="prompts"]') as HTMLElement).click();
    await nextTick();
    const lignes = [
      ...hote.querySelectorAll('[data-sous-menu="prompts"] [role="menuitem"]'),
    ] as HTMLElement[];
    expect(lignes.map(texte)).toEqual(["Résumé"]);
    lignes[0]?.click();
    expect((p as unknown as { inputMessage: string }).inputMessage).toBe("Bonjour\n\nRésume ce fil.");
    expect((comp as unknown as { showComposerPlus: boolean }).showComposerPlus).toBe(false);
    (comp as unknown as { showComposerPlus: boolean }).showComposerPlus = true;
    await nextTick();
    (hote.querySelector('[data-sous="gabarits"]') as HTMLElement).click();
    await nextTick();
    (hote.querySelector('[data-sous-menu="gabarits"] [role="menuitem"]') as HTMLElement).click();
    expect(appelsDe("openTemplate")[0]?.[0]).toMatchObject({ name: "bug" });
  });

  it("ouvrir le « + » prépare le catalogue ; une liste jamais lue montre des lignes squelettes, jamais « Aucun … »", async () => {
    const comp = composeur({ showComposerPlus: false, catalogueSkills: null, cataloguePrompts: [] });
    const { hote } = monterCatalogue(comp);
    (hote.querySelector("[data-catalogue-plus]") as HTMLElement).click();
    await nextTick();
    expect(appelsDe("preloadCatalogue")).toEqual([[true]]);
    (hote.querySelector('[data-sous="skills"]') as HTMLElement).click();
    await nextTick();
    const sous = (id: string) => hote.querySelector(`[data-sous-menu="${id}"]`);
    expect(texte(sous("skills"))).toBe("Chargement…");
    expect(sous("skills")?.querySelectorAll("[aria-hidden='true'] .rounded").length).toBe(3);
    (comp as unknown as { catalogueSkills: unknown }).catalogueSkills = [{ name: "revue-code" }];
    await nextTick();
    expect(texte(sous("skills"))).toBe("revue-code");
    (hote.querySelector('[data-sous="prompts"]') as HTMLElement).click();
    await nextTick();
    expect(texte(sous("prompts"))).toBe("Aucun prompt");
  });

  it("Mode plan se coche ; Compacter lance la compaction ; hors génération seulement", async () => {
    const { hote } = monterCatalogue();
    const plan = hote.querySelector("[data-catalogue-plan]") as HTMLElement;
    expect(plan.getAttribute("aria-checked")).toBe("false");
    plan.click();
    (hote.querySelector("[data-catalogue-compacter]") as HTMLElement).click();
    expect(appelsDe("setPlanMode")).toEqual([[true]]);
    expect(noms()).toContain("manualCompress");
    demonter();
    const occupe = monterCatalogue(composeur({ isStreaming: true }));
    (occupe.hote.querySelector("[data-catalogue-plan]") as HTMLElement).click();
    (occupe.hote.querySelector("[data-catalogue-compacter]") as HTMLElement).click();
    expect(noms()).not.toContain("setPlanMode");
    expect(noms()).not.toContain("manualCompress");
  });

  it("fermé par Échap ou clic extérieur : focus rendu au « + » ; fermé par un choix : non", async () => {
    const { hote, comp } = monterCatalogue();
    const etatComp = comp as unknown as { showComposerPlus: boolean };
    (hote.querySelector('[role="menuitem"]') as HTMLElement).focus();
    etatComp.showComposerPlus = false;
    await nextTick();
    await nextTick();
    expect(document.activeElement).toBe(hote.querySelector("[data-catalogue-plus]"));
    etatComp.showComposerPlus = true;
    await nextTick();
    const joindre = hote.querySelector('[role="menuitem"]') as HTMLElement;
    joindre.focus();
    joindre.click();
    await nextTick();
    await nextTick();
    expect(noms()).toContain("triggerFileUpload");
    expect(document.activeElement).not.toBe(hote.querySelector("[data-catalogue-plus]"));
  });

  it("mode Images actif : puce « Images » refermable dans la rangée de puces", () => {
    const p = etat({ planMode: false, imageMode: true, todoPanelOpen: false, todoList: [] });
    const hote = monter(ComposerChips, [
      [cle(PAGE_DOMAIN_KEY), p],
      [cle(MODELS_DOMAIN_KEY), etat({ imageMode: true, liveGen: null, ctxUsage: null })],
      [
        cle(IMAGE_DOMAIN_KEY),
        etat({
          imageMode: true,
          imageOpts: { fixed: "", n: 1 },
          imageFixedSizes: [],
          imageSides: [],
          imageMaxN: 1,
          imageSize: () => ({ w: 1024, h: 1024 }),
        }),
      ],
    ]);
    const puce = hote.querySelector('button[aria-label="Quitter le mode Images"]') as HTMLElement;
    expect(puce.closest("[data-puces-composeur]")).not.toBeNull();
    puce.click();
    expect(noms()).toContain("closeImageMode");
  });
});

describe("alerte de contexte", () => {
  it("« Compacter » d'abord, puis « Nouveau chat » ; Compacter désactivé pendant une génération", async () => {
    const comp = composeur({ conversationTooLong: true, ctxRealPct: 92 });
    const hote = monter(ContextAlert, [[cle(COMPOSER_DOMAIN_KEY), comp]]);
    const boutons = [...hote.querySelectorAll("button")];
    expect(boutons.map(texte)).toEqual(["Compacter", "Nouveau chat"]);
    expect(texte(hote)).toContain("92 %");
    boutons[0]?.click();
    expect(noms()).toEqual(["manualCompress"]);
    (comp as unknown as { isStreaming: boolean }).isStreaming = true;
    await nextTick();
    expect((hote.querySelector("[data-alerte-compacter]") as HTMLButtonElement).disabled).toBe(true);
  });
});
