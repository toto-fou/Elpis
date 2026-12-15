// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/message/message-chat.test.ts — ligne de message : en-tête et actions, édition, réflexion, pièces jointes, demande d'image, pied, incidents ; actions remontées par l'adaptateur. */
import { createApp, h, nextTick, reactive } from "vue";
import type { App, VNode } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import { THREAD_DOMAIN_KEY, LIST_DOMAIN_KEY } from "../../../src/features/chat/page/domains";
import { CHAT_PREFERENCES_KEY } from "../../../src/features/settings/chat-display";
import { prefsDeroule } from "../preferences";
import MessageList from "../../../src/components/chat/list/MessageList.vue";
import ChatMessage from "../../../src/components/chat/message/ChatMessage.vue";
import type {
  ListContext,
  MessageContext,
  MessageEntry,
  DisplayedMessage,
} from "../../../src/features/chat/message/types";

let app: App | null = null;
const appels: unknown[][] = [];
const emis: unknown[][] = [];

afterEach(() => {
  app?.unmount();
  app = null;
  appels.length = 0;
  emis.length = 0;
  document.body.innerHTML = "";
});

const ETAT = {
  settings: { assistant_name: "Elpis", hide_thinking: false },
  user: { username: "alice", avatar: null },
  currentSkin: {},
  brandName: "Elpis",
  appLogo: "static/elpis-256.png",
  lastAssistantIdx: 1,
  isStreaming: false,
  editingMessageIndex: null as number | null,
  editMessageText: "",
  messageSearchQ: "",
  messageSearchActive: false,
  compressionStatus: null,
  voiceReadingIdx: null,
  voiceCanRead: true,
};

/** Adaptateur de test : état réactif, toute action inconnue est enregistrée et rend une valeur neutre. */
function contexte(surcharges: Record<string, unknown> = {}): MessageContext {
  const etat = reactive({ ...ETAT, ...surcharges });
  const neutres: Record<string, unknown> = {
    pipelineFor: () => ({ show: false }),
    segGroupsFor: () => [],
    effectLinesFor: () => [],
    diffFilesFor: () => [],
    hasDiffFiles: () => false,
    isDiffEditorEnabled: () => false,
    isImageMessage: () => false,
    statusPhase: () => null,
    fmtThinkingMeta: () => "47 s",
    fmtElapsed: (s: number) => s + " s",
    thinkingTokensOf: () => 0,
    cachePctOf: () => 0,
    metricsTooltip: () => "",
    imageRequestLabel: () => "1 image, 1024×1024",
    toolLimitLabel: () => "Limite",
  };
  return new Proxy(etat, {
    set(cible, cle: string, valeur: unknown) {
      (cible as Record<string, unknown>)[cle] = valeur;
      return true;
    },
    get(cible, cle: string) {
      if (cle in cible) return (cible as Record<string, unknown>)[cle];
      if (cle in neutres) return neutres[cle];
      return (...args: unknown[]) => {
        appels.push([cle, ...args]);
      };
    },
  }) as unknown as MessageContext;
}

function monterRendu(rendu: () => VNode, ctx: MessageContext, classique = false): HTMLElement {
  const hote = document.createElement("div");
  document.body.appendChild(hote);
  app = createApp({ render: rendu });
  app.provide(CHAT_PREFERENCES_KEY, prefsDeroule(classique ? "classic" : "timeline"));
  app.provide(THREAD_DOMAIN_KEY, ctx);
  app.provide(LIST_DOMAIN_KEY, ctx as ListContext);
  app.mount(hote);
  return hote;
}

function monter(msg: DisplayedMessage, ctx: MessageContext, idx = 1, classique = false): HTMLElement {
  const entry: MessageEntry = { idx, msg };
  return monterRendu(
    () =>
      h(ChatMessage, {
        entry,
        "onZoom-image": (u: string) => emis.push(["zoom", u]),
        onEdition: (t: string) => emis.push(["edition", t]),
      }),
    ctx,
    classique,
  );
}

