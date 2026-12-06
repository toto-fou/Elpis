// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/composer/composeur.test.ts — composeur : @mention (ouverte avant la réponse de l'arbre, arbre relu derrière, filtre, récents, insertion en pièce jointe, plafond), cascade clavier ; composants MenuMention, PiecesJointes, ZoneSaisie. */
import { computed, createApp, h, nextTick, reactive, ref, shallowRef } from "vue";
import type { App, VNode } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import MenuMention from "../../../src/components/chat/composer/MenuMention.vue";
import PiecesJointes from "../../../src/components/chat/composer/PiecesJointes.vue";
import ZoneSaisie from "../../../src/components/chat/composer/ZoneSaisie.vue";
import { creerComposeur } from "../../../src/features/chat/composer/composeur";
import type { FichierMention, PieceJointe } from "../../../src/features/chat/composer/composeur";
import { clientSurFetch, COMPTE_B, json, sessionDeTest } from "../../aides";

let app: App | null = null;

function monter(rendu: () => VNode | VNode[]): HTMLElement {
  const hote = document.createElement("div");
  document.body.appendChild(hote);
  app = createApp({ render: rendu });
  app.mount(hote);
  return hote;
}

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  localStorage.clear();
});

const ARBRE = {
  items: [
    { type: "dir", path: "src", children: [{ type: "file", path: "src/main.py", name: "main.py" }] },
    { type: "file", path: "README.md", name: "README.md" },
  ],
};

const CATALOGUE: Record<string, object> = {
  "/api/skills": { skills: [{ name: "revue", domain: "code" }] },
  "/api/prompts": { items: [{ id: 1, title: "Résumé", content: "Résume." }] },
  "/api/prompts/shared": { items: [{ id: 7, title: "Reçu", content: "Lu.", from_username: "bob" }] },
  "/api/prompt-templates": { items: [{ name: "bug", content: "{{x}}" }] },
};

function monterComposeur(
  lireArbre: () => Promise<object> = () => Promise.resolve(ARBRE),
  arbreSansReponse = false,
) {
  const ta = document.createElement("textarea");
  document.body.appendChild(ta);
  const inputRef = ref<HTMLTextAreaElement | null>(ta);
  const inputMessage = ref("");
  const attachedFiles = ref<PieceJointe[]>([]);
  const isStreaming = ref(false);
  const toasts: string[] = [];
  const urls: string[] = [];
  let envois = 0;
  const c = creerComposeur(
    { ref, nextTick, computed, reactive },
    { inputRef, inputMessage, attachedFiles, isStreaming },
    {
      http: clientSurFetch(async (url: string) => {
        urls.push(url);
        if (arbreSansReponse && url.startsWith("/api/sandbox/tree")) return null;
        const json = CATALOGUE[url];
        if (json) return new Response(JSON.stringify(json));
        const corps = url.startsWith("/api/sandbox/tree") ? JSON.stringify(await lireArbre()) : "print(1)\n";
        return new Response(corps);
      }),
      showToast: (m: string) => toasts.push(m),
      sendMessage: () => {
        envois++;
      },
    },
  );
  const taper = async (texte: string): Promise<void> => {
    inputMessage.value = texte;
    ta.value = texte;
    ta.setSelectionRange(texte.length, texte.length);
    await (c.handleInputInput as () => Promise<void>)();
  };
  return { c, ta, inputMessage, attachedFiles, isStreaming, toasts, urls, taper, envois: () => envois };
}

