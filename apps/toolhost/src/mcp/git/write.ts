// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/git/write.ts — `git_write`: write or replace in a repo file by the sandbox agent, under the lock shared with the editor and fs, session history and `files_changed`. */
import type { Dict } from "@elpis/common";
import { Utf8EncodeError, warnThrottled } from "@elpis/common";
import { AgentError, MAX_FILE, TOO_BIG } from "../../files";
import type { ContenuHistorique } from "../../files";
import { ok } from "@elpis/mcp-tools";

import { avecFilCalcul } from "../../files/calcul-execution";
import { Espace } from "../espace";
import { avecVerrou, dansDossierGit, entreeChangee, modeEcrit, noterEcriture } from "../fs/acces";
import { verifierRegexSure } from "../fs/edition";
import { compilePattern, PatternError } from "../fs/pattern";
import type { ModelPattern } from "../fs/pattern";
import { statsDiff } from "../fs/texte";
import { gitError, MAX_FILE_READ, MAX_FILE_WRITE, repoFile, safeRepo, strExc } from "./common";
import type { GitAccount } from "./common";
import { bytesUnder } from "./query";
import { ToolRefusal } from "../../tool-refusal";
import { redactedCause } from "../../redacted-cause";

interface WriteArgs {
  repo: string;
  action: string;
  path: string;
  content: string;
  find: string;
  replace: string;
  regex: boolean;
  mode: string;
  dry_run: boolean;
}

const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/gu;

/** UTF-8 bytes of `s`: a lone surrogate becomes `?`. */
function replacedBytes(s: string): Buffer {
  return Buffer.from(s.replace(LONE_SURROGATE, "?"), "utf-8");
}

/** Strict UTF-8 length; a lone surrogate gives a `Utf8EncodeError` with its position. */
function strictLength(s: string): number {
  const pos: number[] = [];
  let i = 0;
  for (const c of s) {
    if (c.length === 1 && c.charCodeAt(0) >= 0xd800 && c.charCodeAt(0) <= 0xdfff) pos.push(i);
    i++;
  }
  if (pos.length) {
    const first = pos[0] as number;
    let end = first;
    while (pos.includes(end + 1)) end++;
    const code = [...s][first]?.charCodeAt(0) ?? 0;
    throw new Utf8EncodeError(
      end === first
        ? `lone surrogate '\\u${code.toString(16)}' at position ${first}, not encodable as UTF-8`
        : `lone surrogates at positions ${first}-${end}, not encodable as UTF-8`,
    );
  }
  return Buffer.byteLength(s, "utf-8");
}

/** STRICT UTF-8 text, line endings kept; a non-UTF-8 file is never rewritten. */
async function exactText(esp: Espace, rel: string): Promise<string> {
  const raw = await bytesUnder(esp, rel, MAX_FILE_READ);
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(raw);
  } catch {
    throw new ToolRefusal(
      "not_utf8: this file is not UTF-8 text — rewriting it would corrupt it; use execute_shell (iconv, sed) instead",
    );
  }
}

/** Content before (or after) a write, for the history: bytes, `null`, `TOO_BIG`. */
async function historyContent(esp: Espace, rel: string): Promise<ContenuHistorique> {
  try {
    const e = await esp.stat(rel);
    if (e.kind !== "file") return null;
    if (Number(e.size) > MAX_FILE) return TOO_BIG;
    return (await esp.lire(rel, { maxBytes: MAX_FILE })).data;
  } catch (e) {
    if (!(e instanceof AgentError && e.code === "not_found"))
      warnThrottled("git: reading the previous content for the history", redactedCause(e));
    return null;
  }
}

