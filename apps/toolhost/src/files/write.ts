// SPDX-License-Identifier: MIT
/** apps/toolhost/src/files/write.ts — write routes of the editor: uploads (several files, by chunks, pre-check), save with a precondition, deletion, emptying, folder, rename, copy; quota, locks and session history. */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";

import {
  bumpSandboxUsage,
  estErreurAgent,
  invalidateSandboxUsage,
  sandboxUsageBytes,
  UPLOAD_TMP_SUFFIX,
} from "@elpis/sandbox";
import { base64Strict, estDict, HttpError, integerFromText } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { z } from "zod";
import { config } from "@elpis/config";
import {
  attachmentsFolder,
  eraseAttachmentsBodySchema,
  schemaCorpsChemin,
  schemaCorpsCopie,
  schemaCorpsEnregistrement,
  schemaCorpsPreControleEnvoi,
  schemaCorpsRenommerFichier,
} from "@elpis/contracts";
import {
  AgentError,
  agentHttp,
  forgetFiles,
  MAX_FILE,
  recordMove,
  sandboxAppendChunk,
  sandboxClear,
  sandboxCopy,
  sandboxDelete,
  sandboxMkdir,
  sandboxRename,
  sha256Bytes,
  TOO_BIG,
} from ".";
import type { AgentClient, HistoryContent, HistoryWrite, StatEntry, WriteResult } from ".";
import {
  intParam,
  lireFormulaire,
  parseBody,
  parseInput,
  parseParams,
  receivedFile,
  textParam,
} from "@elpis/http";
import type { FichierRecu, ValeurFormulaire } from "@elpis/http";
import { resolveUsername } from "@elpis/security";
import type { FastifyRequest } from "fastify";

import type { DefinitionRoute } from "../app";
import { routesOf } from "../routes";
import {
  binaireExistant,
  cheminHote,
  DOWNLOAD_SHA_MAX,
  etatAgent,
  histAvant,
  histEcrire,
  histEcrireLot,
  sousVerrouFichier,
  statsLots,
} from "./aides";
import type { Etat } from "./aides";
import { mtimeS, viaAgent, relEditeur, jsonReply, statUn, uidDe } from "./common";
import type { FilesContext } from "./common";
import { suffixeDe } from "./lecture";
import { capaciteImport, quotaMb, sousVerrouQuota } from "./quota";

const MIB = 1024 * 1024;
export const UPLOAD_CHUNK_HARD_CAP = 32 * MIB;
export const SAVE_MAX_BYTES = 50 * MIB;
/** Upload contents held for the file history before they are noted. */
const HISTORY_BATCH_BYTES = 16 * MIB;
const SAVE_MTIME_EPS = 0.0005;
const SHA_RE = /^[0-9a-f]{64}\n?$/u;
const UPLOAD_ID_RE = /^[A-Za-z0-9_-]{1,40}$/u;
const PRECHECK_MAX_ENTRIES = 20000;

/** Measure of a write: set by the composition (database of the host); without it nothing is noted. */
type MetricPort = (name: string, value: number, labels: Dict) => Promise<void>;
let metric: MetricPort | null = null;

export function installMetric(f: MetricPort | null): void {
  metric = f;
}

const route = routesOf("enveloppe");

async function agentFor(ctx: FilesContext, uid: number, label: string): Promise<AgentClient> {
  return viaAgent(label, () => ctx.bac.agent(uid));
}

/** Temporary file of an upload by chunks (with or without an upload id). */
export function uploadTmpRel(relPath: string, uploadId: string): string {
  if (uploadId) {
    if (!UPLOAD_ID_RE.test(uploadId)) throw new HttpError(400, "invalid upload_id");
    return `${relPath}.${uploadId}${UPLOAD_TMP_SUFFIX}`;
  }
  return relPath + UPLOAD_TMP_SUFFIX;
}