describe("creerComposeur", () => {
  it("shows one message when the file tree for @ cannot be read", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const m = monterComposeur(() => Promise.resolve({}), true);
    await m.taper("@a");
    await m.taper("@ab");
    expect(m.toasts.filter((t) => t === "Erreur réseau")).toHaveLength(1);
  });

  it("@ ouvre la liste filtrée ; le choix retire @requête et joint le fichier", async () => {
    const m = monterComposeur();
    await m.taper("voir @mai");
    expect((m.c.showMentionDropdown as { value: boolean }).value).toBe(true);
    const fichiers = (m.c.mentionFiles as { value: FichierMention[] }).value;
    expect(fichiers.map((f) => f.path)).toEqual(["src/main.py"]);
    await (m.c.selectMention as (f: FichierMention) => Promise<void>)(fichiers[0] as FichierMention);
    expect(m.inputMessage.value).toBe("voir ");
    expect(m.attachedFiles.value).toEqual([{ name: "src/main.py", content: "print(1)\n", isMention: true }]);
    expect(m.urls.filter((u) => u.startsWith("/api/sandbox/tree")).length).toBe(1);
    await m.taper("@");
    const tous = (m.c.mentionFiles as { value: FichierMention[] }).value;
    expect(tous[0]?.path).toBe("src/main.py");
    expect((m.c.mentionRecentCount as { value: number }).value).toBe(1);
    expect(m.urls.filter((u) => u.startsWith("/api/sandbox/tree")).length).toBe(1);
  });

  it("@ s'ouvre avant la réponse de l'arbre ; au-delà de 30 s, l'ancienne liste reste et la ligne choisie suit son fichier", async () => {
    let arbre: object = ARBRE;
    let liberer = (): void => undefined;
    const m = monterComposeur(() => new Promise((ok) => (liberer = () => ok(arbre))));
    const ouvert = () => (m.c.showMentionDropdown as { value: boolean }).value;
    const charge = () => (m.c.isMentionLoading as { value: boolean }).value;
    const chemins = () => (m.c.mentionFiles as { value: FichierMention[] }).value.map((f) => f.path);
    const choisi = () => chemins()[(m.c.mentionIndex as { value: number }).value];
    const touche = m.c.handleInputKeydown as (e: KeyboardEvent) => void;
    const premier = m.taper("@");
    expect([ouvert(), charge(), chemins()]).toEqual([true, true, []]);
    liberer();
    await premier;
    expect([charge(), chemins()]).toEqual([false, ["README.md", "src/main.py"]]);
    const plusTard = Date.now() + 31_000;
    const horloge = vi.spyOn(Date, "now").mockReturnValue(plusTard);
    try {
      arbre = { items: [...ARBRE.items, { type: "file", path: "a.md", name: "a.md" }] };
      const suite = m.taper("@");
      expect([ouvert(), charge(), chemins()]).toEqual([true, false, ["README.md", "src/main.py"]]);
      touche(new KeyboardEvent("keydown", { key: "ArrowDown" }));
      expect(choisi()).toBe("src/main.py");
      liberer();
      await suite;
      expect(chemins()).toEqual(["a.md", "README.md", "src/main.py"]);
      expect(choisi()).toBe("src/main.py");
    } finally {
      horloge.mockRestore();
    }
    expect(m.urls.filter((u) => u.startsWith("/api/sandbox/tree")).length).toBe(2);
  });

  it("clavier : flèches et Échap dans la liste ; Entrée envoie, sauf pendant un flux", async () => {
    const m = monterComposeur();
    await m.taper("@");
    const touche = m.c.handleInputKeydown as (e: KeyboardEvent) => void;
    touche(new KeyboardEvent("keydown", { key: "ArrowDown" }));
    expect((m.c.mentionIndex as { value: number }).value).toBe(1);
    touche(new KeyboardEvent("keydown", { key: "Escape" }));
    expect((m.c.showMentionDropdown as { value: boolean }).value).toBe(false);
    touche(new KeyboardEvent("keydown", { key: "Enter", cancelable: true }));
    expect(m.envois()).toBe(1);
    m.isStreaming.value = true;
    touche(new KeyboardEvent("keydown", { key: "Enter", cancelable: true }));
    expect(m.envois()).toBe(1);
  });

  it("un seul catalogue pour « / » et « + » : gardé 30 s, périmé par les Paramètres sans être vidé, relu derrière à l'ouverture du « + »", async () => {
    const m = monterComposeur();
    const { catalogueSkills: skills, cataloguePrompts: prompts, templatesAll: gabarits } = m.c;
    expect([skills.value, prompts.value, gabarits.value]).toEqual([null, null, null]);
    m.c.prechargerCatalogue();
    await new Promise((ok) => setTimeout(ok, 0));
    expect(skills.value?.map((s) => s.name)).toEqual(["revue"]);
    expect(prompts.value?.map((p) => [p.id, p.shared])).toEqual([
      [1, false],
      ["s7", true],
    ]);
    await m.taper("/skills");
    await m.taper("/prompt");
    expect(m.urls.filter((u) => u in CATALOGUE).length).toBe(4);
    window.dispatchEvent(new Event("skills:changed"));
    expect(skills.value?.length).toBe(1);
    m.c.prechargerCatalogue();
    expect(m.urls.filter((u) => u === "/api/skills").length).toBe(2);
    await new Promise((ok) => setTimeout(ok, 0));
    m.c.prechargerCatalogue(true);
    expect(m.urls.filter((u) => u === "/api/skills").length).toBe(3);
    expect(skills.value?.length).toBe(1);
  });

  it("plafond de 10 pièces jointes", async () => {
    const m = monterComposeur();
    m.attachedFiles.value = Array.from({ length: 10 }, (_, i) => ({ name: "f" + i }));
    await (m.c.selectMention as (f: FichierMention) => Promise<void>)({
      path: "README.md",
      name: "README.md",
    });
    expect(m.toasts).toEqual(["Maximum 10 fichiers joints"]);
  });
});

