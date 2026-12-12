// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/page/dock.test.ts — dock d'activité : entrées du tour (ordre, états, agent en fond, réveil), méta et résumé ; onglet-poignée, liste de hauteur fixe, œil, Arrêter, « … », Échap ; mesures de sa feuille de style. */
import path from "node:path";

import { nextTick } from "vue";
import type { InjectionKey } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import type { ResumeJob } from "@elpis/contracts";

import DockActivite from "../../../src/components/chat/page/DockActivite.vue";
import { entreesDock, metaDock, resumeDock } from "../../../src/features/chat/page/dock";
import type { EntreeDock } from "../../../src/features/chat/page/dock";
import { CLE_PAGE } from "../../../src/features/chat/page/domaines";
import { readSheet } from "../../css/sheet";
import { job } from "../jobs/outils-jobs";
import { appelsDe, demonter, etat, monter } from "./montage";

afterEach(demonter);

const lance = (id: string, callId: string) => ({
  name: "shell_job",
  status: "done",
  callId,
  args: { action: "start", label: id, command: "npm run " + id },
  result: JSON.stringify({ job_id: id }),
});
const tache = (callId: string) => ({ name: "task", _kind: "task", status: "done", callId });
const agent = (callId: string, extra: Record<string, unknown> = {}) => ({
  id: "k-" + callId,
  callId,
  agent: "agent-" + callId,
  label: "consigne " + callId,
  state: "running",
  ...extra,
});
const BILAN = {
  status: "partial",
  tool_calls: 3,
  tool_calls_total: 3,
  iterations: 3,
  resumed: false,
  duration_s: 12,
  files_changed: [],
  git: { commits: [] },
  errors: 0,
  read_only: false,
  remaining_work: "Écrire les tests.",
  report_chars: 10,
};

// Tour en cours : une commande finie, deux agents (en cours, en attente), un agent fini, une commande en échec.
const TOUR = [
  { role: "user", content: "Audite le module." },
  {
    role: "assistant",
    toolSteps: [lance("j-0000000a", "c1"), tache("t1"), tache("t2"), tache("t3"), lance("j-0000000b", "c2")],
    taskRuns: [
      agent("t1", { tokens: 8_200, progress: { step: 6, max_steps: 20 } }),
      agent("t2", { id: null }),
      agent("t3", {
        state: "completed",
        duration_ms: 108_000,
        steps_total: 14,
        transcript: [{ tool: "grep" }],
      }),
    ],
  },
];
const JOBS: ResumeJob[] = [
  job({
    id: "j-0000000a",
    label: "build",
    command: "npm run build",
    state: "exited",
    exit_code: 0,
    ended_at: 1042,
  }),
  job({
    id: "j-0000000b",
    label: "tests",
    command: "npm test",
    state: "exited",
    exit_code: 1,
    ended_at: 1042,
  }),
];
const cles = (l: readonly EntreeDock[]): string[] => l.map((e) => e.cle);

