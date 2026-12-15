// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/message/background-tasks.test.ts — tâches de fond dans le fil : ligne de lancement de la tâche (sans état, clic vers le journal ou le détail de l'appel), bulle qui attend son réveil (« En attente de … », « Reprise… ») puis UNE réponse continue avec un seul pied à la fin, même rendu après rechargement, déroulé Classique intacte. */
import { createApp, h, nextTick, reactive } from "vue";
import type { App } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ResumeJob } from "@elpis/contracts";

import type { ResumeReveil } from "@elpis/contracts";

import MessageBody from "../../../src/components/chat/message/MessageBody.vue";
import ChatMessage from "../../../src/components/chat/message/ChatMessage.vue";
import { turnTimeline } from "../../../src/features/chat/message/timeline";
import {
  launchCall,
  bubbleWait,
  jobClock,
  awaitedJobs,
} from "../../../src/features/chat/message/background-tasks";
import type {
  MessageContext,
  MessageEntry,
  DisplayedMessage,
} from "../../../src/features/chat/message/types";
import type { ToolStep } from "../../../src/features/chat/tools/types";
import { CHAT_DOMAIN_KEY, THREAD_DOMAIN_KEY, PAGE_DOMAIN_KEY } from "../../../src/features/chat/page/domains";
import type { ChatDomain } from "../../../src/features/chat/page/types";
import type { PageDomain } from "../../../src/features/chat/page/types";
import { CHAT_PREFERENCES_KEY } from "../../../src/features/settings/chat-display";
import { prefsDeroule } from "../preferences";
import { noteServerTime, resetServerTime } from "../../../src/platform/clock";
import { job } from "../jobs/jobs-tools";

let app: App | null = null;
const appels: unknown[][] = [];

afterEach(() => {
  app?.unmount();
  app = null;
  appels.length = 0;
  document.body.innerHTML = "";
  resetServerTime();
  vi.useRealTimers();
});

const ID = "j-3f2a1c9e";
const lancement = (extra: Partial<ToolStep> = {}): ToolStep => ({
  name: "shell_job",
  status: "done",
  args: { action: "start", label: "serveur", command: "npm run dev", wake_on: ["exit"] },
  result: JSON.stringify({ success: true, job_id: ID, pid: 4242, state: "running" }),
  durationMs: 40,
  seg: 0,
  callId: "call-j",
  ...extra,
});
const serveur = (surcharges: Partial<ResumeJob> = {}): ResumeJob =>
  job({ label: "serveur", command: "npm run dev", wake_on: ["exit"], ...surcharges });

