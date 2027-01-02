// SPDX-License-Identifier: MIT
/** apps/toolhost/src/terminal/pty.ts — PTY of the host (terminal/pty.py): `docker exec -it` of the account's sandbox under node-pty, registry per (account, session), eviction, cleanup. */
import {
  bacDuCompte,
  callDocker,
  dockerBinary,
  containerName,
  decoderRemplace,
  isEntryAllowed,
  ENTRY_FORMAT,
  ACCOUNT_PATH,
  NPM_PREFIX,
  OWN_HOME,
  racineTravail,
  SYSTEM_PATH,
} from "@elpis/sandbox";
import { HttpError, isErrno, warnThrottled } from "@elpis/common";
import { envInt, safeSandboxName } from "@elpis/config";
import { usernameFor } from "@elpis/security";
import { writeSync } from "node:fs";
import { createRequire } from "node:module";

import type * as NodePtyModule from "node-pty";
import type { IPty } from "node-pty";

import type { Journal } from "../journal";
import { redactedCause } from "../redacted-cause";

export const DEFAULT_SID = "default";
export const MAX_SESSIONS_PER_USER = 4;
export const PTY_IDLE_TIMEOUT_S = 1800;
const TERM_RCFILE = "/tmp/.elpis-termrc";
export const TERM_BOOTSTRAP =
  "umask 0022; " +
  '{ echo \'[ -f "$HOME/.bashrc" ] && . "$HOME/.bashrc"\'; ' +
  "echo 'umask 0022'; } > " +
  TERM_RCFILE +
  " 2>/dev/null " +
  "&& exec /bin/bash --rcfile " +
  TERM_RCFILE +
  "; " +
  "exec /bin/bash";
/** The same with the start-up files of the image alone: HOME is then out of /work, where the assistant writes. */
const OWN_BOOTSTRAP = "umask 0022; exec /bin/bash";
export const PTY_EXEC_USER = "10001:10001";
const PATH_ENFANT = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";
/** Above 65 535 the winsize packing overflows: no resize. */
const TAILLE_MAX = 0xffff;
/** `docker exec -it` loses a SIGWINCH received during its startup: a size requested before its first output is sent again shortly after that output, then at 1 s and 3 s. */
const RATTRAPAGES_MS = [1_000, 3_000];
const APRES_PREMIERE_SORTIE_MS = 100;
/** Keystrokes waiting to be written to the master (the shell is not reading): beyond this, refused. */
const PLAFOND_ECRITURE = 1024 * 1024;
const REESSAI_ECRITURE_MS = 5;

const CONTAINER_NOT_READY = {
  error: "container_not_ready",
  message: "The Docker container is not started. Start it in your settings or with the init window.",
} as const;

/** Container state unreadable for now: nothing to restart. */
const CONTAINER_NOT_READY_INSPECTION = {
  error: "container_not_ready",
  message: "The sandbox does not answer for now. Try again in a moment.",
} as const;

/** Container from before an update: the restart recreates it. */
const CONTAINER_A_RELANCER = {
  error: "container_not_ready",
  message: "The sandbox must be restarted before a terminal can open. Restart it from your settings.",
} as const;

/** `PTY_MAX_PER_USER` (env, default: named sessions + 2): limit of live PTYs per account in this process. */
export function ptyMaxParCompte(env: NodeJS.ProcessEnv = process.env): number {
  return envInt(env, "PTY_MAX_PER_USER") ?? MAX_SESSIONS_PER_USER + 2;
}