describe("creerComposeur: session change", () => {
  /** Composer on a fake server whose answers name the account the request was sent for. */
  function mountForAccounts(held: Record<string, () => Promise<void>> = {}) {
    const session = sessionDeTest();
    const ta = document.createElement("textarea");
    document.body.appendChild(ta);
    const inputRef = ref<HTMLTextAreaElement | null>(ta);
    const inputMessage = ref("");
    const urls: string[] = [];
    const c = creerComposeur(
      { ref, nextTick, computed, reactive },
      { inputRef, inputMessage, attachedFiles: ref<PieceJointe[]>([]), isStreaming: ref(false) },
      {
        http: clientSurFetch(async (url: string) => {
          urls.push(url);
          const name = session.compte?.username ?? "";
          await held[url]?.();
          if (url.startsWith("/api/sandbox/tree"))
            return json({ items: [{ type: "file", path: name + ".md", name: name + ".md" }] });
          if (url === "/api/skills") return json({ skills: [{ name: name + "-skill" }] });
          if (url === "/api/prompts")
            return json({ items: [{ id: 1, title: name, content: name + " prompt" }] });
          return json({ items: [] });
        }, session),
        showToast: () => undefined,
        sendMessage: () => undefined,
      },
    );
    const type = async (text: string): Promise<void> => {
      inputMessage.value = text;
      ta.value = text;
      ta.setSelectionRange(text.length, text.length);
      await (c.handleInputInput as () => Promise<void>)();
    };
    const paths = (): string[] => (c.mentionFiles as { value: FichierMention[] }).value.map((f) => f.path);
    const flush = (): Promise<void> => new Promise((ok) => setTimeout(ok, 0));
    return { c, session, urls, type, paths, flush };
  }

  it("the file tree and the catalogue of the former account are neither shown nor reused", async () => {
    const m = mountForAccounts();
    await m.type("@");
    expect(m.paths()).toEqual(["alice.md"]);
    m.c.prechargerCatalogue();
    await m.flush();
    expect(m.c.catalogueSkills.value?.map((s) => s.name)).toEqual(["alice-skill"]);
    m.session.fermer("deconnexion");
    expect(m.paths()).toEqual([]);
    expect(m.c.catalogueSkills.value).toBeNull();
    m.session.ouvrir(COMPTE_B);
    const reading = m.type("@");
    expect(m.paths()).toEqual([]);
    await reading;
    expect(m.paths()).toEqual(["bob.md"]);
    expect(m.urls.filter((u) => u.startsWith("/api/sandbox/tree"))).toHaveLength(2);
  });

  it("prompts: a merged answer partly read under the former account is dropped", async () => {
    let release: () => void = () => undefined;
    const shared = new Promise<void>((ok) => (release = ok));
    const m = mountForAccounts({ "/api/prompts/shared": () => shared });
    m.c.prechargerCatalogue();
    await m.flush();
    m.session.fermer("deconnexion");
    m.session.ouvrir(COMPTE_B);
    release();
    await m.flush();
    expect((m.c.cataloguePrompts.value ?? []).map((p) => p.title)).not.toContain("alice");
  });
});

