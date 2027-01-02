// SPDX-License-Identifier: MIT
/** packages/bureau/src/agent.ts — desktop agent of the LAN machines: targets the account may use, resolution by name (never a URL from the client), HTTP transport and uniform errors. */
import { estDict, warnThrottled } from "@elpis/common";
import { getPy, pyJsonLoads, rstripPy, stripPy, strPy, veritePy } from "@elpis/common/legacy";
import type { Dict } from "@elpis/common";
import { config, getDesktopTargets, reloadDesktopConfigFromDisk } from "@elpis/config";
import type { DesktopTarget } from "@elpis/config";
import { Agent, request } from "undici";

import { agentUtilisateur, err } from "./ports";
import {
  contexteRequests,
  corpsJsonRequests,
  ErreurRequests,
  texteJsonRequests,
  traduire,
  validerUrl,
  verifierSchema,
} from "./requetes";
import { getActiveTarget } from "./session";

export type Cible = DesktopTarget;

/** Accounts as the desktop sees them: which machines one drives. */
export interface ComptesBureau {
  machines(username: string): Promise<(machine: string) => boolean>;
}

let comptes: ComptesBureau | null = null;

export function installerComptesBureau(port: ComptesBureau | null): void {
  comptes = port;
}

/** `_toolkit.ok`. */
export function ok(champs: Dict = {}): Dict {
  return { ok: true, ...champs };
}

/** The machines an account drives, in the order of the configuration: none when its rights cannot be read, those open to everyone without an account. */
export async function allowedTargets(cibles: readonly Cible[], username: string): Promise<Cible[]> {
  const name = stripPy(username || "");
  if (!name || comptes === null) return cibles.filter((c) => c.access !== "list");
  try {
    const drives = await comptes.machines(name);
    return cibles.filter((c) => drives(c.name));
  } catch (e) {
    warnThrottled("[desktop] rights of the account unreadable: no machine", e);
    return [];
  }
}

/** Reloads the targets without ever failing: the last known configuration stays in place. */
export function rechargerCibles(): void {
  try {
    reloadDesktopConfigFromDisk();
  } catch {
    return;
  }
}

/** Explicit name > the account's active target > `default` target > first allowed one; `null` without a target. */
export async function resolveTarget(name: string, username = ""): Promise<Cible | null> {
  rechargerCibles();
  let nom = name;
  if (!nom && username) {
    try {
      nom = (await getActiveTarget(username)) || "";
    } catch {
      nom = "";
    }
  }
  const cibles = await allowedTargets(getDesktopTargets(false), username);
  if (nom) for (const c of cibles) if (c.name === nom) return c;
  for (const c of cibles) if (c.default) return c;
  return cibles[0] ?? null;
}

export function noTargetErr(): Dict {
  return err("no_target", "no desktop control target is configured", {
    fix: "add one in Admin → Vision & Desktop (name, OS, agent URL)",
    nextAction: "ask the user to configure a target, then retry",
  });
}

/** Pure read endpoints: replayed on a network error; everything else mutates (never replayed). */
export const RETRY_ON_CONN: ReadonlySet<string> = new Set([
  "/health",
  "/screenshot",
  "/ui_tree",
  "/windows",
  "/clipboard_get",
  "/wait_window",
]);
/** On a read timeout, `/wait_window` is not replayed: the wait would double. */
export const RETRY_ON_TIMEOUT: ReadonlySet<string> = new Set(
  [...RETRY_ON_CONN].filter((e) => e !== "/wait_window"),
);
const CONNEXION = new Set(["ConnectionError", "ConnectTimeout", "SSLError", "ProxyError"]);
const DELAI = new Set(["ReadTimeout", "Timeout"]);

/** Wait between two attempts; tests can replace it. */
export const ATTENTE_AGENT = { dormir: (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms)) };

type Reponse = { statut: number; corps: Uint8Array; typeContenu: string | null };

const agents = new Map<number, Agent>();

/** Reused session (keep-alive, 16 connections per host), one pool per connection timeout. */
function agentHttp(delaiMs: number): Agent {
  let a = agents.get(delaiMs);
  if (a === undefined) {
    a = new Agent({
      connect: { timeout: delaiMs, secureContext: contexteRequests() },
      connections: 16,
      allowH2: false,
    });
    agents.set(delaiMs, a);
  }
  return a;
}

/** Closes the connections kept to the agents (process shutdown, tests). */
export async function fermerAgentsBureau(): Promise<void> {
  const tous = [...agents.values()];
  agents.clear();
  await Promise.allSettled(tous.map((a) => a.close()));
}