/** `_build_pty_docker_cmd`: `docker exec -it` argv of the terminal, under the account's UID, with no root step; another `user` than the assistant's opens what is closed to it, and starts nothing it wrote. */
export function construireCommandePty(conteneur: string, user = PTY_EXEC_USER): string[] {
  const own = user !== PTY_EXEC_USER;
  return [
    "docker",
    "exec",
    "-it",
    "--user",
    user,
    "--workdir",
    "/work",
    "-e",
    "TERM=xterm-256color",
    "-e",
    "LANG=C.UTF-8",
    "-e",
    "LC_ALL=C.UTF-8",
    "-e",
    `PATH=${own ? SYSTEM_PATH : ACCOUNT_PATH}`,
    ...(own ? ["-e", `HOME=${OWN_HOME}`] : []),
    "-e",
    `NPM_CONFIG_PREFIX=${NPM_PREFIX}`,
    "-e",
    "GIT_CONFIG_COUNT=1",
    "-e",
    "GIT_CONFIG_KEY_0=safe.directory",
    "-e",
    "GIT_CONFIG_VALUE_0=*",
    conteneur,
    "/bin/sh",
    "-c",
    own ? OWN_BOOTSTRAP : TERM_BOOTSTRAP,
  ];
}

/** How to enter a sandbox: with `no-new-privileges` required (`hardened`), and under another user than the default when something is closed to the assistant. */
export interface SandboxEntry {
  readonly hardened: boolean;
  readonly user?: string;
}

/** Reader of a PTY: data, end of the shell, replacement by a more recent connection. */
export interface Consommateur {
  donnees(morceau: Buffer): void;
  fin(): void;
  remplace(): void;
}

/** Launch of a PTY (node-pty in production, replaceable in tests). */
export type LanceurPty = (fichier: string, args: string[], env: Record<string, string>) => IPty;

type NodePty = typeof NodePtyModule;
let nodePty: NodePty | null = null;

/** node-pty loaded at the first PTY (native module next to the bundle): a missing binary blocks only the terminal. */
export function chargerNodePty(): NodePty {
  nodePty ??= createRequire(import.meta.url)("node-pty") as NodePty;
  return nodePty;
}

/** node-pty internals read here: master fd (non-blocking) and read socket, destroyed before the fd is closed. */
interface PtyInterne {
  fd?: unknown;
  _socket?: { destroyed?: boolean };
}

/** Master closed or closing: no more calls on its fd (it may be reassigned). */
function maitreFerme(pty: IPty): boolean {
  return (pty as unknown as PtyInterne)._socket?.destroyed === true;
}

const lanceurNodePty: LanceurPty = (fichier, args, env) =>
  chargerNodePty().spawn(fichier, args, { name: "xterm-256color", cols: 80, rows: 24, env, encoding: null });

/** PTY state: the stream is read only while a consumer is attached and does not ask for a pause. */
export class Terminal {
  readonly uid: number;
  readonly sid: string;
  readonly racine: string;
  readonly conteneur: string;
  readonly pid: number;
  alive = true;
  sorti = false;
  lastIo = Date.now() / 1000;
  streamEpoch = 0;
  private readonly pty: IPty;
  private consommateur: Consommateur | null = null;
  private pression = false;
  private enPause = true;
  private readonly creeA = performance.now();
  private rattrapage = false;
  private sortieVue = false;
  private tailleEnAttente = false;
  private readonly attente: Buffer[] = [];
  private octetsEnAttente = 0;
  private reessai: NodeJS.Timeout | undefined;

  constructor(pty: IPty, uid: number, sid: string, racine: string, conteneur: string) {
    this.pty = pty;
    this.pid = pty.pid;
    this.uid = uid;
    this.sid = sid;
    this.racine = racine;
    this.conteneur = conteneur;
    pty.pause();
    pty.onData((d: string | Buffer) => {
      this.lastIo = Date.now() / 1000;
      if (!this.sortieVue) {
        this.sortieVue = true;
        if (this.tailleEnAttente) setTimeout(() => this.signalerTaille(), APRES_PREMIERE_SORTIE_MS).unref();
      }
      this.consommateur?.donnees(typeof d === "string" ? Buffer.from(d, "utf-8") : d);
    });
    pty.onExit(() => {
      this.sorti = true;
      const c = this.consommateur;
      this.consommateur = null;
      c?.fin();
    });
  }

  /** Attaches a reader (new epoch); the old one is told it is replaced. Returns the epoch, or -1 if the shell has already ended. */
  attacher(c: Consommateur): number {
    this.streamEpoch += 1;
    const ancien = this.consommateur;
    this.consommateur = c;
    this.pression = false;
    if (ancien !== null && ancien !== c) ancien.remplace();
    if (this.sorti) {
      this.consommateur = null;
      c.fin();
      return -1;
    }
    this.ajuster();
    return this.streamEpoch;
  }

