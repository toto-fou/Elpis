// SPDX-License-Identifier: MIT
/** apps/toolhost/src/office/previews/source.ts — the file to show, as the sandbox agent sees it: found, sized, copied out of the sandbox. */
import { open } from "node:fs/promises";
import { posix } from "node:path";

import { RESTART_SANDBOX, estErreurAgent } from "@elpis/sandbox";
import { configFile } from "@elpis/config";
import { SandboxPathError, lexicalRel } from "@elpis/security";

import type { AgentClient, StatEntry } from "../../files";
import { OFFICE_KINDS } from "../../files/types";
import { PreviewError } from "./error";

const DEFAULT_MAX_MB: Readonly<Record<string, number>> = { docx: 100, pptx: 150, xlsx: 100, pdf: 200 };
const UNAVAILABLE_CODES = new Set(["agent_unavailable", "container_down", "transport", "timeout"]);

/** Size cap of a format (`office_preview.max_mb`, at least 1 MB). */
export function maxBytes(kind: string): number {
  const mb = configFile().office_preview.max_mb[kind] ?? (DEFAULT_MAX_MB[kind] as number);
  return Math.trunc((mb > 1 ? mb : 1) * 1024 * 1024);
}

/** State of the source as the agent sees it. */
export interface SourceState {
  readonly size: number;
  /** Decimal text, as the agent sends it. */
  readonly mtimeNs: string;
  readonly mtime: number;
  readonly dev: number;
  /** Decimal text, as the agent sends it. */
  readonly ino: string;
}

export interface Source {
  readonly agent: AgentClient;
  readonly rel: string;
  readonly kind: string;
  readonly st: SourceState;
}

export const kindOf = (p: string): string | null => OFFICE_KINDS[posix.extname(p).toLowerCase()] ?? null;

export function agentRefusal(e: { code: string }): PreviewError {
  if (UNAVAILABLE_CODES.has(e.code))
    return new PreviewError(
      "unavailable",
      503,
      "Environnement sandbox arrêté — nouvelle tentative dans quelques instants.",
    );
  if (e.code === "bad_response")
    return new PreviewError("unavailable", 502, "Réponse invalide de l'environnement sandbox");
  if (e.code === "agent_outdated") return new PreviewError("unavailable", 503, RESTART_SANDBOX);
  if (e.code === "changed")
    return new PreviewError("changed", 409, "Fichier en cours de modification, réessayez");
  return new PreviewError("not_found", 404, "Fichier introuvable");
}

/** The file as the agent sees it (link followed under /work only), supported format, bounded size. */
export async function openSource(agent: AgentClient, root: string, userPath: string): Promise<Source> {
  let rel: string;
  try {
    rel = lexicalRel(root, userPath, { allowRoot: false, tilde: false });
  } catch (e) {
    if (e instanceof SandboxPathError) throw new PreviewError("not_found", 404, "Fichier introuvable");
    throw e;
  }
  const kind = kindOf(rel);
  if (!kind) throw new PreviewError("unsupported", 415, "Format non pris en charge");
  let entries: StatEntry[];
  try {
    entries = await agent.stat([rel]);
  } catch (ex) {
    if (estErreurAgent(ex)) throw agentRefusal(ex);
    throw ex;
  }
  if (entries.length !== 1)
    throw new Error(`the agent described ${entries.length} files where one was asked`);
  const e = entries[0];
  if (e?.kind !== "file") throw new PreviewError("not_found", 404, "Fichier introuvable");
  const st: SourceState = {
    size: Number(e.size),
    mtimeNs: e.mtime_ns,
    mtime: Number(e.mtime_ns) / 1e9,
    dev: e.dev,
    ino: e.ino,
  };
  if (st.size > maxBytes(kind))
    throw new PreviewError(
      "too_large",
      413,
      `Fichier trop lourd (max ${Math.floor(maxBytes(kind) / (1024 * 1024))} Mo)`,
    );
  return { agent, rel, kind, st };
}

/** Block copy of the version seen at opening (file changed: 409). */
export async function snapshotTo(src: Source, dest: string): Promise<void> {
  const size = src.st.size;
  let pos = 0;
  const out = await open(dest, "w");
  try {
    while (pos < size) {
      const n = Math.min(1 << 20, size - pos);
      let data: Buffer;
      try {
        data = (
          await src.agent.read(src.rel, {
            offset: pos,
            length: n,
            maxBytes: n,
            expectSize: String(size),
            expectMtimeNs: src.st.mtimeNs,
            ...(src.st.ino !== "0" ? { expectIno: src.st.ino } : {}),
          })
        ).data;
      } catch (ex) {
        if (estErreurAgent(ex)) throw agentRefusal(ex);
        throw ex;
      }
      if (!data.length) throw new PreviewError("changed", 409, "Fichier en cours de modification, réessayez");
      await out.write(data);
      pos += data.length;
    }
  } finally {
    await out.close();
  }
}
