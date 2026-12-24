// SPDX-License-Identifier: MIT
/** packages/browser/src/mode.ts — browser service of an account, in its sandbox (socket of `<P>/.elpis-agent`, sandbox token), and the request that reaches it. */
import { closeSync, readFileSync } from "node:fs";
import path from "node:path";

import { AGENT_RUN_DIR, BROWSER_HOST_NAMES, BROWSER_STATES_DIR, BROWSER_UID } from "@elpis/sandbox";
import { isErrno, warnThrottled } from "@elpis/common";
import { config, inUserDb, safeSandboxName } from "@elpis/config";
import { grabSocket } from "@elpis/security";
import { Agent, request } from "undici";

import { warnNameOnly } from "./trace";

/** Sub-folder of the tokens in the tool host's runtime folder. */
const TOKENS_DIR = "navigateur";

/** Folder of the sandbox browser tokens, private to the tool host (0700): `RUNTIME_DIRECTORY` (its systemd unit), else `<data>/user_db/run`; never in `<P>`. */
export function browserTokensDir(): string {
  const run = process.env["RUNTIME_DIRECTORY"]?.split(":")[0];
  return path.posix.join(run || inUserDb("run"), TOKENS_DIR);
}

/** Bounds of the reads from a sandbox service (the sandbox is hostile); tests can set them. */
export const sandboxServiceSettings = {
  /** Most bytes read from a reply of the sandbox service (screenshots and PDF included); beyond, the request fails. */
  maxResponse: 64 * 1024 * 1024,
  /** Account of a service whose start did not say it. */
  uid: BROWSER_UID,
};

/** Browser service of an account, in its sandbox: unix socket on the host and sandbox token. */
export interface BrowserService {
  readonly socket: string;
  readonly token: string;
  /** Account of the service on this host: a token never goes to a socket that another one made, the agent's shell writing in that folder too. */
  readonly uid?: number;
}

/** Paths on the host of an account's browser: `<P>` (`<SANDBOX_DIR>/<safe name>`), service socket, relay socket, certificate, saved session states, service and relay tokens (host runtime folder). */
export function sandboxBrowserPaths(username: string): {
  socket: string;
  relay: string;
  ca: string;
  states: string;
  token: string;
  relayToken: string;
} {
  const folder = path.posix.join(config.SANDBOX_DIR, safeSandboxName(username));
  const run = path.posix.join(folder, AGENT_RUN_DIR);
  return {
    socket: path.posix.join(run, BROWSER_HOST_NAMES.socket),
    relay: path.posix.join(run, BROWSER_HOST_NAMES.relay),
    ca: path.posix.join(run, BROWSER_HOST_NAMES.ca),
    states: path.posix.join(folder, BROWSER_STATES_DIR),
    token: path.posix.join(browserTokensDir(), `${safeSandboxName(username)}.service.token`),
    relayToken: path.posix.join(browserTokensDir(), `${safeSandboxName(username)}.relay.token`),
  };
}

/** Token read from a host file (first line, `""` when missing) and, for the service's, its account on this host (second line). */
export function sandboxToken(path: string): [token: string, uid: string] {
  try {
    const [token = "", uid = ""] = readFileSync(path, "utf8").split("\n");
    return [token.trim(), uid.trim()];
  } catch (e) {
    if (!isErrno(e, "ENOENT")) warnNameOnly("[browser] relay token file unreadable", e);
    return ["", ""];
  }
}

/** THE resolver: browser service of the sandbox of the account `username`; starts nothing. */
export function browserService(username: string): BrowserService {
  const c = sandboxBrowserPaths(username);
  const [token, uid] = sandboxToken(c.token);
  return { socket: c.socket, token, ...(uid === "" ? {} : { uid: Number(uid) }) };
}

interface ServiceRequestOptions {
  readonly methode?: string;
  readonly entetes?: Record<string, string>;
  readonly corps?: string | Buffer;
  readonly delaiMs: number;
}

/** Request to an account's service (`path` with its query): status and body; transport failures throw like undici (codes `E…`, `UND_ERR_*`). */
export async function serviceRequest(
  s: BrowserService,
  path: string,
  o: ServiceRequestOptions,
): Promise<{ statut: number; corps: Buffer }> {
  const options = {
    method: (o.methode ?? "GET") as "GET",
    headers: { ...o.entetes, authorization: `Bearer ${s.token}` },
    body: o.corps,
    headersTimeout: o.delaiMs,
    bodyTimeout: o.delaiMs,
  };
  const fd = grabSocket(s.socket, s.uid ?? sandboxServiceSettings.uid);
  const agent = new Agent({
    connect: { socketPath: `/proc/self/fd/${fd}`, timeout: 5_000 },
    maxResponseSize: sandboxServiceSettings.maxResponse,
  });
  try {
    const r = await request(`http://browser${path}`, { ...options, dispatcher: agent });
    return { statut: r.statusCode, corps: Buffer.from(await r.body.arrayBuffer()) };
  } finally {
    await agent.close().catch((e: unknown) => warnThrottled("[browser] service connection not closed", e));
    closeSync(fd);
  }
}
