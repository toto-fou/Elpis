// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/tools/agents.test.ts — sous-agents : étape courante et bilan court, ligne de lancement du fil (sans état, nom cliquable), volet non modal de l'agent (consigne, rendu, chronologie, Arrêter, fermer). */
import { createApp, h, nextTick, reactive } from "vue";
import type { App, VNode } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import AgentModal from "../../../src/components/chat/modals/AgentModal.vue";
import LaunchLine from "../../../src/components/chat/tools/LaunchLine.vue";
import { MODALS_DOMAIN_KEY } from "../../../src/features/chat/modals/domain";
import type { ChatModalsDomain } from "../../../src/features/chat/modals/domain";
import {
  withBackgroundJob,
  agentShortSummary,
  agentTimeline,
  agentCurrentStep,
  agentTokens,
} from "../../../src/features/chat/tools/agents";
import { readTaskSummary } from "../../../src/features/chat/tools/task-summary";
import type { SubAgentRun } from "../../../src/features/chat/tools/types";
import type { ResumeJob } from "@elpis/contracts";
import type { MessageContext } from "../../../src/features/chat/message/types";
import { THREAD_DOMAIN_KEY } from "../../../src/features/chat/page/domains";

let app: App | null = null;
const appels: unknown[][] = [];

afterEach(() => {
  app?.unmount();
  app = null;
  appels.length = 0;
  document.body.innerHTML = "";
});

const T0 = Date.now();
const enCours: SubAgentRun = {
  id: "k1",
  agent: "performances",
  label: "Relire le diff",
  state: "running",
  startedAt: T0 - 125_000,
  tokens: 8_200,
  input_tokens: 12_000,
  output_tokens: 300,
  progress: { step: 6, max_steps: 20 },
  transcript: [
    { tool: "read_file", args_preview: '{"path": "src/db/pool.ts"}', status: "done", result_preview: "ok" },
    { text: "Le pool passe de 10 à 4 connexions." },
    { tool: "read_file", args_preview: '{"path": "src/db/query.ts"}', status: "running" },
  ],
} as SubAgentRun;
const fini: SubAgentRun = {
  id: "k2",
  agent: "sécurité",
  state: "completed",
  duration_ms: 108_000,
  steps_total: 14,
  prompt: "Relire le diff : failles et secrets",
  result: "Trois constats : **jeton** en clair.",
  transcript: [{ tool: "grep", args_preview: "password", status: "done" }],
} as SubAgentRun;

function monter(rendu: () => VNode, o: { modales?: object; fil?: object } = {}): HTMLElement {
  const hote = document.createElement("div");
  document.body.appendChild(hote);
  app = createApp({ render: rendu });
  if (o.modales) app.provide(MODALS_DOMAIN_KEY, o.modales as ChatModalsDomain);
  if (o.fil) app.provide(THREAD_DOMAIN_KEY, o.fil as MessageContext);
  app.mount(hote);
  return hote;
}

describe("sous-agent dit comme une étape", () => {
  it("étape courante (son numéro est dit à part), bilan court, état traduit", () => {
    expect(agentCurrentStep(enCours)).toBe("Lit query.ts");
    expect(agentCurrentStep({ ...enCours, transcript: [] })).toBe("");
    expect(agentShortSummary(fini)).toBe("14 appels");
    expect(agentShortSummary({ ...fini, state: "cancelled" })).toBe("annulé · 14 appels");
    const blocs = agentTimeline(enCours);
    expect(blocs.map((b) => b.k)).toEqual(["etapes", "texte", "etapes"]);
    expect(blocs[2]).toMatchObject({
      steps: [{ number: 2, step: { name: "read_file", status: "running" } }],
    });
  });

  it("ligne de lancement : « Lance 2 agents : performances · sécurité », libellé en infobulle, sans état ni horloge ; un nom ouvre sa fenêtre", () => {
    const ouverts: number[] = [];
    const hote = monter(() =>
      h(LaunchLine, {
        agents: [
          { run: enCours, ri: 0, callId: "t1" },
          { run: fini, ri: 1, callId: "t2" },
        ],
        onOpen: (ri: number) => ouverts.push(ri),
      }),
    );
    const ligne = hote.querySelector("[data-lancement]");
    expect(ligne?.textContent?.replace(/\s+/g, " ").trim()).toBe("Lance 2 agents : performances · sécurité");
    const noms = hote.querySelectorAll<HTMLButtonElement>("[data-lancement] button");
    expect([...noms].map((b) => [b.getAttribute("data-etape"), b.getAttribute("title")])).toEqual([
      ["t1", "Relire le diff"],
      ["t2", null],
    ]);
    expect(hote.querySelector(".animate-spin, .ph-check, [data-jetons-agent]")).toBeNull();
    noms[1]?.click();
    expect(ouverts).toEqual([1]);
    app?.unmount();
    const seul = monter(() => h(LaunchLine, { agents: [{ run: fini, ri: 0, callId: null }] }));
    expect(seul.textContent?.replace(/\s+/g, " ").trim()).toBe("Lance l'agent sécurité");
  });
});

