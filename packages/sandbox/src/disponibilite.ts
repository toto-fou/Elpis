// SPDX-License-Identifier: MIT
/** packages/sandbox/src/disponibilite.ts — "container running" cache fed by a single `docker events`: `ensureRunning` skips the inspect per exec when the stream is healthy. */
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";

import { journalDe } from "@elpis/common";
import { envFlag } from "@elpis/config";

import { which } from "./docker";

const ACTIONS_HAUT = new Set(["start", "unpause", "restart"]);
const ACTIONS_BAS = new Set(["die", "stop", "kill", "pause", "destroy", "oom"]);

/** `SANDBOX_READINESS_CACHE` read at each call: a boolean word turns the cache on or off, on by default. */
function actif(): boolean {
  return envFlag(process.env, "SANDBOX_READINESS_CACHE") ?? true;
}

export type Horloge = () => number;

export class ReadinessCache {
  private readonly ttlS: number;
  private readonly horloge: Horloge;
  private readonly etats = new Map<string, [boolean, number]>();
  private sain = false;
  private abonne = false;
  private arret = false;
  private processus: ChildProcess | null = null;
  private attente: NodeJS.Timeout | null = null;

  /** TTL of 5 min: an LLM step often exceeds 15 s, and every command used to redo an `inspect`. */
  constructor(ttlS = 300, horloge: Horloge = () => performance.now() / 1000) {
    this.ttlS = ttlS;
    this.horloge = horloge;
  }

  recordRunning(nom: string): void {
    if (nom) this.etats.set(nom, [true, this.horloge()]);
  }

  recordStopped(nom: string): void {
    if (nom) this.etats.set(nom, [false, this.horloge()]);
  }

  invalidate(nom: string): void {
    this.etats.delete(nom);
  }

  /** True only with a fresh "running" signal AND a healthy event stream. */
  confirmedRunning(nom: string): boolean {
    if (!nom || !actif() || !this.sain) return false;
    const e = this.etats.get(nom);
    if (!e || !e[0]) return false;
    return this.horloge() - e[1] <= this.ttlS;
  }

  applyEvent(nom: string, action: string): void {
    if (!nom || !action) return;
    const a = action.trim().toLowerCase();
    // Started again, a container has lost its route: the next use looks at it.
    if (ACTIONS_HAUT.has(a)) this.invalidate(nom);
    else if (ACTIONS_BAS.has(a)) this.recordStopped(nom);
  }

  setEventsHealthy(sain: boolean): void {
    this.sain = sain;
  }

  /** `docker events` subscription (once), restarted with a backoff of 1 to 30 s; nothing without docker or with the cache off. */
  startEvents(filtre = "label=elpis.user_id"): void {
    if (!actif() || this.abonne || which("docker") === null) return;
    this.abonne = true;
    this.arret = false;
    this.lancer(filtre, 1);
  }

  /** Stops the subscription: SIGTERM then SIGKILL after 2 s, stream marked unhealthy. */
  stopEvents(): void {
    this.arret = true;
    this.abonne = false;
    this.setEventsHealthy(false);
    if (this.attente !== null) clearTimeout(this.attente);
    this.attente = null;
    const p = this.processus;
    this.processus = null;
    if (p === null || p.exitCode !== null || p.signalCode !== null) return;
    p.kill("SIGTERM");
    const tuer = setTimeout(() => {
      if (p.exitCode === null && p.signalCode === null) p.kill("SIGKILL");
    }, 2_000);
    tuer.unref();
    p.once("exit", () => clearTimeout(tuer));
  }

  private lancer(filtre: string, recul: number): void {
    if (this.arret) return;
    const docker = which("docker") ?? "docker";
    const format = "{{.Actor.Attributes.name}}\t{{.Action}}";
    const p = spawn(
      docker,
      ["events", "--filter", "type=container", "--filter", filtre, "--format", format],
      {
        stdio: ["ignore", "pipe", "ignore"],
      },
    );
    this.processus = p;
    p.unref();
    (p.stdout as unknown as { unref?: () => void }).unref?.();
    let suivant = recul;
    let fini = false;
    const terminer = (): void => {
      if (fini) return;
      fini = true;
      if (this.processus === p) this.processus = null;
      this.setEventsHealthy(false);
      if (this.arret) return;
      this.attente = setTimeout(() => this.lancer(filtre, Math.min(suivant * 2, 30)), suivant * 1000);
      this.attente.unref();
    };
    p.once("spawn", () => {
      this.etats.clear();
      this.setEventsHealthy(true);
      suivant = 1;
    });
    p.once("error", (e) => {
      journalDe("sandbox").debug(`[readiness] events stream error: ${e.message}`);
      terminer();
    });
    createInterface({ input: p.stdout }).on("line", (ligne) => {
      const parts = ligne.split("\t");
      if (parts.length >= 2) this.applyEvent(parts[0] ?? "", parts[1] ?? "");
    });
    p.once("close", terminer);
  }
}

let cache: ReadinessCache | null = null;
let ferme = false;

/** Process singleton; the event stream starts at first use, never after process shutdown. */
export function getReadinessCache(): ReadinessCache {
  if (cache === null) {
    cache = new ReadinessCache();
    if (!ferme) cache.startEvents();
  }
  return cache;
}

/** Process shutdown: subscription stopped for good (no more "running" signal, one inspect per exec). */
export function arreterReadinessCache(): void {
  ferme = true;
  cache?.stopEvents();
}