  detacher(c: Consommateur): void {
    if (this.consommateur !== c) return;
    this.consommateur = null;
    this.ajuster();
  }

  /** Back-pressure from the current reader: reading suspended (the shell blocks as in a real terminal), then resumed. */
  pause(c: Consommateur, active: boolean): void {
    if (this.consommateur !== c) return;
    this.pression = active;
    this.ajuster();
  }

  private ajuster(): void {
    const pause = this.consommateur === null || this.pression || this.sorti;
    if (pause === this.enPause) return;
    this.enPause = pause;
    if (pause) this.pty.pause();
    else this.pty.resume();
  }

  /** Keystrokes to the shell: written at once to the non-blocking master, the rest kept (1 MiB at most); throws if the terminal is closed or saturated. */
  ecrire(octets: Buffer): void {
    if (this.sorti || !this.alive || maitreFerme(this.pty)) throw new Error("terminal closed");
    const fd = (this.pty as unknown as PtyInterne).fd;
    if (typeof fd !== "number") {
      this.pty.write(octets);
      this.lastIo = Date.now() / 1000;
      return;
    }
    if (this.octetsEnAttente + octets.length > PLAFOND_ECRITURE) throw new Error("terminal saturated");
    if (octets.length) {
      this.attente.push(octets);
      this.octetsEnAttente += octets.length;
    }
    this.lastIo = Date.now() / 1000;
    this.vider(fd);
  }

  /** Synchronous writes (non-blocking fd, never after it is closed); EAGAIN: retried shortly after. */
  private vider(fd: number): void {
    clearTimeout(this.reessai);
    this.reessai = undefined;
    while (this.attente.length) {
      if (this.sorti || maitreFerme(this.pty)) {
        this.attente.length = 0;
        this.octetsEnAttente = 0;
        return;
      }
      const tete = this.attente[0] as Buffer;
      let n: number;
      try {
        n = writeSync(fd, tete);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "EAGAIN") {
          this.reessai = setTimeout(() => this.vider(fd), REESSAI_ECRITURE_MS);
          this.reessai.unref();
        } else {
          this.attente.length = 0;
          this.octetsEnAttente = 0;
        }
        return;
      }
      this.octetsEnAttente -= n;
      if (n < tete.length) this.attente[0] = tete.subarray(n);
      else this.attente.shift();
    }
  }

  /** `TIOCSWINSZ` then SIGWINCH; a size outside `unsigned short` is ignored, like the failure of `struct.pack`. */
  redimensionner(lignes: number, colonnes: number): void {
    if (lignes > TAILLE_MAX || colonnes > TAILLE_MAX || this.sorti || maitreFerme(this.pty)) return;
    try {
      this.pty.resize(colonnes, lignes);
    } catch (e) {
      // a PTY closing under us must not throw into the caller
      warnThrottled("terminal: resizing the PTY", redactedCause(e));
      return;
    }
    this.signalerTaille();
    if (!this.sortieVue) this.tailleEnAttente = true;
    const age = performance.now() - this.creeA;
    if (this.rattrapage || age >= (RATTRAPAGES_MS.at(-1) ?? 0)) return;
    this.rattrapage = true;
    for (const d of RATTRAPAGES_MS) setTimeout(() => this.signalerTaille(), Math.max(0, d - age)).unref();
  }

  /** SIGWINCH to the docker client (which reads the size again) as long as the shell is alive. */
  private signalerTaille(): void {
    if (this.sorti || maitreFerme(this.pty)) return;
    try {
      process.kill(this.pid, "SIGWINCH");
    } catch (e) {
      if (!isErrno(e, "ESRCH")) warnThrottled("terminal: signalling the window size", redactedCause(e));
    }
  }

  /** `_kill_terminal`: SIGKILL of the docker client; node-pty closes the master and reaps the child. */
  tuer(): void {
    this.alive = false;
    clearTimeout(this.reessai);
    this.attente.length = 0;
    this.octetsEnAttente = 0;
    if (!this.sorti && !maitreFerme(this.pty)) this.pty.kill("SIGKILL");
  }
}

