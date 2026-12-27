// SPDX-License-Identifier: MIT
/** apps/core/src/admin/sandbox-set-aside.ts — sandbox of an account seen from the console: its usage (`sandbox_usage_bytes`), and its folder set aside with the account's memory when the account is deleted, then restored or deleted. */
import { rename } from "node:fs/promises";
import path from "node:path";

import { bestEffort, realpathLenient } from "@elpis/common";
import {
  messageSuppression,
  mettreBacDeCote,
  nomMisDeCote,
  remettreBacMisDeCote,
  supprimerBacMisDeCote,
  WORK_SUBDIR,
} from "@elpis/sandbox/shared";
import { config, safeSandboxName } from "@elpis/config";
import { deleteEntryUnder } from "@elpis/security";

import { journal } from "../journal";
import { safeUsername } from "../memory/portee";
import type { SandboxPort } from "../sandbox";

const log = journal("admin");

const DELETION_ERROR = "The sandbox folder could not be deleted: the detail is in the server log.";

/** Detail in the server log, generic message for the console. */
function deletionFailure(e: unknown): string {
  log.warn(`[admin] sandbox folder not removed: ${messageSuppression(e)}`);
  return DELETION_ERROR;
}

/** `_sandbox_size_bytes`, `sandbox_usage_bytes`: shared with the tool host (@elpis/sandbox). */
export { oublierOccupations, sandboxUsageBytes, tailleBac } from "@elpis/sandbox/shared";

/** Kept sandbox and memory of a deleted account: set aside (`.supprime-<uid>-<stamp>`), then restored or deleted together. */
export interface SetAsideSandbox {
  /** Local sandbox, remote host then memory put back under the name of the account (the deletion failed); the first error is thrown. */
  restore(): Promise<void>;
  /** Folders set aside (sandbox and memory) deleted, locally and on the host; `[deleted, error]`, all attempted. */
  discard(): Promise<[boolean, string | null]>;
}

/** `from` renamed to `to` if it exists; true when it was renamed. */
async function renameIfPresent(from: string, to: string): Promise<boolean> {
  try {
    await rename(from, to);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw e;
  }
}

/** Memory of the account (`<MEMORY_DIR>/<account>`) and its name set aside under the stamp; `null` when it lives in the sandboxes folder, where it follows `P`. */
function setAsideMemory(uid: number, username: string, stamp: number): [string, string] | null {
  if (config.MEMORY_DIR === config.SANDBOX_DIR) return null;
  return [
    path.posix.join(config.MEMORY_DIR, safeUsername(username)),
    path.posix.join(config.MEMORY_DIR, nomMisDeCote(uid, stamp)),
  ];
}

/** Container removed, then `P` and the snapshots of the name (of this machine, by its tool host when it alone writes the sandboxes folder, then those of the remote host) and the memory of the account renamed out of reach of account names; a failure puts back what was in place and throws. */
export async function setAsideAccountSandbox(
  uid: number,
  username: string,
  port?: SandboxPort,
): Promise<SetAsideSandbox> {
  const root = realpathLenient(config.SANDBOX_DIR);
  const safeName = safeSandboxName(username);
  const stamp = Date.now();
  const memory = setAsideMemory(uid, username, stamp);
  await port?.removeContainer(uid, username, path.posix.join(root, safeName, WORK_SUBDIR));
  const remote = (await port?.remoteHostOf?.(uid)) ?? null;
  const here = (await port?.hostHere?.()) ?? null;
  const restoreHere = async (): Promise<void> => {
    if (here === null) await remettreBacMisDeCote(root, safeName, uid, stamp);
    else await port?.restoreOnHost?.(here, uid, username, stamp);
  };
  const restoreRemote = async (): Promise<void> => {
    if (remote !== null) await port?.restoreOnHost?.(remote, uid, username, stamp);
  };
  const restoreMemory = async (): Promise<void> => {
    if (memory !== null) await renameIfPresent(memory[1], memory[0]);
  };
  if (here === null) await mettreBacDeCote(root, safeName, uid, stamp);
  else await port?.setAsideOnHost?.(here, uid, username, stamp);
  try {
    if (remote !== null) await port?.setAsideOnHost?.(remote, uid, username, stamp);
  } catch (e) {
    await bestEffort("[admin] sandbox restore after failed set-aside", restoreHere);
    throw e;
  }
  try {
    if (memory !== null) await renameIfPresent(memory[0], memory[1]);
  } catch (e) {
    for (const step of [restoreRemote, restoreHere])
      await bestEffort("[admin] sandbox restore after failed set-aside", step);
    throw e;
  }
  return {
    async restore() {
      const errors: unknown[] = [];
      for (const step of [restoreHere, restoreRemote, restoreMemory])
        await step().catch((e: unknown) => errors.push(e));
      if (errors.length > 0) throw errors[0];
    },
    async discard() {
      let remoteDeleted: boolean | null = null;
      let error: string | null = null;
      try {
        if (remote !== null)
          remoteDeleted = (await port?.discardOnHost?.(remote, uid, username, stamp)) ?? null;
      } catch (e) {
        error = deletionFailure(e);
      }
      let localDeleted = false;
      let localError: string | null = null;
      if (here === null)
        [localDeleted, localError] = await supprimerBacMisDeCote(
          root,
          uid,
          stamp,
          port ? (workDir) => port.purgeWork(uid, username, workDir, stamp) : undefined,
        );
      else
        try {
          localDeleted = (await port?.discardOnHost?.(here, uid, username, stamp)) === true;
        } catch (e) {
          localError = deletionFailure(e);
        }
      let memoryError: string | null = null;
      try {
        if (memory !== null) await deleteEntryUnder(memory[1]);
      } catch (e) {
        memoryError = deletionFailure(e);
      }
      if (localError !== null) localError = DELETION_ERROR;
      const failure = error ?? localError ?? memoryError;
      return [failure === null && (remoteDeleted === true || localDeleted), failure];
    },
  };
}
