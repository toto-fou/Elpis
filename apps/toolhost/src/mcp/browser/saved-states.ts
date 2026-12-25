// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/browser/saved-states.ts — cookies and storage of the browser sessions an account saved, kept by the host beside its /work: the sandbox holds them only while a session uses them. */
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import path from "node:path";

import { sandboxBrowserPaths } from "@elpis/browser";
import { ecrireSecret, estDict, modePartage, warnThrottled } from "@elpis/common";
import type { Dict } from "@elpis/common";

import type { AgentClient } from "../../files";
import { redactedCause, warnUnlessAbsent } from "../../redacted-cause";

/** Days a state is kept after it was saved. */
export const STATE_DAYS = 30;
const STATE_ID = /^[A-Za-z0-9-]{8,64}$/u;
const STATE_FILE = /^state_[A-Za-z0-9_-]{1,64}__[A-Za-z0-9-]{8,64}\.json$/u;

const tooOld = (file: string): boolean => Date.now() - statSync(file).mtimeMs > STATE_DAYS * 86_400_000;

/** Name of a state: its owner is part of it, so that nobody loads another one's. */
const stateName = (owner: string, id: string): string => `state_${owner}__${id}.json`;

function writeState(username: string, name: string, content: Buffer): void {
  if (!STATE_FILE.test(name)) throw new Error("invalid saved state name");
  const folder = sandboxBrowserPaths(username).states;
  mkdirSync(folder, { recursive: true, mode: modePartage(0o700, true) });
  for (const old of readdirSync(folder))
    if (tooOld(path.join(folder, old))) rmSync(path.join(folder, old), { force: true });
  ecrireSecret(path.join(folder, name), content, modePartage(0o600, true));
}

/** Keeps the state of a session under the session's identifier; false, and the cause in the log, when it cannot be written. */
export function keepState(username: string, owner: string, id: string, state: Dict): boolean {
  try {
    writeState(username, stateName(owner, id), Buffer.from(JSON.stringify(state)));
    return true;
  } catch (e) {
    warnThrottled("browser: saving a session state", redactedCause(e));
    return false;
  }
}

/** State this owner saved; `null` when there is none, past its age, or when it does not read (cause in the log). */
export function savedState(username: string, owner: string, id: string): Dict | null {
  if (!STATE_ID.test(id)) return null;
  const file = path.join(sandboxBrowserPaths(username).states, stateName(owner, id));
  try {
    const state: unknown = tooOld(file) ? null : JSON.parse(readFileSync(file, "utf8"));
    return estDict(state) ? state : null;
  } catch (e) {
    warnUnlessAbsent("browser: reading a saved session state", e);
    return null;
  }
}

/** What the browser kept in /work up to 0.4.7: the states come here, the visual references go to /work/baselines, then the folder goes; a step that fails leaves it for the next start. To remove in 0.6. */
export async function takeOverFormerData(agent: AgentClient, username: string): Promise<void> {
  const former = ".elpis-browser";
  const isFolder = async (folder: string): Promise<boolean> =>
    (await agent.stat([folder]))[0]?.kind === "dir";
  const names = async (folder: string): Promise<string[]> =>
    (await isFolder(folder))
      ? (await agent.list(folder)).entries.map((e) => path.posix.basename(e.path))
      : [];
  if (!(await isFolder(former))) return;
  for (const name of await names(`${former}/cookies`))
    if (STATE_FILE.test(name))
      writeState(username, name, (await agent.read(`${former}/cookies/${name}`)).data);
  for (const owner of await names(`${former}/baselines`))
    await agent.fsop("rename", {
      src: `${former}/baselines/${owner}`,
      dst: `baselines/${owner}`,
      parents: true,
    });
  await agent.fsop("remove", { path: former, recursive: true });
}
