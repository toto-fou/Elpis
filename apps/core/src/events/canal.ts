// SPDX-License-Identifier: MIT
/** apps/core/src/events/canal.ts — internal channel main → admin: SSE with a ring buffer, resumed with `Last-Event-ID`. */
import { randomBytes } from "node:crypto";

import { bestEffort, dormirMs, trimEndChars } from "@elpis/common";
import type { FastifyReply } from "fastify";

import type { Journal } from "../journal";
import type { StatutMain } from "./redemarrage";
import { AnalyseurSse, encoderCommentaireSse, encoderEvenementSse, ouvrirSortieSse } from "./sse";
import type { EvenementSse, OptionsSortie } from "./sse";
import type { Message, SystemEvents } from "./systeme";

const CAPACITE_CANAL = 1000;
const PING_CANAL_MS = 15_000;
const EVENEMENT_PERTE = "perte";
const SEUIL_ALERTE_MS = 60_000;
const RAPPEL_ALERTE_MS = 600_000;

/** What the console must see of main's broadcasts (`apps/frontend/src/features/auth/sse-systeme.ts`); the `log` ones go through the shared log. */
export const TYPES_CONSOLE: ReadonlySet<string> = new Set([
  "model_status",
  "model_changed",
  "notification",
  "restart",
  "app_restarting",
]);

interface Entree {
  readonly seq: number;
  readonly donnees: string;
}

/** Ring buffer of main's broadcasts; ids `<generation>-<n>`, the generation changes at each start. */
export class CanalInterne {
  readonly generation: string;
  readonly capacite: number;
  private seq = 0;
  private readonly tampon: Entree[] = [];
  private readonly enAttente = new Set<() => void>();

  constructor(options: { capacite?: number; generation?: string } = {}) {
    this.capacite = Math.max(1, options.capacite ?? CAPACITE_CANAL);
    this.generation = options.generation ?? randomBytes(6).toString("hex");
  }

  get dernierSeq(): number {
    return this.seq;
  }

  /** `servirCanal` streams waiting for a publication. */
  get attentes(): number {
    return this.enAttente.size;
  }

  private get premierSeq(): number {
    return this.tampon[0]?.seq ?? this.seq + 1;
  }

  id(seq: number): string {
    return `${this.generation}-${seq}`;
  }

  publier(donnees: string): void {
    this.seq += 1;
    this.tampon.push({ seq: this.seq, donnees });
    if (this.tampon.length > this.capacite) this.tampon.shift();
    for (const reveiller of [...this.enAttente]) reveiller();
  }

  /** Resume point of a subscriber: exact within the buffer, else a loss is reported (another generation: the whole buffer). */
  reprise(dernierId: string | undefined): { curseur: number; perte: boolean } {
    if (dernierId === undefined || dernierId === "") return { curseur: this.seq, perte: false };
    const m = /^([0-9a-f]+)-(\d{1,15})$/u.exec(dernierId);
    if (m === null || m[1] !== this.generation) return { curseur: this.premierSeq - 1, perte: true };
    const seq = Number(m[2]);
    if (seq > this.seq) return { curseur: this.seq, perte: true };
    if (seq < this.premierSeq - 1) return { curseur: this.premierSeq - 1, perte: true };
    return { curseur: seq, perte: false };
  }

  /** Entries after `curseur`; `perte` when the buffer has already rotated past it (subscriber too slow). */
  lire(curseur: number): { entrees: readonly Entree[]; perte: boolean } {
    const premier = this.premierSeq;
    return { entrees: this.tampon.slice(Math.max(0, curseur + 1 - premier)), perte: curseur < premier - 1 };
  }

  /** Waits for a publication after `curseur`, the deadline or the abort. */
  attendre(curseur: number, delaiMs: number, signal: AbortSignal): Promise<void> {
    if (this.seq > curseur || signal.aborted) return Promise.resolve();
    return new Promise((suite) => {
      const finir = (): void => {
        clearTimeout(minuterie);
        signal.removeEventListener("abort", finir);
        this.enAttente.delete(finir);
        suite();
      };
      const minuterie = setTimeout(finir, delaiMs);
      signal.addEventListener("abort", finir, { once: true });
      this.enAttente.add(finir);
    });
  }
}

function tramePerte(canal: CanalInterne, curseur: number): string {
  return encoderEvenementSse("{}", canal.id(curseur), EVENEMENT_PERTE);
}

/** An id alone (no event): the subscriber knows its position before the first message. */
function trameRepere(canal: CanalInterne, curseur: number): string {
  return `id: ${canal.id(curseur)}\r\n\r\n`;
}

