// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/git/write.ts — `git_write`: write or replace in a repo file by the sandbox agent, under the lock shared with the editor and fs, session history and `files_changed`. */
import type { Dict } from "@elpis/common";
import { encodeUtf8Strict, warnThrottled } from "@elpis/common";
import { AgentError, MAX_FILE, TOO_BIG } from "../../files";
import type { HistoryContent } from "../../files";
import { ok } from "@elpis/mcp-tools";

import { avecFilCalcul } from "../../files/calcul-execution";
import { Space } from "../space";
import { avecVerrou, dansDossierGit, entreeChangee, modeEcrit, noterEcriture } from "../fs/acces";
import { verifierRegexSure } from "../fs/edition";
import { compilePattern, PatternError } from "../fs/pattern";
import type { ModelPattern } from "../fs/pattern";
import { lineCounts } from "../fs/ecriture";
import { gitError, guard, MAX_FILE_READ, MAX_FILE_WRITE, repoFile, safeRepo } from "./common";
import type { GitAccount } from "./common";
import type { GitWriteArguments } from "./git-arguments-schema";
import { bytesUnder } from "./query";
import { ToolRefusal } from "../../tool-refusal";
import { redactedCause } from "../../redacted-cause";

/** STRICT UTF-8 text, line endings kept; a non-UTF-8 file is never rewritten. */
async function exactText(space: Space, rel: string): Promise<string> {
  const raw = await bytesUnder(space, rel, MAX_FILE_READ);
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(raw);
  } catch {
    throw new ToolRefusal(
      "not_utf8: this file is not UTF-8 text — rewriting it would corrupt it; use execute_shell (iconv, sed) instead",
    );
  }
}

/** Content before a write, for the history: bytes, `null`, `TOO_BIG`. */
async function contentBefore(space: Space, rel: string): Promise<HistoryContent> {
  try {
    return (await space.read(rel, { maxBytes: MAX_FILE })).data;
  } catch (e) {
    const code = e instanceof AgentError ? e.code : "";
    if (code === "too_large") return TOO_BIG;
    if (!["not_found", "is_dir", "not_file"].includes(code))
      warnThrottled("git: reading the previous content for the history", redactedCause(e));
    return null;
  }
}

/** Atomic write under the shared file lock, mode of the replaced file kept; an agent refusal becomes a `ToolRefusal` carrying its code. */
async function writeAtomic(space: Space, rel: string, data: Buffer): Promise<void> {
  if (data.length > MAX_FILE_WRITE) throw new ToolRefusal(`too_large: ${data.length}B`);
  try {
    await avecVerrou(space, rel, async () => {
      const mode = modeEcrit(await space.stat(rel));
      await space.write(rel, data, { parents: true, ...(mode === undefined ? {} : { mode }) });
    });
  } catch (e) {
    if (e instanceof AgentError) throw new ToolRefusal(e.code);
    throw e;
  }
}

/** `files_changed` (/work path, hashes of the versions, ± lines); any failure gives nothing. */
async function filesChanged(rel: string, before: HistoryContent, after: Uint8Array): Promise<Dict> {
  try {
    const entry = entreeChangee(rel, before === null ? "created" : "modified", before, after);
    const text = (b: Uint8Array): string => new TextDecoder("utf-8", { ignoreBOM: true }).decode(b);
    if (before === null || before instanceof Uint8Array)
      [entry["lines_added"], entry["lines_removed"]] = await lineCounts(
        before ? text(before) : "",
        text(after),
      );
    return { files_changed: [entry] };
  } catch (e) {
    warnThrottled("git: computing the changed-file summary", redactedCause(e));
    return {};
  }
}

/** Writes, then notes the write in the account's session history (resolved account id, never 0 on the host). */
async function writeAndNote(c: GitAccount, rel: string, content: string): Promise<Dict> {
  const space = new Space(c.space.racine, await c.uid(), c.space.agent);
  const before = await contentBefore(space, rel);
  const after = encodeUtf8Strict(content);
  await writeAtomic(space, rel, after);
  await noterEcriture(space, rel, before, after);
  return filesChanged(rel, before, after);
}

async function writeRepo(c: GitAccount, a: GitWriteArguments): Promise<Dict> {
  const rp = await safeRepo(c.space, a.repo);
  const rel = repoFile(rp, a.path);
  if (await dansDossierGit(c.space, rel))
    return gitError(
      "path_in_git_dir: git_write does not write inside a git directory",
      "Edit work-tree files only; repository state (config, hooks, refs) is managed by git_action, git_start_work and git_commit.",
      { path: a.path },
    );
  if (a.action === "write") {
    const { mode } = a;
    let updated = a.content;
    const exists = (await c.space.stat(rel))["kind"] !== "missing";
    if (mode === "append" && exists) updated = (await exactText(c.space, rel)) + updated;
    const n = encodeUtf8Strict(updated).length;
    if (n > MAX_FILE_WRITE) return gitError("too_large", `Max ${MAX_FILE_WRITE} bytes.`);
    if (a.dry_run)
      return ok({ path: a.path, action: mode, dry_run: true, bytes_after: n, exists_before: exists });
    const fc = await writeAndNote(c, rel, updated);
    return ok({ path: a.path, bytes: n, action: mode, ...fc });
  }
  if (!a.find) return gitError("find required");
  const text = await exactText(c.space, rel);
  let updated: string;
  let n: number;
  if (!a.regex) {
    n = text.split(a.find).length - 1;
    if (n === 0)
      return ok({ path: a.path, replacements: 0, changed: false, hint: "find string not found in file." });
    updated = text.replaceAll(a.find, () => a.replace);
  } else {
    let m: ModelPattern;
    try {
      verifierRegexSure(a.find);
      m = compilePattern(a.find);
    } catch (e) {
      if (e instanceof PatternError)
        return gitError(`bad_regex: ${e.message}`, "Escape special chars with \\ .");
      throw e;
    }
    try {
      [updated, n] = await avecFilCalcul((thread) => thread.subn(m, a.replace, text));
    } catch (e) {
      if (e instanceof PatternError)
        return gitError(
          `bad_regex: bad replacement (${e.message})`,
          "Use \\1, \\g<name> or \\g<0>; $ is literal.",
        );
      throw e;
    }
    if (n === 0) return ok({ path: a.path, replacements: 0, changed: false });
  }
  if (a.dry_run)
    return ok({
      path: a.path,
      action: "replace",
      dry_run: true,
      replacements: n,
      bytes_before: Buffer.byteLength(text),
      bytes_after: encodeUtf8Strict(updated).length,
    });
  const fc = await writeAndNote(c, rel, updated);
  return ok({ path: a.path, replacements: n, changed: true, ...fc });
}

export function gitWrite(c: GitAccount, a: GitWriteArguments): Promise<Dict> {
  return guard(() => writeRepo(c, a));
}
