// SPDX-License-Identifier: MIT
/** apps/core/src/sandbox/driver.ts — sandbox driver of the core: the sandbox of a remote host is set aside by that host, the local container and /work by the host of this machine, never by Docker in the core. */
import { bestEffort, estDict, groupeDonnees, warnThrottled } from "@elpis/common";
import { schemaReponseConteneurs } from "@elpis/contracts";
import type { Executeur } from "@elpis/db";

import { ClientHttp, delais } from "../llm/client-http";
import { hostFromSpec, isLoopback, lireHotes, sandboxHostFor } from "../relay/hotes";
import type { SandboxHost } from "../relay/hotes";
import { entetesRelais } from "../relay/identite";
import { hostErrorDetail } from "./host-replies-schema";

/** Sandbox driver (tool hosts, `sandboxDriver`: never Docker in the core): absent, the fallback branch. */
export interface SandboxPort {
  /** Remote tool host of the account (not loopback), resolved before its row is deleted; `null`: local sandbox. */
  remoteHostOf?(uid: number): Promise<SandboxHost | null>;
  /** Tool host of this machine when it alone writes the sandboxes folder (one account per service): the local sandbox goes through it; `null`: the console handles it itself. */
  hostHere?(): Promise<SandboxHost | null>;
  /** Sandbox of the account on this host renamed out of reach of account names under this stamp; says whether it found it. */
  setAsideOnHost?(host: SandboxHost, uid: number, username: string, stamp: number): Promise<boolean>;
  /** Sandbox set aside on this host put back under the name of the account. */
  restoreOnHost?(host: SandboxHost, uid: number, username: string, stamp: number): Promise<void>;
  /** Sandbox set aside on this host deleted by it; says whether it found it. */
  discardOnHost?(host: SandboxHost, uid: number, username: string, stamp: number): Promise<boolean>;
  /** Container of the account removed by the host of this machine (processes stopped) before P is set aside; nothing without a host. */
  removeContainer(uid: number, username: string, workDir: string): Promise<void>;
  /** /work `workDir` of the sandbox set aside under `stamp` emptied by the root of the container of this machine's host (files at the UID of the container). */
  purgeWork(uid: number, username: string, workDir: string, stamp: number): Promise<void>;
  /** Network profile of the account changed: applied now by its host to the running sandbox. */
  applyNetworkProfile(uid: number): Promise<void>;
  /** Container of the account destroyed by its host (/work kept) when the account is suspended. */
  destroyContainer(uid: number, username: string): Promise<void>;
}

const HOST_TIMEOUT_S = 600;
const HOST_CONNECT_S = 5;

/** Tool host of the account when it is remote (not loopback); `null`: local sandbox. */
async function remoteHost(uid: number): Promise<SandboxHost | null> {
  const host = await sandboxHostFor(uid, false);
  return host !== null && !isLoopback(host.url) ? host : null;
}

/** Tool host that serves the `SANDBOX_DIR` of this machine: the first loopback host with a service token (without one a host holds no sandbox), never a remote host; `null`: none. */
async function hostOfThisMachine(): Promise<SandboxHost | null> {
  try {
    for (const [id, spec] of lireHotes().hotes) {
      const host = hostFromSpec(id, spec);
      if (host?.token && isLoopback(host.url)) return host;
    }
  } catch (e) {
    warnThrottled("[admin] tool host manifest unreadable, no local host", e);
  }
  return null;
}

/** Refusal of a tool host: HTTP status and `detail` given by the host. */
export class HostError extends Error {
  readonly status: number;
  readonly detail: string;

  constructor(message: string, status: number, detail: string) {
    super(message);
    this.name = "HostError";
    this.status = status;
    this.detail = detail;
  }
}

/** Call of the host in the name of the account (a suspended account is accepted only for a stop or a cleanup; the name is passed: the database may no longer hold its row), JSON body returned; a refusal is thrown with the `detail` of the host. */
export async function callHost(
  host: SandboxHost,
  uid: number,
  username: string | undefined,
  method: "GET" | "POST" | "DELETE",
  path: string,
  options: { json?: unknown; timeoutS?: number; allowSuspended?: boolean } = {},
): Promise<unknown> {
  const client = new ClientHttp({
    delais: delais(options.timeoutS ?? HOST_TIMEOUT_S, { connect: HOST_CONNECT_S }),
  });
  try {
    const r = await client.request(method, `${host.url}${path}`, {
      headers: await entetesRelais(host, uid, username, {
        tolererSuspension: options.allowSuspended === true,
      }),
      ...(options.json === undefined ? {} : { json: options.json }),
    });
    if (r.isSuccess) return r.json();
    let detail: string | null = null;
    try {
      detail = hostErrorDetail(r.json());
    } catch (e) {
      warnThrottled("[admin] tool host error reply is not JSON", e);
    }
    const reason = detail || `HTTP ${r.statusCode}`;
    throw new HostError(`tool host ${host.id}: ${reason}`, r.statusCode, detail ?? "");
  } finally {
    await client.aclose();
  }
}

