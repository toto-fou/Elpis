// SPDX-License-Identifier: MIT
/** apps/core/src/ops/tool-host-work.ts — accounts' /work read and written by the tool host of their sandbox, for backup and restore. */
import { randomBytes } from "node:crypto";

import { getUsernameById } from "@elpis/auth";
import { bestEffort, estDict, warnThrottled } from "@elpis/common";
import type { Dict } from "@elpis/common";
import type { Executeur } from "@elpis/db";
import { Agent, request } from "undici";

import type { CoreModule } from "../core-module";
import type { CycleDeVie } from "../cycle";
import type { Journal } from "../journal";
import { ClientHttp, delais } from "../llm/client-http";
import type { ReponseFlux } from "../llm/client-http";
import { sandboxHostFor } from "../relay/hotes";
import type { SandboxHost } from "../relay/hotes";
import { entetesRelais } from "../relay/identite";
import { setWorkPort, zipDate } from "./backup";
import type { WorkPort } from "./backup";
import { ZIP64_LIMIT } from "./zip-disque";
import { readStreamError, readUploadReply, readWorkEntry, readWorkSummary } from "./work-reply-schema";
import type { EcrivainZip } from "./zip-disque";

/** Bound given to the host: the copy is streamed, nothing is kept in memory. */
const BACKUP_WORK_MAX_ENTRIES = 5_000_000;

const TIMEOUT_S = 600;
const CONNECT_S = 5;
const FRAME_MAX = 64 * 1024 * 1024;
const NO_AGENT = "agent_unavailable";
/** JSON of the tool host: strict UTF-8, a leading BOM dropped. */
const UTF8 = new TextDecoder("utf-8", { fatal: true });

/** Refusal of the host or of the agent of its sandbox; empty `code`: the message reads as it is. */
class WorkError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** Why a /work was not read, without internal detail when the host did not answer. */
function reasonOf(e: WorkError): string {
  return e.code ? `${e.code}: ${e.message}` : e.message;
}

type Frame = readonly ["J", Dict] | readonly ["D", Buffer];

/** Frames "kind, length on 4 bytes, body" of the host's stream: "D" for bytes, "J" for a JSON object. */
async function* readFrames(body: AsyncIterable<Uint8Array>): AsyncGenerator<Frame> {
  let chunks: Buffer[] = [];
  let length = 0;
  let expected = 5;
  let kind = "";
  const take = (n: number): Buffer => {
    const all = chunks.length === 1 ? (chunks[0] as Buffer) : Buffer.concat(chunks, length);
    chunks = length > n ? [all.subarray(n)] : [];
    length -= n;
    return all.subarray(0, n);
  };
  for await (const chunk of body) {
    chunks.push(Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength));
    length += chunk.byteLength;
    while (length >= expected) {
      if (kind === "") {
        const head = take(5);
        const g = head.toString("latin1", 0, 1);
        const n = head.readUInt32BE(1);
        if ((g !== "J" && g !== "D") || n > FRAME_MAX) throw new WorkError("bad_response", "trame invalide");
        kind = g;
        expected = n;
        continue;
      }
      const content = Buffer.from(take(expected));
      const g = kind;
      kind = "";
      expected = 5;
      if (g === "D") {
        yield ["D", content];
        continue;
      }
      const value: unknown = JSON.parse(UTF8.decode(content));
      if (!estDict(value)) throw new WorkError("bad_response", "trame invalide");
      yield ["J", value];
    }
  }
  if (length > 0 || kind !== "") throw new WorkError("bad_response", "trame tronquée");
}

/** Stream of an account's /work: entries (`entry`) and bytes; `outcome` (the host's summary) once all is read. */
class HostStream implements AsyncIterable<Buffer | Dict> {
  outcome: Dict | null = null;
  private readonly response: ReponseFlux;
  private readonly client: ClientHttp;

