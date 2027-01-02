// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/browser/call.ts — call of a pw_* tool: account, refusal of another account's session or, for a sub-agent, of a session opened for a secret that leaves sub-agents out, client of the service for the owner, AX memory of the host's database. */
import { isIPv4 } from "node:net";

import { estDict, webAddress } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { envInt } from "@elpis/config";
import type { Base } from "@elpis/db";
import {
  BrowserClient,
  errPw,
  parsePageState,
  parseSessionsList,
  pwOwner,
  pwOwnerEnfant,
  tabReminder,
  first,
  foreignSessionRefusal,
} from "@elpis/browser";
import { getUsername, readMetaField } from "@elpis/mcp-tools";
import type { ContexteAppel } from "@elpis/mcp-tools";
import { current, lireSousAgent } from "@elpis/security";
import type { SousAgentHote } from "@elpis/security";

import type { Journal } from "../../journal";
import {
  accountJudge,
  accountService,
  browserAsks,
  BrowserUnavailable,
  notStarted,
  reportVisit,
  visitApproved,
} from "./sandbox-service";
import { binding } from "./bindings";
import { refusSecret } from "./secrets";
import type { PortSecrets } from "./secrets";

/** Services of a pw_* tool: AX database of the host (`null` = AX memory off), log, vault of the core (absent: ordinary sessions only). */
export interface ServicesBrowser {
  readonly ax: () => Base | null;
  readonly journal: Journal;
  readonly secrets?: PortSecrets | null;
}

/** Role of the caller towards the browser: the chat (session of the account), a sub-agent with an isolated session (its own only), a sub-agent on the session of the account. */
type BrowserScope = "compte" | "isolee" | "compte-delegue";

export interface Call {
  readonly username: string;
  readonly client: BrowserClient;
  readonly ax: Base | null;
  readonly scope: BrowserScope;
}

/** Sub-agent of the call (verified identity, else `_meta`); `null` for the chat. */
export function subAgentOf(ctx: ContexteAppel): SousAgentHote | null {
  return current()?.subagent ?? lireSousAgent(ctx.meta?.["subagent"]);
}

/** Owner that the service sees: the account, or the hash of the child with an isolated session (its sessions, quota and cleaning never touch those of the account nor of a sibling). */
export function ownerOf(username: string, sa: SousAgentHote | null): { owner: string; scope: BrowserScope } {
  if (sa === null) return { owner: pwOwner(username), scope: "compte" };
  if (sa.browser_session === "user") return { owner: pwOwner(username), scope: "compte-delegue" };
  return { owner: pwOwnerEnfant(username, sa.id), scope: "isolee" };
}

/** First step of each tool: a refusal (session unknown or of another account; session opened for a secret whose policy leaves sub-agents out, for a sub-agent), or the call in the name of the account or of the isolated child, with the images asked for by the core (`_meta`). */
export async function openCall(
  ctx: ContexteAppel,
  s: ServicesBrowser,
  sessionId: string | null,
): Promise<{ refus: Dict } | { refus: null; appel: Call }> {
  const username = getUsername(ctx);
  const refusal = await foreignSessionRefusal(sessionId, username);
  if (refusal !== null) return { refus: refusal };
  const sa = subAgentOf(ctx);
  const { owner, scope } = ownerOf(username, sa);
  const link = sa !== null && sessionId !== null ? binding(owner, sessionId) : undefined;
  if (link !== undefined && !link.subAgents)
    return {
      refus: refusSecret(
        "secret_not_attached",
        `This browser session was opened for secret '${link.secret}', which sub-agents may not use.`,
        "Leave this session to the main conversation and return your report; the user can allow sub-agents in the secret's policy (Settings › Secrets).",
      ),
    };
  let service: Awaited<ReturnType<typeof accountService>>;
  try {
    service = await accountService(username);
  } catch (e) {
    const outage = e instanceof BrowserUnavailable ? e : notStarted(username, e);
    return { refus: errPw("browser_sandbox_unavailable", "", { message: outage.message, fix: outage.fix }) };
  }
  return {
    refus: null,
    appel: {
      username,
      client: new BrowserClient({
        owner,
        service,
        captures: readMetaField(ctx, "web_captures") === "1",
        vision: readMetaField(ctx, "vision") === "1",
      }),
      ax: s.ax(),
      scope,
    },
  };
}

/** What does not act on the page shown: a site the user refused can still be left. */
const LEAVES: ReadonlySet<string> = new Set([
  ...["goto", "back", "forward"],
  ...["tabs", "tab_new", "tab_switch", "tab_close"],
]);

/** Runs a tool on the page of a session: the refusal of `openCall`, else that of a site shown that the user has not let open, before the tool acts on it (unless it `leaves`) and before it says what it shows. */
export async function onPage(
  ctx: ContexteAppel,
  s: ServicesBrowser,
  sessionId: string,
  run: (call: Call) => Promise<unknown>,
  leaves = false,
): Promise<unknown> {
  const o = await openCall(ctx, s, sessionId);
  if (o.refus !== null) return o.refus;
  const refusal = leaves ? null : await pageRefusal(o.appel, sessionId);
  if (refusal !== null) return refusal;
  const result = await run(o.appel);
  return (await pageRefusal(o.appel, sessionId)) ?? result;
}

