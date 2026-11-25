// SPDX-License-Identifier: MIT
/** packages/securite/src/fsync-directory.ts — durable directory entry after a file creation or rename. */
import { closeSync, fsyncSync, openSync } from "node:fs";

import { bestEffort } from "@elpis/common";

import { errnoIn } from "./trace";

// Platforms that cannot open or fsync a directory report these codes; anything else (EIO…) is a durability warning.
const UNSUPPORTED = errnoIn("EACCES", "EPERM", "EINVAL", "EISDIR", "ENOSYS", "ENOTSUP");

/** Makes a directory entry durable; a platform that cannot do it is traced at debug, a real I/O failure as a warning. */
export function fsyncDirectory(dir: string): void {
  const fd = bestEffort("securite: open of a directory for fsync", () => openSync(dir, "r"), UNSUPPORTED);
  if (fd === undefined) return;
  try {
    bestEffort("securite: fsync of a directory", () => fsyncSync(fd), UNSUPPORTED);
  } finally {
    closeSync(fd);
  }
}