describe("creerComposeur: attached file that cannot be read", () => {
  const attach = async (answer: () => Response | null): Promise<string[]> => {
    const ta = document.createElement("textarea");
    document.body.appendChild(ta);
    const toasts: string[] = [];
    const c = creerComposeur(
      { ref, nextTick, computed, reactive },
      {
        inputRef: ref(ta),
        inputMessage: ref(""),
        attachedFiles: ref<PieceJointe[]>([]),
        isStreaming: ref(false),
      },
      {
        http: clientSurFetch(async (url: string) =>
          url.startsWith("/api/sandbox/download") ? answer() : json({ items: [] }),
        ),
        showToast: (m: string) => void toasts.push(m),
        sendMessage: () => undefined,
      },
    );
    await (c.selectMention as (f: FichierMention) => Promise<void>)({ path: "README.md", name: "README.md" });
    return toasts;
  };

  it("a server failure refers to the administrator; a lost network says so", async () => {
    expect(await attach(() => json({ detail: "Traceback (most recent call last)" }, 500))).toEqual([
      "Impossible de lire README.md. Réessayez, ou demandez à votre administrateur si le problème persiste.",
    ]);
    expect(await attach(() => null)).toEqual(["Erreur réseau"]);
  });
});

describe("composants du composeur", () => {
  it("MenuMention : sections Récents/Tous, choix et survol remontés", async () => {
    const evts: unknown[] = [];
    const hote = monter(() =>
      h(MenuMention, {
        ouvert: true,
        requete: "",
        fichiers: [
          { path: "a/b.ts", name: "b.ts" },
          { path: "c.md", name: "c.md" },
        ],
        index: 0,
        recents: 1,
        chargement: false,
        encore: true,
        onChoisir: (f: FichierMention) => evts.push(["choisir", f.path]),
        onSurvol: (i: number) => evts.push(["survol", i]),
      }),
    );
    await nextTick();
    expect(hote.textContent).toContain("Récents");
    expect(hote.textContent).toContain("Tous");
    expect(hote.textContent).toContain("Faire défiler");
    const lignes = hote.querySelectorAll<HTMLElement>("li[data-mention-row]");
    expect(lignes[0]?.querySelector("i")?.className).toContain("ph-file-ts");
    lignes[1]?.dispatchEvent(new MouseEvent("mouseover"));
    lignes[1]?.click();
    expect(evts).toEqual([
      ["survol", 1],
      ["choisir", "c.md"],
    ]);
  });

  it("PiecesJointes et ZoneSaisie : retrait, texte et élément publiés", async () => {
    const retraits: number[] = [];
    const texte = shallowRef("abc");
    let element: HTMLTextAreaElement | null = null;
    const saisies: string[] = [];
    const hote = monter(() => [
      h(PiecesJointes, {
        fichiers: [{ name: "src/a.py", content: "x\ny", isMention: true }, { name: "notes.txt" }],
        onRetirer: (i: number) => retraits.push(i),
      }),
      h(ZoneSaisie, {
        texte: texte.value,
        placeholder: "Votre message",
        "onUpdate:texte": (v: string) => (texte.value = v),
        onElement: (el: HTMLTextAreaElement | null) => (element = el),
        onSaisie: () => saisies.push(texte.value),
      }),
    ]);
    expect(hote.textContent).toContain("2L");
    hote.querySelectorAll<HTMLButtonElement>("button")[1]?.click();
    expect(retraits).toEqual([1]);
    const ta = hote.querySelector("textarea") as HTMLTextAreaElement;
    expect(element).toBe(ta);
    expect(ta.placeholder).toBe("Votre message");
    ta.value = "abcd";
    ta.dispatchEvent(new Event("input"));
    expect(saisies).toEqual(["abcd"]);
    expect(ta.style.minHeight).toBe("40px");
  });

  it("ZoneSaisie : deux lignes (60 px) au moins sur la page de nouveau chat, une ligne ensuite (hauteur ajustée rendue)", async () => {
    const nouveau = shallowRef(true);
    const hote = monter(() => h(ZoneSaisie, { texte: "", placeholder: "", nouveauChat: nouveau.value }));
    const ta = hote.querySelector("textarea") as HTMLTextAreaElement;
    expect(ta.style.minHeight).toBe("60px");
    ta.style.height = "60px";
    nouveau.value = false;
    await nextTick();
    expect(ta.style.minHeight).toBe("40px");
    expect(ta.style.height).toBe("");
  });
});