/** `_terminals` and its lock: one PTY per (account, session), created at most once at a time. */
export class Terminaux {
  private readonly table = new Map<string, Terminal>();
  private readonly enCreation = new Map<string, Promise<Terminal>>();
  /** Generations of the stops (key, account, all): a creation started before a stop that targets it is abandoned. */
  private generation = 0;
  private readonly generationsCompte = new Map<number, number>();
  private readonly generationsCle = new Map<string, number>();
  private readonly journal: Journal;
  private readonly lanceur: LanceurPty;
  private readonly maxParCompte: number;
  private readonly reconcilier: (uid: number, username: string) => Promise<SandboxEntry>;

  constructor(o: {
    journal: Journal;
    lanceur?: LanceurPty;
    maxParCompte?: number;
    reconcilier?: (uid: number, username: string) => Promise<SandboxEntry>;
  }) {
    this.journal = o.journal;
    this.lanceur = o.lanceur ?? lanceurNodePty;
    this.maxParCompte = o.maxParCompte ?? ptyMaxParCompte();
    this.reconcilier = o.reconcilier ?? reconcilierBac;
  }

  private static cle(uid: number, sid: string): string {
    return `${uid}\0${sid}`;
  }

  get taille(): number {
    return this.table.size;
  }

  /** Live PTYs of an account (tests, diagnostics). */
  duCompte(uid: number): Terminal[] {
    return [...this.table.values()].filter((t) => t.uid === uid);
  }

  /** `_get_or_create_terminal`: existing PTY if its shell is alive, otherwise a new one (503 if the container is not running). */
  async obtenir(uid: number, sid: string = DEFAULT_SID): Promise<Terminal> {
    const cle = Terminaux.cle(uid, sid);
    const deja = this.table.get(cle);
    if (deja !== undefined) {
      if (deja.alive && !deja.sorti) return deja;
      deja.tuer();
      this.table.delete(cle);
    }
    const encours = this.enCreation.get(cle);
    if (encours !== undefined) return encours;
    const creation = this.creer(uid, sid, cle).finally(() => this.enCreation.delete(cle));
    this.enCreation.set(cle, creation);
    return creation;
  }

  private marque(uid: number, cle: string): string {
    return `${this.generation}/${this.generationsCompte.get(uid) ?? 0}/${this.generationsCle.get(cle) ?? 0}`;
  }

  private async creer(uid: number, sid: string, cle: string): Promise<Terminal> {
    const marque = this.marque(uid, cle);
    const nom = await usernameFor(uid);
    const racine = await racineTravail(nom);
    const conteneur = containerName(safeSandboxName(nom));
    if (!(await enMarche(conteneur))) throw new HttpError(503, { ...CONTAINER_NOT_READY });
    let bac: SandboxEntry;
    try {
      bac = await this.reconcilier(uid, nom);
    } catch (e) {
      this.journal.warn(
        `[pty] terminal refused in ${conteneur}: container not brought up to date (${e instanceof Error ? e.message : String(e)})`,
      );
      throw new HttpError(503, { ...CONTAINER_NOT_READY });
    }
    const sure = await entreeSure(conteneur, bac.hardened);
    if (sure !== true) {
      this.journal.warn(
        `[pty] terminal refused in ${conteneur}: ` +
          `${sure === null ? "inspection impossible" : "container to restart (options from before the update, or overridden)"}`,
      );
      throw new HttpError(503, {
        ...(sure === null ? CONTAINER_NOT_READY_INSPECTION : CONTAINER_A_RELANCER),
      });
    }
    if (this.marque(uid, cle) !== marque) throw new Error("terminal closed while it was created");
    const argv = construireCommandePty(conteneur, bac.user);
    const mien = this.duCompte(uid);
    if (mien.length >= this.maxParCompte) {
      const victime = mien.reduce((a, b) => (b.lastIo < a.lastIo ? b : a));
      this.journal.info(
        `[pty] user cap reached (uid=${uid}, ${mien.length} PTYs) → eviction ${victime.sid.slice(0, 8)}`,
      );
      victime.tuer();
      this.table.delete(Terminaux.cle(uid, victime.sid));
    }
    const pty = this.lanceur(dockerBinary(), argv.slice(1), {
      PATH: PATH_ENFANT,
      TERM: "xterm-256color",
      HOME: "/tmp",
    });
    const t = new Terminal(pty, uid, sid, racine, conteneur);
    this.table.set(cle, t);
    return t;
  }

