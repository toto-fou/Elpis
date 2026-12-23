// SPDX-License-Identifier: MIT
/** apps/core/src/projects/folder.ts — state of a project folder, asked to the tool host of the account without starting its sandbox: is it there, at which commit. */
import { setTimeout as after } from "node:timers/promises";

import { warnThrottled } from "@elpis/common";
import { z } from "zod";

import { appelerHote } from "../admin/pilote-bac";
import { sandboxHostFor } from "../relay/hotes";

const DELAY_S = 2;
const stateSchema = z.object({
  /** `null`: the host cannot tell. */
  present: z.boolean().nullable(),
  commit: z
    .string()
    .regex(/^[0-9a-f]{4,64}$/u)
    .nullable(),
});

/** `null` when the host does not answer: nothing is concluded from it. */
async function folderState(uid: number, username: string, folder: string, commit: boolean) {
  try {
    const host = await sandboxHostFor(uid, false);
    if (host === null) return null;
    const query = new URLSearchParams({ repo: folder, commit: commit ? "1" : "" });
    const path = `/api/sandbox/git/folder?${query}`;
    // The delay of the call does not cover the connection.
    const reply = await Promise.race([
      appelerHote(host, uid, username, "GET", path, { delaiS: DELAY_S }),
      after(DELAY_S * 1000, null, { ref: false }),
    ]);
    if (reply === null) throw new Error("no answer in time");
    return stateSchema.parse(reply);
  } catch (e) {
    warnThrottled("[projects] folder state", e);
    return null;
  }
}

/** Folders last seen missing: a stopped sandbox cannot change them, and cannot tell. */
const seenMissing = new Set<string>();

/** True when the folder was not there the last time the sandbox could tell. */
export async function folderMissing(uid: number, username: string, folder: string): Promise<boolean> {
  const key = `${uid}/${folder}`;
  const present = (await folderState(uid, username, folder, false))?.present;
  if (present === false) seenMissing.add(key);
  else if (present) seenMissing.delete(key);
  return seenMissing.has(key);
}

/** Short commit of the folder; `null`: not a repository, no commit, or sandbox stopped. */
export async function folderCommit(uid: number, username: string, folder: string): Promise<string | null> {
  return (await folderState(uid, username, folder, true))?.commit ?? null;
}
