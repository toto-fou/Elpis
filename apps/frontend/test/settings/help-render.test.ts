// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/help-render.test.ts — guide de la fenêtre d'aide : découpe en sections, ancres, clips posés en lecteurs chargés à l'approche de l'écran, sommaire, recherche, liens et ouverture en contexte de la fenêtre. */
import fs from "node:fs";
import path from "node:path";

import { LANGUAGES, REFERENCE_LANGUAGE } from "@elpis/i18n";
import { nextTick } from "vue";
import type { InjectionKey } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import HelpModal from "../../src/components/chat/modals/HelpModal.vue";
import { MODALS_DOMAIN_KEY } from "../../src/features/chat/modals/domain";
import { markdownClick } from "../../src/features/chat/render/enrichment";
import { HELP_SECTIONS } from "../../src/features/settings/help";
import {
  headingAnchor,
  readGuide,
  mountSection,
  targetHeading,
  findSection,
} from "../../src/features/settings/help-render";
import { CONSOLE_CHAPTERS, consoleChapter } from "../../src/features/admin/help";
import { NAV_ADMIN } from "../../src/features/admin/registry";
import type { MountedSection } from "../../src/features/settings/help-render";
import { demonter, etat, monter } from "../chat/page/montage";
import { splitGuide } from "./split-guide";

const mouvement = await import("../../src/platform/motion");

const RACINE = path.resolve(import.meta.dirname, "../../../..");
/** The guides shipped: English at the root of docs/, each other language in its folder. */
const guides = (name: string) =>
  LANGUAGES.filter((l) => l.status !== "pseudo").flatMap(({ code }) => {
    const file = path.join(RACINE, "docs", code === REFERENCE_LANGUAGE ? "" : code, name);
    return fs.existsSync(file) ? [{ code, name, text: fs.readFileSync(file, "utf8") }] : [];
  });
const USER_GUIDES = guides("user-guide.md");
const ADMIN_GUIDES = guides("admin-guide.md");
const GUIDE = USER_GUIDES.find((g) => g.code === "fr")!.text;
/** Links to a clip in the guide of a language, as Markdown readers follow them. */
const clipsBase = (code: string): string => `${code === REFERENCE_LANGUAGE ? "" : "../"}media/help/${code}/`;
const montees: MountedSection[] = [];

const EXEMPLE = [
  "# Mon guide",
  "",
  "> Accroche du document.",
  "",
  "---",
  "",
  "# Au quotidien",
  "",
  "## Le chat",
  "<!-- help: chat -->",
  "",
  "[Démonstration : envoyer un message](../media/help/fr/chat-send.webm)",
  "",
  "Voir aussi [les routines](#les-routines), [la planification](#déclencheurs) et [les mentions](#mention-fichier).",
  "",
  "Hors de l'application : [la doc](../architecture.md).",
  "",
  "### Mention `@fichier`",
  "",
  "```md",
  "## Pas un titre",
  "```",
  "",
  "---",
  "",
  "## Les routines",
  "<!-- help: routines -->",
  "",
  "Une routine relance un prompt.",
  "",
  "### Déclencheurs",
  "",
  "Horaire ou événement.",
  "",
  "# Aide",
  "",
  "## Questions fréquentes",
  "",
  "Réponse courte.",
].join("\n");

type Entree = Partial<IntersectionObserverEntry>;
type Signal = (e: Entree[]) => void;

// Deux observateurs par section montée : le premier charge à l'approche, le second lit ce qui est visible.
function observateurs(): Signal[] {
  const signaux: Signal[] = [];
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(cb: Signal) {
        signaux.push(cb);
      }
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
  );
  return signaux;
}

// Entrée d'observateur comme un navigateur l'envoie : part visible du clip, hauteurs du clip vu et de l'écran.
function entree(target: Element, part: number, vu = 400 * part, ecran = 600): Entree {
  return {
    target,
    isIntersecting: part > 0,
    intersectionRatio: part,
    intersectionRect: { height: vu } as DOMRectReadOnly,
    rootBounds: { height: ecran } as DOMRectReadOnly,
  };
}

