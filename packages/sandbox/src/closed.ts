// SPDX-License-Identifier: MIT
/** packages/sandbox/src/closed.ts — files and folders of /work closed to the assistant by the account's rules, scripts included: given to an identity apart and without any right for the assistant's group, `sudo` taken from it meanwhile; the account's own pages and terminal work under a group that keeps both. */
import { closeSync, lstatSync, statSync } from "node:fs";
import path from "node:path";

import { bestEffort, inTurn, isErrno } from "@elpis/common";
import type { Places } from "@elpis/common";
import { openFolderUnder, viaFd } from "@elpis/security";
import { z } from "zod";

import type { UserSandbox } from "./container";
import { AGENT_RUN_DIR, CLOSED_MARKER, readMarker, writeMarker } from "./work";

/** Owner of what is closed, and group of what the account runs itself: the assistant has neither. */
export const CLOSED_ID = 10004;
/** Folder of /run/elpis for the account's own agent and terminal, closed like the rest. */
export const OWN_FOLDER = "own";
export const OWN_HOME = `/run/elpis/${OWN_FOLDER}`;

/** `sudo` where the assistant can become root with it (a hardened container has none to change): to `group` alone, or to everyone. */
const sudoFor = (group: number, mode: string): string =>
  `[ ! -w /usr/bin/sudo ] || { chgrp ${group} /usr/bin/sudo && chmod ${mode} /usr/bin/sudo; } || exit 1`;

/** Takes `sudo` from the assistant `$0` (`uid:gid`), closes each of `$@` to its group and prints its inode, an empty line when it is missing or leads out of /work: by the file once opened, never by a name that can be swapped; the owner first, who could undo the rest; the sticky bit keeps that it was private. */
export const CLOSE_SCRIPT = [
  sudoFor(CLOSED_ID, "4750"),
  `m=${CLOSED_ID}:\${0#*:}; d=${OWN_HOME}`,
  '[ "$(stat -c %u:%g:%a $d 2>/dev/null)" = "$m:707" ] ||',
  "{ rm -rf $d && mkdir $d && chown $m $d && chmod 0707 $d; } || exit 1",
  'for p do { [ -f "$p" ] || [ -d "$p" ]; } && command exec 3<"$p" || { echo; continue; }',
  'case "$(readlink /proc/self/fd/3)" in /work/?*) ;; *) echo; continue ;; esac',
  'case "$(stat -Lc %04a /proc/self/fd/3)" in ??00 | 1?0?) t=t ;; *) t= ;; esac',
  "chown $m /proc/self/fd/3 && chmod u=rwX,g=,o=rwX$t /proc/self/fd/3 && stat -Lc %i /proc/self/fd/3 || exit 1; done",
].join("\n");

/** Gives `sudo` back to the assistant, once nothing is closed. */
export const SUDO_SCRIPT = sudoFor(0, "4755");

/** Gives `$2` back to the assistant `$0` if it is closed and one of the inodes `$1` (none: any). */
const REOPEN_SCRIPT = [
  'command exec 3<"$2" && s=$(stat -Lc "%u %i" /proc/self/fd/3) || exit 0',
  `[ "\${s% *}" = ${CLOSED_ID} ] || exit 0; case " \${1:-\${s#* }} " in *" \${s#* } "*) ;; *) exit 0 ;; esac`,
  '[ -k /proc/self/fd/3 ] && o= || o=rX; chmod u=rwX,go=$o /proc/self/fd/3 && chown "$0" /proc/self/fd/3',
].join("\n");

/** Command that gives back what is closed under /work, wherever it was moved: these inodes, or everything (`null`). */
export const reopenCommand = (assistant: string, inodes: readonly string[] | null): string[] => [
  ...["find", "/work", "-xdev", "-ignore_readdir_race", "-uid", String(CLOSED_ID)],
  ...(inodes === null ? [] : ["(", ...inodes.flatMap((n) => ["-o", "-inum", n]).slice(1), ")"]),
  ...["-exec", "sh", "-c", REOPEN_SCRIPT, assistant, (inodes ?? []).join(" "), "{}", ";"],
];

