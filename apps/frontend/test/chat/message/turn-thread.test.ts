// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/message/turn-thread.test.ts — fil chronologique du tour : ordre d'arrivée, texte qui ne bouge pas, étapes groupées en ligne riche numérotée sur le tour, verbes, arrêt, déroulé Classique intacte. */
import { createApp, h, nextTick, reactive } from "vue";
import type { App, ComponentPublicInstance } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import MemoryEffects from "../../../src/components/chat/message/MemoryEffects.vue";
import MessageBody from "../../../src/components/chat/message/MessageBody.vue";
import { turnTimeline, turnTexts } from "../../../src/features/chat/message/timeline";
import type { MessageContext, DisplayedMessage } from "../../../src/features/chat/message/types";
import type { ToolStep } from "../../../src/features/chat/tools/types";
import { THREAD_DOMAIN_KEY } from "../../../src/features/chat/page/domains";
import { CHAT_PREFERENCES_KEY } from "../../../src/features/settings/chat-display";
import { prefsDeroule } from "../preferences";

let app: App | null = null;
const appels: unknown[][] = [];

afterEach(() => {
  app?.unmount();
  app = null;
  appels.length = 0;
  document.body.innerHTML = "";
  vi.useRealTimers();
});

function contexte(): MessageContext {
  const etat = reactive({
    settings: { hide_thinking: false },
    lastAssistantIdx: 1,
    isStreaming: true,
    appLogo: "x.png",
    compressionStatus: null,
    messageSearchQ: "",
    messageSearchActive: false,
  });
  const neutres: Record<string, unknown> = {
    pipelineFor: () => ({ show: true, nTools: 1, nComp: 0, running: false, label: "", summary: "" }),
    segGroupsFor: () => [],
    effectLinesFor: () => [],
    diffFilesFor: () => [],
    hasDiffFiles: () => false,
    isDiffEditorEnabled: () => false,
    isImageMessage: () => false,
    statusPhase: () => null,
    fmtThinkingMeta: () => "",
    thinkingTokensOf: () => 0,
    cachePctOf: () => 0,
    metricsTooltip: () => "",
  };
  return new Proxy(etat, {
    get(cible, cle: string) {
      if (cle in cible) return (cible as Record<string, unknown>)[cle];
      if (cle in neutres) return neutres[cle];
      return (...args: unknown[]) => void appels.push([cle, ...args]);
    },
  }) as unknown as MessageContext;
}

/** Rendus du fil chronologique (`TurnTimeline`) depuis le montage. */
const rendusTour = { n: 0 };

function monter(msg: DisplayedMessage, classique = false): HTMLElement {
  const hote = document.createElement("div");
  document.body.appendChild(hote);
  app = createApp({ render: () => h(MessageBody, { entry: { idx: 1, msg }, footer: false }) });
  app.provide(CHAT_PREFERENCES_KEY, prefsDeroule(classique ? "classic" : "timeline"));
  app.provide(THREAD_DOMAIN_KEY, contexte());
  rendusTour.n = 0;
  app.mixin({
    updated(this: ComponentPublicInstance) {
      if (this.$options.__name === "TurnTimeline") rendusTour.n++;
    },
  });
  app.mount(hote);
  return hote;
}

const lit = (path: string, ms: number, seg = 0, extra: Partial<ToolStep> = {}): ToolStep => ({
  name: "read_file",
  status: "done",
  args: { path },
  durationMs: ms,
  seg,
  ...extra,
});