// Lecture simulée : `play` et `pause` tiennent `paused` et émettent leur événement, comme un vrai lecteur.
function lecteurSimule(): void {
  const etats = new WeakMap<object, boolean>();
  Object.defineProperty(HTMLMediaElement.prototype, "paused", {
    configurable: true,
    get(this: object) {
      return etats.get(this) ?? true;
    },
  });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (this: HTMLMediaElement) {
    etats.set(this, false);
    this.dispatchEvent(new Event("play"));
    return Promise.resolve();
  });
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (this: HTMLMediaElement) {
    if (etats.get(this) === false) {
      etats.set(this, true);
      this.dispatchEvent(new Event("pause"));
    }
  });
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
}

function poser(md: string): HTMLElement {
  const defilement = document.createElement("div");
  const corps = document.createElement("div");
  corps.className = "markdown-body";
  defilement.appendChild(corps);
  document.body.appendChild(defilement);
  montees.push(mountSection(corps, defilement, md));
  return corps;
}

afterEach(() => {
  for (const s of montees.splice(0)) s.detach();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  demonter();
});

describe("découpe du guide", () => {
  it("une section par titre de niveau 2, groupée par titre de niveau 1 ; le titre du document est écarté", () => {
    const s = splitGuide(EXEMPLE);
    expect(s.map((x) => [x.group, x.title])).toEqual([
      ["", "Présentation"],
      ["Au quotidien", "Le chat"],
      ["Au quotidien", "Les routines"],
      ["Aide", "Questions fréquentes"],
    ]);
    expect(s[0]!.md).toBe("## Présentation\n\n> Accroche du document.");
    expect(splitGuide("")).toEqual([]);
    expect(splitGuide("## Seul\n\n---\n\n***\n").map((x) => x.md)).toEqual(["## Seul"]);
    expect(splitGuide("\n\n---\n\n___\n")).toEqual([]);
    expect(splitGuide("  \n")).toEqual([]);
  });

  it("clé de contexte lue puis retirée, filet final retiré, bloc de code jamais coupé", () => {
    const [, chat, routines] = splitGuide(EXEMPLE.replace(/\n/g, "\r\n"));
    expect([chat!.key, routines!.key]).toEqual(["chat", "routines"]);
    expect(chat!.md).not.toContain("help:");
    expect(chat!.md.startsWith("## Le chat")).toBe(true);
    expect(chat!.md.endsWith("```")).toBe(true);
    expect(chat!.md).toContain("## Pas un titre");
    expect(chat!.anchors).toEqual(["mention-fichier"]);
  });

  it("une section se retrouve par sa clé, son ancre ou l'ancre d'un sous-titre", () => {
    const s = splitGuide(EXEMPLE);
    expect(findSection(s, "routines")?.title).toBe("Les routines");
    expect(findSection(s, "#le-chat")?.title).toBe("Le chat");
    expect(findSection(s, "déclencheurs")?.title).toBe("Les routines");
    expect(findSection(s, "")).toBeUndefined();
    expect(findSection(s, "inconnue")).toBeUndefined();
  });

  it("ancres d'un Markdown publié : chaque espace en tiret, ponctuation retirée, doublons suffixés sans collision", () => {
    expect(headingAnchor("Vos **routines** (planifiées)")).toBe("vos-routines-planifiées");
    expect(headingAnchor("Compaction et élagage : tenir dans le contexte")).toBe(
      "compaction-et-élagage--tenir-dans-le-contexte",
    );
    expect(headingAnchor("Commandes `/`")).toBe("commandes-");
    expect(headingAnchor("L'éditeur de code")).toBe("léditeur-de-code");
    const ids = (md: string): string[] => splitGuide(md).map((x) => x.id);
    expect(ids("## Foo\n\nA\n\n## Foo\n\nB\n\n## Foo 1\n\nC")).toEqual(["foo", "foo-1", "foo-1-1"]);
    expect(ids("# Guide\n\nAccroche.\n\n## Présentation\n\nTexte.")).toEqual(["_0", "présentation"]);
    expect(splitGuide("## Langage C#\n\nTexte.")[0]!.title).toBe("Langage C#");
  });

  it("un commentaire, un bloc HTML ou un titre souligné ne trompent pas la découpe ; une définition de lien vaut partout", () => {
    const commentaire = splitGuide("## A\n\n<!--\n## pas un titre\n-->\n\nSuite.\n\n## B\n\nFin.");
    expect(commentaire.map((x) => x.title)).toEqual(["A", "B"]);
    const details = splitGuide(
      "## A\n\n<details>\n<summary>Plus</summary>\n## dedans\n</details>\n\n## B\n\nFin.",
    );
    expect(details.map((x) => x.title)).toEqual(["A", "B"]);
    const souligne = splitGuide("Premier\n-------\n\nTexte.\n\nSecond\n------\n\nFin.");
    expect(souligne.map((x) => x.title)).toEqual(["Premier", "Second"]);
    observateurs();
    const ref = splitGuide("## A\n\nVoir [ici][r].\n\n## B\n\n[r]: https://exemple.test/page\n");
    const corps = poser(ref[0]!.md);
    expect(corps.querySelector("a")?.getAttribute("href")).toBe("https://exemple.test/page");
    expect(ref[0]!.search).not.toContain("exemple.test");
    const piege = splitGuide(
      '## A\n\nVoir [ici][r].\n\n## B\n\n[r]: <https://exemple.test/a b?x=1\\>2> "dit \\"oui\\" \\\\ non"\n',
    );
    const lien = poser(piege[0]!.md).querySelector("a")!;
    expect(lien.getAttribute("title")).toBe('dit "oui" \\ non');
    expect(decodeURI(lien.getAttribute("href")!)).toBe("https://exemple.test/a b?x=1>2");
    expect(lien.parentElement!.querySelectorAll("a").length).toBe(1);
  });

  it("lu par tranches, le guide donne les mêmes sections que lu d'une traite, même autour d'un commentaire ou d'un bloc brut", () => {
    const pieges = [
      "# Guide",
      "",
      "## A",
      "",
      "<!-- note",
      "",
      "## dans un commentaire",
      "",
      "-->",
      "",
      "<pre>",
      "",
      "## dans un bloc brut",
      "",
      "</pre>",
      "",
      "```",
      "",
      "## dans du code",
      "```",
      "",
      "## B",
      "",
      "Fin.",
    ].join("\n");
    for (const texte of [GUIDE, EXEMPLE, pieges]) {
      const lecture = readGuide(texte);
      let pas = 1;
      while (!lecture.advance(0)) pas++;
      expect(lecture.sections()).toEqual(splitGuide(texte));
      if (texte === GUIDE) expect(pas).toBeGreaterThan(20);
    }
    expect(splitGuide(pieges).map((x) => x.title)).toEqual(["A", "B"]);
  });
});

