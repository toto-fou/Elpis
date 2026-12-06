// SPDX-License-Identifier: MIT
/** apps/core/src/llm/scheduler/file.ts — `LLMQueue` : par serveur, le modèle (niveau 1), puis ses créneaux (niveau 2). */

export type ServerId = string;
export type Priorite = "high" | "low";
export type Politique = { maxModels: number; maxConcurrency: number };
/** Horloge monotone en secondes, comme `time.monotonic()`. */
type Horloge = () => number;
/** Minuterie en secondes ; rend sa fonction d'annulation. */
export type Planifier = (delaiS: number, rappel: () => void) => () => void;

/** Anti-famine d'un `low` : 30 s après son premier blocage au portail du modèle, ou son arrivée parmi les créneaux. */
export const LOW_WAIT_CAP_S = 30;
/** Après le tour d'un `high`, son modèle reste réservé 8 s : un `low` n'en change pas. */
export const GRACE_S = 8;
/** Politique d'un serveur relue à sa source au plus toutes les 5 s. */
export const LIMITS_TTL_S = 5;

/** The policy of each server, injected with the clock and the timer (tests replay the queue on a logical clock). */
export interface SourcesFile {
  politique(server: ServerId): Politique;
  horloge?: Horloge;
  planifier?: Planifier;
}

export class LLMQueueAborted extends Error {
  override name = "LLMQueueAborted";
}

export interface Slot {
  readonly server: ServerId;
  readonly model: string;
  readonly priority: Priorite;
  release(): void;
}

export type Appel = { model: string; priority?: Priorite; signal?: AbortSignal };
export type OptionsAcquisition = Appel & { server: ServerId };
/** Keys of `LLMConcurrencyManager.get_stats()` (level 2). */
export type StatsFile = ReturnType<LLMQueue["stats"]>;

type Etat = "modele" | "creneau" | "actif" | "rendu";
/** Attente au niveau 1 (`_locks.py`) : inscrite (`place`, revue quand une place se libère), endormie au portail tant qu'un `high` est inscrit, ou retenue par la grâce. */
type Attente = "place" | "hauts" | "grace";
type Demande = {
  seq: number;
  arrivee: number;
  portail?: number;
  attend?: Attente;
  liste: Demande[];
  slot: SlotFile;
} & Issue;
type Issue = { servir(): void; rejeter(e: Error): void };
/** Per-model level 2: its taken slots and the requests waiting for one. */
type Pool = { creneaux: number; file: Demande[] };
type FileServeur = {
  id: ServerId;
  q: LLMQueue;
  lue?: { t: number; politique: Politique };
  tenus: Map<string, number>;
  attente: Demande[];
  pools: Map<string, Pool>;
  attentePool: Demande[];
  seq: number;
  grace?: { model: string; jusqua: number };
  annuler?: () => void;
};

const abandon = (signal?: AbortSignal): LLMQueueAborted =>
  new LLMQueueAborted("attente du modèle interrompue à votre demande", { cause: signal?.reason });
const auMoins1 = (n: number): number => (Number.isFinite(n) ? Math.max(1, Math.trunc(n)) : 1);
const normaliser = (p: Politique): Politique => ({
  maxModels: auMoins1(p.maxModels),
  maxConcurrency: auMoins1(p.maxConcurrency),
});
/** Politique du serveur, relue à la source au plus toutes les `LIMITS_TTL_S` (comme `_engines._limits`). */
function politique(fs: FileServeur): Politique {
  const t = fs.q.horloge();
  if (!fs.lue || t - fs.lue.t >= LIMITS_TTL_S)
    fs.lue = { t, politique: normaliser(fs.q.sources.politique(fs.id)) };
  return fs.lue.politique;
}

/** Slots per model: the policy's `maxConcurrency`. */
const capacite = (fs: FileServeur): number => politique(fs).maxConcurrency;

/** Au portail du modèle : un `high`, ou un `low` dont le plafond (premier blocage + 30 s) est atteint. */
const prioritaire = (d: Demande, t: number): boolean =>
  d.slot.priority === "high" || (d.portail !== undefined && t >= d.portail + LOW_WAIT_CAP_S);

function retirer(d: Demande): void {
  d.liste.splice(d.liste.indexOf(d), 1);
  d.slot.demande = null;
  d.slot.signal?.removeEventListener("abort", d.slot.abandonner);
}

/** Change de file en gardant sa promesse ; rang et heure d'arrivée sont ceux de la nouvelle file. */
function deplacer(fs: FileServeur, d: Demande, liste: Demande[], t: number): void {
  d.liste.splice(d.liste.indexOf(d), 1);
  Object.assign(d, { liste, arrivee: t, seq: (fs.seq += 1) });
  liste.push(d);
}

function ouvrir(fs: FileServeur, model: string): Pool {
  const pool = { creneaux: 0, file: [] };
  fs.pools.set(model, pool);
  return pool;
}

