// SPDX-License-Identifier: MIT
/** apps/core/src/cli/log-cli.ts — security log line of an `./elpis` command (backup, database, log verification), never changing its exit code. */
import { existsSync } from "node:fs";
import { userInfo } from "node:os";

import {
  stopAudit,
  auditEvent,
  configureAudit,
  auditKeyRequired,
  defaultAuditDir,
  defaultAuditKeyPath,
  startAudit,
} from "@elpis/security";

/** Details of the line to write; `action` sets it when the command only knows it after parsing its arguments. */
export type RetainAudit = (details: Record<string, unknown>, action?: string) => void;

interface CliAuditSettings {
  env?: NodeJS.ProcessEnv;
  /** System account that ran the command (default: `SUDO_USER`, else the current account). */
  osUser?: string;
}

/** Writes the command's event (service `cli`, no application account), never into a folder to create (it would be root's); a failure is told on stderr, the exit code does not change. */
function writeEvent(
  action: string,
  details: Record<string, unknown>,
  code: number,
  r: CliAuditSettings,
): void {
  try {
    const env = r.env ?? process.env;
    const dir = defaultAuditDir(env, existsSync);
    if (!existsSync(dir)) {
      process.stderr.write(
        `journal de sécurité : ${dir} absent, ligne ${action} non écrite (sudo ./elpis audit setup)\n`,
      );
      return;
    }
    configureAudit({
      service: "cli",
      auditDir: dir,
      hmacKeyPath: defaultAuditKeyPath(env),
      cleRequise: auditKeyRequired(env),
    });
    startAudit();
    auditEvent({
      userId: null,
      username: null,
      action,
      outcome: code === 0 ? "success" : "failure",
      details: { ...details, os_user: r.osUser ?? (env["SUDO_USER"] || userInfo().username) },
    });
    stopAudit();
  } catch (e) {
    // the audit does not change the exit code, but its failure is told
    process.stderr.write(
      `journal de sécurité : ligne ${action} non écrite (${e instanceof Error ? e.name : "erreur"}) ; voir ./elpis doctor\n`,
    );
  }
}

/** Runs the command; if it declared its details (`retain`), an `action` line (or the one given to `retain`) is written afterwards, outcome from the exit code. */
export async function withCliAudit(
  action: string | null,
  run: (retain: RetainAudit) => Promise<number>,
  r: CliAuditSettings = {},
): Promise<number> {
  const record: { action: string | null; details: Record<string, unknown> | null } = {
    action,
    details: null,
  };
  const retain: RetainAudit = (d, a) => {
    record.details = { ...record.details, ...d };
    if (a !== undefined) record.action = a;
  };
  let code = 1;
  try {
    code = await run(retain);
    return code;
  } finally {
    if (record.details !== null && record.action !== null) writeEvent(record.action, record.details, code, r);
  }
}