function contexte(reglages: Record<string, unknown> = {}): MessageContext {
  const etat = reactive({
    settings: { hide_thinking: false, enable_editor: true, ...reglages },
    lastAssistantIdx: 1,
    isStreaming: false,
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
    fmtElapsed: (s: number) => s + " s",
    thinkingTokensOf: () => 0,
    cachePctOf: () => 0,
    metricsTooltip: () => "",
    toolLimitLabel: () => "",
  };
  return new Proxy(etat, {
    get(cible, cle: string) {
      if (cle in cible) return (cible as Record<string, unknown>)[cle];
      if (cle in neutres) return neutres[cle];
      return (...args: unknown[]) => void appels.push([cle, ...args]);
    },
  }) as unknown as MessageContext;
}

type PageJobs = Pick<
  PageDomain,
  | "currentChatId"
  | "jobsChat"
  | "jobsWakeDisabled"
  | "jobsWakeQueue"
  | "jobsWakeInProgress"
  | "jobsWakesPlanned"
  | "messages"
  | "jobsOpenLog"
  | "jobsToggle"
>;

function pageJobs(
  jobs: ResumeJob[],
  messages: unknown[] = [],
  desactive = false,
  reveils: Partial<Pick<PageJobs, "jobsWakeQueue" | "jobsWakeInProgress" | "jobsWakesPlanned">> = {},
): PageJobs {
  return reactive({
    currentChatId: "c1",
    jobsChat: jobs,
    jobsWakeDisabled: desactive,
    jobsWakeQueue: [],
    jobsWakeInProgress: [],
    jobsWakesPlanned: [],
    ...reveils,
    messages,
    jobsOpenLog: (j: ResumeJob) => void appels.push(["jobsOpenLog", j.id]),
    jobsToggle: (v?: boolean) => void appels.push(["jobsToggle", v]),
  }) as unknown as PageJobs;
}

interface Montage {
  classique?: boolean;
  page?: PageJobs | null;
  reglages?: Record<string, unknown>;
  idx?: number;
}

const conv = reactive({ isUserScrolling: false });

function monterRendu(rendu: () => ReturnType<typeof h>, o: Montage): HTMLElement {
  const hote = document.createElement("div");
  document.body.appendChild(hote);
  app = createApp({ render: rendu });
  app.provide(CHAT_PREFERENCES_KEY, prefsDeroule(o.classique ? "classic" : "timeline"));
  app.provide(THREAD_DOMAIN_KEY, contexte(o.reglages));
  app.provide(CHAT_DOMAIN_KEY, conv as unknown as ChatDomain);
  if (o.page) app.provide(PAGE_DOMAIN_KEY, o.page as PageDomain);
  app.mount(hote);
  return hote;
}

function monter(msg: DisplayedMessage, o: Montage = {}): HTMLElement {
  return monterRendu(() => h(MessageBody, { entry: { idx: o.idx ?? 1, msg } }), o);
}

function monterBulle(entry: MessageEntry, o: Montage = {}): HTMLElement {
  return monterRendu(() => h(ChatMessage, { entry }), o);
}

const reponse = (steps: ToolStep[], extra: Partial<DisplayedMessage> = {}): DisplayedMessage => ({
  role: "assistant",
  content: "Le serveur tourne ; je vous préviens s'il s'arrête.",
  segTexts: ["Je lance le serveur."],
  toolSteps: steps,
  metrics: { model: "qwen3-coder" },
  ...extra,
});

const texte = (e: Element | null | undefined): string => (e?.textContent ?? "").replace(/\s+/g, " ").trim();

describe("chronologie : l'appel qui lance une tâche de fond", () => {
  it("devient un bloc à part, hors des étapes numérotées ; les autres actions de shell_job restent des étapes", () => {
    const blocs = turnTimeline({
      segTexts: [""],
      toolSteps: [
        { name: "read_file", status: "done", args: { path: "a" }, seg: 0, callId: "a" },
        lancement(),
        { name: "shell_job", status: "done", args: { action: "status", job_id: ID }, seg: 0, callId: "s" },
      ],
    });
    expect(blocs.map((b) => [b.k, b.key])).toEqual([
      ["etapes", "e:0"],
      ["job", "j:1"],
      ["etapes", "e:2"],
    ]);
    const derniere = blocs[2];
    expect(derniere?.k === "etapes" && derniere.steps[0]?.number).toBe(2);
  });

  it("appel de lancement retrouvé par l'id du job dans son résultat, pas par un appel « status »", () => {
    const messages = [
      { role: "assistant", toolSteps: [lancement()] },
      {
        role: "assistant",
        toolSteps: [
          {
            name: "shell_job",
            args: { action: "status" },
            result: `{"jobs":[{"job_id":"${ID}"}]}`,
            callId: "s",
          },
        ],
      },
    ];
    expect(launchCall(messages, ID)).toBe("call-j");
    expect(launchCall(messages, "j-00000000")).toBeNull();
  });
});

describe("lancement d'une tâche de fond dans le fil", () => {
  it("une ligne « Lance la commande » sans état ni horloge : nom, commande, data-etape de l'appel", () => {
    const hote = monter(reponse([lancement()]), { page: pageJobs([serveur({ started_at: 1000 })]) });
    const ligne = hote.querySelector("[data-lancement]");
    expect(texte(ligne)).toBe("Lance la commande serveur npm run dev");
    expect(ligne?.querySelector("button")?.getAttribute("data-etape")).toBe("call-j");
    expect(ligne?.querySelector(".ph-spinner-gap, .ph-check, .ph-x-circle")).toBeNull();
    expect(hote.querySelector("[data-ligne-etapes]")).toBeNull();
    expect(jobClock(3725)).toBe("1 h 02 min");
  });

  it("clic sur le nom : journal de la tâche ; éditeur désactivé ou job inconnu : détail de l'appel", () => {
    const j = serveur();
    const hote = monter(reponse([lancement()]), { page: pageJobs([j]) });
    hote.querySelector<HTMLButtonElement>("[data-lancement] button")?.click();
    expect(appels).toContainEqual(["jobsOpenLog", ID]);
    for (const o of [{ page: pageJobs([j]), reglages: { enable_editor: false } }, { page: pageJobs([]) }]) {
      app?.unmount();
      appels.length = 0;
      monter(reponse([lancement()]), o)
        .querySelector<HTMLButtonElement>("[data-lancement] button")
        ?.click();
      expect(appels).toContainEqual(["setMsgUi", { idx: 1, msg: expect.anything() }, { _activeToolStep: 0 }]);
      expect(appels.map((a) => a[0])).not.toContain("jobsOpenLog");
    }
  });

  it("label absent : la commande sert de nom ; monté sans page du chat : la ligne reste", () => {
    const sansLabel = lancement({ args: { action: "start", command: "pytest -q" } });
    const ligne = monter(reponse([sansLabel]), { page: null }).querySelector("[data-lancement]");
    expect(texte(ligne?.querySelector("button"))).toBe("pytest -q");
    expect(ligne?.querySelector(".font-mono")).toBeNull();
  });

  it("déroulé Classique : aucune ligne de lancement, l'ancien rendu des outils", () => {
    const hote = monter(reponse([lancement()]), { classique: true, page: pageJobs([serveur()]) });
    expect(hote.querySelector("[data-lancement]")).toBeNull();
    expect(hote.querySelector("[data-fil-tour]")).toBeNull();
    expect(hote.querySelector("[data-pipeline]")).not.toBeNull();
  });
});

const REVEIL: ResumeReveil = {
  summary: "serveur terminé, code 1, 42 s",
  events: [
    {
      job_id: ID,
      label: "serveur",
      trigger: "exit",
      state: "exited",
      exit_code: 1,
      signal: null,
      duration_s: 42,
    },
  ],
  depth: 1,
};
const copier = "button[title='Copier la réponse']";

describe("réponse qui attend son réveil", () => {
  const enFile = { chat_id: "c1", chat_title: "", since: 1, events: 1 };
  const enCours = { chat_id: "c1", chat_title: "", run_id: "r1", started_at: 1 };

  it("attend ses tâches actives, ou finies au réveil en route, sans réveil arrivé ni message de l'utilisateur depuis", () => {
    const msg = reponse([lancement()]);
    const entree = { idx: 1, msg };
    const actif = serveur();
    const p = (jobs: ResumeJob[], reveils = {}): PageJobs => pageJobs(jobs, [], false, reveils);
    expect(awaitedJobs(entree, p([actif]), [])).toEqual([actif]);
    expect(awaitedJobs(entree, pageJobs([actif], [], true), [])).toEqual([]);
    expect(awaitedJobs(entree, p([serveur({ wake: false })]), [])).toEqual([]);
    expect(awaitedJobs(entree, p([serveur({ state: "killed" })]), [])).toEqual([]);
    expect(awaitedJobs({ idx: 1, msg: { ...msg, isStreaming: true } }, p([actif]), [])).toEqual([]);
    const apres = [{}, msg, { role: "user", origin: "job_wake", wake: REVEIL }];
    expect(awaitedJobs(entree, p([actif]), apres)).toEqual([]);
    expect(awaitedJobs({ idx: 3, msg }, p([actif]), apres)).toEqual([actif]);
    expect(awaitedJobs(entree, p([actif]), [{}, msg, { role: "user", content: "Autre chose" }])).toEqual([]);
    const fini = serveur({ state: "exited", exit_code: 1, ended_at: 1042, pending_events: 1 });
    expect(awaitedJobs(entree, p([fini]), [])).toEqual([]);
    expect(awaitedJobs(entree, p([fini], { jobsWakesPlanned: [ID] }), [])).toEqual([fini]);
    expect(awaitedJobs(entree, p([fini], { jobsWakeQueue: [enFile] }), [])).toEqual([fini]);
    expect(awaitedJobs(entree, p([fini], { jobsWakeInProgress: [enCours] }), [])).toEqual([fini]);
    expect(awaitedJobs(entree, p([fini], { jobsWakeQueue: [{ ...enFile, chat_id: "c2" }] }), [])).toEqual([]);
    expect(awaitedJobs(entree, p([{ ...fini, pending_events: 0 }], { jobsWakeQueue: [enFile] }), [])).toEqual(
      [],
    );
  });

  it("fin de bulle : tâches de toutes ses réponses ; rien si la dernière s'écrit, a échoué ou a été interrompue", () => {
    const page = pageJobs([serveur()]);
    const membres = (extra: Partial<DisplayedMessage>) => [
      { idx: 1, msg: reponse([lancement()]) },
      { idx: 2, msg: { role: "user", origin: "job_wake", wake: { ...REVEIL, events: [] } } },
      { idx: 3, msg: { role: "assistant", content: "Suite.", ...extra } },
    ];
    expect(bubbleWait(membres({}), page, []).map((j) => j.id)).toEqual([ID]);
    for (const extra of [{ isStreaming: true }, { isError: true }, { isTruncated: true }])
      expect(bubbleWait(membres(extra), page, [])).toEqual([]);
    expect(bubbleWait(membres({}).slice(0, 2), page, [])).toEqual([]);
  });

  it("pied masqué : « En attente de « serveur » » et l'horloge ; la tâche finie, « Reprise… » jusqu'à la reprise", async () => {
    vi.useFakeTimers({ now: 1_700_000_000_000 });
    noteServerTime(new Date(1_700_000_120_000).toUTCString(), 1_700_000_000_000);
    const page = pageJobs([serveur({ started_at: 1_700_000_120 - 38 })]);
    const hote = monterBulle({ idx: 1, msg: reponse([lancement()]) }, { page });
    const attente = (): Element | null => hote.querySelector("[data-attente-job]");
    expect(texte(attente())).toBe("En attente de « serveur » · 0 min 38 s");
    expect(attente()?.getAttribute("title")).toBe("Réveil : fin du programme");
    expect(attente()?.querySelector("button")).toBeNull();
    expect(hote.querySelector(copier)).toBeNull();
    expect(hote.textContent).not.toContain("qwen3-coder");
    vi.advanceTimersByTime(1000);
    await nextTick();
    expect(texte(attente())).toBe("En attente de « serveur » · 0 min 39 s");
    // Fin vue en direct (même tick que la liste des tâches), puis réveil en file, puis en cours.
    page.jobsChat = [serveur({ state: "exited", exit_code: 1, ended_at: 1_700_000_130, pending_events: 1 })];
    page.jobsWakesPlanned = [ID];
    await nextTick();
    expect(texte(attente())).toBe("Reprise…");
    expect(attente()?.hasAttribute("data-reprise")).toBe(true);
    expect(attente()?.getAttribute("title")).toBe("Réveil par « serveur »");
    expect(hote.querySelector(copier)).toBeNull();
    page.jobsWakesPlanned = [];
    page.jobsWakeQueue = [enFile];
    await nextTick();
    expect(texte(attente())).toBe("Reprise…");
    page.jobsWakeQueue = [];
    page.jobsWakeInProgress = [enCours];
    await nextTick();
    expect(texte(attente())).toBe("Reprise…");
    expect(hote.querySelector(copier)).toBeNull();
    // Réveil écarté (quota, profondeur) : plus rien en route, le pied revient.
    page.jobsWakeInProgress = [];
    await nextTick();
    expect(attente()).toBeNull();
    expect(hote.querySelector(copier)).not.toBeNull();
    expect(hote.textContent).toContain("qwen3-coder");
  });

  it("aucun réveil à venir : pied normal (fin sans réveil en route, désactivé, sans réveil, arrêtée, réponse interrompue)", () => {
    const cas: [PageJobs, Partial<DisplayedMessage>][] = [
      [pageJobs([serveur({ state: "exited", exit_code: 1, ended_at: 1042, pending_events: 1 })]), {}],
      [pageJobs([serveur()], [], true), {}],
      [pageJobs([serveur({ wake: false })]), {}],
      [pageJobs([serveur({ state: "killed", ended_at: 1065, pending_events: 1 })]), {}],
      [pageJobs([serveur()]), { isTruncated: true }],
    ];
    for (const [page, extra] of cas) {
      const hote = monterBulle({ idx: 1, msg: reponse([lancement()], extra) }, { page });
      expect(hote.querySelector("[data-attente-job]")).toBeNull();
      expect(hote.querySelector(copier)).not.toBeNull();
      app?.unmount();
      app = null;
    }
  });
});

describe("réveil : une seule réponse continue ", () => {
  const ID2 = "j-0000aaaa";
  const W: DisplayedMessage = {
    role: "user",
    origin: "job_wake",
    wake: REVEIL,
    content: "[Automatic wake-up] 1",
  };
  const bulle = (extra: Partial<DisplayedMessage> = {}, etapes = [lancement()]): MessageEntry => ({
    idx: 1,
    msg: reponse(etapes, { run_ids: ["r0"] }),
    suite: [
      { idx: 2, msg: { ...W } },
      {
        idx: 3,
        msg: {
          role: "assistant",
          content: "Le port 3000 est déjà pris.",
          metrics: { model: "m-reveil" },
          run_ids: ["r1"],
          ...extra,
        },
      },
    ],
  });
  const messages = (e: MessageEntry): unknown[] => [
    { role: "user", content: "Lance le serveur." },
    e.msg,
    ...(e.suite ?? []).map((s) => s.msg),
  ];
  const fini = (pending = 0): ResumeJob =>
    serveur({ state: "exited", exit_code: 1, ended_at: 1042, pending_events: pending });

  it("texte d'avant, ligne de lancement de la tâche, reprise : ni ligne de réveil ni pied intermédiaire", () => {
    const e = bulle();
    const hote = monterBulle(e, { page: pageJobs([fini()], messages(e)) });
    expect(hote.querySelectorAll(".elpis-msg-assistant").length).toBe(1);
    expect(hote.querySelector("[data-wake-line]")).toBeNull();
    expect(hote.textContent).not.toContain("Automatic wake-up");
    expect(hote.textContent).not.toContain("Réveil");
    expect(texte(hote.querySelector("[data-lancement]"))).toBe("Lance la commande serveur npm run dev");
    const t = hote.textContent ?? "";
    const ordre = [
      "Je lance le serveur.",
      "npm run dev",
      "Le serveur tourne",
      "Le port 3000 est déjà pris.",
    ].map((x) => t.indexOf(x));
    expect(ordre.every((p) => p >= 0)).toBe(true);
    expect([...ordre].sort((a, b) => a - b)).toEqual(ordre);
    expect(hote.querySelectorAll(copier).length).toBe(1);
    expect(hote.querySelector("[data-vs-part='3'] " + copier)).not.toBeNull();
    expect(hote.querySelector("[data-attente-job]")).toBeNull();
    expect(t).toContain("m-reveil");
    expect(t).not.toContain("qwen3-coder");
  });

  it("pied final : Copier prend les deux parties dans l'ordre ; Régénérer et Détails visent la dernière réponse", () => {
    const e = bulle();
    const hote = monterBulle(e, { page: pageJobs([fini()], messages(e)) });
    hote.querySelector<HTMLButtonElement>(copier)?.click();
    expect(appels).toContainEqual([
      "copyAssistantMessage",
      "Je lance le serveur.\n\nLe serveur tourne ; je vous préviens s'il s'arrête.\n\nLe port 3000 est déjà pris.",
    ]);
    const regenerer = hote.querySelectorAll<HTMLButtonElement>("button[title='Régénérer la réponse']");
    expect(regenerer.length).toBe(1);
    regenerer[0]?.click();
    expect(appels).toContainEqual(["retryGeneration", 3]);
    hote.querySelector<HTMLButtonElement>('button[aria-label="Détails de l\'exécution"]')?.click();
    expect(appels.find((a) => a[0] === "openRunDetails")?.[1]).toMatchObject({ run_ids: ["r1"] });
  });

  it("réponse du réveil qui s'écrit : ni pied ni attente dans la bulle", () => {
    const e = bulle({ isStreaming: true, content: "Le port" });
    const page = pageJobs([fini(1)], messages(e), false, { jobsWakesPlanned: [ID] });
    const hote = monterBulle(e, { page });
    expect(hote.querySelector(copier)).toBeNull();
    expect(hote.querySelector("[data-attente-job]")).toBeNull();
  });

  it("une autre tâche de la bulle tourne encore : l'attente est à la fin de la bulle, jamais entre les parties", () => {
    const tests = lancement({
      callId: "call-t",
      args: { action: "start", label: "tests", command: "npm test", wake_on: ["exit"] },
      result: JSON.stringify({ success: true, job_id: ID2, state: "running" }),
    });
    const e = bulle({}, [lancement(), tests]);
    const jobs = [fini(), job({ id: ID2, label: "tests", command: "npm test", wake_on: ["exit"] })];
    const hote = monterBulle(e, { page: pageJobs(jobs, messages(e)) });
    const attente = hote.querySelectorAll("[data-attente-job]");
    expect(attente.length).toBe(1);
    expect(hote.querySelector("[data-vs-part='3'] [data-attente-job]")).toBe(attente[0]);
    expect(texte(attente[0])).toMatch(/^En attente de « tests »/);
    expect(hote.querySelector(copier)).toBeNull();
  });

  it("rechargement : même rendu à partir de l'historique (messages de réveil relus, liste des tâches relue)", () => {
    const direct = bulle();
    const enDirect = monterBulle(direct, {
      page: pageJobs([fini(1)], messages(direct), false, { jobsWakesPlanned: [ID] }),
    }).innerHTML;
    app?.unmount();
    app = null;
    document.body.innerHTML = "";
    const relu = bulle();
    const apres = monterBulle(relu, { page: pageJobs([fini(0)], messages(relu)) }).innerHTML;
    expect(apres).toBe(enDirect);
    expect(apres).not.toContain("data-wake-line");
  });

  it("message de réveil seul (pas de réponse de l'agent avant lui) : rien d'affiché", () => {
    const seul = monterBulle({ idx: 2, msg: { ...W } }, { page: pageJobs([]) });
    const ligne = seul.querySelector<HTMLElement>(".elpis-msg-wake[data-vs-idx='2']");
    expect(ligne?.hidden).toBe(true);
    expect(texte(ligne)).toBe("");
  });
});