/** Niveau 2 à l'arrivée (`_acquire_model_slot`) : le modèle ouvert accueille ; sinon il s'ouvre s'il reste une place, ou la demande attend la sienne. */
function fileCreneaux(fs: FileServeur, slot: SlotFile): Demande[] {
  const libre = fs.pools.size < politique(fs).maxModels;
  return (fs.pools.get(slot.model) ?? (libre ? ouvrir(fs, slot.model) : undefined))?.file ?? fs.attentePool;
}

/** The request holds the model and moves on to level 2. */
function entrer(fs: FileServeur, d: Demande, t: number): void {
  fs.tenus.set(d.slot.model, (fs.tenus.get(d.slot.model) ?? 0) + 1);
  d.slot.etat = "creneau";
  deplacer(fs, d, fileCreneaux(fs, d.slot), t);
}

/** Niveau 1 : le modèle tenu accueille toute demande ; sinon un `low` non levé s'arrête au portail devant les `high` inscrits ou la grâce d'un autre modèle, et les autres attendent une place (revus quand il y en a une). */
function passerModeles(fs: FileServeur, t: number): boolean {
  const place = (): boolean => fs.tenus.size < politique(fs).maxModels;
  const reveil = place();
  let inscrits = fs.attente.filter((d) => d.attend === "place" && d.slot.priority === "high").length;
  let admis = false;
  const attendre = (d: Demande, attend: Attente): void => {
    if (d.attend !== attend) Object.assign(d, { attend, arrivee: t, seq: (fs.seq += 1) });
  };
  const passer = (d: Demande): void => {
    const tenu = fs.tenus.has(d.slot.model);
    const grace = fs.grace !== undefined && fs.grace.jusqua > t && fs.grace.model !== d.slot.model;
    if (!tenu && !prioritaire(d, t) && (inscrits > 0 || grace)) {
      d.portail ??= t;
      attendre(d, inscrits > 0 ? "hauts" : "grace");
    } else if (tenu || place()) {
      if (d.attend === "place" && d.slot.priority === "high") inscrits -= 1;
      if (!tenu) fs.grace = undefined;
      entrer(fs, d, t);
      admis = true;
    } else attendre(d, "place");
  };
  const ordre = (a: Demande, b: Demande): number => a.arrivee - b.arrivee || a.seq - b.seq;
  for (const d of fs.attente.filter((x) => !x.attend || (reveil && x.attend === "place")).sort(ordre))
    passer(d);
  for (const d of fs.attente.filter((x) => x.attend === "hauts" || x.attend === "grace").sort(ordre))
    if (d.attend === "grace" || inscrits === 0 || prioritaire(d, t)) passer(d);
  return admis;
}

/** Niveau 2 : les demandes en attente d'une place de modèle passent, `high` d'abord puis par arrivée, jusqu'à la première qui ne peut pas. */
function passerPools(fs: FileServeur, t: number): boolean {
  let admis = false;
  const haut = (d: Demande): number => Number(d.slot.priority === "high");
  for (const d of [...fs.attentePool].sort((a, b) => haut(b) - haut(a) || a.seq - b.seq)) {
    const libre = fs.pools.size < politique(fs).maxModels;
    const pool = fs.pools.get(d.slot.model) ?? (libre ? ouvrir(fs, d.slot.model) : undefined);
    if (!pool) break;
    deplacer(fs, d, pool.file, t);
    admis = true;
  }
  return admis;
}

/** Niveau 2 : `high` avant `low`, ordre d'arrivée dans chacune ; un `low` arrivé avant et qui attend depuis plus de 30 s passe. */
function passerCreneaux(fs: FileServeur, t: number): boolean {
  const cap = capacite(fs);
  let admis = false;
  for (const pool of fs.pools.values()) {
    while (pool.creneaux < cap) {
      const haut = pool.file.find((d) => d.slot.priority === "high");
      const bas = pool.file.find((d) => d.slot.priority === "low");
      const basPromu = bas && (!haut || (bas.arrivee < haut.arrivee && t - bas.arrivee > LOW_WAIT_CAP_S));
      const choisi = basPromu ? bas : (haut ?? bas);
      if (!choisi) break;
      pool.creneaux += 1;
      choisi.slot.etat = "actif";
      retirer(choisi);
      choisi.servir();
      admis = true;
    }
  }
  return admis;
}

/** Ferme les modèles sans créneau ni attente, rejoue les niveaux tant qu'une demande passe, puis arme le réveil du prochain plafond ou fin de grâce. */
function drainer(fs: FileServeur, echeance = -Infinity): void {
  const t = Math.max(fs.q.horloge(), echeance);
  for (const [model, pool] of fs.pools) if (pool.creneaux + pool.file.length === 0) fs.pools.delete(model);
  for (let encore = true; encore;)
    encore = [passerPools(fs, t), passerModeles(fs, t), passerCreneaux(fs, t)].includes(true);
  fs.annuler?.();
  fs.annuler = undefined;
  const retenus = fs.attente.filter(
    (d) => (d.attend === "hauts" || d.attend === "grace") && !prioritaire(d, t),
  );
  const reveils = retenus.map((d) => (d.portail ?? t) + LOW_WAIT_CAP_S);
  if (retenus.some((d) => d.attend === "grace") && fs.grace && fs.grace.jusqua > t)
    reveils.push(fs.grace.jusqua);
  const reveil = Math.min(...reveils);
  if (reveils.length > 0) fs.annuler = fs.q.planifier(reveil - t, () => drainer(fs, reveil));
}