function modales(run: SubAgentRun): object {
  return reactive({
    taskModal: { idx: 1, ri: 0, cid: run.id, snap: run },
    taskModalStep: null,
    taskModalRun: () => run,
    closeTaskModal: () => appels.push(["fermer"]),
    renderMarkdown: (t: string) => "<p>" + t + "</p>",
    fmtTokens: (n: number) => String(n),
    fmtToolMs: (n: number) => n + " ms",
    appLogo: "x.png",
  });
}
const fil = {
  cancelTaskRun: (r: SubAgentRun) => appels.push(["arreter", r.id]),
  showToast: () => undefined,
};

describe("jetons d'un sous-agent", () => {
  it("jetons comme le message principal : contexte de la dernière requête rapporté par le moteur, cumuls dans le détail ; rien avant la première requête", () => {
    expect(agentTokens({ state: "running", tokens: 0 })).toEqual({ usage: "", detail: "" });
    const j = agentTokens({
      state: "completed",
      tokens: 42_956,
      input_tokens: 247_389,
      output_tokens: 2_990,
      cache_tokens: 1_500,
      think_tokens: 500,
    });
    expect(j.usage).toBe("43 k jetons");
    expect(j.detail).toBe(
      "Contexte 43 k à la dernière requête au moteur\n" +
        "Entrée 247 k cumulée sur ses appels au moteur · cache 1,5 k (1 %)\n" +
        "Sortie 3 k · réflexion 500 · réponse 2,5 k",
    );
    expect(agentTokens({ state: "completed", input_tokens: 10, output_tokens: 5 })).toEqual({
      usage: "",
      detail: "Entrée 10 cumulée sur ses appels au moteur\nSortie 5",
    });
  });
});

describe("sous-agent en fond vu à travers son job", () => {
  const job = (o: Partial<ResumeJob> = {}, agent: Record<string, unknown> = {}): ResumeJob => ({
    id: "j-00000001",
    chat_id: "c1",
    chat_title: "Projet",
    label: "explore — carte",
    command: "",
    state: "running",
    wake_on: ["exit"],
    wake: true,
    pid: null,
    exit_code: null,
    signal: null,
    created_at: 1_800_000_000,
    started_at: 1_800_000_000,
    ended_at: null,
    last_line: "",
    log: "",
    pending_events: 0,
    kind: "agent",
    agent: { child_id: "t1-aa", agent: "explore", state: "running", ...agent },
    ...o,
  });
  const run: SubAgentRun = {
    id: "t1-aa",
    agent: "explore",
    state: "running",
    background: true,
    job_id: "j-00000001",
    input_tokens: 100,
  };

  it("en cours : progression et jetons du job, sans revenir en arrière ; run ordinaire ou job absent inchangé", () => {
    const vu = withBackgroundJob(run, [
      job({}, { step: 4, max_steps: 60, input_tokens: 9_000, output_tokens: 200, started_at: 1_800_000_010 }),
    ]);
    expect(vu).toMatchObject({ state: "running", progress: { step: 4, max_steps: 60 }, input_tokens: 9_000 });
    expect(vu.startedAt).toBe(1_800_000_010_000);
    expect(withBackgroundJob(run, [job({}, { step: 1 })]).startedAt).toBeUndefined();
    expect(
      withBackgroundJob({ ...run, input_tokens: 20_000 }, [job({}, { input_tokens: 9_000 })]).input_tokens,
    ).toBe(20_000);
    const ordinaire = { ...run, background: false };
    expect(withBackgroundJob(ordinaire, [job()])).toBe(ordinaire);
    expect(withBackgroundJob(run, [])).toBe(run);
  });

  it("fini : état, bloc du harnais validé, rapport, durée ; perdu au redémarrage : « interrompu par un redémarrage »", () => {
    const harness = {
      status: "done",
      tool_calls: 3,
      tool_calls_total: 3,
      iterations: 3,
      resumed: false,
      duration_s: 42,
      files_changed: [],
      git: { commits: [] },
      errors: 0,
      read_only: true,
      report_chars: 9,
    };
    const fini = withBackgroundJob(run, [
      job(
        { state: "exited" },
        { state: "completed", status: "done", harness, result: "Trouvé.", tool_calls: 3, duration_s: 42 },
      ),
    ]);
    expect(fini).toMatchObject({
      state: "completed",
      steps_total: 3,
      duration_ms: 42_000,
      result: "Trouvé.",
    });
    expect(fini.harness?.status).toBe("done");
    expect(agentShortSummary(fini)).toBe("3 appels");
    const perdu = withBackgroundJob(run, [job({ state: "lost" }, { state: "lost" })]);
    expect(perdu.state).toBe("lost");
    expect(agentShortSummary(perdu)).toBe("interrompu par un redémarrage");
  });
});