/** Tool of a session, on its page (`onPage`). */
export const onSession =
  <A extends { readonly session_id: string }>(
    s: ServicesBrowser,
    run: (call: Call, args: A, raw: Dict) => Promise<unknown>,
  ) =>
  (args: A, ctx: ContexteAppel, raw: Dict): Promise<unknown> => {
    const { action, do: gesture, op } = args as Readonly<Record<string, unknown>>;
    const leaves = LEAVES.has(first(action, gesture, op));
    return onPage(ctx, s, args.session_id, (call) => run(call, args, raw), leaves);
  };

/** Loopback of the sandbox, which the browser joins without leaving it. */
const isInside = (host: string): boolean =>
  /(?:^|\.)localhost$/u.test(host) || (isIPv4(host) && host.startsWith("127.")) || host === "::1";

const notApproved = (host: string, sessionId: string | null): Dict =>
  errPw("site_not_approved", "", {
    message: `The user did not let the browser open ${host}.`,
    fix: "Do not retry it: go back (pw_act action='back'), open another page or go on without it.",
    ...(sessionId === null ? {} : { session_id: sessionId }),
  });

/** Refusal of the page shown: a link or a redirect led to a site the user has not let open, or its address is not known (the error of the service then, as of a closed session). */
export async function pageRefusal(call: Call, sessionId: string): Promise<Dict | null> {
  if (!browserAsks(call.username)) return null;
  const page = await call.client.currentPage(sessionId);
  if (page.url === "") return page.error ?? notApproved("a page whose address it does not give", sessionId);
  const d = webAddress(page.url);
  if (d === null || isInside(d.host)) return null;
  const v = await accountJudge(call.username)(d.host, d.port);
  // What its network refuses is not joined: nothing to ask.
  if (!v.ok || (await visitApproved(call.username, d.host, d.port, v.local !== false, "page"))) return null;
  return notApproved(d.host, sessionId);
}

/** Early refusal of an address: loopback of the sandbox allowed, the rest judged as the relay does (network profile of the sandbox, machine of Elpis), then up to the user. */
export async function callUrlRefusal(call: Call, url: unknown): Promise<Dict | null> {
  const text = typeof url === "string" ? url.trim() : "";
  if (/^about:blank$/iu.test(text)) return null;
  const d = webAddress(text);
  const refusal = (reason: string): Dict =>
    errPw("url_blocked", "", {
      message: `Address refused by the browser policy: ${reason}. URL: ${text.slice(0, 200)}.`,
      fix: "Sites served inside your sandbox are reachable at http://localhost:<port>; other destinations depend on the sandbox network.",
    });
  if (d === null) return refusal("only http and https addresses are allowed");
  const { host, port } = d;
  if (isInside(host)) return null;
  const v = await accountJudge(call.username)(host, port);
  if (v.ok)
    return (await visitApproved(call.username, host, port, v.local !== false, "address"))
      ? null
      : notApproved(host, null);
  // The browser never gets to ask for it: its relay cannot report it.
  reportVisit(call.username, host, port, v);
  return refusal(v.reason);
}

/** Integer setting of the environment read at each call; `fallback` when unset, blank or not an integer (warned once). */
export function envInteger(name: string, fallback: number): number {
  return envInt(process.env, name) ?? fallback;
}

/** Validated integer held in [bas, haut]. */
export function clamp(v: number, low: number, high: number): number {
  return Math.max(low, Math.min(v, high));
}

/** The sessions a `/sessions` reply lists (see `parseSessionsList`); `null` for a reply without a list, or for an error of the service, which is no list and is not traced as one. */
export function sessionList(response: unknown): ReturnType<typeof parseSessionsList> {
  return estDict(response) && response["ok"] === false ? null : parseSessionsList(response);
}

/** Address of the page after the action: `url` of the result, else the one the service gives. */
export async function urlAfter(client: BrowserClient, result: unknown, sessionId: string): Promise<string> {
  const u = estDict(result) ? parsePageState(result)?.fields.url : undefined;
  return u || client.axGetCurrentUrl(sessionId);
}

/** Timeout on a session with several tabs: the active tab is repeated (read on `/sessions`, which does not take the lock of the busy session); nothing when the session is not found there. */
export async function activeTabReminder(
  client: BrowserClient,
  sessionId: string,
  result: unknown,
): Promise<unknown> {
  if (!estDict(result) || result["ok"] !== false) return result;
  const message = typeof result["message"] === "string" ? result["message"] : "";
  const code = typeof result["error"] === "string" ? result["error"] : "";
  if (!/timeout/iu.test(`${code} ${message}`) || message.includes("Actions run on tab")) return result;
  const list = sessionList(await client.req("GET", "/sessions"));
  const s = list?.sessions.find((x) => x.fields.session_id === sessionId)?.fields;
  if (s === undefined || s.tabs <= 1) return result;
  const hint = `Actions run on tab index ${s.active_tab} of ${s.tabs} tabs (${s.url}): pw_page(action="tabs") lists them, pw_page(action="tab_switch", index=N) switches.`;
  return {
    ...result,
    ...tabReminder({ tab_hint: hint, active_tab: s.active_tab, total_tabs: s.tabs }, message),
  };
}