/** Tells a host that the network profile of an account changed: it reads it again now, and not a few seconds later; a failure is only logged. */
export async function announceNetworkProfile(host: SandboxHost, uid: number): Promise<void> {
  await bestEffort("[sandbox] change of network profile not sent to the tool host", () =>
    callHost(host, uid, undefined, "POST", "/api/internal/sandbox/network", {
      timeoutS: 60,
      allowSuspended: true,
    }),
  );
}

/** Deleted account purged on every tool host declared with a URL and a service token (the others hold nothing); one named failure per host, never thrown. */
export async function purgeAccountOnHosts(uid: number, username: string): Promise<string[]> {
  let declared: [string, SandboxHost | null][];
  try {
    declared = [...lireHotes().hotes].map(([id, spec]) => [id, hostFromSpec(id, spec)]);
  } catch (e) {
    return [`tool host manifest unreadable: ${e instanceof Error ? e.message : String(e)}`];
  }
  const attempts = declared.map(async ([id, host]): Promise<string | null> => {
    if (host === null || !host.token) return null;
    try {
      await callHost(host, uid, username, "POST", "/api/internal/account/purge", {
        timeoutS: 15,
        allowSuspended: true,
      });
      return null;
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      return reason.startsWith(`tool host ${id}:`) ? reason : `tool host ${id}: ${reason}`;
    }
  });
  return (await Promise.all(attempts)).filter((m): m is string => m !== null);
}

/** How many sandboxes run and the memory they take; `null` without a tool host. The host answers for an account: the first administrator. */
export async function runningSandboxes(x: Executeur): Promise<{ count: number; memoryMb: number } | null> {
  const host = await sandboxHostFor(null, false);
  if (!host?.token) return null;
  const [admin] = await x.valeurs("SELECT MIN(id) FROM users WHERE is_admin = 1");
  const reply = await callHost(
    host,
    Number(admin?.[0]),
    undefined,
    "GET",
    "/api/internal/sandboxes/containers",
    { timeoutS: 30, allowSuspended: true },
  );
  const running = schemaReponseConteneurs.parse(reply).containers.filter((c) => c.state === "running");
  const bytes = running.reduce((sum, c) => sum + (c.memory_bytes ?? 0), 0);
  return { count: running.length, memoryMb: bytes / 1024 ** 2 };
}

/** Sandbox port answered by the tool hosts: `P` of a remote host set aside, restored or deleted by that host, the one of this machine too when its host alone writes the sandboxes folder; otherwise the container and /work of the local leftover by the host of this machine; the network profile by the host of the account; only hosts touch Docker. */
export function sandboxDriver(): SandboxPort {
  return {
    remoteHostOf: remoteHost,
    hostHere: async () => (groupeDonnees() === null ? null : hostOfThisMachine()),
    async setAsideOnHost(host, uid, username, stamp) {
      const r = await callHost(host, uid, username, "POST", "/api/internal/sandbox/set-aside", {
        allowSuspended: true,
        json: { stamp },
      });
      return estDict(r) && r["renamed"] === true;
    },
    async restoreOnHost(host, uid, username, stamp) {
      await callHost(host, uid, username, "POST", "/api/internal/sandbox/restore", {
        allowSuspended: true,
        json: { stamp },
      });
    },
    async discardOnHost(host, uid, username, stamp) {
      const r = await callHost(host, uid, username, "POST", "/api/internal/sandbox/discard", {
        allowSuspended: true,
        json: { stamp },
      });
      return estDict(r) && r["deleted"] === true;
    },
    async removeContainer(uid, username) {
      const host = await hostOfThisMachine();
      if (host !== null)
        await callHost(host, uid, username, "POST", "/api/internal/sandboxes/destroy", {
          allowSuspended: true,
        });
    },
    async purgeWork(uid, username, _workDir, stamp) {
      const host = await hostOfThisMachine();
      if (host === null) throw new Error("no tool host declared");
      await callHost(host, uid, username, "POST", "/api/internal/sandbox/purge-work", {
        allowSuspended: true,
        json: { stamp },
      });
    },
    async applyNetworkProfile(uid) {
      const host = await sandboxHostFor(uid, false);
      if (host !== null) await announceNetworkProfile(host, uid);
    },
    async destroyContainer(uid, username) {
      const host = await sandboxHostFor(uid, false);
      if (host === null) throw new Error("no tool host declared");
      await callHost(host, uid, username, "POST", "/api/internal/sandboxes/destroy", {
        allowSuspended: true,
      });
    },
  };
}