/** Body of the 412 (contract of the page). */
export function conflictDetail(
  missing: boolean,
  current: Etat | null,
  message: string,
  extra: Dict = {},
): Dict {
  return {
    code: "conflict",
    missing: missing,
    mtime: !missing && current !== null && "mtime" in current ? current.mtime : null,
    sha256: !missing && current?.kind === "file" ? current.sha256 : null,
    message,
    ...extra,
  };
}

/** `[status, detail]` when the file changed or went since the version of the tab, else `null`. */
export function saveConflict(
  st: Etat,
  expectedMtime: number | null,
  expectedSha: string | null,
): [number, Dict] | null {
  if (st.kind === "missing") return [412, conflictDetail(true, null, "The file was deleted from the disk")];
  if (st.kind === "not_dir")
    return [409, { code: "not_dir", message: "An item of the path is a file, not a folder" }];
  if (st.kind === "unreadable")
    return [
      412,
      conflictDetail(false, null, "Unreadable file: impossible to check that it has not changed", {
        unreadable: true,
      }),
    ];
  if (st.kind === "dir") return [409, { code: "is_dir", message: "A folder has this name" }];
  if (st.kind === "other")
    return [409, { code: "not_file", message: "This path is not a regular file (link or special file)" }];
  if (expectedSha !== null) {
    if (st.sha256 === null && !st.readable)
      return [
        412,
        conflictDetail(false, st, "Unreadable file: impossible to check that it has not changed", {
          unreadable: true,
        }),
      ];
    if (st.sha256 === expectedSha) return null;
    if (st.sha256 === null && expectedMtime !== null && Math.abs(st.mtime - expectedMtime) <= SAVE_MTIME_EPS)
      return null;
    return [412, conflictDetail(false, st, "The file has changed on the disk")];
  }
  if (Math.abs(st.mtime - (expectedMtime as number)) <= SAVE_MTIME_EPS) return null;
  return [412, conflictDetail(false, st, "The file has changed on the disk")];
}

/** Text of an upload refusal: the message (or the code) of a structured detail. */
function refusalDetail(e: HttpError): unknown {
  const d = e.detail;
  if (estDict(d)) return d["message"] || d["code"];
  return d;
}

/** Detail text for the `exec_failed: …` reason. */
function detailText(d: unknown): string {
  return typeof d === "string" ? d : d === null || d === undefined ? "None" : String(d);
}

/** Content of a received file, 413 beyond `max`. */
async function readBoundedUpload(f: FichierRecu, max: number): Promise<Buffer> {
  if (f.taille > max) throw new HttpError(413, `File too large (cap: ${Math.floor(max / MIB)} MB).`);
  return readFile(f.chemin);
}

/** `files` and `paths` of the form: one grouped 422; an empty value counts as absent. */
const uploadForm = z.object({ files: z.array(receivedFile), paths: z.array(z.string()) });

async function parseUploadForm(q: FastifyRequest): Promise<{ files: FichierRecu[]; paths: string[] }> {
  const f = await lireFormulaire(q, { limiteFichier: config.MAX_UPLOAD_BYTES + 1 });
  const list = (name: string): ValeurFormulaire[] | undefined => {
    const values = f.getAll(name).filter((v) => v !== "");
    return values.length === 0 ? undefined : values;
  };
  const { files, paths } = parseInput("body", uploadForm, { files: list("files"), paths: list("paths") });
  return { files, paths };
}