async function envoyer(
  brute: string,
  methode: string,
  corps: Buffer | null,
  delaiS: number,
  jeton = "",
): Promise<Reponse> {
  const url = validerUrl(brute);
  verifierSchema(url);
  try {
    new URL(url);
  } catch (e) {
    throw new ErreurRequests("InvalidURL", `Invalid URL '${url}'`, { cause: e });
  }
  const ms = Math.max(1, Math.round(delaiS * 1000));
  const entetes: Record<string, string> = {
    accept: "*/*",
    "user-agent": agentUtilisateur(),
    "x-elpis-timeout": strPy(delaiS),
  };
  if (corps !== null) entetes["content-type"] = "application/json";
  if (jeton) entetes["authorization"] = `Bearer ${jeton}`;
  let recues = false;
  try {
    const r = await request(url, {
      method: methode as "GET",
      headers: entetes,
      body: corps ?? undefined,
      dispatcher: agentHttp(ms),
      headersTimeout: ms,
      bodyTimeout: ms,
    });
    recues = true;
    const octets = new Uint8Array(await r.body.arrayBuffer());
    const type = r.headers["content-type"];
    return {
      statut: r.statusCode,
      corps: octets,
      typeContenu: Array.isArray(type) ? type.join(", ") : (type ?? null),
    };
  } catch (e) {
    throw traduire(e, recues);
  }
}

/** Reason of an error response (`detail`, `error`, `message`), else `null`. */
export function agentErrMessage(r: Reponse): string | null {
  let corps: unknown;
  try {
    corps = pyJsonLoads(texteJsonRequests(r));
  } catch {
    return null;
  }
  if (!estDict(corps)) return null;
  for (const k of ["detail", "error", "message"]) {
    const v = getPy(corps, k);
    if (typeof v === "string" && stripPy(v)) return v;
  }
  return null;
}

/** Agent token: the machine's `agent_token`, else `DESKTOP_AGENT_TOKEN` from the environment; read on each call. */
function jetonAgent(cible: Cible): string {
  return stripPy(cible.agent_token || (process.env["DESKTOP_AGENT_TOKEN"] ?? ""));
}

/** Calls the agent; bounded replay (`desktop.transport_retries`) of reads only on a network error; JSON response or uniform `err()`. */
export async function agentReq(
  cible: Cible,
  endpoint: string,
  payload: Dict | null = null,
  methode: "GET" | "POST" = "POST",
  timeout: number | null = null,
): Promise<Dict> {
  const url = rstripPy(cible.agent_url, "/") + endpoint;
  const t = timeout ?? config.DESKTOP_AGENT_TIMEOUT_SEC;
  const essais = config.DESKTOP_TRANSPORT_RETRIES;
  let tentative = 0;
  let r: Reponse;
  for (;;) {
    try {
      r = await envoyer(
        url,
        methode,
        methode === "GET" ? null : corpsJsonRequests(payload ?? {}),
        t,
        jetonAgent(cible),
      );
      break;
    } catch (e) {
      const nom = e instanceof Error ? e.name : "";
      if (CONNEXION.has(nom)) {
        if (tentative < essais && RETRY_ON_CONN.has(endpoint)) {
          tentative += 1;
          await ATTENTE_AGENT.dormir(300 * tentative);
          continue;
        }
        return err(
          "agent_unreachable",
          `control-agent for '${cible.name}' is unreachable at ${cible.agent_url}`,
          { fix: "check the agent is running on the target and agent_url/port are correct", retryable: true },
        );
      }
      if (DELAI.has(nom)) {
        if (tentative < essais && RETRY_ON_TIMEOUT.has(endpoint)) {
          tentative += 1;
          await ATTENTE_AGENT.dormir(300 * tentative);
          continue;
        }
        return err("agent_timeout", `control-agent for '${cible.name}' timed out after ${t}s`, {
          fix: "the target may be busy; retry, or raise desktop.agent_timeout_sec",
          retryable: true,
        });
      }
      return err("agent_error", e instanceof Error ? e.message : strPy(e));
    }
  }
  if (r.statut === 501)
    return err("agent_unsupported", agentErrMessage(r) || "the agent cannot perform this on the target", {
      fix:
        "this op may be unavailable on the target's session (e.g. Wayland " +
        "input blocked), OR the control-agent on the VM is OUTDATED and does " +
        "not implement this op yet — redeploy desktop-agent and restart it",
      endpoint,
    });
  if (r.statut === 401)
    return err("agent_auth", agentErrMessage(r) || "the control-agent refused the token", {
      fix: "set the machine's agent token (DESKTOP_AGENT_TOKEN) to the one in agent_token.txt on the target",
      endpoint,
    });
  if (r.statut === 503)
    return err("agent_busy", agentErrMessage(r) || "the control-agent is busy or an operation is stuck", {
      fix: "wait for the current op to finish, or restart the agent on the VM (run.bat)",
      endpoint,
      retryable: false,
    });
  if (r.statut !== 200)
    return err("agent_http_error", agentErrMessage(r) || `control-agent returned ${r.statut}`, {
      status: r.statut,
    });
  let data: unknown;
  try {
    data = pyJsonLoads(texteJsonRequests(r));
  } catch {
    return err("agent_bad_response", "control-agent returned non-JSON");
  }
  if (estDict(data) && data["ok"] === false && veritePy(getPy(data, "error")))
    return err("agent_op_failed", strPy(data["error"]));
  return estDict(data) ? data : { ok: true, result: data };
}