  /** `_terminals.pop((uid, sid))` then `_kill_terminal`; true if a PTY was killed. */
  tuerSession(uid: number, sid: string): boolean {
    const cle = Terminaux.cle(uid, sid);
    if (this.enCreation.has(cle)) this.generationsCle.set(cle, (this.generationsCle.get(cle) ?? 0) + 1);
    const t = this.table.get(cle);
    if (t === undefined) return false;
    this.table.delete(cle);
    t.tuer();
    return true;
  }

  /** `kill_user_terminals`: all the PTYs of the account (4001 from the relay, revocation). */
  tuerDuCompte(uid: number): number {
    this.generationsCompte.set(uid, (this.generationsCompte.get(uid) ?? 0) + 1);
    const tues = this.duCompte(uid).filter((t) => this.tuerSession(uid, t.sid)).length;
    if (tues) this.journal.info(`[PTY] revocation uid=${uid}: ${tues} terminal(s) killed.`);
    return tues;
  }

  /** `shutdown_all_terminals`. */
  tuerTout(): number {
    this.generation += 1;
    const tous = [...this.table.values()];
    this.table.clear();
    for (const t of tous) t.tuer();
    if (tous.length) this.journal.info(`[PTY] Shutdown: ${tous.length} terminal(s) closed.`);
    return tous.length;
  }

  /** `_cleanup_idle_terminals` (PTY only): inactive for more than 30 min. */
  nettoyerInactifs(maintenant = Date.now() / 1000): number {
    let tues = 0;
    for (const t of [...this.table.values()]) {
      if (t.lastIo && maintenant - t.lastIo > PTY_IDLE_TIMEOUT_S && this.tuerSession(t.uid, t.sid)) tues += 1;
    }
    if (tues)
      this.journal.info(
        `[PTY] ${tues} inactive terminal(s) closed (>${Math.floor(PTY_IDLE_TIMEOUT_S / 60)}min).`,
      );
    return tues;
  }
}

/** `docker inspect --format {{.State.Running}}` (5 s): only "true" counts; missing binary or timeout: stopped. */
async function enMarche(conteneur: string): Promise<boolean> {
  try {
    const r = await callDocker(["inspect", "--format", "{{.State.Running}}", conteneur], 5_000);
    return r.code === 0 && decoderRemplace(r.output).trim().toLowerCase() === "true";
  } catch (e) {
    warnThrottled("terminal: inspecting the container state", redactedCause(e));
    return false;
  }
}

/** Account's container brought up to date with the settings (sudo, image, network) before entering it. */
async function reconcilierBac(uid: number, username: string): Promise<SandboxEntry> {
  const bac = await bacDuCompte(uid, username);
  await bac.ensureRunning();
  const user = bac.ownUser();
  return { hardened: bac.hardened, ...(user === bac.accountUser() ? {} : { user }) };
}

/** Direct entry allowed in this container (`isEntryAllowed` of @elpis/sandbox; `durci`: no-new-privileges required); `null`: inspection impossible. */
async function entreeSure(conteneur: string, durci: boolean): Promise<boolean | null> {
  try {
    const r = await callDocker(["inspect", "--format", ENTRY_FORMAT, conteneur], 5_000);
    return r.code === 0 ? isEntryAllowed(decoderRemplace(r.output), PTY_EXEC_USER, durci) : null;
  } catch (e) {
    warnThrottled("terminal: inspecting the container entry rules", redactedCause(e));
    return null;
  }
}