describe("compaction notice row", () => {
  const SUMMARY = "## Goal\nExport CSV.\n\n## Progress\n### Done\n- Route `GET /export`";
  const notice = (open: boolean): DisplayedMessage =>
    ({
      role: "notice",
      kind: "compaction",
      content: "",
      ts: 1_700_000_000,
      tokens_after: 18_000,
      summary: SUMMARY,
      _compactOpen: open,
    }) as DisplayedMessage;

  it("a marker line with the engine figures and a summary toggle, without avatar", () => {
    const hote = monter(notice(false), contexte({ fmtNoticeTs: () => "14:32" }), 4);
    const row = hote.querySelector("[data-vs-idx='4']");
    expect(row?.classList.contains("elpis-msg-notice")).toBe(true);
    expect(row?.querySelector("img")).toBeNull();
    const marker = row?.querySelector("[data-compaction-marker]");
    expect(marker?.textContent).toContain("Compacté");
    expect(marker?.textContent).toContain("14:32");
    expect(marker?.textContent).toMatch(/≈ 18\s000 jetons/u);
    expect(hote.querySelector("[data-compaction-summary]")).toBeNull();
    const toggle = marker?.querySelector("button");
    expect([toggle?.textContent?.trim(), toggle?.getAttribute("aria-expanded")]).toEqual(["Résumé", "false"]);
    toggle?.click();
    expect(appels.find((a) => a[0] === "setMsgUi")?.[2]).toEqual({ _compactOpen: true });
  });

  it("open: the summary as titled sections in the interface language", () => {
    const hote = monter(notice(true), contexte(), 4);
    const summary = hote.querySelector("[data-compaction-summary]");
    expect([...(summary?.querySelectorAll("h4") ?? [])].map((h4) => h4.textContent)).toEqual([
      "Objectif",
      "Fait",
    ]);
    expect(summary?.querySelector("li")?.textContent).toBe("Route GET /export");
    expect(summary?.querySelector("li code")?.textContent).toBe("GET /export");
    expect(hote.querySelector("[data-compaction-marker] button")?.textContent?.trim()).toBe(
      "Masquer le résumé",
    );
  });
});

