// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/office/files.ts — the files an Office tool names in the sandbox of an account: their paths understood, read, and written back under the guards of the file tools. */
import path from "node:path";

import { nearest, OfficeError, plainText } from "@elpis/office";
import type { Fields, Notes, Picture } from "@elpis/office";
import { estErreurAgent } from "@elpis/sandbox";
import { SandboxPathError, toContainer } from "@elpis/security";

import { MAX_FILE } from "../../files";
import type { Workspace } from "../../office/engine/pool";
import { ToolRefusal } from "../../tool-refusal";
import { actuel, ecrireGarde, errAgent, relDe, sauvegarde, sha256, sizeOf } from "../fs/acces";
import { enrichirErreur } from "../fs/edition";
import type { Space } from "../space";
import { toPicture } from "./pictures";

/** The extensions of each kind: the plain one, then those of its templates, its shows and its files with macros. */
const EXTENSIONS = {
  docx: ["docx", "dotx", "docm", "dotm"],
  pptx: ["pptx", "potx", "ppsx", "pptm", "potm", "ppsm"],
  xlsx: ["xlsx", "xltx", "xlsm", "xltm"],
} as const;
export type Kind = keyof typeof EXTENSIONS;
/** Files of other programs, which say nothing of what a new one is. */
const FOREIGN = /^(?:docx?|rtf|od[tps]|md|txt|pdf|html?|ppt|pps|xls|csv|tsv)$/u;
const MB = 1024 * 1024;
const READ_MOST = 32 * MB;
const WRITTEN_MOST = 50 * MB;
/** Names of a folder looked at when a file is not in it, and told. */
const LISTED = { read: 200, told: 20 };
/** What the agent answers when it is asked for the names of a folder that is not one. */
const NO_FOLDER = new Set(["not_found", "missing", "not_dir"]);

export const extensionOf = (name: string): string => path.posix.extname(name).slice(1).toLowerCase();

/** The kind a file name says; undefined when it is none of the three. */
export const kindOf = (name: string): Kind | undefined =>
  (Object.keys(EXTENSIONS) as Kind[]).find((kind) => EXTENSIONS[kind].some((e) => e === extensionOf(name)));

/** What a file was when it was read: a write that builds on it must find it unchanged. */
type State = Awaited<ReturnType<typeof actuel>>;
export interface Opened {
  readonly rel: string;
  readonly bytes: Buffer;
  readonly state: State;
}

/** A refusal of the file tools, told by the engine's own error. */
function toRefusal(refusal: Fields): OfficeError {
  const { error, message, fix } = enrichirErreur(refusal);
  return new OfficeError(plainText(message), { code: plainText(error), fix: plainText(fix) });
}

/** Does what asks the sandbox agent; its refusals are told as those of the file tools. */
export async function guarded<Value>(rel: string, work: () => Promise<Value>): Promise<Value> {
  try {
    return await work();
  } catch (error) {
    throw estErreurAgent(error) ? toRefusal(errAgent(error, rel)) : error;
  }
}

export class WorkFiles implements Workspace {
  private readonly space: Space;
  private readonly notes: Notes;

  constructor(space: Space, notes: Notes) {
    this.space = space;
    this.notes = notes;
  }

  /** Reads a file; one of a `kind` may be named without its extension. */
  async open(given: unknown, kind?: Kind): Promise<Opened> {
    const rel = this.pathOf(given, kind ?? "docx");
    const said = kindOf(rel);
    const extension = extensionOf(rel);
    if (kind && said !== kind && (said ?? FOREIGN.test(extension)))
      throw new OfficeError(`${toContainer(rel)} is not a .${kind} file`, {
        code: "wrong_format",
        fix: said ? `use the ${said}_* tools` : `these tools read ${EXTENSIONS[kind].join(", ")} files only`,
      });
    for (const name of kind && !said ? [rel, `${rel}.${kind}`] : [rel]) {
      const entry = await guarded(name, () => this.space.stat(name));
      if (sizeOf(entry) > READ_MOST)
        throw new OfficeError(`${toContainer(name)} is over ${READ_MOST / MB} MB`, {
          code: "too_large",
          fix: "work on a smaller file, or on a part of it",
        });
      const state = await guarded(name, () => actuel(this.space, name, entry));
      const [, bytes] = state;
      if (!Buffer.isBuffer(bytes)) continue;
      if (name !== rel) this.notes.fix(`'${rel}' opened as '${name}'`);
      return { rel: name, bytes, state };
    }
    throw new OfficeError(`file not found: ${toContainer(rel)}`, {
      code: "not_found",
      fix: await guarded(rel, () => this.neighbours(rel)),
    });
  }

  /** A template or data that a call names. */
  async file(name: string): Promise<Buffer> {
    return (await this.open(name)).bytes;
  }

  /** A picture that a call names, or why it cannot be placed. */
  async picture(name: string): Promise<Picture | string> {
    if (/^[a-z][a-z\d+.-]+:/iu.test(name)) return "is not a file of the sandbox";
    try {
      return await toPicture(await this.file(name));
    } catch (error) {
      if (!(error instanceof OfficeError)) throw error;
      return `cannot be placed (${[error.message, error.fix].filter(Boolean).join("; ")})`;
    }
  }

