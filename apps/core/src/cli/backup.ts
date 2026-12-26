// SPDX-License-Identifier: MIT
/** apps/core/src/cli/backup.ts — `./elpis backup`: console archive built in backups/ (or written to standard output, ELPIS_SAUVEGARDE_SUR_SORTIE=1), /work read by the tool host; code 1 without the database, 3 if some data could not be read. */
import {
  chmodSync,
  closeSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readSync,
  renameSync,
  rmSync,
  writeSync,
} from "node:fs";
import path from "node:path";

import { readableSize, statIfPresent } from "@elpis/common";
import { config } from "@elpis/config";
import type { BackupStep } from "@elpis/contracts";
import type { Base } from "@elpis/db";

import { remplacerBase } from "../base";
import { installerMetriquesBoucle } from "../loop/ports";
import { logMetric } from "../observability/metriques-evenements";
import {
  backupIncomplete,
  setWorkPort,
  buildFolder,
  isBackupScope,
  makeBackupZip,
  SCOPES,
} from "../ops/backup";
import type { WorkPort, BackupScope, BackupProgress } from "../ops/backup";
import { toolHostWorkPort } from "../ops/tool-host-work";
import { LecteurZip } from "../ops/zip-disque";
import { helpExit, parseCommandLine, usageExit } from "./arguments";
import type { CommandText, Exit } from "./arguments";
import { baseALaDemande, journalCli, sortieArguments, sortiesProcessus } from "./commun";
import type { Sorties } from "./commun";
import type { RetainAudit } from "./log-cli";

const USAGE = "./elpis backup [-h] [--dest DEST] [{full,db,sandboxes}]";

export const BACKUP_HELP: CommandText = {
  prog: "./elpis backup",
  usage: USAGE,
  help:
    `usage: ${USAGE}\n\nBackup of the instance (zip archive).\n\npositional arguments:\n  ` +
    "{full,db,sandboxes}\n\noptions:\n  -h, --help            show this help message and exit\n  --dest " +
    "DEST           destination folder (default: backups/ in the data folder)\n",
};

/** `./elpis backup [--dest DEST] [scope]`: scope and destination, or the help / usage error to print. */
export function parseBackupLine(argv: readonly string[]): { scope: BackupScope; dest: string | null } | Exit {
  const parsed = parseCommandLine(argv, { dest: { type: "string" } });
  if ("error" in parsed) return usageExit(BACKUP_HELP, parsed.error);
  if (parsed.values["help"] === true) return helpExit(BACKUP_HELP);
  const [scope = "full", ...extra] = parsed.positionals;
  if (extra.length) return usageExit(BACKUP_HELP, `unrecognized arguments: ${extra.join(" ")}`);
  if (!isBackupScope(scope))
    return usageExit(
      BACKUP_HELP,
      `argument scope: invalid choice: '${scope}' (choose from ${SCOPES.join(", ")})`,
    );
  const dest = parsed.values["dest"];
  return { scope, dest: typeof dest === "string" ? dest : null };
}

/** Archive `file` copied to the descriptor `fd` (standard output: root receives it with one account per service). */
function copyTo(file: string, fd: number): void {
  const source = openSync(file, "r");
  try {
    const b = Buffer.allocUnsafe(1 << 20);
    for (let n = readSync(source, b); n > 0; n = readSync(source, b)) {
      for (let done = 0; done < n;) done += writeSync(fd, b, done, n - done);
    }
  } finally {
    closeSync(source);
  }
}

const STEP_LABELS: Readonly<Record<BackupStep, string>> = {
  database: "database",
  user_db: "user_db",
  images: "generated images",
  sandboxes: "sandboxes",
  work: "/work",
  skins: "skins",
  skills: "skills",
  security_log: "security log",
  end: "end of the archive",
};