describe("chronologieTour", () => {
  it("ordre d'arrivée : réflexion, texte, étapes groupées, sous-agent, mémoire, compression, réflexion finale", () => {
    const blocs = turnTimeline({
      segTexts: ["Je lis la config.", "Je lance les tests."],
      toolSteps: [
        lit("package.json", 100, 0, { thinking: "je lis d'abord", thinkingMs: 3000, callId: "a" }),
        lit("vitest.config.ts", 100, 0, { callId: "b" }),
        { name: "task", _kind: "task", status: "done", seg: 1, callId: "t" },
        { name: "memory", _kind: "memory", status: "done", seg: 1, args: { action: "add" } },
        { name: "todowrite", _kind: "todo", status: "done", seg: 1 },
        { name: "context_compress", _kind: "compression", status: "done", seg: 1 },
        { name: "execute_shell", status: "done", seg: 1, args: { command: "npm test" }, callId: "c" },
      ],
      taskRuns: [{ callId: "t", state: "completed" }],
      thinking: "je conclus",
      _thinkingMs: 1500,
    });
    expect(blocs.map((b) => b.key)).toEqual([
      "r:0",
      "t:0",
      "e:0",
      "t:1",
      "a:2",
      "m:3",
      "l:4",
      "c:5",
      "e:6",
      "r:fin",
    ]);
    const groupes = blocs.filter((b) => b.k === "etapes");
    expect(groupes.map((g) => g.steps.map((e) => e.number))).toEqual([[1, 2], [3]]);
    expect(blocs.find((b) => b.k === "agents")).toMatchObject({ agents: [{ ri: 0 }] });
    expect(blocs.at(-1)).toMatchObject({ k: "reflexion", text: "je conclus", ms: 1500, live: false });
  });

  it("un segment sans outil garde sa place avant la réflexion du segment suivant", () => {
    const blocs = turnTimeline({
      segTexts: ["Premier.", "Entre-deux.", "Troisième."],
      toolSteps: [lit("a", 1, 0), lit("b", 1, 2, { thinking: "plus tard" })],
    });
    expect(blocs.map((b) => b.key)).toEqual(["t:0", "e:0", "t:1", "r:1", "t:2", "e:1"]);
  });

  it("réflexion notée après un outil hors liste : avant le texte de son appel, jamais répétée", () => {
    const blocs = turnTimeline({
      segTexts: ["Je planifie."],
      toolSteps: [
        { name: "todowrite", _kind: "todo", status: "done", seg: 0 },
        { name: "chart_bar", status: "done", seg: 0, thinking: "je réfléchis", thinkingMs: 900 },
      ],
      thinking: "je réfléchis",
    });
    expect(blocs.map((b) => b.key)).toEqual(["r:1", "t:0", "l:0", "e:1"]);
    const deux = turnTimeline({
      segTexts: ["Je planifie."],
      toolSteps: [
        { name: "todowrite", _kind: "todo", status: "done", seg: 0, thinking: "je réfléchis" },
        { name: "chart_bar", status: "done", seg: 0, thinking: "je réfléchis" },
      ],
    });
    expect(deux.map((b) => b.key)).toEqual(["r:0", "t:0", "l:0", "e:1"]);
  });

  it("liste de tâches : chaque appel garde sa ligne entre deux réflexions, la liste du moment au clic", async () => {
    const appel = (checklist: string, thinking: string): ToolStep => ({
      name: "todowrite",
      status: "done",
      seg: 0,
      thinking,
      args: { todos: [] },
      result: JSON.stringify({ ok: true, checklist }),
    });
    const hote = monter({
      role: "assistant",
      toolSteps: [
        appel("1. [in_progress] Lire\n2. [pending] Écrire", "un"),
        appel("1. [completed] Lire\n2. [in_progress] Écrire\nle test", "deux"),
        appel("1. [completed] Lire\n2. [cancelled] Écrire", "trois"),
        { ...appel("", "quatre"), result: '{"ok":false,"error":"validation"}' },
      ],
    });
    const lignes = [...hote.querySelectorAll("[data-effect-tasks]")];
    expect(lignes.map((l) => l.textContent?.replace(/\s+/g, " ").trim())).toEqual([
      "Tâches créées2 tâches",
      "Tâches 1/2Écrire le test",
      "Tâches terminées1/2",
      "Échec de la mise à jour des tâches",
    ]);
    lignes[1]?.querySelector("button")?.click();
    await nextTick();
    expect([...lignes[1]!.querySelectorAll("li")].map((l) => l.dataset["taskStatus"])).toEqual([
      "completed",
      "in_progress",
    ]);
    expect(lignes[1]?.querySelector(".animate-spin")).toBeNull();
  });

  it("écritures de mémoire qui se suivent : une ligne à déplier ; une réflexion ou un outil les sépare", async () => {
    const note: ToolStep = { name: "memory", status: "done", seg: 0, args: { action: "add" } };
    const blocs = turnTimeline({
      toolSteps: [note, note, lit("a", 1), note, { ...note, thinking: "encore" }],
    });
    expect(blocs.flatMap((b) => (b.k === "memoire" ? [b.indexes] : []))).toEqual([[0, 1], [2], [3]]);

    const ligne = (title: string, extra = {}) => ({
      key: title,
      kind: "memory",
      label: "Mémorisé",
      title,
      ...extra,
    });
    const lines = [ligne("Un"), ligne("Deux"), ligne("Trois", { label: "Échec", error: true })];
    const hote = document.body.appendChild(document.createElement("div"));
    app = createApp({ render: () => h(MemoryEffects, { lines }) });
    app.provide(THREAD_DOMAIN_KEY, contexte());
    app.mount(hote);
    const groupe = hote.querySelector("[data-effect-group]");
    expect(groupe?.textContent?.replace(/\s+/g, " ").trim()).toBe("Mémorisé3 notes1 échec");
    groupe?.querySelector("button")?.click();
    await nextTick();
    expect(groupe?.querySelectorAll("[data-effect-memory]").length).toBe(3);
  });

  it("réflexion en cours (rien d'écrit après) : vivante", () => {
    const [b] = turnTimeline({ thinking: "hmm", isStreaming: true, _thinkingStartedAt: 1000 }, 4000);
    expect(b).toMatchObject({ k: "reflexion", live: true, ms: 3000 });
  });

  it("Copier : textes dans l'ordre, réponse comprise", () => {
    expect(turnTexts({ segTexts: ["Je lis.", "", "Je teste."], content: "Tout passe." })).toBe(
      "Je lis.\n\nJe teste.\n\nTout passe.",
    );
  });
});

