// SPDX-License-Identifier: MIT
/** apps/toolhost/src/git/clone.ts — clone of a remote repository, shared by the Git panel and the agent's tools: its options, and its folder once it failed. */
import { bestEffort } from "@elpis/common";

import type { AgentClient } from "../files";

/** Arguments of a clone: every branch, even a shallow one; `main` in an empty repository whose server names no branch. */
export function cloneArgs(
  url: string,
  folder: string,
  o: { branch?: string; depth?: number | undefined } = {},
): string[] {
  return [
    ...["-c", "init.defaultBranch=main", "clone"],
    ...(o.branch ? ["--branch", o.branch] : []),
    ...(o.depth ? ["--depth", String(o.depth), "--no-single-branch"] : []),
    ...["--", url, folder],
  ];
}

/** Removes the folder of a failed clone, which git leaves behind when it is killed; an empty folder that was there before is put back. */
export async function removeFailedClone(
  agent: Pick<AgentClient, "fsop">,
  folder: string,
  existed = false,
): Promise<void> {
  await bestEffort("git: folder of a failed clone", async () => {
    await agent.fsop("remove", { path: folder, recursive: true, missing_ok: true });
    if (existed) await agent.fsop("mkdir", { path: folder, parents: true });
  });
}