/** Met en file puis passe ; une demande servie voit sa promesse résolue une microtâche plus tard, pour que chacune reparte dans l'ordre du passage. */
function enfiler(fs: FileServeur, slot: SlotFile, liste: Demande[]): Promise<void> {
  return new Promise<void>((tenir, rejeter) => {
    const servir = (): void => queueMicrotask(tenir);
    slot.demande = { seq: (fs.seq += 1), arrivee: fs.q.horloge(), liste, slot, servir, rejeter };
    slot.signal?.addEventListener("abort", slot.abandonner, { once: true });
    liste.push(slot.demande);
    drainer(fs);
  });
}

type Description = Pick<Slot, "model" | "priority"> & { signal?: AbortSignal };

class SlotFile implements Slot {
  etat: Etat = "modele";
  demande: Demande | null = null;
  readonly fs: FileServeur;
  readonly server: ServerId;
  declare readonly model: string;
  declare readonly priority: Priorite;
  declare readonly signal: AbortSignal | undefined;

  constructor(fs: FileServeur, description: Description) {
    Object.assign(this, description);
    [this.fs, this.server] = [fs, fs.id];
  }

  /** Takes the waiting request out of the queue and gives back what it held. */
  readonly abandonner = (): void => {
    const d = this.demande;
    if (!d) return;
    retirer(d);
    this.quitter();
    d.rejeter(abandon(this.signal));
    drainer(this.fs);
  };

  /** Rend créneau et modèle ; le dernier `high` à rendre un modèle ouvre sa grâce. */
  private quitter(): void {
    const pool = this.fs.pools.get(this.model);
    if (pool && this.etat === "actif") pool.creneaux -= 1;
    const [tenait, reste] = [
      this.etat !== "modele" && this.etat !== "rendu",
      this.fs.tenus.get(this.model) ?? 1,
    ];
    this.etat = "rendu";
    if (tenait && reste > 1) this.fs.tenus.set(this.model, reste - 1);
    if (!tenait || reste > 1) return;
    this.fs.tenus.delete(this.model);
    if (this.priority === "high")
      this.fs.grace = { model: this.model, jusqua: this.fs.q.horloge() + GRACE_S };
  }

  release(): void {
    if (this.etat === "rendu") return;
    this.abandonner();
    this.quitter();
    drainer(this.fs);
  }
}

const planifierParDefaut: Planifier = (delaiS, rappel) => {
  const minuterie = setTimeout(rappel, Math.max(1, Math.ceil(delaiS * 1000)));
  minuterie.unref();
  return () => clearTimeout(minuterie);
};

export class LLMQueue {
  readonly sources: SourcesFile;
  readonly horloge: Horloge;
  readonly planifier: Planifier;
  private readonly files = new Map<ServerId, FileServeur>();

  constructor(sources: SourcesFile) {
    this.sources = sources;
    this.horloge = sources.horloge ?? (() => performance.now() / 1000);
    this.planifier = sources.planifier ?? planifierParDefaut;
  }

  private file(server: ServerId): FileServeur {
    const fs = this.files.get(server) ?? {
      id: server,
      q: this,
      tenus: new Map(),
      attente: [],
      pools: new Map(),
      attentePool: [],
      seq: 0,
    };
    this.files.set(server, fs);
    return fs;
  }

  /** A slot of `server` for `model`, held until `release`; a wait ended by the signal (or a signal already raised) ⇒ `LLMQueueAborted`. */
  async acquire(o: OptionsAcquisition): Promise<Slot> {
    const fs = this.file(o.server);
    if (o.signal?.aborted) throw abandon(o.signal);
    const priority = o.priority === "low" ? "low" : "high";
    const slot = new SlotFile(fs, { model: o.model, priority, signal: o.signal });
    await enfiler(fs, slot, fs.attente);
    return slot;
  }

  /** Réglage admin à chaud, pris tout de suite (la source reste relue toutes les 5 s) : la file en profite dans son ordre. */
  setPolicy(server: ServerId, p: Politique): void {
    const fs = this.file(server);
    fs.lue = { t: this.horloge(), politique: normaliser(p) };
    drainer(fs);
  }

  /** Level-2 queue statistics of a server. */
  stats(server: ServerId) {
    const fs = this.file(server);
    const [p, cap] = [politique(fs), capacite(fs)];
    return {
      max_models: p.maxModels,
      max_conversations_per_model_config_fallback: p.maxConcurrency,
      active_models: [...fs.pools].map(([model, pool]) => {
        const occupation = { holders: pool.creneaux + pool.file.length, sem_locked: pool.creneaux >= cap };
        return { model, ...occupation, effective_max_convs: cap, shared_busy: pool.creneaux };
      }),
      slot_waiters: fs.attentePool.map((d) => ({
        model: d.slot.model,
        priority: d.slot.priority,
        cancelled: false,
      })),
    };
  }
}