describe("TurnTimeline", () => {
  it("rythme : un appel (réflexion, texte, étapes) se tient, l'appel suivant et la réponse qui suit des étapes se détachent", () => {
    const hote = monter({
      role: "assistant",
      content: "Fin.",
      segTexts: ["Je lis.", "Je teste."],
      toolSteps: [lit("a", 1, 0, { thinking: "r1" }), lit("b", 1, 1, { thinking: "r2" })],
    } as DisplayedMessage);
    const fil = hote.querySelector("[data-fil-tour]") as HTMLElement;
    expect([...fil.children].map((e) => e.classList.contains("mt-3"))).toEqual([
      false,
      false,
      false,
      true,
      false,
      false,
    ]);
    expect(fil.classList.contains("mb-3")).toBe(true);
  });

  it("le texte écrit avant un outil reste à sa place, en style normal, et la ligne d'étape vient après", () => {
    const avant = monter({
      role: "assistant",
      isStreaming: true,
      content: "",
      _pendingPreContent: "Je lis la config.",
    });
    const vivant = avant.querySelector("[data-texte-vivant]");
    expect(vivant?.textContent).toContain("Je lis la config.");
    expect(vivant?.classList.contains("markdown-body--worklog")).toBe(false);
    app?.unmount();
    const apres = monter({
      role: "assistant",
      isStreaming: true,
      content: "",
      segTexts: ["Je lis la config."],
      toolSteps: [
        { name: "read_file", status: "running", args: { path: "/w/package.json" }, seg: 0, callId: "a" },
      ],
    });
    const texte = apres.querySelector("[data-texte-tour]");
    const ligne = apres.querySelector("[data-ligne-etapes]");
    expect(texte?.textContent).toContain("Je lis la config.");
    expect(texte?.classList.contains("markdown-body--worklog")).toBe(false);
    expect(texte!.compareDocumentPosition(ligne!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(ligne?.textContent?.replace(/\s+/g, " ")).toContain("Étape 1 · Lit package.json");
    expect(apres.querySelector("[data-pipeline]")).toBeNull();
    expect(apres.querySelector("[data-live-narration]")).toBeNull();
  });

  it("étapes finies : « 2 étapes · package.json, vitest.config.ts · 0,2 s », liste numérotée sur le tour au clic", () => {
    const hote = monter({
      role: "assistant",
      content: "Fini.",
      segTexts: [""],
      toolSteps: [
        {
          name: "execute_shell",
          status: "done",
          args: { command: "ls" },
          durationMs: 50,
          seg: 0,
          callId: "z",
        },
        lit("vitest.config.ts", 100, 0, { thinking: "ensuite", callId: "a" }),
        lit("/w/src/vitest.config.ts", 100, 0, { callId: "b" }),
      ],
      _threadOpen: { "e:1": true },
    });
    const lignes = hote.querySelectorAll("[data-ligne-etapes]");
    expect(lignes.length).toBe(2);
    expect(lignes[0]?.textContent?.replace(/\s+/g, " ")).toContain("Exécute ls");
    expect(lignes[1]?.textContent?.replace(/\s+/g, " ")).toContain("2 étapes · vitest.config.ts");
    expect(lignes[1]?.textContent).toContain("0,2 s");
    const items = hote.querySelectorAll("ol li");
    expect([...items].map((li) => li.getAttribute("data-etape"))).toEqual(["a", "b"]);
    expect(items[0]?.textContent?.replace(/\s+/g, " ")).toContain("2.");
    expect(items[1]?.textContent?.replace(/\s+/g, " ")).toContain("3.");
    expect(
      hote.querySelector("[data-etape='b']")?.closest("[data-etapes]")?.getAttribute("data-etapes"),
    ).toBe("a b");
    (lignes[0] as HTMLButtonElement).click();
    expect(appels).toContainEqual([
      "setMsgUi",
      { idx: 1, msg: expect.anything() },
      { _threadOpen: { "e:1": true, "e:0": true } },
    ]);
  });

  it("étape vivante : numéro sur le tour, horloge, deux dernières lignes de sortie ; arrêtée : « arrêtée à 18 s »", () => {
    const vivant = monter({
      role: "assistant",
      isStreaming: true,
      toolSteps: [
        lit("a", 1, 0),
        lit("b", 1, 0),
        {
          name: "execute_shell",
          status: "running",
          args: { command: "npm test" },
          startedAt: Date.now() - 18_200,
          shellOut: "> vitest run\n\u001b[32m✓ src/auth.test.ts (12)\u001b[0m\n✓ src/db.test.ts (8)\n",
          seg: 0,
        },
      ],
    });
    const ligne = vivant.querySelector("[data-ligne-etapes]");
    expect(ligne?.textContent?.replace(/\s+/g, " ")).toContain("Étape 3 · Exécute npm test");
    expect(ligne?.textContent).toContain("18 s");
    expect(vivant.querySelector("[data-sortie-vivante]")?.textContent).toBe(
      "✓ src/auth.test.ts (12)✓ src/db.test.ts (8)",
    );
    app?.unmount();
    const arrete = monter({
      role: "assistant",
      toolSteps: [
        {
          name: "execute_shell",
          status: "stopped",
          args: { command: "npm test" },
          durationMs: 18_000,
          seg: 0,
        },
      ],
    });
    expect(arrete.querySelector("[data-ligne-etapes]")?.textContent).toContain("arrêtée à 18 s");
    expect(arrete.querySelector(".ph-stop-circle")).not.toBeNull();
    expect(arrete.querySelector(".animate-spin")).toBeNull();
  });

  it("sous-agent : son lancement à sa place dans le fil, sans état ; son nom ouvre son volet par openTaskModal", () => {
    const hote = monter({
      role: "assistant",
      segTexts: ["Je lance une revue."],
      toolSteps: [{ name: "task", _kind: "task", status: "running", seg: 0, callId: "t1" }],
      taskRuns: [{ id: "k", agent: "revue", state: "running", callId: "t1" } as never],
    });
    expect(hote.querySelector("[data-lancement]")?.textContent?.replace(/\s+/g, " ").trim()).toBe(
      "Lance l'agent revue",
    );
    expect(hote.querySelector("[data-lancement] .animate-spin")).toBeNull();
    const ligne = hote.querySelector<HTMLButtonElement>("[data-lancement] button[data-etape='t1']");
    ligne?.click();
    expect(appels).toContainEqual(["openTaskModal", { idx: 1, msg: expect.anything() }, 0]);
  });

  it("horloge : une seconde tant qu'une durée vit (étape en cours), aucune pendant la réponse qui s'écrit", async () => {
    vi.useFakeTimers();
    monter({
      role: "assistant",
      isStreaming: true,
      content: "La réponse s'écrit.",
      thinking: "hmm",
      _thinkingStartedAt: Date.now() - 4000,
      _thinkingEndedAt: Date.now() - 1000,
      toolSteps: [lit("a", 1, 0)],
    });
    await vi.advanceTimersByTimeAsync(3000);
    expect(rendusTour.n).toBe(0);
    app?.unmount();
    const etape = monter({
      role: "assistant",
      isStreaming: true,
      toolSteps: [
        {
          name: "execute_shell",
          status: "running",
          args: { command: "npm test" },
          startedAt: Date.now() - 2000,
          seg: 0,
        },
      ],
    });
    expect(etape.querySelector("[data-ligne-etapes]")?.textContent).toContain("2 s");
    await vi.advanceTimersByTimeAsync(3000);
    await nextTick();
    expect(rendusTour.n).toBe(3);
    expect(etape.querySelector("[data-ligne-etapes]")?.textContent).toContain("5 s");
  });

  it("outil MCP tiers : son nom, faute de verbe", () => {
    const hote = monter({
      role: "assistant",
      toolSteps: [{ name: "jira_search_issues", status: "done", args: { query: "bug" }, seg: 0 }],
    });
    const nom = hote.querySelector("[data-ligne-etapes] .font-mono");
    expect(nom?.textContent?.trim()).toBe("jira_search_issues");
  });

  it("déroulé Classique : conteneur « Travail » et réflexion d'avant, aucun fil chronologique", () => {
    const hote = monter(
      {
        role: "assistant",
        content: "Fini.",
        thinking: "hmm",
        segTexts: ["Je lis."],
        toolSteps: [lit("a", 1, 0)],
      },
      true,
    );
    expect(hote.querySelector("[data-fil-tour]")).toBeNull();
    expect(hote.querySelector("[data-pipeline]")).not.toBeNull();
    expect(hote.querySelector("details[data-think]")).not.toBeNull();
  });
});

describe("compaction during a turn", () => {
  it("running: the automatic compaction marker, its real elapsed time", () => {
    vi.useFakeTimers({ now: 1_700_000_005_000 });
    const hote = monter({
      role: "assistant",
      isStreaming: true,
      content: "",
      segTexts: [""],
      toolSteps: [
        {
          name: "context_compress",
          _kind: "compression",
          status: "running",
          seg: 0,
          started_at: 1_700_000_000_000,
        },
      ],
    } as DisplayedMessage);
    const marker = hote.querySelector("[data-ligne-compression]");
    expect(marker?.classList.contains("is-running")).toBe(true);
    expect(marker?.textContent).toContain("Compaction automatique…");
    expect(marker?.textContent).toContain("5 s");
  });

  const done = (open: boolean): DisplayedMessage =>
    ({
      role: "assistant",
      content: "Fin.",
      segTexts: [""],
      ...(open ? { _activeToolStep: 0 } : {}),
      toolSteps: [
        {
          name: "context_compress",
          _kind: "compression",
          status: "done",
          seg: 0,
          stats: { tokens_before: 40_000, tokens_after: 8000, tokens_saved: 32_000, duration_ms: 12_000 },
        },
      ],
    }) as DisplayedMessage;

  it("done: gain and duration on the marker, the detail card behind its toggle", () => {
    const hote = monter(done(false));
    const marker = hote.querySelector("[data-ligne-compression]");
    expect(marker?.textContent).toContain("Compacté");
    expect(marker?.textContent).toContain("−80 %");
    expect(marker?.textContent).toContain("12 s");
    const toggle = marker?.querySelector("button");
    expect([toggle?.textContent?.trim(), toggle?.getAttribute("aria-expanded")]).toEqual([
      "Détails",
      "false",
    ]);
    toggle?.click();
    expect(appels.find((a) => a[0] === "setMsgUi")?.[2]).toEqual({ _activeToolStep: 0 });
    expect(hote.textContent).not.toContain("Compaction du contexte");
    app?.unmount();
    const open = monter(done(true));
    const button = open.querySelector("[data-ligne-compression] button");
    expect([button?.textContent?.trim(), button?.getAttribute("aria-expanded")]).toEqual([
      "Masquer les détails",
      "true",
    ]);
    expect(open.textContent).toContain("Compaction du contexte");
  });
});
