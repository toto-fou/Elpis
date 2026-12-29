// SPDX-License-Identifier: MIT
/** apps/core/src/turn/stale-page.ts — a turn stores the whole thread of its page: one from a page that has not read all the server holds (another tab, a connection cut during an answer) is refused before it erases the rest. */
import { HttpError } from "@elpis/common";
import { recordedRun, threadRuns } from "@elpis/common/thread-runs";
import type { Executeur } from "@elpis/db";

import type { TurnBody } from "./turn-body-schema";

/** 409 `chat_changed` when the page misses a question of the stored thread or the end of an answer, or when the id of its turn has already served other than for a question of this chat left without answer. */
export async function refuseStalePage(
  db: Executeur,
  uid: number,
  chatId: string,
  messages: unknown,
  { run_id, known_runs: known }: Pick<TurnBody, "run_id" | "known_runs">,
): Promise<void> {
  const stored = threadRuns(messages);
  const own = run_id ? recordedRun(run_id) : "";
  const served = own && (await db.get("SELECT user_id, chat_id FROM runs WHERE id = ?", [own]));
  if (
    (known && [...stored].some(([id, answered]) => (answered ? !known[id] : known[id] === undefined))) ||
    (served &&
      (stored.get(own) !== false || Number(served["user_id"]) !== uid || served["chat_id"] !== chatId))
  )
    throw new HttpError(409, "chat_changed");
}

/** Id of the last turn of a chat, as its messages carry it. */
export async function lastChatRun(x: Executeur, uid: number, chatId: string): Promise<string | undefined> {
  const r = await x.get<{ id: string }>(
    "SELECT id FROM runs WHERE chat_id = ? AND user_id = ? AND kind = 'chat' ORDER BY started_at DESC LIMIT 1",
    [chatId, uid],
  );
  return r?.id;
}
