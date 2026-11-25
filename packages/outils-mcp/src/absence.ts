// SPDX-License-Identifier: MIT
/** packages/outils-mcp/src/absence.ts — traces a filesystem failure unless it only means "nothing there". */
import { isErrno, warnThrottled } from "@elpis/common";

/** Silent for a missing path (ENOENT/ENOTDIR), a throttled warning for any other filesystem failure. */
export function warnUnlessAbsent(label: string, e: unknown): void {
  if (isErrno(e, "ENOENT") || isErrno(e, "ENOTDIR")) return;
  warnThrottled(label, e);
}
