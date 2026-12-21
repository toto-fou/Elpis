// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/browser/appel.ts — call of a pw_* tool: account, refusal of another account's session or, for a sub-agent, of a session opened for a secret that leaves sub-agents out, client of the service for the owner, AX memory of the host's database. */
import { estDict } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { envInt } from "@elpis/config";
import type { Base } from "@elpis/db";
import {
  ClientNavigateur,
  errPw,
  parsePageState,
  parseSessionsList,
  pwOwner,
  pwOwnerEnfant,
  rappelOnglet,
  refusSessionDAutrui,
} from "@elpis/browser";
import { getUsername, readMetaField } from "@elpis/mcp-tools";
import type { ContexteAppel } from "@elpis/mcp-tools";
import { current, lireSousAgent } from "@elpis/security";
import type { SousAgentHote } from "@elpis/security";

import type { Journal } from "../../journal";
import { accountJudge, accountService, BrowserUnavailable, notStarted } from "./sandbox-service";
import { liaison } from "./liaisons";
import { refusSecret } from "./secrets";
import type { PortSecrets } from "./secrets";

/** Services of a pw_* tool: AX database of the host (`null` = AX memory off), log, vault of the core (absent: ordinary sessions only). */
export interface ServicesBrowser {
  readonly ax: () => Base | null;
  readonly journal: Journal;
  readonly secrets?: PortSecrets | null;
}

/** Role of the caller towards the browser: the chat (session of the account), a sub-agent with an isolated session (its own only), a sub-agent on the session of the account. */
type PorteeNavigateur = "compte" | "isolee" | "compte-delegue";

export interface Appel {
  readonly username: string;
  readonly client: ClientNavigateur;
  readonly ax: Base | null;
  readonly portee: PorteeNavigateur;
}

/** Sub-agent of the call (verified identity, else `_meta`); `null` for the chat. */
export function sousAgentDe(ctx: ContexteAppel): SousAgentHote | null {
  return current()?.subagent ?? lireSousAgent(ctx.meta?.["subagent"]);
}

/** Owner that the service sees: the account, or the hash of the child with an isolated session (its sessions, quota and cleaning never touch those of the account nor of a sibling). */
export function proprietaireDe(
  username: string,
  sa: SousAgentHote | null,
): { owner: string; portee: PorteeNavigateur } {
  if (sa === null) return { owner: pwOwner(username), portee: "compte" };
  if (sa.browser_session === "user") return { owner: pwOwner(username), portee: "compte-delegue" };
  return { owner: pwOwnerEnfant(username, sa.id), portee: "isolee" };
}

/** First step of each tool: a refusal (session unknown or of another account; session opened for a secret whose policy leaves sub-agents out, for a sub-agent), or the call in the name of the account or of the isolated child, with the images asked for by the core (`_meta`). */
export async function ouvrirAppel(
  ctx: ContexteAppel,
  s: ServicesBrowser,
  sessionId: string | null,
): Promise<{ refus: Dict } | { refus: null; appel: Appel }> {
  const username = getUsername(ctx);
  const refus = await refusSessionDAutrui(sessionId, username);
  if (refus !== null) return { refus };
  const sa = sousAgentDe(ctx);
  const { owner, portee } = proprietaireDe(username, sa);
  const lien = sa !== null && sessionId !== null ? liaison(owner, sessionId) : undefined;
  if (lien !== undefined && !lien.sousAgents)
    return {
      refus: refusSecret(
        "secret_not_attached",
        `This browser session was opened for secret '${lien.secret}', which sub-agents may not use.`,
        "Leave this session to the main conversation and return your report; the user can allow sub-agents in the secret's policy (Settings › Secrets).",
      ),
    };
  let service: Awaited<ReturnType<typeof accountService>>;
  try {
    service = await accountService(username);
  } catch (e) {
    const panne = e instanceof BrowserUnavailable ? e : notStarted(username, e);
    return { refus: errPw("browser_sandbox_unavailable", "", { message: panne.message, fix: panne.fix }) };
  }
  return {
    refus: null,
    appel: {
      username,
      client: new ClientNavigateur({
        owner,
        service,
        captures: readMetaField(ctx, "web_captures") === "1",
        vision: readMetaField(ctx, "vision") === "1",
      }),
      ax: s.ax(),
      portee,
    },
  };
}