describe("fenêtre de l'agent", () => {
  it("modale large : en-tête (agent, mission), état, horloge, jetons, Arrêter, consigne, déroulé ; Échap et clic à côté ferment", async () => {
    const hote = monter(() => h(AgentModal), {
      modales: modales({ ...enCours, prompt: "Relire le diff : performances" }),
      fil,
    });
    await nextTick();
    const fenetre = hote.querySelector("[data-modale-agent]") as HTMLElement;
    expect(fenetre.getAttribute("role")).toBe("dialog");
    expect(fenetre.getAttribute("aria-modal")).toBe("true");
    expect(fenetre.hasAttribute("data-a11y-modal")).toBe(true);
    expect(fenetre.querySelector("h3")?.textContent?.replace(/\s+/g, " ").trim()).toBe(
      "Agent performances — Relire le diff",
    );
    expect(fenetre.querySelector("[data-etat-agent]")?.textContent?.replace(/\s+/g, " ")).toContain(
      "en cours · 2 min 05 s · 8,2 k jetons",
    );
    expect(fenetre.querySelector("[data-etat-agent]")?.textContent).not.toContain("ctx");
    expect(fenetre.querySelector("[data-consigne-agent]")?.textContent).toContain("Consigne reçue");
    expect(fenetre.querySelector("[data-rendu-agent]")).toBeNull();
    expect(fenetre.querySelectorAll("[data-deroule-agent] [data-ligne-etapes]").length).toBe(2);
    (fenetre.querySelector("[data-arreter-agent]") as HTMLButtonElement).click();
    fenetre.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    fenetre.click();
    expect(appels).toEqual([["arreter", "k1"], ["fermer"], ["fermer"]]);
  });

  it("message de l'assistant à l'agent en fond (task_send) : bloc à sa place dans le déroulé, entre les étapes", async () => {
    const run = {
      ...enCours,
      transcript: [
        { tool: "read_file", args_preview: '{"path": "a.ts"}', status: "done" },
        { parent: "Regarde aussi **b.ts**." },
        { tool: "read_file", args_preview: '{"path": "b.ts"}', status: "running" },
      ],
    } as SubAgentRun;
    expect(agentTimeline(run).map((b) => b.k)).toEqual(["etapes", "parent", "etapes"]);
    const hote = monter(() => h(AgentModal), { modales: modales(run), fil });
    await nextTick();
    const message = hote.querySelector("[data-deroule-agent] [data-message-parent]") as HTMLElement;
    expect(message.textContent).toContain("Message de l'assistant");
    expect(message.innerHTML).toContain("<p>Regarde aussi **b.ts**.</p>");
    const etapes = hote.querySelectorAll("[data-deroule-agent] [data-ligne-etapes]");
    expect(etapes.length).toBe(2);
    expect(!!(etapes[0]!.compareDocumentPosition(message) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(!!(message.compareDocumentPosition(etapes[1]!) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
  });

  it("ordre de lecture : consigne, bilan, « Rendu à l'assistant », puis le déroulé", async () => {
    const harness = readTaskSummary({
      status: "done",
      tool_calls: 14,
      tool_calls_total: 14,
      iterations: 14,
      resumed: false,
      duration_s: 108,
      files_changed: [],
      git: { commits: [] },
      errors: 0,
      read_only: true,
      report_chars: 9,
    });
    expect(harness).not.toBeNull();
    const hote = monter(() => h(AgentModal), { modales: modales({ ...fini, harness: harness! }), fil });
    await nextTick();
    const consigne = hote.querySelector("[data-consigne-agent]") as HTMLElement;
    const bilan = hote.querySelector("[data-task-harness]") as HTMLElement;
    const rendu = hote.querySelector("[data-rendu-agent]") as HTMLElement;
    const deroule = hote.querySelector("[data-deroule-agent]") as HTMLElement;
    const suit = (a: Node, b: Node): boolean =>
      !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect([suit(consigne, bilan), suit(bilan, rendu), suit(rendu, deroule)]).toEqual([true, true, true]);
    expect(deroule.querySelector("[data-ligne-etapes]")).not.toBeNull();
    expect([...rendu.querySelectorAll("button")].map((b) => b.textContent?.trim())).toEqual(["Copier"]);
  });

  it("agent fini : « Rendu à l'assistant » entier, sans Arrêter", async () => {
    const hote = monter(() => h(AgentModal), { modales: modales(fini), fil });
    await nextTick();
    const rendu = hote.querySelector("[data-rendu-agent]");
    expect(rendu?.textContent).toContain("Rendu à l'assistant");
    expect(rendu?.innerHTML).toContain("Trois constats");
    expect(hote.querySelector("[data-arreter-agent]")).toBeNull();
    expect(hote.querySelector("[data-etat-agent]")?.textContent?.replace(/\s+/g, " ")).toContain(
      "fini · 1 min 48 s",
    );
  });
});
