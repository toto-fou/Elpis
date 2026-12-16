// SPDX-License-Identifier: MIT
/** apps/core/test/routines/leader.test.ts — single scheduler leader (the 0.0.1 flock replaced by elpis.verrou.v1.1): exclusion between instances, with protocol v1.1 in another process and with a live 0.0.1 scheduler, shutdown, lost lock, old flock file, lock path. */
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
  existsSync,
  unlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { pythonDisponible, tenirParAutreProcessus } from "@elpis/locks/test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { leaderLockPath, flockHolder, ProcessLeader } from "../../src/routines/leader";

const PYTHON = pythonDisponible();
const PROC_LOCKS = existsSync("/proc/locks");

/** The 0.0.1 scheduler's lock (cron_lock.py: exclusive flock, bare PID) held by a Python process until it dies. */
async function cronLockPython(path: string): Promise<ChildProcess> {
  const code =
    "import fcntl, os, sys, time\nfd = open(sys.argv[1], 'a')\n" +
    "fcntl.flock(fd.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)\n" +
    "fd.seek(0)\nfd.truncate()\nfd.write(str(os.getpid()))\nfd.flush()\n" +
    "print(True, flush=True)\ntime.sleep(60)\n";
  const child = spawn(PYTHON as string, ["-c", code, path], {
    stdio: ["ignore", "pipe", "ignore"],
  });
  const [line] = (await once(child.stdout as NodeJS.ReadableStream, "data")) as [Buffer];
  expect(line.toString().trim()).toBe("True");
  return child;
}
let dir: string;
let lockFile: string;
const leaders: ProcessLeader[] = [];

function makeLeader(stopSignal?: AbortSignal): ProcessLeader {
  const m = new ProcessLeader({ lockPath: () => lockFile, stopSignal });
  leaders.push(m);
  return m;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "elpis-meneur-"));
  lockFile = join(dir, "cron.lock");
});

afterEach(async () => {
  for (const m of leaders.splice(0)) await m.release();
  rmSync(dir, { recursive: true, force: true });
});

describe("leader des planificateurs", () => {
  it("un seul leader à la fois ; re-sondé, il le reste ; rendu, un autre le devient", async () => {
    const a = makeLeader();
    const b = makeLeader();
    expect(await a.tryAcquire()).toBe(true);
    expect([await b.tryAcquire(), await a.tryAcquire(), a.held, b.held]).toEqual([false, true, true, false]);
    const content = JSON.parse(readFileSync(lockFile, "utf8")) as { pid: number; proc: string; v: number };
    expect([content.v, content.pid, content.proc]).toEqual([1, process.pid, a.processName]);
    await a.release();
    expect(existsSync(lockFile)).toBe(false);
    expect([a.held, await b.tryAcquire(), b.held]).toEqual([false, true, true]);
  });

  it("tentatives concurrentes d'une même instance : une seule prise", async () => {
    const a = makeLeader();
    expect(await Promise.all([a.tryAcquire(), a.tryAcquire(), a.tryAcquire()])).toEqual([true, true, true]);
    expect(makeLeader().held).toBe(false);
    expect(await makeLeader().tryAcquire()).toBe(false);
  });

  it("process en arrêt : leadership rendu dès l'annonce et refusé ensuite (`_is_draining`)", async () => {
    const controller = new AbortController();
    const a = makeLeader(controller.signal);
    expect(await a.tryAcquire()).toBe(true);
    controller.abort();
    expect(a.held).toBe(false);
    await a.release();
    expect(existsSync(lockFile)).toBe(false);
    expect([await a.tryAcquire(), a.held, existsSync(lockFile)]).toEqual([false, false, false]);
    expect(await makeLeader().tryAcquire()).toBe(true);
  });

  it("verrou repris par un autre process : détecté au tick suivant, leadership abandonné sans toucher au fichier de l'autre", async () => {
    const a = makeLeader();
    expect(await a.tryAcquire()).toBe(true);
    unlinkSync(lockFile);
    const b = makeLeader();
    expect(await b.tryAcquire()).toBe(true);
    const previous = readFileSync(lockFile, "utf8");
    expect([await a.tryAcquire(), a.held]).toEqual([false, false]);
    expect(readFileSync(lockFile, "utf8")).toBe(previous);
  });

  it("ancien fichier du verrou flock d'origine (un PID nu) : repris comme illisible", async () => {
    writeFileSync(lockFile, "12345");
    const old = Date.now() / 1000 - 60;
    utimesSync(lockFile, old, old);
    const a = makeLeader();
    expect(await a.tryAcquire()).toBe(true);
    expect((JSON.parse(readFileSync(lockFile, "utf8")) as { pid: number }).pid).toBe(process.pid);
  });

  it("même protocole v1.1 dans un autre processus : exclu tant qu'il vit, repris quand il meurt", async () => {
    const holder = await tenirParAutreProcessus(lockFile, join(dir, "compteur"), 30);
    try {
      const a = makeLeader();
      expect(await a.tryAcquire()).toBe(false);
      holder.tuer();
      await holder.fin;
      expect(await a.tryAcquire()).toBe(true);
    } finally {
      holder.tuer();
    }
  }, 60_000);
});