/** The paths the rules close, the inodes each was found at (its last ones: a file is replaced whenever it is saved), and the container this was done in: another one has its `sudo` again. */
const closedSchema = z.object({
  container: z.string(),
  paths: z.record(z.string(), z.array(z.string().regex(/^\d+$/u))),
});
type Closed = z.infer<typeof closedSchema>;
const INODES_KEPT = 50;

const markerOf = (work: string): string => path.posix.join(path.posix.dirname(work), CLOSED_MARKER);

/** What is closed in `work`; an unreadable record counts as something closed by no rule, so that the next call sorts it out. */
export function readClosed(work: string): Closed {
  const text = readMarker(markerOf(work))?.toString("utf8");
  if (text === undefined) return { container: "", paths: {} };
  const r = closedSchema.safeParse(
    bestEffort("[sandbox] record of closed files", () => JSON.parse(text) as unknown),
  );
  return r.success ? r.data : { container: "", paths: { "?": [] } };
}

/** Inode of `root/rel` if it is closed to the owner of `work`, "" if nothing is there, null if it is open or this host cannot tell (a link on the way is not followed). */
function closedInode(work: string, root: string, rel: string): string | null {
  let folder: number | undefined;
  try {
    folder = openFolderUnder(root, path.posix.dirname(rel));
    const st = lstatSync(viaFd(folder, path.posix.basename(rel)), { bigint: true });
    const assistant = statSync(work, { bigint: true });
    const closed = st.uid !== assistant.uid && st.gid === assistant.gid && (st.mode & 0o070n) === 0n;
    return closed ? String(st.ino) : null;
  } catch (e) {
    return isErrno(e, "ENOENT") ? "" : null;
  } finally {
    if (folder !== undefined) closeSync(folder);
  }
}

/** What closing asks of a sandbox. */
type ClosableSandbox = Pick<UserSandbox, "sandboxPath" | "accountUser" | "started" | "rootStep">;

const turns = new Map<string, Places>();

/** Closes `paths` to the assistant and gives the rest back; the container is entered only when this host sees that something changed. One at a time per sandbox. */
export const closeOnly = (sandbox: ClosableSandbox, paths: readonly string[]): Promise<void> =>
  inTurn(turns, sandbox.sandboxPath, () => closeNow(sandbox, paths));

async function closeNow(sandbox: ClosableSandbox, paths: readonly string[]): Promise<void> {
  const work = sandbox.sandboxPath;
  const before = readClosed(work);
  const gone = Object.keys(before.paths).filter((p) => !paths.includes(p));
  if (gone.length === 0 && paths.length === 0) return;
  const container = await sandbox.started();
  const inPlace = (p: string): boolean => {
    const known = before.paths[p];
    const inode = closedInode(work, work, path.posix.relative("/work", p));
    return known !== undefined && inode !== null && (inode === "" || known.includes(inode));
  };
  const ownFolder = (): boolean =>
    Boolean(closedInode(work, path.posix.join(path.posix.dirname(work), AGENT_RUN_DIR), OWN_FOLDER));
  if (gone.length === 0 && container === before.container && ownFolder() && paths.every(inPlace)) return;
  const assistant = sandbox.accountUser();
  const after: Closed = { container, paths: {} };
  // Written first without its container: cut short, the next call starts again, and gives back even what has no inode here.
  const begun = { ...Object.fromEntries(paths.map((p) => [p, []])), ...before.paths };
  writeMarker(markerOf(work), JSON.stringify({ container: "", paths: begun } satisfies Closed));
  if (paths.length === 0) {
    await sandbox.rootStep(reopenCommand(assistant, null), 120);
    await sandbox.rootStep(["sh", "-c", SUDO_SCRIPT], 30);
  } else {
    const inodes = before.container === "" ? null : gone.flatMap((p) => before.paths[p] ?? []);
    if (gone.length > 0 && inodes?.length !== 0)
      await sandbox.rootStep(reopenCommand(assistant, inodes), 120);
    const found = (await sandbox.rootStep(["sh", "-c", CLOSE_SCRIPT, assistant, ...paths], 30)).split("\n");
    for (const [i, p] of paths.entries())
      after.paths[p] = [...new Set([...(before.paths[p] ?? []), found[i] ?? ""])]
        .filter((n) => n !== "")
        .slice(-INODES_KEPT);
  }
  writeMarker(markerOf(work), JSON.stringify(after));
}
