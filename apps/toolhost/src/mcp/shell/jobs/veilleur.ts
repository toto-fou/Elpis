// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/shell/jobs/veilleur.ts — watch of the background jobs (shell_job): one passive long-poll per account on `/v1/jobs/watch`, batches relayed to the core, cursor advanced after the acknowledgement, stopped container → `lost` synthesized. */
import { setTimeout as attendre } from "node:timers/promises";

import { estErreurAgent, getUserSandbox, racineTravail } from "@elpis/sandbox";
import type { Dict } from "@elpis/common";

import type { SignedAccount } from "../../../callback";
import type { AgentClient } from "../../../files";
import { errorMessage, estErreurAnnulation } from "@elpis/common";

/** Calls of the sandbox agent used by the watch (`AgentClient`). */
interface AgentVeille {
  jobsWatch(...o: Parameters<AgentClient["jobsWatch"]>): Promise<{ events: Dict[]; done: Dict }>;
}

/** Relay to the core (`CallbackClient`): acknowledgement, or `null` when the batch is not acknowledged (`statut`: HTTP code received, 0 without a reply). */
interface RelaisJobs {
  relayJobEvents(
    compte: SignedAccount,
    events: readonly Dict[],
    lastSeq: number,
    statut?: { code: number },
  ): Promise<Dict | null>;
}

interface JournalVeille {
  info(message: string): void;
  warn(message: string): void;
}

/** Watch settings (changeable by the tests). */
export const reglagesVeille = {
  /** Wait of a long-poll (seconds, 25 at most on the agent side). */
  attenteS: 25,
  /** Wait of the confirmation round, when no job is running any more. */
  confirmationS: 1,
  repriseMinMs: 1_000,
  repriseMaxMs: 30_000,
  /** Gap between the two "container stopped" observations that trigger the `lost` events. */
  arretConfirmeMs: 2_000,
  /** Attempts to relay the `lost` events of a stopped container before giving up (account deleted, core refusing). */
  essaisPerdus: 20,
  /** Definitive refusals of a batch by the core (4xx) before giving up the watch; the core entrusts it again if it still has active jobs. */
  essaisRefus: 20,
  curseursMax: 4096,
};

const TERMINAUX: ReadonlySet<string> = new Set(["exited", "killed", "lost", "failed"]);

/** Definitive refusal by the core (unknown account, refused envelope): 4xx except timeout (408) and rate limit (429). */
const refusDefinitif = (code: number): boolean => code >= 400 && code < 500 && code !== 408 && code !== 429;
const ID_JOB = /^j-[0-9a-f]{8}$/u;

interface Veille {
  readonly compte: SignedAccount;
  curseur: number;
  readonly vivants: Set<string>;
  /** Incremented on each job entrusted: a watch does not stop on a round that predates an addition. */
  ajouts: number;
}

interface DependancesVeilleur {
  /** Agent of the account's sandbox, without starting the container. */
  readonly agent: (compte: SignedAccount) => Promise<AgentVeille>;
  readonly relais: RelaisJobs;
  readonly journal?: JournalVeille | null;
  /** Process shutdown: all watches close. */
  readonly arret?: AbortSignal;
}

/** `lost` event synthesized by the host (stopped container, job unknown to the agent): `seq` 0, `synthetic`. */
function evenementPerdu(jobId: string, maintenant = Date.now() / 1000): Dict {
  return {
    seq: 0,
    synthetic: true,
    job_id: jobId,
    ts: maintenant,
    trigger: "lost",
    spec: null,
    state: "lost",
    exit_code: null,
    signal: null,
    duration_s: null,
    line: null,
    context: null,
    tail: [],
    log_lines: null,
    log_bytes: null,
    by: null,
    still_running: false,
  };
}

/** Agent of an account's sandbox for the watch: the registry instance, never started here. */
export async function agentVeilleDuCompte(compte: SignedAccount): Promise<AgentVeille> {
  const sb = getUserSandbox(compte.user_id, compte.username, await racineTravail(compte.username));
  return sb.agent as unknown as AgentVeille;
}

export class VeilleurJobs {
  private readonly veilles = new Map<number, Veille>();
  private readonly boucles = new Map<number, Promise<void>>();
  private readonly curseurs = new Map<number, number>();
  private readonly perdusDeclares = new Map<number, Set<string>>();
  private readonly lancements = new Set<string>();
  private readonly controle = new AbortController();
  private readonly dep: DependancesVeilleur;