  constructor(response: ReponseFlux, client: ClientHttp) {
    this.response = response;
    this.client = client;
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<Buffer | Dict> {
    for await (const [kind, body] of readFrames(this.response.aiterBytes())) {
      if (kind === "D") {
        yield body;
      } else if (Object.hasOwn(body, "fin")) {
        const outcome = body["fin"];
        this.outcome = estDict(outcome) ? outcome : {};
        return;
      } else if (Object.hasOwn(body, "error")) {
        const { code, message } = readStreamError(body);
        throw new WorkError(code, message);
      } else {
        yield body;
      }
    }
    throw new WorkError("bad_response", "flux interrompu");
  }

  async close(): Promise<void> {
    await this.response.aclose();
    await this.client.aclose();
  }
}

/** Detail of a refusal of the host (`detail` of its JSON reply). */
function hostDetail(status: number, content: Uint8Array): string {
  const detail = bestEffort(
    "[backup] read host refusal detail",
    () => {
      const body: unknown = JSON.parse(UTF8.decode(content));
      return estDict(body) ? body["detail"] : undefined;
    },
    (e) => e instanceof SyntaxError,
  );
  return typeof detail === "string" && detail ? detail : `HTTP ${status}`;
}

/** The account's tool host, and the name it knows the account by; without a declared host, the /work is not read. */
async function accountHost(x: Executeur, uid: number): Promise<[SandboxHost, string]> {
  const host = await sandboxHostFor(uid, false);
  if (host === null) throw new WorkError("", "hôte d'outils non déclaré");
  return [host, (await getUsernameById(x, uid)) || `user_${uid}`];
}

/** Stream of the account's /work through the tool host (which starts a stopped sandbox, then stops it again); a silent host is reported as unreachable. */
async function openStream(host: SandboxHost, uid: number, name: string): Promise<HostStream> {
  const client = new ClientHttp({ delais: delais(TIMEOUT_S, { connect: CONNECT_S }) });
  let response: ReponseFlux;
  try {
    response = await client.stream("POST", `${host.url}/api/internal/sandbox/backup-work`, {
      headers: await entetesRelais(host, uid, name, { tolererSuspension: true }),
    });
  } catch (e) {
    warnThrottled("[backup] tool host unreachable", e);
    await client.aclose();
    throw new WorkError("", "hôte d'outils injoignable (démarrez-le : ./elpis start)");
  }
  if (response.statusCode >= 200 && response.statusCode < 300) return new HostStream(response, client);
  try {
    throw new WorkError("", `hôte d'outils : ${hostDetail(response.statusCode, await response.aread())}`);
  } finally {
    await response.aclose();
    await client.aclose();
  }
}

/** The host's entries written to the zip under `arcroot`; a truncated file is commented as incomplete; returns the host's summary. */
async function copyStream(
  stream: HostStream,
  arcroot: string,
  zip: EcrivainZip,
  incomplete: string[],
): Promise<{ outcome: Dict; unreadable: number }> {
  const it = stream[Symbol.asyncIterator]();
  let current = await it.next();
  let discarded = false;
  let unreadable = 0;
  while (!current.done) {
    const x = current.value;
    if (Buffer.isBuffer(x)) {
      if (!discarded) throw new WorkError("bad_response", "octets hors d'une entrée");
      current = await it.next();
      continue;
    }
    if (!Object.hasOwn(x, "entry")) {
      current = await it.next();
      continue;
    }
    const announced = readWorkEntry(x);
    discarded = announced === null;
    if (announced === null) {
      unreadable++;
      incomplete.push("une entrée illisible de l'hôte — non sauvegardée");
      current = await it.next();
      continue;
    }
    const { entry: entry, size: size } = announced;
    let written = 0;
    const body = async function* (): AsyncGenerator<Buffer> {
      for (;;) {
        current = await it.next();
        if (current.done) return;
        const v = current.value;
        if (!Buffer.isBuffer(v)) {
          if (Object.hasOwn(v, "entry")) return;
          continue;
        }
        written += v.length;
        yield v;
      }
    };
    try {
      await zip.ajouterFlux(
        {
          nom: `${arcroot}/${entry}`,
          dateHeure: zipDate(announced.mtime_ns / 1e9),
          attributsExternes: (0o100000 | (announced.mode & 0o7777)) * 0x10000,
          forceZip64: size >= ZIP64_LIMIT,
        },
        body(),
      );
    } finally {
      if (written < size) {
        zip.commenterDernier("incomplet");
        incomplete.push(`${entry} — incomplet (${written}/${size} octets)`);
      }
    }
  }
  return { outcome: stream.outcome ?? {}, unreadable };
}

/** One file sent under /work through the host (form `path` + `data`); returns its reply, or a transport failure as `agent_unavailable`. */
async function sendFile(
  agent: Agent,
  host: SandboxHost,
  uid: number,
  name: string,
  rel: string,
  content: Buffer,
): Promise<{ ok: boolean; code: string; status: number }> {
  const boundary = randomBytes(16).toString("hex");
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="path"\r\n\r\n${rel}\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="size"\r\n\r\n${content.length}\r\n`),
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="data"; filename="f"\r\nContent-Type: application/octet-stream\r\n\r\n`,
    ),
    content,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  try {
    const r = await request(`${host.url}/api/internal/sandbox/work-file`, {
      dispatcher: agent,
      method: "POST",
      headers: {
        ...(await entetesRelais(host, uid, name, { tolererSuspension: true })),
        "content-type": `multipart/form-data; boundary=${boundary}`,
      },
      body: body,
    });
    const raw = Buffer.from(await r.body.arrayBuffer());
    if (r.statusCode === 413) return { ok: false, code: "too_large", status: 413 };
    if (r.statusCode !== 200) return { ok: false, code: NO_AGENT, status: 0 };
    return readUploadReply(JSON.parse(UTF8.decode(raw)));
  } catch (e) {
    warnThrottled("[backup] work file upload to tool host failed", e);
    return { ok: false, code: NO_AGENT, status: 0 };
  }
}

