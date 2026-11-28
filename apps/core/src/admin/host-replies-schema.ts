// SPDX-License-Identifier: MIT
/** apps/core/src/admin/host-replies-schema.ts — replies of the tool host's console routes: an item that does not read is skipped with a warning; a reply without its list gives `null` (running containers), no names (stopped containers) or a refusal (imported file count), and an error reply without text detail gives `null`. */
import { estDict, warnThrottled } from "@elpis/common";
import { z } from "zod";

/** One running container: `[name, user id, account name, netcfg label, spec label, hardening label, resolved label]`; a shorter row reads its missing columns as empty. */
const containerRowSchema = z.array(z.string());

const containersReplySchema = z.object({ containers: z.array(z.unknown()) });

/** Rows of the `running` reply; `null` when the reply holds no list of containers. */
export function runningContainerRows(reply: unknown): string[][] | null {
  const parsed = containersReplySchema.safeParse(reply);
  if (!parsed.success) {
    warnThrottled("[admin] running containers reply unreadable", new Error("expected a list of containers"));
    return null;
  }
  const rows: string[][] = [];
  for (const item of parsed.data.containers) {
    const row = containerRowSchema.safeParse(item);
    if (row.success) rows.push(row.data);
    else warnThrottled("[admin] running container row skipped", new Error("expected a list of texts"));
  }
  return rows;
}

const stoppedReplySchema = z.object({ stopped: z.array(z.unknown()) });

/** Names the `gc` reply lists as stopped; anything but a list of texts reads as none, a name that is not text is skipped. */
export function stoppedContainerNames(reply: unknown): string[] {
  const parsed = stoppedReplySchema.safeParse(reply);
  if (!parsed.success) return [];
  const names: string[] = [];
  for (const item of parsed.data.stopped) {
    if (typeof item === "string") names.push(item);
    else warnThrottled("[admin] stopped container name skipped", new Error("expected text"));
  }
  return names;
}

/** An account id written by a container label: ASCII digits only. */
export function labelUserId(text: string): number | null {
  const bare = text.trim();
  const n = Number(bare);
  return /^[0-9]+$/u.test(bare) && Number.isSafeInteger(n) ? n : null;
}

const importReplySchema = z.object({ files: z.number().int().nonnegative().nullish() });

/** Number of files the `import` reply says it wrote: absent or null is none; any other form is refused. */
export function importedFileCount(reply: unknown): number {
  const parsed = importReplySchema.safeParse(estDict(reply) ? reply : {});
  if (!parsed.success) throw new Error("the host did not report a file count");
  return parsed.data.files ?? 0;
}

const hostErrorSchema = z.object({ detail: z.string() });

/** `detail` of an error reply, `null` when it holds none as text. */
export function hostErrorDetail(reply: unknown): string | null {
  const parsed = hostErrorSchema.safeParse(reply);
  return parsed.success ? parsed.data.detail : null;
}