  constructor(dep: DependancesVeilleur) {
    this.dep = dep;
    dep.arret?.addEventListener("abort", () => this.arreter(), { once: true });
  }

  private get signal(): AbortSignal {
    return this.controle.signal;
  }

  /** Account watch (re)started if not running, entrusted jobs added; cursor: the retained one, otherwise `sinceSeq`, otherwise 0. */
  veiller(compte: SignedAccount, jobIds: readonly string[], sinceSeq: number | null = null): boolean {
    if (this.signal.aborted || compte.user_id <= 0 || !compte.username) return false;
    const deja = this.veilles.get(compte.user_id);
    const v = deja ?? {
      compte,
      curseur: Math.max(0, Math.trunc(this.curseurs.get(compte.user_id) ?? sinceSeq ?? 0)),
      vivants: new Set<string>(),
      ajouts: 0,
    };
    for (const id of jobIds) if (ID_JOB.test(id)) v.vivants.add(id);
    v.ajouts++;
    if (deja === undefined) {
      this.veilles.set(compte.user_id, v);
      const boucle: Promise<void> = this.boucler(v).finally(() => {
        if (this.boucles.get(compte.user_id) === boucle) this.boucles.delete(compte.user_id);
      });
      this.boucles.set(compte.user_id, boucle);
    }
    return true;
  }

  /** Launch in progress in this process: never declared lost until the returned function is called. */
  lancement(jobId: string): () => void {
    this.lancements.add(jobId);
    return () => void this.lancements.delete(jobId);
  }

  enVeille(uid: number): boolean {
    return this.veilles.has(uid);
  }

  /** Cursor retained for an account (tests, log). */
  curseur(uid: number): number | null {
    return this.veilles.get(uid)?.curseur ?? this.curseurs.get(uid) ?? null;
  }

  /** `lost` events synthesized and relayed once (jobs unknown to the agent, stopped container); true if the core acknowledged. */
  async declarerPerdus(compte: SignedAccount, jobIds: readonly string[]): Promise<boolean> {
    const ids = jobIds.filter((id) => ID_JOB.test(id) && !this.lancements.has(id));
    if (!ids.length) return true;
    const ack = await this.dep.relais.relayJobEvents(
      compte,
      ids.map((id) => evenementPerdu(id)),
      this.curseur(compte.user_id) ?? 0,
    );
    if (ack === null) return false;
    this.noterPerdus(compte.user_id, ids);
    return true;
  }

  arreter(): void {
    this.controle.abort();
    this.veilles.clear();
  }

  /** Waits for the running watches to end (tests). */
  async calme(): Promise<void> {
    while (this.boucles.size) await Promise.allSettled([...this.boucles.values()]);
  }

  private noterPerdus(uid: number, ids: readonly string[]): void {
    const s = this.perdusDeclares.get(uid) ?? new Set<string>();
    for (const id of ids) s.add(id);
    while (s.size > 256) s.delete(s.values().next().value as string);
    this.perdusDeclares.set(uid, s);
    const v = this.veilles.get(uid);
    for (const id of ids) v?.vivants.delete(id);
  }

  private retenirCurseur(uid: number, curseur: number): void {
    this.curseurs.delete(uid);
    this.curseurs.set(uid, curseur);
    if (this.curseurs.size > reglagesVeille.curseursMax)
      this.curseurs.delete(this.curseurs.keys().next().value as number);
  }

  /** Pause interrupted by process shutdown; false if the shutdown is requested. */
  private async pause(ms: number): Promise<boolean> {
    try {
      await attendre(ms, undefined, { signal: this.signal, ref: false });
      return true;
    } catch (e) {
      if (!this.signal.aborted && !estErreurAnnulation(e)) throw e;
      return false;
    }
  }

  private delai(echecs: number): number {
    return Math.min(reglagesVeille.repriseMaxMs, reglagesVeille.repriseMinMs * 2 ** Math.min(echecs, 16));
  }

  /** `lost` event of a job already declared lost by the host: discarded (a second wake-up for the same end). */
  private aRelayer(uid: number, e: Dict): boolean {
    return !(e["trigger"] === "lost" && this.perdusDeclares.get(uid)?.has(String(e["job_id"])));
  }

