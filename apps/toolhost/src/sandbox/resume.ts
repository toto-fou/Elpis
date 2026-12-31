// SPDX-License-Identifier: MIT
/** apps/toolhost/src/sandbox/resume.ts — sandboxes a former start of the host left running: back on the network of their account, for the programs in them, or stopped when their launch options are outdated. */
import { bestEffort, inParallel } from "@elpis/common";
import { bacDuCompte, runningAccounts, stopOutdated } from "@elpis/sandbox";
import { creerIdentite, remember } from "@elpis/security";

import type { CallbackClient } from "../callback";

/** Pass to repeat: each sandbox left running is dealt with once; as long as Docker or the core does not answer, the rest waits for the next pass. */
export function resumeSandboxes(
  core: Pick<CallbackClient, "accountOf">,
  running: () => Promise<number[]> = runningAccounts,
  stop: () => Promise<void> = stopOutdated,
): () => Promise<void> {
  let left: Set<number> | undefined;
  let stopped = false;
  return async () => {
    if (!stopped)
      stopped =
        (await bestEffort("[sandbox] outdated sandboxes not stopped", () => stop().then(() => true))) ??
        false;
    left ??= await bestEffort(
      "[sandbox] sandboxes left running not listed",
      async () => new Set(await running()),
    );
    let silent = false;
    await inParallel([...(left ?? [])], 4, async (userId) => {
      const account = silent ? undefined : await core.accountOf(userId);
      silent ||= account === undefined;
      if (account === undefined) return;
      if (account !== null) {
        remember(creerIdentite(account));
        const said = await bestEffort("[sandbox] sandbox left running not looked at", async () =>
          (await bacDuCompte(userId)).resumeNetwork(),
        );
        if (said === undefined) return;
      }
      left?.delete(userId);
    });
  };
}