/** Early refusal of an address: loopback of the sandbox allowed, the rest judged as the relay does (network profile of the sandbox, machine of Elpis). */
export async function refusUrlAppel(appel: Appel, url: unknown): Promise<Dict | null> {
  const texte = typeof url === "string" ? url.trim() : "";
  if (/^about:blank$/iu.test(texte)) return null;
  const u = URL.parse(texte);
  const refus = (motif: string): Dict =>
    errPw("url_blocked", "", {
      message: `Address refused by the browser policy: ${motif}. URL: ${texte.slice(0, 200)}.`,
      fix: "Sites served inside your sandbox are reachable at http://localhost:<port>; other destinations depend on the sandbox network.",
    });
  if (u === null || (u.protocol !== "http:" && u.protocol !== "https:"))
    return refus("only http and https addresses are allowed");
  const hote = u.hostname.replace(/^\[|\]$/gu, "").toLowerCase();
  if (hote === "localhost" || hote.endsWith(".localhost") || /^127\./u.test(hote) || hote === "::1")
    return null;
  const port = Number(u.port || (u.protocol === "https:" ? 443 : 80));
  const v = await accountJudge(appel.username)(hote, port);
  return v.ok ? null : refus(v.motif);
}

/** Integer setting of the environment read at each call; `defaut` when unset, blank or not an integer (warned once). */
export function entierEnv(nom: string, defaut: number): number {
  return envInt(process.env, nom) ?? defaut;
}

/** Validated integer held in [bas, haut]. */
export function borne(v: number, bas: number, haut: number): number {
  return Math.max(bas, Math.min(v, haut));
}

/** The sessions a `/sessions` reply lists (see `parseSessionsList`); `null` for a reply without a list, or for an error of the service, which is no list and is not traced as one. */
export function listeDesSessions(reponse: unknown): ReturnType<typeof parseSessionsList> {
  return estDict(reponse) && reponse["ok"] === false ? null : parseSessionsList(reponse);
}

/** Address of the page after the action: `url` of the result, else the one the service gives. */
export async function urlApres(
  client: ClientNavigateur,
  resultat: unknown,
  sessionId: string,
): Promise<string> {
  const u = estDict(resultat) ? parsePageState(resultat)?.fields.url : undefined;
  return u || client.axGetCurrentUrl(sessionId);
}

/** Timeout on a session with several tabs: the active tab is repeated (read on `/sessions`, which does not take the lock of the busy session); nothing when the session is not found there. */
export async function rappelOngletActif(
  client: ClientNavigateur,
  sessionId: string,
  resultat: unknown,
): Promise<unknown> {
  if (!estDict(resultat) || resultat["ok"] !== false) return resultat;
  const message = typeof resultat["message"] === "string" ? resultat["message"] : "";
  const code = typeof resultat["error"] === "string" ? resultat["error"] : "";
  if (!/timeout/iu.test(`${code} ${message}`) || message.includes("Actions run on tab")) return resultat;
  const liste = listeDesSessions(await client.req("GET", "/sessions"));
  const s = liste?.sessions.find((x) => x.fields.session_id === sessionId)?.fields;
  if (s === undefined || s.tabs <= 1) return resultat;
  const indice = `Actions run on tab index ${s.active_tab} of ${s.tabs} tabs (${s.url}): pw_page(action="tabs") lists them, pw_page(action="tab_switch", index=N) switches.`;
  return {
    ...resultat,
    ...rappelOnglet({ tab_hint: indice, active_tab: s.active_tab, total_tabs: s.tabs }, message),
  };
}
