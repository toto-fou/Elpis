// SPDX-License-Identifier: MIT
/** services/browser/src/handover.ts — files of the account's /work: this service has no right there, the sandbox agent reads and writes them for it. */
import fs from "fs";
import http from "http";
import path from "path";

const AGENT_SOCKET = process.env.ELPIS_AGENT_SOCKET || "/run/elpis/agent.sock";
/** Silence of the agent after which a file is given up (ms). */
const SILENCE_MS = parseInt(process.env.PW_AGENT_SILENCE_MS || "60000", 10);
/** Names tried for a file that must not replace another one. */
const NAMES_MAX = 1000;

/** File the account received. */
export interface GivenFile {
  file: string;
  path: string;
  size: number;
}

/** Request to the sandbox agent; its body: a content, or a file of this service. */
function askAgent(
  method: "GET" | "PUT",
  route: string,
  params: Record<string, string>,
  source: Buffer | string = Buffer.alloc(0),
): Promise<{ status: number; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        socketPath: AGENT_SOCKET,
        method,
        path: `${route}?${new URLSearchParams(params)}`,
        headers: { host: "agent", "content-length": sizeOf(source) },
        timeout: SILENCE_MS,
      },
      (reply) => {
        const parts: Buffer[] = [];
        reply.on("data", (chunk: Buffer) => parts.push(chunk));
        reply.on("end", () => resolve({ status: reply.statusCode ?? 0, body: Buffer.concat(parts) }));
        reply.on("error", reject);
      },
    );
    request.on("timeout", () => request.destroy(new Error("no answer")));
    request.on("error", (e) =>
      reject(new Error(`The sandbox did not answer (${params.path}): ${e.message}`)),
    );
    if (typeof source !== "string") request.end(source);
    else
      fs.createReadStream(source, { highWaterMark: 1 << 20 })
        .on("error", (e) => request.destroy(e))
        .pipe(request);
  });
}

const sizeOf = (source: Buffer | string): number =>
  typeof source === "string" ? fs.statSync(source).size : source.length;

/** Refusal of the agent, by its code (`is_dir`, `no_space`…). */
const refusal = (rel: string, status: number, body: Buffer): Error =>
  new Error(
    `The sandbox refused /work/${rel}: ${/"error": *"([a-z_]+)"/.exec(body.toString("utf8"))?.[1] ?? status}`,
  );

/** Writes a file in the folder `dir` of /work, from a content or from a file of this service; `free`: under a name no file has. */
export async function giveFile(
  dir: string,
  name: string,
  source: Buffer | string,
  free = false,
): Promise<GivenFile> {
  const { name: stem, ext } = path.parse(name);
  const size = sizeOf(source);
  for (let i = 0; i <= NAMES_MAX; i++) {
    const file = i === 0 ? name : `${stem} (${i})${ext}`;
    const rel = `${dir}/${file}`;
    // After a taken name, a read of no byte finds the next free one: the content is not sent again for each.
    if (i > 0 && (await askAgent("GET", "/v1/read", { path: rel, length: "0" })).status !== 404) continue;
    const params = { path: rel, parents: "1", max: String(size), ...(free ? { if_absent: "1" } : {}) };
    const { status, body } = await askAgent("PUT", "/v1/write", params, source);
    if (status === 200) return { file, path: `/work/${rel}`, size };
    // 412: a file has this name; 409: a folder.
    if (!free || (status !== 412 && status !== 409)) throw refusal(rel, status, body);
  }
  throw new Error(`No free name for /work/${dir}/${name}`);
}

/** Content of a file of /work, `null` when there is none. */
export async function accountFile(rel: string): Promise<Buffer | null> {
  const { status, body } = await askAgent("GET", "/v1/read", { path: rel });
  if (status === 404) return null;
  if (status !== 200) throw refusal(rel, status, body);
  return body;
}
