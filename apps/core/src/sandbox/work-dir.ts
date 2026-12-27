// SPDX-License-Identifier: MIT
/** apps/core/src/sandbox/work-dir.ts — work folder of an account's sandbox on this machine. */
import path from "node:path";

import { realpathLenient } from "@elpis/common";
import { config, safeSandboxName } from "@elpis/config";
import { WORK_SUBDIR } from "@elpis/sandbox/shared";

/** `P/work`, neither created nor migrated from the old flat layout (the tool host does both at first access). */
export function sandboxWorkDir(username: string | null, uid: number): string {
  return path.posix.join(
    realpathLenient(path.posix.join(config.SANDBOX_DIR, safeSandboxName(username || `user_${uid}`))),
    WORK_SUBDIR,
  );
}