describe.each([...USER_GUIDES, ...ADMIN_GUIDES])("guide livré ($name, $code)", ({ code, name, text }) => {
  const cibles = [...text.matchAll(/\]\(([^)\s]+)\)/g)].map((r) => r[1]!);

  it("ancres uniques, chaque lien interne mène à son titre, chaque écran a sa section", () => {
    const s = splitGuide(text);
    expect(s.length).toBeGreaterThan(10);
    expect(new Set(s.map((x) => x.id)).size).toBe(s.length);
    expect(s.every((x) => x.md.trim() && x.search === x.search.toLowerCase())).toBe(true);
    const liens = cibles.filter((c) => c.startsWith("#")).map((c) => decodeURIComponent(c.slice(1)));
    expect(liens.filter((l) => !findSection(s, l))).toEqual([]);
    const cles =
      name === "admin-guide.md"
        ? Object.values(CONSOLE_CHAPTERS)
        : [...Object.values(HELP_SECTIONS), "chat", "editor"];
    expect(cles.filter((c) => findSection(s, c)?.key !== c)).toEqual([]);
  });

  it("ne mène nulle part hors de lui : ancres, clips de sa langue et adresses complètes seulement", () => {
    const base = clipsBase(code);
    const clip = (c: string): boolean =>
      c.startsWith(base) && /^[a-z0-9-]{1,64}\.webm$/.test(c.slice(base.length));
    expect(cibles.filter((c) => !/^(?:#|https?:\/\/|mailto:)/.test(c) && !clip(c))).toEqual([]);
  });

  it("dit la même chose dans chaque langue : mêmes titres, mêmes écrans, mêmes clips, dans le même ordre", () => {
    const plan = (g: string): string[] =>
      g
        .split("\n")
        .flatMap((l) => /^#{1,6} /.exec(l) ?? /^<!-- help: .*/.exec(l) ?? /[a-z0-9-]+\.webm/.exec(l) ?? []);
    const french = [...USER_GUIDES, ...ADMIN_GUIDES].find((g) => g.name === name && g.code === "fr")!;
    expect(plan(text)).toEqual(plan(french.text));
  });
});

describe("the two guides together", () => {
  it("every page of the console opens a chapter", () => {
    expect(Object.keys(NAV_ADMIN.pages).filter((p) => !consoleChapter(p, ""))).toEqual([]);
    expect([consoleChapter("logs", "technical"), consoleChapter("logs", "security")]).toEqual([
      "admin-monitoring",
      "admin-security-log",
    ]);
  });

  it.each(USER_GUIDES)(
    "clips folder ($code): no dead link, no orphan, each clip cited once",
    ({ code, text }) => {
      const admin = ADMIN_GUIDES.find((g) => g.code === code)!;
      const cited = [...`${text}\n${admin.text}`.matchAll(/\]\(([^)\s]+\.webm)\)/g)].map((m) =>
        m[1]!.slice(clipsBase(code).length),
      );
      const shipped = fs.readdirSync(path.join(RACINE, "docs/media/help", code));
      expect(cited.sort()).toEqual(shipped.sort());
    },
  );
});

