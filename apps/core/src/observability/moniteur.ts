// SPDX-License-Identifier: MIT
/** apps/core/src/observability/moniteur.ts — moniteur de fond : CPU, RAM, débit disque, charge et ressources du process toutes les 2 s, 300 points gardés (BackgroundMonitor). */
import { cpus, loadavg } from "node:os";

import { bestEffort, fixedText, isAbsent, localTime } from "@elpis/common";

import type { Journal } from "../journal";
import { diskIoCounters, MesureCpu, openFiles, processStatus, virtualMemory } from "./sondes";
import type { CompteursEs } from "./sondes";

export interface PointSysteme {
  readonly time: string;
  readonly cpu: number;
  readonly ram: number;
  readonly disk_read: number;
  readonly disk_write: number;
  readonly load: number;
  readonly rss_mb: number;
  readonly num_fds: number;
  readonly num_threads: number;
}

export const HISTORIQUE_MAX = 300;
const INTERVALLE_MS = 2000;
const MIO = 1024 * 1024;

function monotone(): number {
  return performance.now() / 1000;
}

/** Une mesure en échec ne casse pas le tour : 0 est gardé. */
function auMieux(sonde: string, f: () => number): number {
  return bestEffort(`[observability] system metric ${sonde}`, f, isAbsent) ?? 0;
}

export class MoniteurFond {
  readonly history: PointSysteme[] = [];
  private readonly root: string | undefined;
  private readonly cpu: MesureCpu;
  private readonly nbCpu = cpus().length || 1;
  private readonly journal: Journal | undefined;
  private minuterie: NodeJS.Timeout | null = null;
  private precedentDisque: CompteursEs | null = null;
  private precedentTemps = 0;

  constructor(o: { root?: string; journal?: Journal } = {}) {
    this.root = o.root;
    this.cpu = new MesureCpu(o.root);
    this.journal = o.journal;
  }

  get actif(): boolean {
    return this.minuterie !== null;
  }

  /** Premier relevé (initialise l'écart CPU et disque) puis un échantillon toutes les 2 s, sans retenir le process. */
  demarrer(intervalleMs = INTERVALLE_MS): void {
    if (this.minuterie !== null) return;
    try {
      this.cpu.pourcentage();
      this.precedentDisque = diskIoCounters(this.root);
    } catch {
      this.precedentDisque = null;
    }
    this.precedentTemps = monotone();
    this.minuterie = setInterval(() => this.tour(), intervalleMs);
    this.minuterie.unref();
  }

  arreter(): void {
    if (this.minuterie !== null) clearInterval(this.minuterie);
    this.minuterie = null;
  }

  /** Un tour de boucle : une erreur de lecture est journalisée, la boucle continue. */
  tour(): void {
    try {
      this.echantillonner(this.precedentDisque, this.precedentTemps);
      this.precedentTemps = monotone();
      try {
        this.precedentDisque = diskIoCounters(this.root);
      } catch {
        this.precedentDisque = null;
      }
    } catch (e) {
      this.journal?.warn({ err: e }, "[metrics] sampling iteration failed");
    }
  }

  /** `_sample_once` : débits en Mo/s sur l'écart réel, charge 1 min ramenée au nombre d'UC, compteurs du process au mieux. */
  echantillonner(precedentDisque: CompteursEs | null, precedentTemps: number, quand = new Date()): void {
    let dt = monotone() - precedentTemps;
    if (dt <= 0) dt = 2.0;
    const cpu = this.cpu.pourcentage();
    const disque = diskIoCounters(this.root);
    const debit = (sens: keyof CompteursEs): number =>
      disque && precedentDisque ? Number(fixedText((disque[sens] - precedentDisque[sens]) / dt / MIO, 2)) : 0;
    this.history.push({
      time: localTime(quand),
      cpu,
      ram: virtualMemory().percent,
      disk_read: debit("read_bytes"),
      disk_write: debit("write_bytes"),
      load: Number(fixedText(((loadavg()[0] ?? 0) / this.nbCpu) * 100, 1)),
      rss_mb: auMieux("rss", () => Number(fixedText(processStatus("VmRSS") / 1024, 1))),
      num_fds: auMieux("fds", openFiles),
      num_threads: auMieux("threads", () => processStatus("Threads")),
    });
    if (this.history.length > HISTORIQUE_MAX) this.history.shift();
  }
}
