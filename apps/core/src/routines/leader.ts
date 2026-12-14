// SPDX-License-Identifier: MIT
/** apps/core/src/routines/leader.ts — a single active scheduler across processes (scheduling/cron_lock.py): elpis.verrou.v1.1 lock taken without waiting, held with a heartbeat, re-probed every tick, released as soon as shutdown is announced; a live `flock` from cron_lock.py on the same file keeps the lead. */
import { randomBytes } from "node:crypto";
import { readFile, stat } from "node:fs/promises";

import { bestEffort, estErreurAnnulation, isErrno, warnThrottled } from "@elpis/common";
import { nomProcessus, VerrouFichier } from "@elpis/locks";

import { journal } from "../journal";
import { cheminExecution } from "../llm/acces-moteurs";

const log = journal("routines");

/** `runtime_path("cron.lock", "CRON_LOCK_PATH", "/tmp/.elpis_cron.lock")`, read again at every attempt. */
export function leaderLockPath(): string {
  return cheminExecution("cron.lock", "CRON_LOCK_PATH", "/tmp/.elpis_cron.lock");
}

/** I/O error: the lock attempt fails without throwing. */
function isSystemError(e: unknown): boolean {
  return e instanceof Error && typeof (e as { code?: unknown }).code === "string";
}

const hex2 = (n: bigint): string => n.toString(16).padStart(2, "0");

/** PID of the holder of a `flock` on this file, read from /proc/locks; `null` otherwise or outside Linux. */
export async function flockHolder(path: string, table = "/proc/locks"): Promise<number | null> {
  const read = await bestEffort(
    "[CRON] read flock holder",
    async () => {
      const st = await stat(path, { bigint: true });
      const major = ((st.dev >> 8n) & 0xfffn) | ((st.dev >> 32n) & ~0xfffn);
      const minor = (st.dev & 0xffn) | ((st.dev >> 12n) & ~0xffn);
      return { key: `${hex2(major)}:${hex2(minor)}:${st.ino}`, lines: await readFile(table, "utf8") };
    },
    (e) => isErrno(e, "ENOENT") || isErrno(e, "EACCES"),
  );
  if (read === undefined) return null;
  const { key, lines } = read;
  for (const line of lines.split("\n")) {
    const fields = line.trim().split(/\s+/);
    if (fields[1] === "FLOCK" && fields[5] === key) return Number(fields[4]);
  }
  return null;
}

interface LeaderOptions {
  /** Lock path, read again at every attempt (default: `leaderLockPath`). */
  readonly lockPath?: () => string;
  /** Process shutdown: leadership is released and refused as soon as it is raised (`_is_draining`). */
  readonly stopSignal?: AbortSignal;
}

/** Process leader: shared by the routine scheduler and the maintenance tasks (same file as cron_lock.py, protocol v1.1). */
export class ProcessLeader {
  private lock: VerrouFichier | null = null;
  private pending: Promise<boolean> | null = null;
  private readonly lockPath: () => string;
  private readonly stopSignal: AbortSignal | undefined;
  private flockReported = false;
  /** Release in progress: a concurrent call (announced shutdown, then `stop`) waits for it instead of returning before it. */
  private releasing: Promise<void> = Promise.resolve();
  /** `proc` written in the lock: recognizes our hold when read back. */
  readonly processName = `${nomProcessus()} meneur ${randomBytes(4).toString("hex")}`;

  constructor(options: LeaderOptions = {}) {
    this.lockPath = options.lockPath ?? leaderLockPath;
    this.stopSignal = options.stopSignal;
    this.stopSignal?.addEventListener(
      "abort",
      () =>
        void this.release().catch((e: unknown) => log.warn({ err: e }, "[CRON] verrou de leader non rendu")),
      { once: true },
    );
  }

  /** `is_cron_leader`: read only, no attempt to take the lock. */
  get held(): boolean {
    return this.lock !== null;
  }

  /** `try_acquire_cron_lock`: true if this process is (or becomes) the leader; one attempt at a time. */
  tryAcquire(): Promise<boolean> {
    this.pending ??= this.attempt().finally(() => {
      this.pending = null;
    });
    return this.pending;
  }

  /** `release_cron_lock`: the lock is removed only if it still holds our bytes. */
  release(): Promise<void> {
    const v = this.lock;
    this.lock = null;
    if (v === null) return this.releasing;
    const p = this.releasing.then(() => v.rendre());
    this.releasing = p.then(
      () => undefined,
      (e: unknown) => {
        if (!estErreurAnnulation(e)) warnThrottled("[CRON] release leader lock", e);
      },
    );
    return p;
  }

  private async attempt(): Promise<boolean> {
    if (this.stopSignal?.aborted) {
      await this.release();
      return false;
    }
    if (this.lock !== null) {
      if (await this.stillOurs(this.lock.chemin)) return true;
      log.warn("[CRON] verrou de leader repris par un autre process : nouvelle élection");
      await this.release();
    }
    const path = this.lockPath();
    const pid = await flockHolder(path);
    if (pid !== null) {
      if (!this.flockReported)
        log.warn(
          `[CRON] ${path} tenu par flock (PID ${pid}, cron_lock.py d'un process Python) : leadership laissé`,
        );
      this.flockReported = true;
      return false;
    }
    this.flockReported = false;
    const v = new VerrouFichier(path, { battement: true, processus: this.processName });
    try {
      if (!(await v.essayer())) return false;
    } catch (e) {
      if (isSystemError(e)) return false;
      throw e;
    }
    if (this.stopSignal?.aborted) {
      await v.rendre();
      return false;
    }
    this.lock = v;
    log.info(`[CRON] Ce process (PID ${process.pid}) est le leader cron.`);
    return true;
  }

  /** Does the file still hold our lock (pid and `proc`)? A read failure other than a missing file removes nothing. */
  private async stillOurs(path: string): Promise<boolean> {
    let raw: string;
    try {
      raw = await readFile(path, "utf8");
    } catch (e) {
      return (e as { code?: unknown }).code !== "ENOENT";
    }
    try {
      const c = JSON.parse(raw) as { pid?: unknown; proc?: unknown };
      return c.pid === process.pid && c.proc === this.processName;
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e;
      return false;
    }
  }
}

let currentLeader: ProcessLeader | null = null;

/** Set by the main composition: the process's single leader (maintenance and backups will line up behind it, B1-34). */
export function installLeader(m: ProcessLeader | null): void {
  currentLeader = m;
}

export function processLeader(): ProcessLeader | null {
  return currentLeader;
}