/** Atomic write under the shared file lock, mode of the replaced file kept; an agent refusal becomes a `ToolRefusal` carrying its code. */
async function writeAtomic(esp: Espace, rel: string, content: string): Promise<void> {
  const b = replacedBytes(content);
  if (b.length > MAX_FILE_WRITE) throw new ToolRefusal(`too_large: ${b.length}B`);
  try {
    await avecVerrou(esp, rel, async () => {
      const mode = modeEcrit(await esp.stat(rel));
      await esp.ecrire(rel, b, { parents: true, ...(mode === undefined ? {} : { mode }) });
    });
  } catch (e) {
    if (e instanceof AgentError) throw new ToolRefusal(e.code);
    throw e;
  }
}

/** `files_changed` (/work path, hashes of the versions, ± lines); any failure gives nothing. */
function filesChanged(rel: string, before: ContenuHistorique, after: ContenuHistorique): Dict {
  try {
    const ent = entreeChangee(rel, before === null ? "created" : "modified", before, after);
    if (ent["new_sha256"] && (before === null || ent["old_sha256"]) && after instanceof Uint8Array) {
      const decode = (b: Uint8Array): string => new TextDecoder("utf-8", { ignoreBOM: true }).decode(b);
      const anc = before instanceof Uint8Array ? before : new Uint8Array();
      [ent["lines_added"], ent["lines_removed"]] = statsDiff(decode(anc), decode(after));
    }
    return { files_changed: [ent] };
  } catch (e) {
    warnThrottled("git: computing the changed-file summary", redactedCause(e));
    return {};
  }
}

/** Writes, then notes the write in the account's session history (resolved account id, never 0 on the host). */
async function writeAndNote(c: GitAccount, rel: string, content: string): Promise<Dict> {
  const esp = new Espace(c.space.racine, await c.uid(), c.space.agent);
  const before = await historyContent(esp, rel);
  await writeAtomic(esp, rel, content);
  const after = await historyContent(esp, rel);
  await noterEcriture(esp, rel, before, after);
  return filesChanged(rel, before, after);
}

async function writeRepo(c: GitAccount, a: WriteArgs): Promise<Dict> {
  const rp = await safeRepo(c.space, a.repo);
  const act = (a.action || "").trim().toLowerCase();
  const rel = repoFile(rp, a.path);
  if (await dansDossierGit(c.space, rel))
    return gitError(
      "path_in_git_dir: git_write does not write inside a git directory",
      "Edit work-tree files only; repository state (config, hooks, refs) is managed by git_action, git_start_work and git_commit.",
      { path: a.path },
    );
  if (act === "write") {
    const mode = (a.mode || "overwrite").trim().toLowerCase();
    if (mode !== "overwrite" && mode !== "append") return gitError("invalid_mode", "Use: overwrite|append");
    let updated = a.content || "";
    const exists = (await c.space.stat(rel))["kind"] !== "missing";
    if (mode === "append" && exists) updated = (await exactText(c.space, rel)) + updated;
    const n = replacedBytes(updated).length;
    if (n > MAX_FILE_WRITE) return gitError("too_large", `Max ${MAX_FILE_WRITE} bytes.`);
    if (a.dry_run)
      return ok({ path: a.path, action: mode, dry_run: true, bytes_after: n, exists_before: exists });
    const fc = await writeAndNote(c, rel, updated);
    return ok({ path: a.path, bytes: n, action: mode, ...fc });
  }
  if (act === "replace") {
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
        bytes_before: strictLength(text),
        bytes_after: strictLength(updated),
      });
    const fc = await writeAndNote(c, rel, updated);
    return ok({ path: a.path, replacements: n, changed: true, ...fc });
  }
  return gitError("unknown action", "Use: write|replace");
}

/** `git_write`: a `ToolRefusal` or `Utf8EncodeError` becomes an envelope of its message; any other failure gives `unexpected: …`. */
export async function gitWrite(c: GitAccount, a: WriteArgs): Promise<Dict> {
  try {
    return await writeRepo(c, a);
  } catch (e) {
    if (e instanceof ToolRefusal || e instanceof Utf8EncodeError) return gitError(e.message);
    return gitError(`unexpected: ${strExc(e)}`);
  }
}