/** `GET /api/internal/events`: marker or loss, replay, then live; ping after `pingMs` of silence; ends on `arret` or disconnection. */
export async function servirCanal(
  reponse: FastifyReply,
  canal: CanalInterne,
  dernierId: string | undefined,
  options: OptionsSortie & { pingMs?: number | undefined } = {},
): Promise<void> {
  const sortie = ouvrirSortieSse(reponse, options);
  const pingMs = options.pingMs ?? PING_CANAL_MS;
  const fin = AbortSignal.any(options.arret ? [sortie.signal, options.arret] : [sortie.signal]);
  const depart = canal.reprise(dernierId);
  let curseur = depart.curseur;
  try {
    if (depart.perte) {
      options.journal?.info(`internal channel: cannot resume from "${dernierId ?? ""}", loss reported`);
      await sortie.ecrire(tramePerte(canal, curseur));
    } else {
      await sortie.ecrire(trameRepere(canal, curseur));
    }
    let dernierEnvoi = Date.now();
    while (!fin.aborted) {
      const lecture = canal.lire(curseur);
      if (lecture.perte) {
        curseur = (lecture.entrees[0]?.seq ?? canal.dernierSeq + 1) - 1;
        await sortie.ecrire(tramePerte(canal, curseur));
        dernierEnvoi = Date.now();
      }
      for (const entree of lecture.entrees) {
        if (fin.aborted) break;
        await sortie.ecrire(encoderEvenementSse(entree.donnees, canal.id(entree.seq)));
        curseur = entree.seq;
        dernierEnvoi = Date.now();
      }
      if (fin.aborted) break;
      const reste = pingMs - (Date.now() - dernierEnvoi);
      if (reste > 0) {
        await canal.attendre(curseur, reste, fin);
        continue;
      }
      await sortie.ecrire(encoderCommentaireSse("ping"));
      dernierEnvoi = Date.now();
    }
  } catch (e) {
    options.journal?.warn({ err: e }, "internal channel: stream interrupted");
  } finally {
    sortie.fermer();
  }
}

/** Bounded growing wait: `initial`, ×2 at each failure, capped at `max`. */
export function delaiReconnexion(tentative: number, initialMs: number, maxMs: number): number {
  return Math.min(maxMs, initialMs * 2 ** Math.min(tentative, 30));
}

function urlInterne(base: string, chemin: string): string {
  return trimEndChars(base, "/") + chemin;
}

export interface OptionsAbonnement {
  url: string;
  jeton: () => string;
  bus: SystemEvents;
  journal?: Journal;
  types?: Iterable<string>;
  delaiInitialMs?: number;
  delaiMaxMs?: number;
  inactiviteMs?: number;
  seuilAlerteMs?: number;
  rappelAlerteMs?: number;
  surPerte?: () => void;
  fetch?: typeof fetch;
}

/** The admin's subscription: republishes on its bus what the console must see, reconnects with a growing wait. */
export class AbonnementCanal {
  dernierId: string | undefined;
  connexions = 0;
  private debutPanne: number | undefined;
  private derniereAlerte: number | undefined;
  private enLigne = false;
  private readonly types: ReadonlySet<string>;
  private readonly options: OptionsAbonnement;

  constructor(options: OptionsAbonnement) {
    this.options = options;
    this.types = new Set(options.types ?? TYPES_CONSOLE);
  }

  get connecte(): boolean {
    return this.enLigne;
  }

  async executer(arret: AbortSignal): Promise<void> {
    const initial = this.options.delaiInitialMs ?? 1_000;
    const max = this.options.delaiMaxMs ?? 30_000;
    let tentative = 0;
    while (!arret.aborted) {
      if (await this.unePasse(arret)) tentative = 0;
      if (arret.aborted) break;
      await dormirMs(delaiReconnexion(tentative, initial, max), arret).catch((e: unknown) => {
        if (!arret.aborted) throw e;
      });
      tentative += 1;
    }
  }

  /** Configuration refused: error at once; network outage: warning past the threshold; repeated at intervals, else debug. */
  private echec(raison: string, configuration: boolean): void {
    const maintenant = Date.now();
    this.debutPanne ??= maintenant;
    const texte = `internal channel main → admin: ${raison}`;
    const rappel =
      this.derniereAlerte === undefined ||
      maintenant - this.derniereAlerte >= (this.options.rappelAlerteMs ?? RAPPEL_ALERTE_MS);
    const durable = maintenant - this.debutPanne >= (this.options.seuilAlerteMs ?? SEUIL_ALERTE_MS);
    if (rappel && configuration) this.options.journal?.error(`${texte} (check the configuration)`);
    else if (rappel && durable)
      this.options.journal?.warn(
        `${texte} (unreachable for ${Math.round((maintenant - this.debutPanne) / 1000)} s)`,
      );
    else {
      this.options.journal?.debug(texte);
      return;
    }
    this.derniereAlerte = maintenant;
  }

  private retabli(): void {
    if (this.derniereAlerte !== undefined)
      this.options.journal?.info("internal channel main → admin restored");
    this.debutPanne = undefined;
    this.derniereAlerte = undefined;
  }

