// SPDX-License-Identifier: MIT
/** apps/core/test/scheduler/scenario.ts — rejeu d'un scénario au format des goldens `ordonnanceur_*.json`. */
import { LLMQueueAborted } from "../../src/llm/scheduler/file";
import type { LLMQueue, Slot } from "../../src/llm/scheduler/file";
import { fileDeTest } from "./aides";

/** A step holds the slot for its duration, an engine call (`generer`) as a tool (`outil`). */
export type Etape = { generer?: number; outil?: number };
/** `modele`, `priorite`: recorded with the scenarios; the queue has one model per server and one priority. */
export type Demande = {
  id: string;
  arrivee: number;
  serveur: string;
  modele: string;
  priorite?: "high";
  etapes: Etape[];
};
export type PolicyLimits = { max_models?: 1; max_concurrency: number };
/** `mode`: the recorded scenarios name the queue's only mode, `classic`. */
export type Entrees = {
  harnais: "ordonnanceur";
  serveurs: Record<string, PolicyLimits>;
  mode?: "classic";
  demandes: Demande[];
  actions?: { a: number; annuler?: string; politique?: Record<string, PolicyLimits> }[];
  instantanes?: number[];
};
export type Instantane = Record<string, string[]>;
export type Sorties = { ordre: string[]; instantanes: Record<string, Instantane> };
/** Called after each event of the scenario with the slots held per server (invariants). */
export type Observateur = (
  tenus: Record<string, number>,
  t: number,
  politiques: Record<string, PolicyLimits>,
) => void;

export const FINS = ["fin", "abandon"];
const CLES = {
  entrees: ["harnais", "serveurs", "mode", "demandes", "actions", "instantanes"],
  demande: ["id", "arrivee", "serveur", "modele", "priorite", "etapes"],
  etape: ["generer", "outil"],
  action: ["a", "annuler", "politique"],
};

/** Instant au format des goldens : arrondi au millième, écrit comme `%g`. */
export const instant = (t: number): string => String(Math.round(t * 1000) / 1000);

/** Vocabulaire fermé : une clé inconnue est une erreur, jamais une option ignorée. */
export function verifier(entrees: Entrees): void {
  const cles = (quoi: keyof typeof CLES, o: object): void => {
    const inconnues = Object.keys(o).filter((k) => !CLES[quoi].includes(k));
    if (inconnues.length > 0) throw new Error(`${quoi} : clés inconnues ${inconnues.join(", ")}`);
  };
  cles("entrees", entrees);
  if (entrees.mode !== undefined && entrees.mode !== "classic")
    throw new Error(`unknown mode ${entrees.mode}`);
  for (const [s, p] of Object.entries(entrees.serveurs)) {
    const modeles = new Set(entrees.demandes.filter((d) => d.serveur === s).map((d) => d.modele));
    if ((p.max_models ?? 1) !== 1 || modeles.size > 1) throw new Error(`${s}: one model per server`);
  }
  for (const d of entrees.demandes) {
    cles("demande", d);
    if ((d.priorite ?? "high") !== "high") throw new Error(`${d.id}: one priority`);
    for (const e of d.etapes) cles("etape", e);
  }
  for (const a of entrees.actions ?? []) cles("action", a);
}

type Evenement = { t: number; rang: number; k: number; id: string; ev: string };

function photographier(journal: Evenement[], demandes: Demande[], t: number): Instantane {
  const photo: Record<string, string[]> = { en_attente: [], en_cours: [], terminees: [] };
  const ranger = (cle: string, id: string): number | undefined => photo[cle]?.push(id);
  for (const d of demandes.filter((x) => x.arrivee <= t)) {
    const ev = journal.filter((e) => e.t <= t && e.id === d.id).map((e) => e.ev);
    if (ev.some((e) => FINS.includes(e))) ranger("terminees", d.id);
    else if (!ev.includes("admis")) ranger("en_attente", d.id);
    else ranger("en_cours", d.id);
  }
  return photo;
}

/** Replay of a scenario: each request takes a slot with `acquire`, runs its steps and gives the slot back. */
export async function rejouer(
  entrees: Entrees,
  observer?: Observateur,
): Promise<Sorties & { finies: Set<string>; file: LLMQueue; politiques: Record<string, PolicyLimits> }> {
  verifier(entrees);
  const politiques = structuredClone(entrees.serveurs);
  const { h, q } = fileDeTest(
    Object.fromEntries(Object.entries(politiques).map(([s, p]) => [s, p.max_concurrency])),
  );
  const journal: Evenement[] = [];
  const compteurs = new Map<string, number>();
  const finies = new Set<string>();
  const tenus: Record<string, number> = {};
  const noter = (d: Demande, ev: string): void => {
    const k = (compteurs.get(d.id) ?? 0) + 1;
    compteurs.set(d.id, k);
    journal.push({ t: h.t, rang: entrees.demandes.indexOf(d), k, id: d.id, ev });
    if (FINS.includes(ev)) finies.add(d.id);
    observer?.(tenus, h.t, politiques);
  };
  const controleurs = new Map(entrees.demandes.map((d) => [d.id, new AbortController()]));
  const instantanes: Record<string, Instantane> = {};

  /** A Stop seen once the slot is granted ends the request too: the slot goes back without a step. */
  const lancer = async (d: Demande): Promise<void> => {
    const signal = controleurs.get(d.id)?.signal;
    let slot: Slot;
    try {
      slot = await q.acquire({ server: d.serveur, signal });
    } catch (e) {
      if (!(e instanceof LLMQueueAborted)) throw e;
      noter(d, "abandon");
      return;
    }
    if (signal?.aborted) {
      slot.release();
      noter(d, "abandon");
      return;
    }
    tenus[d.serveur] = (tenus[d.serveur] ?? 0) + 1;
    try {
      noter(d, "admis");
      for (const e of d.etapes) await h.attendre(e.outil ?? e.generer ?? 0);
    } finally {
      tenus[d.serveur] = (tenus[d.serveur] ?? 0) - 1;
      slot.release();
    }
    noter(d, "fin");
  };

  const lancees: Promise<void>[] = [];
  for (const d of entrees.demandes) h.planifier(d.arrivee, () => lancees.push(lancer(d)));
  for (const a of entrees.actions ?? []) {
    h.planifier(a.a, () => {
      if (a.annuler) controleurs.get(a.annuler)?.abort();
      for (const [s, p] of Object.entries(a.politique ?? {})) {
        politiques[s] = p;
        q.setCapacity(s, p.max_concurrency);
      }
    });
  }
  for (const t of entrees.instantanes ?? [])
    h.planifier(t, () => (instantanes[`t=${instant(t)}`] = photographier(journal, entrees.demandes, t)));
  await h.avancer();
  if (finies.size === entrees.demandes.length) await Promise.all(lancees);
  const ordre = journal.sort((a, b) => a.t - b.t || a.rang - b.rang || a.k - b.k);
  return {
    ordre: ordre.map((e) => `t=${instant(e.t)} ${e.id} ${e.ev}`),
    instantanes,
    finies,
    file: q,
    politiques,
  };
}