describe("entrées du dock", () => {
  it("en cours, puis en attente, dans l'ordre de lancement ; puis les finies, la plus récente en premier", () => {
    const l = entreesDock(TOUR, JOBS, true);
    expect(cles(l)).toEqual(["a:1:0", "a:1:1", "j:j-0000000b", "a:1:2", "j:j-0000000a"]);
    expect(l.map((e) => e.etat)).toEqual(["cours", "attente", "erreur", "fini", "fini"]);
    expect(l.map((e) => e.ligne)).toEqual([
      "Démarre",
      "Attend une place",
      "41 passed",
      "14 appels",
      "41 passed",
    ]);
    expect(l[2]).toMatchObject({ genre: "commande", nom: "tests", libelle: "npm test" });
  });

  it("œil : agent démarré ou avec un déroulé ; jamais en attente sans déroulé ; commande seulement avec l'éditeur", () => {
    expect(entreesDock(TOUR, JOBS, true).map((e) => e.oeil)).toEqual([true, false, true, true, true]);
    expect(entreesDock(TOUR, JOBS, false).filter((e) => e.genre === "commande" && e.oeil)).toEqual([]);
  });

  it("partiel : « Reste : … » ; échec et délai : erreur ; étape courante sans son numéro ; arrêt demandé, même en attente", () => {
    const l = entreesDock(
      [
        {
          role: "assistant",
          taskRuns: [
            agent("p", { state: "completed", harness: BILAN }),
            agent("f", { state: "failed", steps_total: 2 }),
            agent("r", {
              transcript: [{ tool: "read_file", args_preview: '{"path": "a.ts"}', status: "running" }],
            }),
            agent("q", { id: null, cancelRequested: true }),
          ],
        },
      ],
      [],
      true,
    );
    expect(l.map((e) => [e.etat, e.ligne])).toEqual([
      ["cours", "Lit a.ts"],
      ["attente", "Arrêt demandé"],
      ["erreur", "échec · 2 appels"],
      ["partiel", "Reste : Écrire les tests."],
    ]);
  });

  it("tour précédent : agents en fond qui tournent et commandes actives seulement ; un agent en fond n'est jamais une commande", () => {
    const enFond = job({
      id: "j-0000000f",
      kind: "agent",
      agent: { child_id: "k-t0", agent: "veille", state: "running" },
    });
    const messages = [
      { role: "user", content: "Lance la veille." },
      {
        role: "assistant",
        toolSteps: [tache("t0"), tache("t9"), lance("j-0000000c", "c3"), lance("j-0000000d", "c4")],
        taskRuns: [
          agent("t0", { background: true, job_id: "j-0000000f" }),
          agent("t9", { state: "running" }),
        ],
      },
      { role: "user", content: "Autre chose." },
      { role: "assistant", content: "Voilà." },
    ];
    const jobs = [
      enFond,
      job({ id: "j-0000000c" }),
      job({ id: "j-0000000d", state: "exited", exit_code: 0 }),
    ];
    const l = entreesDock(messages, jobs, true);
    expect(cles(l)).toEqual(["a:1:0", "j:j-0000000c"]);
    expect(l[0]?.ligne).toBe("Démarre · en fond");
  });

  it("un réveil n'ouvre pas de nouveau tour ; commande active lancée hors du fil : à la suite", () => {
    const messages = [
      { role: "user", content: "Lance le build." },
      { role: "assistant", toolSteps: [lance("j-0000000a", "c1")] },
      { role: "user", origin: "job_wake", content: "" },
      { role: "assistant", content: "Le build a fini." },
    ];
    const l = entreesDock(messages, [JOBS[0]!, job({ id: "j-0000000e", label: "ailleurs" })], true);
    expect(cles(l)).toEqual(["j:j-0000000e", "j:j-0000000a"]);
    expect(entreesDock([{ role: "user" }], [], true)).toEqual([]);
  });

  it("méta : jetons et étape d'un agent en cours, durée et jetons d'un fini, rien en attente ; durée d'une commande, code si elle échoue", () => {
    const l = entreesDock(TOUR, [...JOBS, job({ id: "j-00000010", started_at: 1000 })], true);
    expect(l.map((e) => metaDock(e, 1038))).toEqual([
      "8,2 k jetons · 6/20",
      "38 s",
      "",
      "code 1 · 42 s",
      "1 min 48 s",
      "42 s",
    ]);
  });

  it("onglet : « n en cours » et phrase par genre, sinon « n en attente », sinon « Terminé » avec ses erreurs", () => {
    expect(resumeDock(entreesDock(TOUR, [...JOBS, job({ id: "j-00000010" })], true))).toEqual({
      court: "2 en cours",
      phrase: "1 agent · 1 commande en cours",
    });
    const attente = entreesDock([{ role: "assistant", taskRuns: [agent("a", { id: null })] }], [], true);
    expect(resumeDock(attente).court).toBe("1 en attente");
    const finis = entreesDock(
      [TOUR[0], { role: "assistant", toolSteps: [lance("j-0000000b", "c2")] }],
      JOBS,
      true,
    );
    expect(resumeDock(finis)).toEqual({ court: "Terminé · 1 erreur", phrase: "Terminé · 1 erreur" });
    expect(resumeDock([]).court).toBe("Terminé");
  });
});

const cle = (k: InjectionKey<unknown>): InjectionKey<object> => k as InjectionKey<object>;

function page(extra: Record<string, unknown> = {}) {
  return etat<Record<string, unknown>>({
    currentChatId: "c1",
    messages: TOUR,
    jobsChat: JOBS,
    settings: { enable_editor: true },
    jobsOuvert: false,
    jobsLimites: { chat: 3, compte: 5 },
    jobsFileReveil: [],
    jobsReveilEnCours: [],
    jobsReveilDesactive: false,
    ...extra,
  });
}
const monterDock = (p: object): HTMLElement => monter(DockActivite, [[cle(CLE_PAGE), p]]);
const texte = (e: Element | null | undefined): string => (e?.textContent ?? "").replace(/\s+/g, " ").trim();