describe("MessageChat", () => {
  it("message utilisateur : en-tête, actions, pièces jointes, demande d'image", () => {
    const hote = monter(
      {
        role: "user",
        content: "Bonjour",
        images: [{ dataUrl: "data:image/png;base64,AA", name: "a.png" }],
        files: ["notes.md", { name: "code.py", lines: 12 }],
        image_request: { ref_image_id: "img1" },
      },
      contexte(),
      0,
    );
    const ligne = hote.querySelector("[data-vs-idx='0']") as HTMLElement;
    expect(ligne.classList.contains("elpis-msg-user")).toBe(true);
    expect(ligne.textContent).toContain("alice");
    expect(hote.querySelectorAll(".file-chip").length).toBe(2);
    expect(hote.textContent).toContain("12L");
    expect(hote.querySelector("[data-image-request]")?.textContent).toContain("1 image");
    hote.querySelector<HTMLButtonElement>("button[title='Éditer et renvoyer']")?.click();
    hote.querySelector<HTMLImageElement>("img[alt='a.png']")?.click();
    hote.querySelector<HTMLButtonElement>(".elpis-img-reqline__ref")?.click();
    expect(appels.map((a) => a[0])).toEqual(["startEditMessage", "openImageViewer"]);
    expect(emis).toEqual([["zoom", "data:image/png;base64,AA"]]);
  });

  it("édition : le texte remonte par l'événement, Ctrl+Entrée envoie", async () => {
    const hote = monter(
      { role: "user", content: "x" },
      contexte({ editingMessageIndex: 0, editMessageText: "a" }),
      0,
    );
    const ta = hote.querySelector("textarea[data-edit-message-input]") as HTMLTextAreaElement;
    expect(ta.value).toBe("a");
    ta.value = "ab";
    ta.dispatchEvent(new Event("input"));
    ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true }));
    await nextTick();
    expect(emis).toEqual([["edition", "ab"]]);
    expect(appels).toContainEqual(["submitEditMessage", 0]);
  });

  it("réponse (déroulé Classique) : réflexion repliable, corps Markdown, pied et actions", () => {
    const hote = monter(
      {
        role: "assistant",
        content: "**Salut**",
        thinking: "Je réfléchis",
        metrics: { model: "m1", duration: 3, write_tps: 40 },
        run_ids: ["r1"],
      },
      contexte(),
      1,
      true,
    );
    expect(hote.querySelector("details[data-think] summary")?.textContent).toContain("47 s");
    expect(hote.querySelector(".markdown-body strong")?.textContent).toBe("Salut");
    expect(hote.textContent).toContain("m1");
    hote.querySelector<HTMLButtonElement>("button[title='Copier la réponse']")?.click();
    hote.querySelector<HTMLButtonElement>('button[aria-label="Détails de l\'exécution"]')?.click();
    const noms = appels.map((a) => a[0]);
    expect(noms).toContain("copyAssistantMessage");
    expect(noms).toContain("openRunDetails");
    const d = hote.querySelector("details[data-think]") as HTMLDetailsElement;
    d.open = true;
    d.dispatchEvent(new Event("toggle"));
    expect(appels.find((a) => a[0] === "setMsgUi")?.[2]).toEqual({ thinkingOpen: true });
  });

  it("« Copier » confirme sur place : coche et libellé « Réponse copiée » 1,5 s ; rien en cas d'échec", async () => {
    vi.useFakeTimers();
    try {
      let reussite = true;
      const hote = monter(
        { role: "assistant", content: "Texte", metrics: {} },
        contexte({ copyAssistantMessage: () => Promise.resolve(reussite) }),
      );
      const bouton = hote.querySelector("button[data-copier]") as HTMLButtonElement;
      const etat = () => [
        bouton.getAttribute("aria-label"),
        bouton.querySelector("i")?.classList.contains("ph-check"),
      ];
      bouton.click();
      await vi.advanceTimersByTimeAsync(0);
      expect(etat()).toEqual(["Réponse copiée", true]);
      expect(hote.querySelector("[role='status']")?.textContent).toBe("Réponse copiée");
      await vi.advanceTimersByTimeAsync(1500);
      expect(etat()).toEqual(["Copier la réponse", false]);
      reussite = false;
      bouton.click();
      await vi.advanceTimersByTimeAsync(0);
      expect(etat()).toEqual(["Copier la réponse", false]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("réponse : réflexion en ligne « Réflexion · 3 s » dépliable à sa place, avant le corps", () => {
    const hote = monter(
      { role: "assistant", content: "**Salut**", thinking: "Je réfléchis", _thinkingMs: 3000, metrics: {} },
      contexte(),
    );
    expect(hote.querySelector("details[data-think]")).toBeNull();
    const ligne = hote.querySelector("[data-reflexion] button") as HTMLButtonElement;
    expect(ligne.textContent?.replace(/\s+/g, " ").trim()).toBe("Réflexion · 3 s");
    expect(ligne.getAttribute("aria-expanded")).toBe("false");
    const corps = hote.querySelector(".markdown-body strong");
    expect(ligne.compareDocumentPosition(corps as Node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    ligne.click();
    expect(appels.find((a) => a[0] === "setMsgUi")?.[2]).toEqual({ _threadOpen: { "r:fin": true } });
  });

  it("incidents : réponse interrompue (Continuer) et erreur en ligne sous le texte partiel (Reprendre)", () => {
    const hote = monter({ role: "assistant", content: "début", isTruncated: true }, contexte());
    hote
      .querySelector<HTMLButtonElement>("button[aria-label='Continuer la génération interrompue']")
      ?.click();
    expect(appels).toContainEqual(["continueGeneration"]);
    app?.unmount();
    const h2 = monter(
      {
        role: "assistant",
        content: "pg_dump -Fc -d recette",
        isTruncated: true,
        isError: true,
        errorMessage: "Le serveur du modèle est injoignable.",
        errorDetail: "connect ECONNREFUSED 10.0.0.12:8080",
        errorKind: "unreachable",
      },
      contexte(),
    );
    expect(h2.textContent).toContain("pg_dump -Fc -d recette");
    expect(h2.querySelector("[data-interruption]")?.textContent).toContain(
      "Interrompue : serveur injoignable",
    );
    expect(h2.querySelector(".elpis-error-card")).toBeNull();
    expect(h2.textContent).not.toContain("Erreur d'exécution");
    expect(h2.querySelector("button[aria-label='Continuer la génération interrompue']")).toBeNull();
    h2.querySelector<HTMLButtonElement>("[data-interruption-action]")?.click();
    expect(appels).toContainEqual(["resumeAfterError", 1]);
  });

  it("avatar de l'assistant : logo de l'application, aucune icône Phosphor, même en erreur ; utilisateur inchangé", () => {
    const LOGO = "/api/app-logo?v=0123456789abcdef";
    const hote = monter(
      { role: "assistant", content: "ok" },
      contexte({ appLogo: LOGO, settings: { assistant_icon: "ph-cat", assistant_avatar: "bot_1_2.png" } }),
    );
    expect(hote.querySelector("img[data-avatar-assistant]")?.getAttribute("src")).toBe(LOGO);
    expect(hote.querySelector(".ph-robot, .ph-cat")).toBeNull();
    expect(hote.innerHTML).not.toContain("bot_1_2.png");
    app?.unmount();
    const erreur = monter(
      { role: "assistant", isError: true, errorMessage: "boum" },
      contexte({ appLogo: LOGO }),
    );
    expect(erreur.querySelector("img[data-avatar-assistant]")?.getAttribute("src")).toBe(LOGO);
    app?.unmount();
    const moi = monter({ role: "user", content: "q" }, contexte({ appLogo: LOGO }));
    expect(moi.querySelector("img[data-avatar-assistant]")).toBeNull();
  });

  it("recherche : ligne non correspondante atténuée", () => {
    const hote = monter(
      { role: "assistant", content: "rien" },
      contexte({ messageSearchQ: "chat", messageSearchActive: true }),
    );
    expect(hote.querySelector("[data-vs-idx]")?.classList.contains("opacity-25")).toBe(true);
  });
});

describe("MessageList", () => {
  it("cales de la fenêtre, une ligne par entrée visible, ligne du saut mise en évidence", async () => {
    const entrees: MessageEntry[] = [
      { idx: 40, msg: { role: "user", content: "q" } },
      { idx: 41, msg: { role: "assistant", content: "r" } },
    ];
    const ctx = contexte({
      visibleMessages: entrees,
      vsTopPad: 500,
      vsBotPad: 0,
      isThinking: false,
      statusText: "",
      compactionNotice: null,
      currentChatId: "c1",
      lastAssistantIdx: 41,
      vsFlashIdx: null,
    }) as ListContext;
    const hote = monterRendu(() => h(MessageList), ctx);
    const lignes = hote.querySelectorAll("[data-vs-idx]");
    expect([...lignes].map((l) => l.getAttribute("data-vs-idx"))).toEqual(["40", "41"]);
    expect((hote.firstElementChild as HTMLElement).style.height).toBe("500px");
    (ctx as unknown as { vsFlashIdx: number }).vsFlashIdx = 41;
    await nextTick();
    expect(hote.querySelector("[data-vs-idx='41']")?.classList.contains("vs-jump-flash")).toBe(true);
  });

  it("running compaction: a marker with the real elapsed time, no avatar, no estimated percentage", () => {
    vi.useFakeTimers({ now: 1_700_000_012_000 });
    try {
      const ctx = contexte({
        visibleMessages: [],
        vsTopPad: 0,
        vsBotPad: 0,
        isThinking: false,
        statusText: "",
        compactionNotice: { chatId: "c1", state: "running", since: 1_700_000_000_000 },
        currentChatId: "c1",
        vsFlashIdx: null,
      }) as ListContext;
      const hote = monterRendu(() => h(MessageList), ctx);
      const marker = hote.querySelector("[data-compaction-marker]");
      expect(marker?.classList.contains("is-running")).toBe(true);
      expect(marker?.getAttribute("role")).toBe("status");
      expect(marker?.textContent).toContain("Compaction…");
      expect(marker?.textContent).toContain("12 s");
      expect(hote.textContent).not.toContain("%");
      expect(hote.querySelector("img[data-avatar-assistant]")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("compaction not applied: the reason and a retry that runs the compaction again", () => {
    const ctx = contexte({
      visibleMessages: [],
      vsTopPad: 0,
      vsBotPad: 0,
      isThinking: false,
      statusText: "",
      compactionNotice: { chatId: "c1", state: "skip", reason: "Résumé invalide — annulée" },
      currentChatId: "c1",
      vsFlashIdx: null,
    }) as ListContext;
    const hote = monterRendu(() => h(MessageList), ctx);
    const marker = hote.querySelector("[data-compaction-marker]");
    expect(marker?.classList.contains("is-skipped")).toBe(true);
    expect(marker?.textContent).toContain("Compaction non appliquée");
    expect(marker?.textContent).toContain("Résumé invalide — annulée");
    const retry = [...hote.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Réessayer");
    retry?.click();
    expect(appels).toContainEqual(["manualCompress"]);
  });

  it("a notice for another chat shows nothing", () => {
    const ctx = contexte({
      visibleMessages: [],
      vsTopPad: 0,
      vsBotPad: 0,
      isThinking: false,
      statusText: "",
      compactionNotice: { chatId: "c2", state: "running", since: 1 },
      currentChatId: "c1",
      vsFlashIdx: null,
    }) as ListContext;
    expect(monterRendu(() => h(MessageList), ctx).querySelector("[data-compaction-marker]")).toBeNull();
  });
});