describe("planificateur 0.0.1 vivant sur le même fichier (flock)", () => {
  it.skipIf(PYTHON === null || !PROC_LOCKS)(
    "Python d'abord : la main lui reste tant qu'il vit ; mort, son fichier (PID nu) est repris une fois périmé",
    async () => {
      const py = await cronLockPython(lockFile);
      try {
        expect(await flockHolder(lockFile)).toBe(py.pid);
        const a = makeLeader();
        expect([await a.tryAcquire(), await a.tryAcquire(), a.held]).toEqual([false, false, false]);
        expect(readFileSync(lockFile, "utf8")).toBe(String(py.pid));
        py.kill("SIGKILL");
        await once(py, "exit");
        const old = Date.now() / 1000 - 60;
        utimesSync(lockFile, old, old);
        expect([await flockHolder(lockFile), await a.tryAcquire()]).toEqual([null, true]);
      } finally {
        py.kill("SIGKILL");
      }
    },
    60_000,
  );

  it.skipIf(PYTHON === null || !PROC_LOCKS)(
    "TS d'abord puis le planificateur 0.0.1 : la main est rendue au tick suivant sans toucher à son fichier",
    async () => {
      const a = makeLeader();
      expect(await a.tryAcquire()).toBe(true);
      const py = await cronLockPython(lockFile);
      try {
        expect([await a.tryAcquire(), a.held]).toEqual([false, false]);
        expect(readFileSync(lockFile, "utf8")).toBe(String(py.pid));
      } finally {
        py.kill("SIGKILL");
      }
    },
    60_000,
  );

  it("lecture de /proc/locks : prises FLOCK seules, attentes ignorées, absence = null", async () => {
    writeFileSync(lockFile, "1");
    const table = join(dir, "locks");
    writeFileSync(table, "1: POSIX  ADVISORY  WRITE 7 00:00:1 0 EOF\n");
    expect(await flockHolder(lockFile, table)).toBe(null);
    expect(await flockHolder(join(dir, "absent"), table)).toBe(null);
    expect(await flockHolder(lockFile, join(dir, "pas-de-table"))).toBe(null);
  });
});

describe("chemin du verrou", () => {
  const previous = { cron: process.env["CRON_LOCK_PATH"], root: process.env["ELPIS_RUNTIME_DIR"] };

  afterEach(() => {
    for (const [key, value] of [
      ["CRON_LOCK_PATH", previous.cron],
      ["ELPIS_RUNTIME_DIR", previous.root],
    ] as const)
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
  });

  it("CRON_LOCK_PATH, sinon ELPIS_RUNTIME_DIR/cron.lock, sinon le chemin historique", () => {
    delete process.env["CRON_LOCK_PATH"];
    delete process.env["ELPIS_RUNTIME_DIR"];
    expect(leaderLockPath()).toBe("/tmp/.elpis_cron.lock");
    process.env["ELPIS_RUNTIME_DIR"] = "/srv/run";
    expect(leaderLockPath()).toBe("/srv/run/cron.lock");
    process.env["CRON_LOCK_PATH"] = " /x/cron.lock ";
    expect(leaderLockPath()).toBe("/x/cron.lock");
  });
});