describe("clips d'une section", () => {
  it("un lien seul dans son paragraphe vers media/help/<langue> devient un lecteur ; tout autre lien reste un lien", () => {
    observateurs();
    const corps = poser(
      [
        "[Envoyer un message](../media/help/fr/chat-send.webm)",
        "",
        "Dans une phrase, [le clip](../media/help/fr/chat-send.webm) reste un lien.",
        "",
        "[Ailleurs](../autre/chat-send.webm)",
      ].join("\n"),
    );
    const figures = corps.querySelectorAll("figure.aide-clip");
    expect(figures.length).toBe(1);
    const video = figures[0]!.querySelector("video")!;
    expect([video.muted, video.loop, video.preload, video.getAttribute("src")]).toEqual([
      true,
      true,
      "none",
      null,
    ]);
    expect(video.dataset["src"]).toBe("/api/help/media/fr/chat-send.webm");
    expect(figures[0]!.querySelector("figcaption")!.textContent).toBe("Envoyer un message");
    expect(figures[0]!.querySelector("button")!.getAttribute("aria-pressed")).toBe("false");
    // The stylesheet (css/bridge.css) names the frame and the play marker: these class names are not renamed.
    expect(figures[0]!.querySelector("button.aide-clip-cadre > video")).not.toBeNull();
    expect(figures[0]!.querySelector("button > span.aide-clip-repere")).not.toBeNull();
    expect(corps.querySelectorAll("a[href$='.webm']").length).toBe(2);
  });

  it("le texte du guide passe par la purification du chat : ni script ni gestionnaire d'événement", () => {
    observateurs();
    const corps = poser('Avant <img src="x" onerror="alert(1)"> et <script>alert(2)</script> après.');
    expect(corps.querySelector("script")).toBeNull();
    expect(corps.innerHTML).not.toContain("onerror");
    expect(corps.textContent).toContain("Avant");
  });

  it("chargé à l'approche ; joue quand 60 % du clip est visible, s'arrête dès qu'il en sort, même encore à l'écran", () => {
    const signaux = observateurs();
    lecteurSimule();
    vi.spyOn(mouvement, "reducedMotion").mockReturnValue(false);
    const corps = poser("[Envoyer](../media/help/fr/chat-send.webm)");
    const figure = corps.querySelector<HTMLElement>("figure")!;
    const video = figure.querySelector("video")!;
    const [charger, voir] = signaux as [Signal, Signal];
    charger([entree(figure, 0.05)]);
    expect(video.getAttribute("src")).toBe("/api/help/media/fr/chat-send.webm");
    voir([entree(figure, 0.3)]);
    expect(video.paused).toBe(true);
    voir([entree(figure, 0.7)]);
    expect([video.paused, figure.dataset["etat"]]).toEqual([false, "lecture"]);
    expect(figure.querySelector("button")!.getAttribute("aria-pressed")).toBe("true");
    voir([entree(figure, 0.4)]);
    expect([video.paused, figure.dataset["etat"]]).toEqual([true, "pause"]);
    voir([entree(figure, 0.7)]);
    voir([entree(figure, 0)]);
    expect(video.paused).toBe(true);
  });

  it("un clip plus haut que l'écran joue dès qu'il en couvre 60 %", () => {
    const signaux = observateurs();
    lecteurSimule();
    vi.spyOn(mouvement, "reducedMotion").mockReturnValue(false);
    const corps = poser("[Envoyer](../media/help/fr/chat-send.webm)");
    const figure = corps.querySelector<HTMLElement>("figure")!;
    signaux[1]!([entree(figure, 0.4, 200, 300)]);
    expect(figure.querySelector("video")!.paused).toBe(false);
  });

  it("animations réduites : jamais de départ seul, le clic lance puis arrête", () => {
    const signaux = observateurs();
    lecteurSimule();
    vi.spyOn(mouvement, "reducedMotion").mockReturnValue(true);
    const corps = poser("[Envoyer](../media/help/fr/chat-send.webm)");
    const figure = corps.querySelector<HTMLElement>("figure")!;
    const video = figure.querySelector("video")!;
    signaux[1]!([entree(figure, 1)]);
    expect(video.paused).toBe(true);
    figure.querySelector("button")!.click();
    expect([video.paused, figure.dataset["etat"], video.getAttribute("src")]).toEqual([
      false,
      "lecture",
      "/api/help/media/fr/chat-send.webm",
    ]);
    figure.querySelector("button")!.click();
    expect([video.paused, figure.dataset["etat"], figure.dataset["arret"]]).toEqual([true, "pause", "1"]);
  });

  it("un clip arrêté à la main ne repart pas seul ; un clip illisible retire son lecteur", () => {
    const signaux = observateurs();
    lecteurSimule();
    vi.spyOn(mouvement, "reducedMotion").mockReturnValue(false);
    const corps = poser("[Un](../media/help/fr/un.webm)\n\n[Deux](../media/help/fr/deux.webm)");
    const [un, deux] = [...corps.querySelectorAll<HTMLElement>("figure")] as [HTMLElement, HTMLElement];
    signaux[1]!([entree(un, 1)]);
    un.querySelector("button")!.click();
    signaux[1]!([entree(un, 1)]);
    expect(un.querySelector("video")!.paused).toBe(true);
    deux.querySelector("video")!.dispatchEvent(new Event("error"));
    expect(corps.querySelectorAll("figure").length).toBe(1);
  });

  it("une section retirée arrête ses clips et libère leur adresse", () => {
    const signaux = observateurs();
    lecteurSimule();
    vi.spyOn(mouvement, "reducedMotion").mockReturnValue(false);
    const corps = poser("[Envoyer](../media/help/fr/chat-send.webm)");
    const figure = corps.querySelector<HTMLElement>("figure")!;
    const video = figure.querySelector("video")!;
    signaux[1]!([entree(figure, 1)]);
    expect(video.paused).toBe(false);
    montees.splice(0)[0]!.detach();
    expect([video.paused, video.getAttribute("src")]).toEqual([true, null]);
  });
});