/** Each file is written by the agent (UID of the container) and refused alone (path, folder, size, quota) without stopping the batch. */
async function upload(ctx: FilesContext, q: FastifyRequest): Promise<Dict> {
  const uid = uidDe(q);
  const root = await ctx.bac.racine(uid);
  const { files, paths } = await parseUploadForm(q);
  const qMb = await quotaMb(ctx.rappel, uid);
  let used = qMb > 0 ? await sandboxUsageBytes(uid, root, { quotaBytes: qMb * MIB }) : 0;
  let delta = 0;
  const agent = await agentFor(ctx, uid, "Upload");
  const relByPath = new Map<string, string | null>();
  for (const c of paths) {
    try {
      relByPath.set(c, relEditeur(root, c));
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      relByPath.set(c, null);
    }
  }
  const validRels = [...new Set([...relByPath.values()].filter((r): r is string => Boolean(r)))].sort();
  const states = new Map<string, StatEntry>();
  const stats = await viaAgent("Upload", () => statsLots(agent, validRels));
  validRels.forEach((v, i) => {
    const e = stats[i];
    if (e !== undefined) states.set(v, e);
  });
  let saved = 0;
  const skipped: Dict[] = [];
  const mtimes = new Map<string, number>();
  const hashes = new Map<string, string>();
  // History of the whole request noted at once (each write rewrote the index), flushed past HISTORY_BATCH_BYTES held; another request's write to the same path in between is noted first.
  const history: HistoryWrite[] = [];
  let historyBytes = 0;
  const flushHistory = async (): Promise<void> => {
    await histEcrireLot(uid, history.splice(0), "upload");
    historyBytes = 0;
  };
  const n = Math.min(files.length, paths.length);
  try {
    for (let i = 0; i < n; i++) {
      const file = files[i] as FichierRecu;
      const relPath = paths[i] as string;
      const rel = relByPath.get(relPath);
      if (!rel) {
        skipped.push({ path: relPath, reason: "path_escape" });
        continue;
      }
      const e: StatEntry = states.get(rel) ?? { path: rel, kind: "missing" };
      if (e.kind === "dir") {
        skipped.push({ path: relPath, reason: "is_directory" });
        continue;
      }
      let bytes: Buffer;
      try {
        bytes = await readBoundedUpload(file, config.MAX_UPLOAD_BYTES);
      } catch (ex) {
        if (!(ex instanceof HttpError)) throw ex;
        skipped.push({ path: relPath, reason: "too_large" });
        continue;
      }
      await sousVerrouQuota(uid, async () => {
        const existing = e.kind === "file" ? Number(e.size) : 0;
        if (qMb > 0 && used + bytes.length - existing > qMb * MIB) {
          skipped.push({ path: relPath, reason: "quota_exceeded" });
          return;
        }
        let before: HistoryContent;
        let r: WriteResult;
        try {
          [before, r] = await sousVerrouFichier(cheminHote(root, rel), async () => {
            const a = await histAvant(agent, rel, e);
            return [a, await agent.write(rel, bytes, { parents: true })] as const;
          });
        } catch (ex) {
          if (!estErreurAgent(ex) && !(ex instanceof HttpError)) throw ex;
          const refusal = estErreurAgent(ex) ? agentHttp(ex, "Upload") : ex;
          skipped.push({ path: relPath, reason: `exec_failed: ${detailText(refusalDetail(refusal))}` });
          return;
        }
        mtimes.set(relPath, mtimeS(r.mtime_ns));
        hashes.set(relPath, sha256Bytes(bytes));
        saved += 1;
        delta += bytes.length - existing;
        if (qMb > 0) used += bytes.length - existing;
        const kept = bytes.length <= MAX_FILE;
        history.push({ rel, before, after: kept ? bytes : TOO_BIG, ts: Date.now() / 1000 });
        historyBytes += (before instanceof Uint8Array ? before.length : 0) + (kept ? bytes.length : 0);
      });
      if (historyBytes > HISTORY_BATCH_BYTES) await flushHistory();
    }
  } finally {
    await flushHistory();
  }
  if (delta) bumpSandboxUsage(uid, delta);
  return {
    ok: true,
    saved,
    skipped,
    mtimes: Object.fromEntries(mtimes),
    sha256s: Object.fromEntries(hashes),
  };
}