describe("dock d'activité", () => {
  it("fermé : un onglet (points, libellé court, phrase en infobulle) ; rien sans activité", async () => {
    const p = page();
    const hote = monterDock(p);
    const onglet = hote.querySelector<HTMLButtonElement>("[data-dock-onglet]");
    expect(texte(onglet)).toBe("1 en cours");
    expect(onglet?.getAttribute("aria-expanded")).toBe("false");
    expect(onglet?.title).toBe("Afficher l'activité : 1 agent en cours");
    const points = [...(onglet?.querySelectorAll("i.rounded-full") ?? [])];
    expect(points.map((i) => /\bbg-(\w+)-\d+/.exec(i.className)?.[1] ?? "anneau")).toEqual([
      "blue",
      "anneau",
      "red",
      "emerald",
      "emerald",
    ]);
    expect(hote.querySelector("[data-dock]")).toBeNull();
    onglet?.click();
    expect(appelsDe("jobsBasculer")).toEqual([[true]]);
    p["messages"] = [{ role: "user" }];
    p["jobsChat"] = [];
    await nextTick();
    expect(hote.querySelector("[data-dock-onglet]")).toBeNull();
  });

  it("ouvert : l'onglet reste en place et replie ; région « Activité », filtres comptés, une ligne ne se déplie pas ; œil et Arrêter nommés", async () => {
    const hote = monterDock(page({ jobsOuvert: true }));
    const onglet = hote.querySelector<HTMLButtonElement>("[data-dock-onglet]");
    const dock = hote.querySelector("[data-dock]");
    expect([onglet?.getAttribute("aria-expanded"), onglet?.title]).toEqual(["true", "Replier l'activité"]);
    expect(onglet?.getAttribute("aria-controls")).toBe(dock?.id);
    expect(dock?.querySelector("[aria-expanded]")).toBeNull();
    onglet?.click();
    expect(appelsDe("jobsBasculer")).toEqual([[false]]);
    expect([dock?.getAttribute("role"), dock?.getAttribute("aria-label")]).toEqual(["region", "Activité"]);
    expect([...hote.querySelectorAll("[role=tab]")].map(texte)).toEqual([
      "Tout 5",
      "Agents 3",
      "Commandes 2",
    ]);
    const lignes = hote.querySelectorAll<HTMLElement>("[data-dock-ligne]");
    expect(lignes).toHaveLength(5);
    expect([...(lignes[0]?.querySelectorAll("b, span, p") ?? [])].map(texte)).toEqual([
      "agent-t1consigne t1",
      "agent-t1",
      "consigne t1",
      "8,2 k jetons · 6/20",
      "Démarre",
    ]);
    lignes[0]?.click();
    await nextTick();
    expect(hote.querySelectorAll("[data-dock-ligne]")).toHaveLength(5);
    expect(hote.querySelector("[data-dock-ligne] [aria-expanded]")).toBeNull();
    expect(lignes[0]?.querySelector("[data-dock-oeil]")?.getAttribute("aria-label")).toBe(
      "Voir le déroulé de agent-t1",
    );
    expect(lignes[0]?.querySelector("[data-dock-arreter]")?.getAttribute("aria-label")).toBe(
      "Arrêter agent-t1",
    );
    expect(lignes[0]?.querySelector("[data-dock-oeil]")?.className).toMatch(/\bw-6 h-6\b/);
    expect(lignes[1]?.querySelector("[data-dock-oeil]")).toBeNull();
    expect(lignes[3]?.querySelector("[role=img]")?.className).toContain("ph-check text-emerald-600");
    expect(lignes[2]?.querySelector("[data-dock-oeil]")?.getAttribute("aria-label")).toBe(
      "Voir le journal de tests",
    );
    expect(lignes[2]?.querySelector("[data-dock-arreter]")).toBeNull();
    hote.querySelector<HTMLButtonElement>("[data-dock-filtre=commande]")?.click();
    await nextTick();
    expect(
      [...hote.querySelectorAll("[data-dock-ligne]")].map((l) => l.getAttribute("data-dock-genre")),
    ).toEqual(["commande", "commande"]);
  });

  it("œil : fenêtre de l'agent ou journal de la commande ; Arrêter : agent ou commande ; Tout arrêter : agents du tour avec les tâches de fond", () => {
    const hote = monterDock(page({ jobsOuvert: true, jobsChat: [...JOBS, job({ id: "j-00000010" })] }));
    const ligne = (n: number) => hote.querySelectorAll<HTMLElement>("[data-dock-ligne]")[n];
    ligne(0)?.querySelector<HTMLButtonElement>("[data-dock-oeil]")?.click();
    ligne(1)?.querySelector<HTMLButtonElement>("[data-dock-oeil]")?.click();
    ligne(0)?.querySelector<HTMLButtonElement>("[data-dock-arreter]")?.click();
    ligne(1)?.querySelector<HTMLButtonElement>("[data-dock-arreter]")?.click();
    expect(appelsDe("openTaskModal")).toEqual([[{ idx: 1, msg: TOUR[1] }, 0]]);
    expect(appelsDe("jobsOuvrirJournal").map(([j]) => (j as ResumeJob).id)).toEqual(["j-00000010"]);
    expect(appelsDe("cancelTaskRun").map(([r]) => (r as { id: string }).id)).toEqual(["k-t1"]);
    expect(appelsDe("jobsArreter")).toEqual([["j-00000010"]]);
    hote.querySelector<HTMLButtonElement>("[data-dock-tout-arreter]")?.click();
    const [n, arreterAgents] = appelsDe("jobsToutArreter")[0] as [number, () => void];
    expect(n).toBe(2);
    arreterAgents();
    expect(appelsDe("cancelTaskRun").map(([r]) => (r as { id: string | null }).id)).toEqual([
      "k-t1",
      "k-t1",
      null,
    ]);
  });

  it("« … » : limite des commandes et réveil à la place de la liste ; Tout arrêter absent quand rien ne tourne", async () => {
    const finie = [TOUR[0], { role: "assistant", toolSteps: [lance("j-0000000b", "c2")] }];
    const hote = monterDock(page({ jobsOuvert: true, messages: finie, jobsChat: JOBS.slice(1) }));
    expect(hote.querySelector("[data-dock-tout-arreter]")).toBeNull();
    hote.querySelector<HTMLButtonElement>("[data-dock-options]")?.click();
    await nextTick();
    expect(texte(hote.querySelector("[data-dock-reglages]"))).toBe(
      "Commandes en cours : 0 / 3 Ne pas me réveiller dans cette conversation",
    );
    hote.querySelector<HTMLInputElement>("[data-dock-reveil]")?.dispatchEvent(new Event("change"));
    expect(appelsDe("jobsBasculerReveil")).toEqual([[]]);
    hote.querySelector<HTMLButtonElement>("[data-dock-filtre=tout]")?.click();
    await nextTick();
    expect(hote.querySelector("[data-dock-reglages]")).toBeNull();
  });

  it("Échap replie le dock ; un Échap déjà pris par une fenêtre ne le replie pas", () => {
    const hote = monterDock(page({ jobsOuvert: true }));
    const dock = hote.querySelector("[data-dock]") as HTMLElement;
    const pris = new KeyboardEvent("keydown", { key: "Escape", bubbles: true });
    Object.assign(pris, { _elpisEchapPris: true });
    dock.dispatchEvent(pris);
    expect(appelsDe("jobsBasculer")).toEqual([]);
    dock.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(appelsDe("jobsBasculer")).toEqual([[false]]);
  });
});