/** Progress on stderr: on a terminal one line rewritten every second, otherwise (logs of `./elpis upgrade`) one line every 30 s. */
function progressPrinter(
  s: Sorties,
  terminal: boolean,
  now: () => number = Date.now,
): { follow: (p: BackupProgress) => void; finish: () => void } {
  const start = now();
  const interval = terminal ? 1000 : 30_000;
  let last = start;
  let printed = false;
  return {
    follow: (p) => {
      const t = now();
      if (t - last < interval) return;
      last = t;
      const part = p.account === null ? STEP_LABELS[p.step] : `${STEP_LABELS[p.step]} of ${p.account}`;
      const line = `Backup: ${part}, files ${p.files}, ${readableSize(p.bytes)} read (${Math.round((t - start) / 1000)} s)`;
      s.erreur(terminal ? `\r\x1b[K${line}` : `${line}\n`);
      printed = true;
    },
    finish: () => {
      if (terminal && printed) s.erreur("\n");
    },
  };
}

interface BackupDeps {
  readonly outputs?: Sorties;
  /** Progress lines rewritten in place (default: stderr is a terminal); `now` for tests. */
  readonly terminal?: boolean;
  readonly now?: () => number;
  /** Database of the instance; default: the configured one, opened at first use. */
  readonly base?: Base;
  /** Accounts' /work; default: the tool host of each account's sandbox. */
  readonly workPort?: WorkPort;
  /** Details of the security log line (`cli.backup`). */
  readonly recordAudit?: RetainAudit;
  /** Archive built in the temporary folder, then written to this descriptor (standard output: 1); default: 1 if `ELPIS_SAUVEGARDE_SUR_SORTIE=1`. */
  readonly outputFd?: number;
}

/** Path of the archive on stdout, skipped files on stderr. */
export async function runBackup(argv: readonly string[], deps: BackupDeps = {}): Promise<number> {
  const s = deps.outputs ?? sortiesProcessus;
  const parsed = parseBackupLine(argv);
  if ("code" in parsed) return sortieArguments(parsed, s);
  const { scope } = parsed;
  deps.recordAudit?.({ scope });
  // One account per service: ./elpis (root) receives the archive on standard output and stores it in backups/, which this account cannot write.
  const outputFd = deps.outputFd ?? (process.env["ELPIS_SAUVEGARDE_SUR_SORTIE"] === "1" ? 1 : null);
  const toOutput = outputFd !== null;
  const rawDest = parsed.dest;
  const dest = toOutput
    ? mkdtempSync(path.posix.join(buildFolder(), "elpis-sauvegarde-"))
    : typeof rawDest === "string" && rawDest
      ? rawDest
      : path.posix.join(config.DATA_DIR, "backups");
  if (!statIfPresent(dest)?.isDirectory()) {
    mkdirSync(dest, { recursive: true });
    chmodSync(dest, 0o700);
  }
  const opened = deps.base ? null : baseALaDemande();
  const base = deps.base ?? (opened as { base: Base }).base;
  const journal = journalCli();
  const metrics: Promise<void>[] = [];
  installerMetriquesBoucle((type, value, tags, userId) => {
    const p = logMetric(base, type, value, tags, userId);
    metrics.push(p);
    return p;
  });
  remplacerBase(base);
  setWorkPort(deps.workPort ?? toolHostWorkPort(base, journal));
  const progress = progressPrinter(s, deps.terminal ?? process.stderr.isTTY === true, deps.now);
  try {
    const { file, name } = await makeBackupZip(base, scope, {
      folder: dest,
      journal,
      onProgress: progress.follow,
    }).finally(progress.finish);
    const target = path.posix.join(dest, name);
    renameSync(file, target);
    const zf = await LecteurZip.ouvrir(target);
    let names: string[];
    try {
      names = zf.membres.map((m) => m.nom);
      if (names.includes("backup-warnings.txt"))
        s.erreur((await zf.lireNom("backup-warnings.txt")).toString("utf8"));
    } finally {
      await zf.fermer();
    }
    if (outputFd !== null) copyTo(target, outputFd);
    else s.sortie(`${target}\n`);
    if ((scope === "full" || scope === "db") && !names.some((n) => n.startsWith("db/"))) {
      s.erreur("incomplete backup: the database is not in it\n");
      return 1;
    }
    if (backupIncomplete(name)) {
      s.erreur("incomplete backup: some data could not be read (listed above)\n");
      return 3;
    }
    return 0;
  } finally {
    await Promise.allSettled(metrics);
    installerMetriquesBoucle(null);
    setWorkPort(null);
    remplacerBase(undefined);
    await opened?.fermer();
    if (toOutput) rmSync(dest, { recursive: true, force: true });
  }
}
