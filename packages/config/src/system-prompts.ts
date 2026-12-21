// SPDX-License-Identifier: MIT
/** packages/config/src/system-prompts.ts — shipped system prompts (`apps/core/systems`) and their console overrides (`user_db/systems`): a shipped prompt is read from its override when one exists. */
import { lstatSync } from "node:fs";
import path from "node:path";

import { isErrno, warnThrottled } from "@elpis/common";

interface PromptFolders {
  readonly shipped: string;
  readonly overrides: string;
}

/** The prompt folder shipped with the code and the console override folder of the instance's data. */
export function promptFolders(c: { PROJECT_ROOT: string; DATA_DIR: string }): PromptFolders {
  return {
    shipped: path.join(c.PROJECT_ROOT, "apps/core/systems"),
    overrides: path.join(c.DATA_DIR, "user_db/systems"),
  };
}

/** File a prompt is read from: for a file of the shipped folder, its override when a regular file of that name is there (a link is ignored and traced); any other file as given. */
export function promptSource(file: string, folders: PromptFolders): string {
  if (path.dirname(file) !== folders.shipped) return file;
  const override = path.join(folders.overrides, path.basename(file));
  try {
    const st = lstatSync(override);
    if (st.isFile()) return override;
    warnThrottled("[config] prompt override ignored", new Error(`${override} is not a regular file`));
  } catch (e) {
    if (!isErrno(e, "ENOENT") && !isErrno(e, "ENOTDIR")) warnThrottled("[config] prompt override check", e);
  }
  return file;
}