/** One chunk added to the temporary file; disk full (507): the temporary file is deleted. */
async function appendChunk(
  agent: AgentClient,
  uid: number,
  tmpRel: string,
  data: Buffer,
  truncate: boolean,
): Promise<number> {
  try {
    return await sandboxAppendChunk(agent, tmpRel, data, { truncate });
  } catch (e) {
    if (e instanceof HttpError && e.statusCode === 507) {
      try {
        await sandboxDelete(agent, tmpRel);
      } catch (ex) {
        if (!(ex instanceof HttpError)) throw ex;
      }
      invalidateSandboxUsage(uid);
    }
    throw e;
  }
}

/** Query of a chunk upload: target path, chunk index and count, total size, upload id. */
const CHUNK_QUERY = {
  path: textParam().default(""),
  index: intParam().default(0),
  total: intParam().default(1),
  size: intParam().default(0),
  upload_id: textParam().default(""),
};

/** A large file by chunks (first one: capacity checked under the lock, last one: the temporary file takes its place). */
async function uploadChunk(ctx: FilesContext, q: FastifyRequest): Promise<Dict> {
  const uid = uidDe(q);
  const p = parseParams(q, { query: CHUNK_QUERY }).query;
  const root = await ctx.bac.racine(uid);
  const relPath = p.path;
  const index = p.index;
  const total = p.total;
  const totalSize = p.size;
  if (!relPath || total < 1 || index < 0 || index >= total || totalSize < 0)
    throw new HttpError(400, "Invalid chunk parameters");
  const rel = relEditeur(root, relPath);
  const tmpRel = uploadTmpRel(relPath, p.upload_id);
  const tmp = relEditeur(root, tmpRel);
  const data = q.corpsBrut;
  if (data.length > UPLOAD_CHUNK_HARD_CAP) throw new HttpError(413, "Chunk too large");
  const agent = await agentFor(ctx, uid, "Upload (chunk)");
  let received: number;
  if (index === 0) {
    const [e, eTmp] = await viaAgent("Upload (chunk)", async () => {
      const stats = await statsLots(agent, [rel, tmp]);
      const [first, second] = stats;
      if (first === undefined || second === undefined || stats.length !== 2)
        throw new AgentError("bad_response", "stat without exactly two entries");
      return [first, second] as const;
    });
    if (e.kind === "dir") throw new HttpError(409, "A folder already has this name");
    received = await sousVerrouQuota(uid, async () => {
      const cap = await capaciteImport(ctx.rappel, uid, root, false);
      const net = totalSize - (e.kind === "file" ? Number(e.size) : 0);
      const stale = eTmp.kind === "file" ? Number(eTmp.size) : 0;
      if (cap.limit_bytes !== null && net > cap.limit_bytes)
        throw new HttpError(
          413,
          `Import too large (limit ${Math.floor(cap.limit_bytes / MIB)} MB, ${cap.max_pct}% of the sandbox)`,
        );
      if (!cap.unlimited) {
        if (cap.used_bytes - stale + net > cap.quota_bytes)
          throw new HttpError(413, `Sandbox quota exceeded (${Math.floor(cap.quota_bytes / MIB)} MB)`);
      } else if (cap.remaining_bytes !== null && net > cap.remaining_bytes)
        throw new HttpError(413, "Not enough disk space");
      return appendChunk(agent, uid, tmpRel, data, true);
    });
  } else {
    try {
      received = await appendChunk(agent, uid, tmpRel, data, false);
    } catch (e) {
      if (e instanceof HttpError && e.statusCode === 404) throw new HttpError(409, "Import interrupted");
      throw e;
    }
  }
  const isLast = index >= total - 1;
  if (received > totalSize || (isLast && received !== totalSize)) {
    try {
      await sandboxDelete(agent, tmpRel);
    } catch (ex) {
      if (!(ex instanceof HttpError)) throw ex;
    }
    invalidateSandboxUsage(uid);
    throw new HttpError(400, "Inconsistent received size: import of the file canceled");
  }
  if (!isLast) return { ok: true, done: false };
  const [before, st] = await sousVerrouFichier(cheminHote(root, rel), async () => {
    const a = await histAvant(agent, rel, await etatAgent(agent, rel, 0));
    try {
      await sandboxRename(agent, tmpRel, relPath, { overwrite: true });
    } catch (e) {
      if (e instanceof HttpError) {
        try {
          await sandboxDelete(agent, tmpRel);
        } catch (ex) {
          if (!(ex instanceof HttpError)) throw ex;
        }
        invalidateSandboxUsage(uid);
      }
      throw e;
    }
    return [a, await etatAgent(agent, rel, DOWNLOAD_SHA_MAX)] as const;
  });
  await histEcrire(uid, rel, before, await histAvant(agent, rel, st), "upload");
  invalidateSandboxUsage(uid);
  return {
    ok: true,
    done: true,
    path: relPath,
    mtime: "mtime" in st ? st.mtime : null,
    sha256: st.kind === "file" ? st.sha256 : null,
  };
}