  /** Where a file goes: a name Windows takes, with the extension of what it is; that of `from`, the file it comes from, can stay. */
  target(given: unknown, kind: Kind | "pdf", from = ""): string {
    const rel = this.pathOf(given, kind);
    const { dir, base } = path.posix.parse(rel);
    const name = base.replace(/[<>:"|?*]/gu, "").replace(/^[ .]+|[ .]+$/gu, "");
    if (!name)
      throw new OfficeError(`'${base}' is not a file name`, { code: "bad_path", fix: "name the file" });
    const extension = extensionOf(name);
    const said = kindOf(name);
    const stem = path.posix.parse(name).name.trimEnd();
    if (said && said !== kind)
      throw new OfficeError(`'${name}' would not hold a ${said} file, but a ${kind} one`, {
        code: "wrong_format",
        fix: `name it '${stem}.${kind}', or use the ${said}_* tools`,
      });
    const isRight = extension === kind || (said !== undefined && extension === extensionOf(from));
    const kept = isRight ? name : `${said || FOREIGN.test(extension) ? stem : name}.${kind}`;
    if (kept !== base) this.notes.fix(`'${base}' saved as '${kept}'`);
    return path.posix.join(dir, kept);
  }

  /** Writes a file; `state` is what it was when it was read, and must still be. */
  async write(rel: string, bytes: Uint8Array, state?: State): Promise<Fields> {
    const place = toContainer(rel);
    if (bytes.length > WRITTEN_MOST)
      throw new OfficeError(`${place} would be over ${WRITTEN_MOST / MB} MB: nothing was written`, {
        code: "too_large",
        fix: "split the content between several files, or use fewer or smaller pictures",
      });
    const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const before = state ?? (await guarded(rel, () => actuel(this.space, rel)));
    const [entry, content, sha] = before;
    if (content !== null && sizeOf(entry) > MAX_FILE) await this.keep(rel);
    try {
      const strict = state !== undefined;
      const [, refusal] = await guarded(rel, () =>
        ecrireGarde(this.space, rel, data, { etat: before, strict }),
      );
      if (refusal) throw toRefusal(refusal);
    } catch (error) {
      if (!(error instanceof OfficeError && error.code === "timeout")) throw error;
      throw new OfficeError(
        `${place} may or may not have been written: the sandbox took too long to answer`,
        {
          code: "write_uncertain",
          fix: "read the file before trying again",
        },
      );
    }
    const isNew = content === null;
    const change = isNew ? "created" : "modified";
    return {
      summary: `${state ? "Saved" : isNew ? "Created" : "Replaced"} ${place}`,
      files_changed: [{ path: place, change, old_sha256: isNew ? null : sha, new_sha256: sha256(data) }],
    };
  }

  /** Keeps beside it the version of a file too large for the file history. */
  private async keep(rel: string): Promise<void> {
    const backup = toContainer(`${rel}.bak`);
    if ((await guarded(rel, () => sauvegarde(this.space, rel))) !== null)
      throw new OfficeError(`${backup} is a folder: the version before cannot be kept, nothing was written`, {
        code: "backup_failed",
        fix: "save under another name with save_as, or ask the user to rename that folder",
      });
    this.notes.warn(`the version before, too large for the file history, is kept as ${backup}`);
  }

  /** The path a call gives, inside the sandbox; quotes, "\", "file://", "$HOME" and "/work/" are understood. */
  private pathOf(given: unknown, extension: string): string {
    const said = plainText(given)
      .replaceAll("\\", "/")
      .replace(/^["'`\s]+|["'`\s]+$/gu, "")
      .replace(/^file:\/\/(?=\/)/u, "")
      .replace(/^\$HOME(?![^/])/u, "~");
    const fix = `give the path of a file in /work, e.g. 'reports/summary.${extension}'`;
    try {
      const rel = relDe(this.space.racine, said);
      if (rel && !said.endsWith("/")) return rel;
    } catch (error) {
      if (!(error instanceof ToolRefusal || error instanceof SandboxPathError)) throw error;
      throw new OfficeError(error.message, { code: said ? "bad_path" : "missing_path", fix });
    }
    throw new OfficeError(`'${said}' is a folder, not a file`, { code: "bad_path", fix });
  }

  /** What helps to find a file that is not there: the nearest name, and what its folder holds. */
  private async neighbours(rel: string): Promise<string> {
    const { dir, base } = path.posix.parse(rel);
    const names = await this.namesIn(dir);
    if (names === null)
      return `the folder ${toContainer(dir)} does not exist; /work holds: ${listed((await this.namesIn("")) ?? [])}`;
    const near = nearest(
      base,
      names.filter((name) => !name.endsWith("/")),
    );
    const guess = near === null ? "" : `did you mean ${toContainer(path.posix.join(dir, near))}? `;
    return `${guess}${toContainer(dir)} holds: ${listed(names)}`;
  }

  /** The names in a folder, with "/" after those of folders; null when there is no such folder. */
  private async namesIn(folder: string): Promise<string[] | null> {
    try {
      const { entries } = await this.space.list(folder, { maxEntries: LISTED.read, hidden: false });
      return entries.map(({ path: name, kind }) => path.posix.basename(name) + (kind === "dir" ? "/" : ""));
    } catch (error) {
      if (estErreurAgent(error) && NO_FOLDER.has(error.code)) return null;
      throw error;
    }
  }
}

function listed(names: readonly string[]): string {
  const more = names.length > LISTED.told ? ` (+${names.length - LISTED.told} more)` : "";
  return `${names.slice(0, LISTED.told).join(", ") || "nothing"}${more}`;
}