  /** One connection: true when the stream opened (the wait then starts again from zero). */
  private async unePasse(arret: AbortSignal): Promise<boolean> {
    const coupure = new AbortController();
    let inactivite: NodeJS.Timeout | undefined;
    const rearmer = (): void => {
      clearTimeout(inactivite);
      inactivite = setTimeout(() => coupure.abort(), this.options.inactiviteMs ?? 3 * PING_CANAL_MS);
    };
    let ouvert = false;
    try {
      const entetes: Record<string, string> = {
        accept: "text/event-stream",
        authorization: `Bearer ${this.options.jeton()}`,
      };
      if (this.dernierId !== undefined) entetes["last-event-id"] = this.dernierId;
      rearmer();
      const reponse = await (this.options.fetch ?? fetch)(
        urlInterne(this.options.url, "/api/internal/events"),
        {
          headers: entetes,
          signal: AbortSignal.any([arret, coupure.signal]),
        },
      );
      const type = reponse.headers.get("content-type") ?? "";
      if (reponse.status !== 200 || reponse.body === null || !type.startsWith("text/event-stream")) {
        await bestEffort("[events] cancel internal channel body", async () => reponse.body?.cancel());
        const configuration = reponse.status < 500 || reponse.status === 503;
        this.echec(`HTTP ${reponse.status} ${type || "no type"}`.trim(), configuration);
        return false;
      }
      ouvert = true;
      this.enLigne = true;
      this.connexions += 1;
      this.retabli();
      const analyseur = new AnalyseurSse();
      const decodeur = new TextDecoder();
      const lecteur = reponse.body.getReader();
      for (;;) {
        rearmer();
        const { value, done } = await lecteur.read();
        if (done) break;
        for (const evenement of analyseur.pousser(decodeur.decode(value, { stream: true }))) {
          this.traiter(evenement);
        }
        if (analyseur.dernierId !== "") this.dernierId = analyseur.dernierId;
      }
      if (!arret.aborted)
        this.options.journal?.debug("internal channel: stream closed by main, reconnecting");
    } catch (e) {
      if (!arret.aborted) this.echec(e instanceof Error ? e.message : String(e), false);
    } finally {
      clearTimeout(inactivite);
      this.enLigne = false;
      coupure.abort();
    }
    return ouvert;
  }

  private traiter(evenement: EvenementSse): void {
    if (evenement.type === EVENEMENT_PERTE) {
      this.options.journal?.info("internal channel: events from main lost, the console resyncs");
      this.options.surPerte?.();
      return;
    }
    if (evenement.type !== "message") return;
    let message: unknown;
    try {
      message = JSON.parse(evenement.donnees);
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e;
      this.options.journal?.debug("internal channel: unreadable event ignored");
      return;
    }
    if (message === null || typeof message !== "object" || Array.isArray(message)) return;
    const type = (message as Message)["type"];
    if (typeof type !== "string" || !this.types.has(type)) return;
    this.options.bus.broadcast(message as Message, { relais: false, donnees: evenement.donnees });
  }
}

export interface AppelInterne {
  url: string;
  jeton: () => string;
  journal?: Journal;
  delaiMs?: number;
  fetch?: typeof fetch;
}

/** Admin → main over the loopback (`POST /api/internal/events`): revocation, banner; never throws. */
export async function publierVersMain(evenement: Message, appel: AppelInterne): Promise<boolean> {
  try {
    const reponse = await (appel.fetch ?? fetch)(urlInterne(appel.url, "/api/internal/events"), {
      method: "POST",
      headers: { authorization: `Bearer ${appel.jeton()}`, "content-type": "application/json" },
      body: JSON.stringify(evenement),
      signal: AbortSignal.timeout(appel.delaiMs ?? 5_000),
    });
    await bestEffort("[events] cancel publish response body", async () => reponse.body?.cancel());
    if (reponse.ok) return true;
    appel.journal?.warn(
      `publish to main refused (HTTP ${reponse.status}, type=${String(evenement["type"])})`,
    );
  } catch (e) {
    appel.journal?.warn({ err: e }, `publish to main failed (type=${String(evenement["type"])})`);
  }
  return false;
}

/** What main answers to a GET of the console; `null` when it does not answer (restarting) or answers badly. */
export async function readMain(appel: AppelInterne, path: string): Promise<unknown> {
  try {
    const reponse = await (appel.fetch ?? fetch)(urlInterne(appel.url, path), {
      headers: { authorization: `Bearer ${appel.jeton()}` },
      signal: AbortSignal.timeout(appel.delaiMs ?? 5_000),
    });
    if (!reponse.ok) {
      await bestEffort("[events] cancel main response body", async () => reponse.body?.cancel());
      return null;
    }
    return await reponse.json();
  } catch (e) {
    appel.journal?.debug({ err: e }, `main unreadable: ${path}`);
    return null;
  }
}

/** Settings of main that wait for a restart (`GET /api/internal/status`). */
export async function lireStatutMain(appel: AppelInterne): Promise<StatutMain | null> {
  const statut = (await readMain(appel, "/api/internal/status")) as Partial<StatutMain> | null;
  return statut !== null && Array.isArray(statut.pending) ? (statut as StatutMain) : null;
}