/** Access to the accounts' /work through the tool host of their sandbox (`setWorkPort`). */
export function toolHostWorkPort(x: Executeur, journal?: Journal): WorkPort {
  return {
    async backUp(userId, arcroot, zip, skipped) {
      const incomplete: string[] = [];
      let outcome: Dict;
      let unreadable: number;
      let stream: HostStream | null = null;
      try {
        const [host, name] = await accountHost(x, userId);
        stream = await openStream(host, userId, name);
        ({ outcome, unreadable } = await copyStream(stream, arcroot, zip, incomplete));
      } catch (e) {
        if (e instanceof Error && e.name === "AbortError") throw e;
        if (e instanceof WorkError) {
          skipped.push(`${arcroot} — ${reasonOf(e)} : /work non sauvegardé`);
        } else {
          journal?.warn({ err: e }, `[backup] /work du compte ${userId} illisible`);
          const name = e instanceof Error ? e.name : "Exception";
          skipped.push(
            `${arcroot} — ${name}: ${e instanceof Error ? e.message : String(e)} : /work incomplet`,
          );
        }
        return false;
      } finally {
        await stream?.close();
        skipped.push(...incomplete.map((i) => `${arcroot}/${i}`));
      }
      const summary = readWorkSummary(outcome);
      for (const o of summary.skipped) skipped.push(`${arcroot}/${o.path} — ${o.error}`);
      const left = summary.omitted - summary.skipped.length;
      if (left > 0) skipped.push(`${arcroot} — ${left} autre(s) entrée(s) omise(s)`);
      if (summary.truncated)
        skipped.push(`${arcroot} — sauvegarde tronquée (${BACKUP_WORK_MAX_ENTRIES} entrées au plus)`);
      // An entry or a note the host sent that does not read leaves the account's /work unverified: the archive is marked incomplete.
      if (unreadable > 0 || summary.unreadableNotes > 0) return false;
      return true;
    },

    async restore(userId, batch, readEntry, restored, errors) {
      const found = await bestEffort("[backup] resolve account tool host", () => accountHost(x, userId));
      const [host, name] = found ?? ([null, ""] as const);
      if (host === null) {
        for (const [n] of batch) errors.push(`${n}: ${NO_AGENT}`);
        return;
      }
      const agent = new Agent({
        connect: { timeout: CONNECT_S * 1000 },
        headersTimeout: TIMEOUT_S * 1000,
        bodyTimeout: TIMEOUT_S * 1000,
      });
      try {
        for (const [i, [entry, rel]] of batch.entries()) {
          const r = await sendFile(agent, host, userId, name, rel, await readEntry(entry));
          if (r.ok) {
            restored.push(entry);
          } else if (r.status) {
            errors.push(`${entry}: ${r.code}`);
          } else {
            for (const [n] of batch.slice(i)) errors.push(`${n}: ${r.code}`);
            return;
          }
        }
      } finally {
        void agent.destroy();
      }
    },
  };
}

/** Core process: the console, the scheduled remote backup and the restore go through the tool host of each account's sandbox. */
export function connectWorkPort(cycle: CycleDeVie, x: Executeur, journal: Journal): void {
  setWorkPort(toolHostWorkPort(x, journal));
  cycle.alArret("accès au /work des comptes", () => setWorkPort(null));
}

/** Account /work access of the sandbox hosts (backup and restore); last of the "jobs" stage, so it stops after the other features. */
export const module: CoreModule = {
  name: "accounts-work",
  wire: {
    jobs: (ctx) => connectWorkPort(ctx.cycle, ctx.base, ctx.journal.child({ domaine: "backup" })),
  },
};