// La fenêtre découpe le guide puis pose la section dans des tâches à part, après sa propre peinture : les laisser passer.
async function taches(): Promise<void> {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 2));
  await nextTick();
}

describe("fenêtre d'aide", () => {
  function ouvrir(valeurs: Record<string, unknown> = {}) {
    observateurs();
    const suivis: Event[] = [];
    const dom = etat({
      showHelpModal: true,
      isLoadingReadme: false,
      readmeContent: EXEMPLE,
      helpSection: "",
      handleMarkdownClick: (ev: Event) => {
        suivis.push(ev);
        markdownClick(ev, {});
      },
      ...valeurs,
    });
    const hote = monter(HelpModal, [[MODALS_DOMAIN_KEY as InjectionKey<object>, dom]]);
    const doc = hote.ownerDocument;
    return {
      dom: dom as Record<string, unknown>,
      doc,
      suivis,
      titre: () => doc.querySelector('[role="dialog"] .markdown-body h2')?.textContent,
      entrees: () => [...doc.querySelectorAll<HTMLElement>("[data-aide-entree]")],
      recherche: () => doc.querySelector<HTMLInputElement>("[data-aide-recherche]")!,
      corps: () => doc.querySelector<HTMLElement>('[role="dialog"] .markdown-body')!,
    };
  }

  it("sommaire par groupe, première section par défaut, section de l'écran en cours si elle est demandée", async () => {
    const f = ouvrir();
    await taches();
    expect(f.entrees().map((e) => e.textContent!.trim())).toEqual([
      "Présentation",
      "Le chat",
      "Les routines",
      "Questions fréquentes",
    ]);
    expect(f.entrees()[0]!.getAttribute("aria-current")).toBe("page");
    f.dom["helpSection"] = "routines";
    await taches();
    await taches();
    expect(f.titre()).toBe("Les routines");
    expect(f.entrees()[2]!.getAttribute("aria-current")).toBe("page");
  });

  it("l'entrée de la section ouverte est amenée dans le sommaire", async () => {
    const vus: string[] = [];
    vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(function (this: HTMLElement) {
      vus.push((this.textContent ?? "").trim());
    });
    ouvrir({ helpSection: "routines" });
    await taches();
    expect(vus).toEqual(["Les routines"]);
  });

  it("une seule section à l'écran ; le sommaire en change et le titre de la nouvelle prend le focus", async () => {
    const f = ouvrir({ helpSection: "chat" });
    await taches();
    expect(f.titre()).toBe("Le chat");
    expect(f.corps().querySelectorAll("h2").length).toBe(1);
    expect(f.corps().querySelector("figure.aide-clip video")).not.toBeNull();
    expect(f.doc.activeElement?.tagName).not.toBe("H2");
    f.entrees()[3]!.click();
    await taches();
    expect(f.titre()).toBe("Questions fréquentes");
    expect(f.corps().querySelector("figure")).toBeNull();
    expect(f.doc.activeElement).toBe(f.corps().querySelector("h2"));
  });

  it("la recherche filtre le sommaire sans accents ni casse, Entrée ouvre le premier résultat", async () => {
    const f = ouvrir();
    await taches();
    const champ = f.recherche();
    champ.value = "EVENEMENT";
    champ.dispatchEvent(new Event("input"));
    await taches();
    expect(f.entrees().map((e) => e.textContent!.trim())).toEqual(["Les routines"]);
    champ.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    await taches();
    expect(f.titre()).toBe("Les routines");
    champ.value = "introuvable";
    champ.dispatchEvent(new Event("input"));
    await taches();
    expect(f.entrees().length).toBe(0);
    expect(f.doc.querySelector('[data-aide-sommaire] [role="status"]')?.textContent).toContain(
      "Aucune section",
    );
  });

  it("la fenêtre s'affiche avant que le guide soit découpé : sommaire et section arrivent dans des tâches suivantes", async () => {
    const f = ouvrir();
    await nextTick();
    expect(f.doc.querySelector('[role="dialog"][aria-label="Aide"]')).not.toBeNull();
    expect(f.entrees().length).toBe(0);
    expect(f.doc.querySelector('[data-aide-sommaire] [role="status"]')).toBeNull();
    await taches();
    expect(f.entrees().length).toBe(4);
    expect(f.titre()).toBe("Présentation");
  });

  it("pendant le chargement, le sommaire vide ne dit pas qu'il n'y a rien", async () => {
    const f = ouvrir({ readmeContent: "", isLoadingReadme: true });
    await taches();
    expect(f.doc.querySelector('[data-aide-sommaire] [role="status"]')).toBeNull();
  });

  it("un lien vers une autre section en change, puis descend au sous-titre visé ; dans la même section, il y descend", async () => {
    const vus: string[] = [];
    vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(function (this: HTMLElement) {
      if (this.tagName !== "BUTTON") vus.push(this.tagName + ":" + (this.textContent ?? "").trim());
    });
    const f = ouvrir({ helpSection: "chat" });
    await taches();
    f.corps().querySelector<HTMLAnchorElement>('a[href="#mention-fichier"]')!.click();
    expect(vus).toEqual(["H3:Mention @fichier"]);
    f.corps().querySelector<HTMLAnchorElement>('a[href="#les-routines"]')!.click();
    await taches();
    expect(f.titre()).toBe("Les routines");
    expect(vus.length).toBe(1);
    f.entrees()[1]!.click();
    await taches();
    f.corps().querySelector<HTMLAnchorElement>('a[href^="#d"]')!.click();
    await taches();
    expect(f.titre()).toBe("Les routines");
    expect(vus[1]).toBe("H3:Déclencheurs");
    expect(f.doc.activeElement?.textContent).toBe("Déclencheurs");
  });

  it("un lien relatif vers un fichier ne fait pas quitter l'application", async () => {
    const f = ouvrir({ helpSection: "chat" });
    await taches();
    const lien = f.corps().querySelector<HTMLAnchorElement>('a[href="../architecture.md"]')!;
    const ev = new MouseEvent("click", { bubbles: true, cancelable: true });
    lien.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(f.suivis).toEqual([]);
    expect(targetHeading(f.corps(), splitGuide(EXEMPLE)[1]!, "")?.textContent).toBe("Le chat");
  });
});
