// SPDX-License-Identifier: MIT
/** apps/core/src/ops/drain.ts — end of the replies in progress before the process stops: everything stays served, no new turn is opened; those left at the ceiling are stopped, so that each saves what it wrote. */
import { setTimeout as pause } from "node:timers/promises";

import type { EvenementSysteme } from "@elpis/contracts";

import type { Journal } from "../journal";
import { waitingChats } from "../loop/approvals";
import { closeAdmission } from "../turn/admission";
import { stopAllTurns, stopTurn, verrousChat } from "../turn/etat";

/** Told to the pages, which count it down. */
const CEILING_MS = 120_000;
const SAVE_MS = 15_000;
const PAUSE_MS = 200;

export async function drainReplies(
  log: Journal,
  announce: (event: EvenementSysteme) => void,
  ceilingMs = CEILING_MS,
): Promise<void> {
  closeAdmission();
  const running = (): number => verrousChat.countHeld("gen");
  const settle = async (ms: number): Promise<void> => {
    const limit = performance.now() + ms;
    while (running() > 0 && performance.now() < limit) {
      // Nothing ends a turn that waits for its user.
      for (const { uid, chatId } of waitingChats()) stopTurn(uid, chatId, "process stopping");
      await pause(PAUSE_MS);
    }
  };
  if (running()) {
    log.info(`${running()} reply(ies) in progress: the stop waits for them (up to ${ceilingMs / 1000} s)`);
    announce({ type: "restart_notice", at: (Date.now() + ceilingMs) / 1000 });
  }
  await settle(ceilingMs);
  const stopped = stopAllTurns();
  if (!stopped) return;
  log.warn(`${stopped} reply(ies) still in progress: stopped, what they wrote is saved`);
  await settle(SAVE_MS);
}