  /** `lost` events synthesized for the remaining live jobs, relayed until acknowledged (or process shutdown). */
  private async relayerPerdus(v: Veille): Promise<boolean> {
    for (let echecs = 0; !this.signal.aborted; echecs++) {
      const ids = [...v.vivants].filter((id) => !this.lancements.has(id));
      if (await this.declarerPerdus(v.compte, ids)) return true;
      if (echecs + 1 >= reglagesVeille.essaisPerdus) {
        this.dep.journal?.warn(
          `[jobs] ${ids.length} lost job(s) not acknowledged by the core (user=${v.compte.user_id}): given up`,
        );
        return true;
      }
      if (!(await this.pause(this.delai(echecs)))) return false;
    }
    return false;
  }

  /** Loop of an account: long-poll, relay, cursor acknowledged; ends when nothing runs any more (two rounds in a row, with no addition) or the container is stopped. */
  private async boucler(v: Veille): Promise<void> {
    const uid = v.compte.user_id;
    const journal = this.dep.journal;
    let echecs = 0;
    let refus = 0;
    let arrets = 0;
    let calme = false;
    while (!this.signal.aborted) {
      const generation = v.ajouts;
      let r: { events: Dict[]; done: Dict };
      try {
        const agent = await this.dep.agent(v.compte);
        r = await agent.jobsWatch(v.curseur, {
          waitS: calme ? reglagesVeille.confirmationS : reglagesVeille.attenteS,
          stop: this.signal,
        });
      } catch (e) {
        if (this.signal.aborted) return;
        if (estErreurAgent(e) && e.code === "container_down") {
          if (++arrets < 2) {
            if (!(await this.pause(reglagesVeille.arretConfirmeMs))) return;
            continue;
          }
          journal?.info(`[jobs] container stopped (user=${uid}): ${v.vivants.size} job(s) lost`);
          if (!(await this.relayerPerdus(v))) return;
          if (generation !== v.ajouts) {
            arrets = 0;
            continue;
          }
          this.terminer(v);
          return;
        }
        arrets = 0;
        if (echecs === 0)
          journal?.warn(`[jobs] watch of account ${uid} failed, trying again: ${errorMessage(e)}`);
        if (!(await this.pause(this.delai(echecs++)))) return;
        continue;
      }
      if (this.signal.aborted) return;
      arrets = 0;
      const dernier = Number(r.done["last_seq"]);
      const aRelayer = r.events.filter((e) => this.aRelayer(uid, e));
      if (aRelayer.length) {
        const statut = { code: 0 };
        const ack = await this.dep.relais.relayJobEvents(v.compte, aRelayer, dernier, statut);
        if (ack === null) {
          refus = refusDefinitif(statut.code) ? refus + 1 : 0;
          if (refus >= reglagesVeille.essaisRefus) {
            journal?.warn(
              `[jobs] batch refused by the core (HTTP ${statut.code}, user=${uid}): watch given up`,
            );
            this.terminer(v);
            return;
          }
          if (echecs === 0) journal?.warn(`[jobs] core unreachable (user=${uid}): batch kept, trying again`);
          if (!(await this.pause(this.delai(echecs++)))) return;
          continue;
        }
      }
      echecs = 0;
      refus = 0;
      v.curseur = dernier;
      this.retenirCurseur(uid, dernier);
      for (const e of r.events)
        if (TERMINAUX.has(String(e["state"])) && e["still_running"] !== true)
          v.vivants.delete(String(e["job_id"]));
      if (Number(r.done["running"]) > 0 || r.events.length || generation !== v.ajouts || !calme) {
        calme = Number(r.done["running"]) === 0;
        continue;
      }
      if (v.vivants.size && !(await this.relayerPerdus(v))) return;
      if (generation !== v.ajouts) continue;
      this.terminer(v);
      return;
    }
  }

  private terminer(v: Veille): void {
    if (this.veilles.get(v.compte.user_id) === v) this.veilles.delete(v.compte.user_id);
  }
}

let installe: VeilleurJobs | null = null;

/** Watcher of the process, set by the host composition; `null` to forget it. */
export function installerVeilleurJobs(v: VeilleurJobs | null): void {
  installe = v;
}

export function veilleurJobs(): VeilleurJobs | null {
  return installe;
}