/** Will an import fit? What it adds (overwritten files deducted) compared with the cap of an import and with the space left (exact usage). */
async function precheck(ctx: FilesContext, q: FastifyRequest): Promise<Dict> {
  const uid = uidDe(q);
  const root = await ctx.bac.racine(uid);
  const data = parseBody(q, schemaCorpsPreControleEnvoi);
  const files = data.files ?? [];
  const declared = Math.max(0, data.total_bytes ?? 0);
  const detailed = files.length > 0 && files.length <= PRECHECK_MAX_ENTRIES;
  const requested: [number, string][] = [];
  let escaped = 0;
  if (detailed)
    for (const f of files) {
      try {
        requested.push([Math.max(0, f.size), relEditeur(root, f.path)]);
      } catch (e) {
        if (!(e instanceof HttpError)) throw e;
        escaped += 1;
      }
    }
  const states = requested.length
    ? await viaAgent("Pre-check", async () =>
        statsLots(
          await ctx.bac.agent(uid),
          requested.map(([, r]) => r),
        ),
      )
    : [];
  let total = 0;
  let needed = 0;
  let overwritten = 0;
  if (detailed)
    requested.forEach(([size], i) => {
      const e = states[i];
      const existing = e?.kind === "file" ? Number(e.size) : 0;
      total += size;
      overwritten += Math.min(existing, size);
      needed += Math.max(0, size - existing);
    });
  else total = needed = declared;
  const cap = await capaciteImport(ctx.rappel, uid, root, true);
  const limits = (
    [
      [cap.limit_bytes, "import_limit"],
      [cap.remaining_bytes, "remaining"],
    ] as const
  ).filter((b): b is readonly [number, "import_limit" | "remaining"] => b[0] !== null);
  let allowed: number | null = null;
  let reason = "";
  for (const [b, why] of limits)
    if (allowed === null || b < allowed) {
      allowed = b;
      reason = why;
    }
  const fits = allowed === null || needed <= allowed;
  return {
    fits: fits,
    reason: fits ? "" : reason,
    allowed_bytes: allowed,
    needed_bytes: needed,
    total_bytes: total,
    overwrite_bytes: overwritten,
    escaped: escaped,
    detailed: detailed,
    ...cap,
  };
}