describe("mesures du dock (feuille de style)", () => {
  const css = readSheet(path.resolve(import.meta.dirname, "../../../css/style.css"));
  const regle = (sel: string): string => {
    const i = css.indexOf(sel + " {");
    return i < 0 ? "" : css.slice(i, css.indexOf("}", i));
  };

  it("onglet collé au bord haut de la carte, au ras du bord gauche, 24 px de haut ; liste de 208 px dont 164 de corps, lignes de 52 px", () => {
    expect(regle(".elpis-dock-onglet")).toMatch(/bottom: 100%;[\s\S]*left: -1px;[\s\S]*height: 24px;/);
    expect(regle(".elpis-dock-onglet")).toMatch(/background: inherit/);
    expect(css).toContain(
      '.elpis-dock-onglet[aria-expanded="true"] > .ph-caret-up { transform: rotate(180deg); }',
    );
    expect(css).toContain(
      ".elpis-compose-card.elpis-compose-card:has(> .elpis-dock-onglet) { margin-top: 24px; border-top-left-radius: 0 !important; }",
    );
    expect(regle(".elpis-dock")).toMatch(/height: 208px/);
    expect(regle(".elpis-dock__corps")).toMatch(/height: 164px;[\s\S]*overflow-y: auto/);
    expect(regle(".elpis-dock__ligne")).toMatch(/height: 52px/);
  });

  it("mouvement réduit : la hauteur ne glisse plus, fondu seul", () => {
    const reduit = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduit).toContain(".elpis-dock-enter-active, .elpis-dock-leave-active,");
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: no-preference\) \{\s*\.elpis-dock-enter-from, \.elpis-dock-leave-to \{ height: 0; \}\s*\.elpis-dock-onglet > \.ph-caret-up \{ transition: transform/,
    );
  });
});