/** Text (or `content_b64` binary) written by the agent under the locks of the account and of the file, the precondition checked again at the replacement. */
async function save(ctx: FilesContext, q: FastifyRequest): Promise<Dict> {
  const uid = uidDe(q);
  const announcedLength =
    integerFromText(q.headers["content-length"] ?? "", { trim: false, sign: "none", unbounded: true }) ?? 0;
  if (announcedLength > SAVE_MAX_BYTES * 2)
    throw new HttpError(413, `Content too large for the editor (${SAVE_MAX_BYTES / MIB} MB max)`);
  const data = parseBody(q, schemaCorpsEnregistrement);
  const relPath = data.path;
  const content = data.content;
  let binary: Buffer | null = null;
  if (content === undefined && data.content_b64 !== undefined) {
    binary = base64Strict(data.content_b64);
    if (binary === null) throw new HttpError(400, "invalid content_b64");
    if (binary.length > 8 * MIB) throw new HttpError(413, "binary content too large (8 MB max)");
  }
  if (!relPath) throw new HttpError(400, "Path required");
  let payload: Buffer;
  if (binary !== null) payload = binary;
  else if (content !== undefined) payload = Buffer.from(content, "utf-8");
  else throw new HttpError(400, "Content (string) required");
  if (payload.length > SAVE_MAX_BYTES)
    throw new HttpError(413, `Content too large for the editor (${SAVE_MAX_BYTES / MIB} MB max)`);
  const root = await ctx.bac.racine(uid);
  const rel = relEditeur(root, relPath);
  const agent = await agentFor(ctx, uid, "Read");
  if (binary === null && (await binaireExistant(agent, rel)))
    throw new HttpError(409, "Binary file: saving refused");
  const ifAbsent = data.if_absent === true;
  const exists = { code: "exists", message: "A file already has this name" };
  const expectedMtime = data.expected_mtime ?? null;
  let expectedSha = data.expected_sha256 ?? null;
  if (expectedSha !== null) {
    if (!SHA_RE.test(expectedSha.toLowerCase()))
      throw new HttpError(400, "invalid expected_sha256 (64 hexadecimal characters)");
    expectedSha = expectedSha.toLowerCase();
  }
  const source = data.source ?? "editor";
  const qMb = await quotaMb(ctx.rappel, uid);
  try {
    const [before, newMtime, duration] = await sousVerrouQuota(uid, () =>
      sousVerrouFichier(cheminHote(root, rel), async () => {
        const st = await etatAgent(agent, rel, DOWNLOAD_SHA_MAX);
        let condition: { ifSha256?: string; ifMtimeNs?: string; ifAbsent?: boolean } = {};
        if (expectedSha !== null || expectedMtime !== null) {
          const conflict = saveConflict(st, expectedMtime, expectedSha);
          if (conflict !== null) throw new HttpError(conflict[0], conflict[1]);
          if (st.kind === "file")
            condition = st.sha256 ? { ifSha256: st.sha256 } : { ifMtimeNs: st.mtime_ns };
        } else if (st.kind === "dir")
          throw new HttpError(409, { code: "is_dir", message: "A folder has this name" });
        if (ifAbsent) {
          if (st.kind !== "missing") throw new HttpError(409, { ...exists });
          condition = { ifAbsent: true };
        }
        const existing = st.kind === "file" ? st.size : 0;
        const netAdded = payload.length - existing;
        if (qMb > 0) {
          const usedBytes = await sandboxUsageBytes(uid, root, { quotaBytes: qMb * MIB });
          if (usedBytes + netAdded > qMb * MIB)
            throw new HttpError(413, `Sandbox quota exceeded (${qMb} MB)`);
        }
        const a = await histAvant(agent, rel, st);
        const t0 = Date.now();
        let r: WriteResult;
        try {
          r = await agent.write(rel, payload, { parents: true, ...condition });
        } catch (e) {
          if (!estErreurAgent(e)) throw e;
          if (e.code === "changed") {
            const st2 = await etatAgent(agent, rel, DOWNLOAD_SHA_MAX);
            throw new HttpError(
              412,
              conflictDetail(st2.kind === "missing", st2, "The file has changed on the disk"),
            );
          }
          if (e.code === "exists") throw new HttpError(409, { ...exists });
          throw agentHttp(e, "Save");
        }
        bumpSandboxUsage(uid, netAdded);
        const d = (Date.now() - t0) / 1000;
        return [a, mtimeS(r.mtime_ns), d] as const;
      }),
    );
    await histEcrire(uid, rel, before, payload, source);
    const ext = suffixeDe(rel).replace(/^\.+/u, "");
    const name = resolveUsername(uid) || `user_${uid}`;
    await metric?.("code_write_time", Math.round(duration * 10_000) / 10_000, {
      ext,
      size: payload.length,
      user: name,
    });
    await metric?.("sandbox_write", 1, { ext, size: payload.length, user: name });
    return { ok: true, size: payload.length, mtime: newMtime, sha256: sha256Bytes(payload) };
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(500, `Write error: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Unexpected error of a structure route: 500 "<label> error: …". */
async function orElse500<T>(label: string, f: () => Promise<T>): Promise<T> {
  try {
    return await f();
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(500, `${label} error: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Erases the files attached to deleted chats, with what the history kept of them; a stopped sandbox is started only when it holds some. */
async function eraseAttachments(ctx: FilesContext, q: FastifyRequest): Promise<Dict> {
  const uid = uidDe(q);
  const root = await ctx.bac.racine(uid);
  const chats = parseBody(q, eraseAttachmentsBodySchema).chat_ids.filter((id) => /^[\w-]+$/u.test(id));
  const gone = new Set(chats.map(attachmentsFolder));
  await forgetFiles(uid, (file) => gone.has(file.split("/", 2).join("/")));
  const held = [...gone].filter((folder) => existsSync(`${root}/${folder}`));
  if (held.length) {
    const agent = await agentFor(ctx, uid, "Deletion");
    for (const f of held) await sandboxDelete(agent, f);
    invalidateSandboxUsage(uid);
  }
  return { ok: true, deleted: held.length };
}

export function writeRoutes(ctx: FilesContext): DefinitionRoute[] {
  return [
    route("POST", "/api/internal/sandbox/erase-attachments", async (q, r) =>
      jsonReply(r, await eraseAttachments(ctx, q)),
    ),
    route("POST", "/api/sandbox/upload", async (q, r) => jsonReply(r, await upload(ctx, q))),
    route("POST", "/api/sandbox/upload-chunk", async (q, r) => jsonReply(r, await uploadChunk(ctx, q))),
    route("DELETE", "/api/sandbox/upload-chunk", async (q, r) => {
      const p = parseParams(q, {
        query: { path: textParam().default(""), upload_id: textParam().default("") },
      }).query;
      const uid = uidDe(q);
      if (!p.path) throw new HttpError(400, "Path required");
      const root = await ctx.bac.racine(uid);
      const tmpRel = uploadTmpRel(p.path, p.upload_id);
      const tmp = relEditeur(root, tmpRel);
      const agent = await agentFor(ctx, uid, "Cancellation");
      if ((await statUn(agent, tmp, "Cancellation")).kind === "missing")
        return jsonReply(r, { ok: true, removed: false });
      await sandboxDelete(agent, tmpRel);
      invalidateSandboxUsage(uid);
      return jsonReply(r, { ok: true, removed: true });
    }),
    route("POST", "/api/sandbox/upload-precheck", async (q, r) => jsonReply(r, await precheck(ctx, q))),
    route("POST", "/api/sandbox/save", async (q, r) => jsonReply(r, await save(ctx, q))),
    route("DELETE", "/api/sandbox/delete", async (q, r) => {
      const { path } = parseParams(q, { query: { path: textParam() } }).query;
      const uid = uidDe(q);
      const rel = relEditeur(await ctx.bac.racine(uid), path);
      const agent = await agentFor(ctx, uid, "Deletion");
      const e = await statUn(agent, rel, "Deletion");
      if (e.kind === "missing") throw new HttpError(404, "Not found");
      const isFile = e.kind === "file" && !e.link;
      const before = isFile ? await histAvant(agent, rel, e) : null;
      return orElse500("Delete", async () => {
        await sandboxDelete(agent, path);
        invalidateSandboxUsage(uid);
        if (isFile) await histEcrire(uid, rel, before, null, "editor");
        return jsonReply(r, { ok: true });
      });
    }),
    route("POST", "/api/sandbox/clear", async (q, r) => {
      const uid = uidDe(q);
      const root = await ctx.bac.racine(uid);
      if (!existsSync(root)) return jsonReply(r, { ok: true, deleted: 0 });
      return orElse500("Clear", async () => {
        const n = await sandboxClear(await agentFor(ctx, uid, "Sandbox emptying"), uid);
        invalidateSandboxUsage(uid);
        return jsonReply(r, { ok: true, deleted: n });
      });
    }),
    route("POST", "/api/sandbox/mkdir", async (q, r) => {
      const uid = uidDe(q);
      const relPath = parseBody(q, schemaCorpsChemin).path;
      if (!relPath) throw new HttpError(400, "Path required");
      relEditeur(await ctx.bac.racine(uid), relPath);
      return orElse500("Mkdir", async () => {
        await sandboxMkdir(await agentFor(ctx, uid, "Folder creation"), relPath);
        return jsonReply(r, { ok: true });
      });
    }),
    route("POST", "/api/sandbox/rename", async (q, r) => {
      const uid = uidDe(q);
      const { old_path: oldPath, new_path: newPath } = parseBody(q, schemaCorpsRenommerFichier);
      if (!oldPath || !newPath) throw new HttpError(400, "Old and new paths required");
      const root = await ctx.bac.racine(uid);
      const a = relEditeur(root, oldPath);
      const b = relEditeur(root, newPath);
      const agent = await agentFor(ctx, uid, "Rename");
      if ((await statUn(agent, a, "Rename")).kind === "missing") throw new HttpError(404, "Source not found");
      if (b !== a && (await statUn(agent, b, "Rename")).kind !== "missing")
        throw new HttpError(409, "An item already has this name in this place");
      return orElse500("Rename", async () => {
        await sandboxRename(agent, oldPath, newPath);
        await recordMove(uid, a, b);
        return jsonReply(r, { ok: true });
      });
    }),
    route("POST", "/api/sandbox/copy", async (q, r) => {
      const uid = uidDe(q);
      const { src: srcRel, dst: dstRel } = parseBody(q, schemaCorpsCopie);
      if (!srcRel || !dstRel) throw new HttpError(400, "Source and destination required");
      const root = await ctx.bac.racine(uid);
      const src = relEditeur(root, srcRel);
      const dst = relEditeur(root, dstRel);
      const agent = await agentFor(ctx, uid, "Copy");
      const e = await statUn(agent, src, "Copy");
      if (e.kind === "missing") throw new HttpError(404, "Source not found");
      if ((await statUn(agent, dst, "Copy")).kind !== "missing")
        throw new HttpError(409, "An item already has this name in this place");
      if (!src || dst === src || dst.startsWith(src + "/"))
        throw new HttpError(400, "A folder cannot be copied into itself");
      await sousVerrouQuota(uid, async () => {
        const qMb = await quotaMb(ctx.rappel, uid);
        const du = await viaAgent("Copy", async () => {
          const r = await agent.fsop("du", { path: src, deadline_s: 30 });
          if (r.bytes === undefined) throw new AgentError("bad_response", "du without a byte count");
          return { bytes: r.bytes, complete: r.complete === true };
        });
        const size = Number(du.bytes);
        if (qMb > 0) {
          if (!du.complete) throw new HttpError(413, "Folder tree too large to check the quota");
          const usedBytes = await sandboxUsageBytes(uid, root, { quotaBytes: qMb * MIB });
          if (usedBytes + size > qMb * MIB) throw new HttpError(413, `Sandbox quota exceeded (${qMb} MB)`);
        }
        await sandboxCopy(agent, srcRel, dstRel);
        bumpSandboxUsage(uid, size);
      });
      if (e.kind === "file" && !e.link) {
        const after = await histAvant(agent, dst, e);
        if (after !== null) await histEcrire(uid, dst, null, after, "editor");
      }
      return jsonReply(r, { ok: true, path: dstRel });
    }),
  ];
}
