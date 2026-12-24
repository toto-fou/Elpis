// SPDX-License-Identifier: MIT
/** services/browser/src/events.ts — events of a page: native dialogs, console and network logs, tabs that the page opens or closes, details of a navigation. */
import type { Response } from "express";
import type { Page, Request as PwRequest, Response as PwResponse } from "playwright";

import type { DialogState, NetworkLog, ConsoleLine, Session } from "./context.ts";
import { finalUrl, tlsWarning } from "./nav_util.ts";
import type { TlsWarning } from "./nav_util.ts";
import type { Call } from "./request.ts";
import { hostOf } from "./result_util.ts";
import { requestBody, purgeText, requestCarriesSecret } from "./secret_util.ts";
import { attachTabs, tabUrl } from "./tab_util.ts";
import { noteFailure, tolerated } from "./best-effort.ts";

// Native dialogs: without a handler the first confirm() blocks the page; a policy can be armed for the next ones, the default accepts them.
export function makeDialogState(): DialogState {
  return { pending: null, last: null, count: 0, history: [] };
}

// What the browser does when nothing is armed, told in each status.
export const DIALOG_DEFAULT_WHEN_UNARMED = "accept";

function attachDialogHandler(page: Page, dialogState: DialogState): void {
  page.on("dialog", async (dialog) => {
    const type = dialog.type();
    const message = purgeText(dialog.message(), dialogState.forms);
    let action = DIALOG_DEFAULT_WHEN_UNARMED;
    let input = "";
    const pol = dialogState.pending;
    const armed = !!(pol && (pol.sticky || pol.remaining > 0));
    if (armed) {
      action = pol.action === "dismiss" ? "dismiss" : "accept";
      input = pol.input_text || "";
      if (!pol.sticky) {
        pol.remaining -= 1;
        if (pol.remaining <= 0) dialogState.pending = null;
      }
    }
    dialogState.count += 1;
    dialogState.last = {
      type,
      message,
      action,
      input_text: input,
      seq: dialogState.count,
      policy: armed ? "armed" : "default",
    };
    dialogState.history.push(dialogState.last);
    if (dialogState.history.length > 20) dialogState.history.shift();
    console.log(
      `[DIALOG] ${type}: ${message} → ${action}${input ? ` ("${input}")` : ""}${armed ? "" : " (default)"}`,
    );
    try {
      if (action === "dismiss") await dialog.dismiss();
      else if (type === "prompt") await dialog.accept(input);
      else await dialog.accept();
    } catch (e) {
      noteFailure("evenements.attachDialogHandler", e);
      /* dialog already handled */
    }
  });
}
// Documents are kept besides xhr and fetch (a login is a navigation). During a login (`networkLog.forms`): console purged, requests without their body, the one that carries the password left out with its response.
const NET_TYPES = new Set(["document", "xhr", "fetch"]);
const droppedRequests = new WeakSet<PwRequest>();
export const documentWithoutFragment = (u: unknown): string => String(u || "").split("#")[0]!;
function attachPageLoggers(page: Page, consoleLogs: ConsoleLine[], networkLog: NetworkLog): void {
  if (page.__pwLoggersAttached) return;
  page.__pwLoggersAttached = true;
  // Each entry carries the address of its document (without fragment): an inspection returns those of the current one only.
  const note = (line: string): void => {
    consoleLogs.push({ line, doc: documentWithoutFragment(page.url()) });
    if (consoleLogs.length > 100) consoleLogs.shift();
  };
  page.on("console", (msg) => {
    if (["error", "warning"].includes(msg.type()))
      note(`[${msg.type()}] ${purgeText(msg.text(), networkLog.forms)}`);
  });
  // An uncaught exception of the page (onload included), which the console does not show.
  page.on("pageerror", (err) =>
    note(`[pageerror] ${purgeText(String(err?.message || err), networkLog.forms)}`),
  );
  const pageHost = (): string => {
    try {
      return hostOf(page.url());
    } catch (e) {
      noteFailure("evenements.pageHost", e);
      return "";
    }
  };
  const entry = (req: PwRequest, rtype: string) => {
    const url = req.url();
    const host = hostOf(url);
    let sameOrigin = host !== "" && host === pageHost();
    // A main navigation to another host becomes the page: same origin from then on (login redirect, SSO).
    try {
      if (rtype === "document" && req.isNavigationRequest() && req.frame() === page.mainFrame())
        sameOrigin = true;
    } catch (e) {
      noteFailure("evenements.entry", e);
      /* frame detached */
    }
    return { url: url.substring(0, 300), type: rtype, host, same_origin: sameOrigin };
  };
  page.on("request", (req): WeakSet<PwRequest> | void => {
    const rtype = req.resourceType();
    if (!NET_TYPES.has(rtype)) return;
    const forms = networkLog.forms;
    if (forms && requestCarriesSecret(req.url(), requestBody(req), forms)) return droppedRequests.add(req);
    networkLog.push({
      ts: Date.now(),
      dir: "REQ",
      method: req.method(),
      ...entry(req, rtype),
      postData: forms ? null : req.postData()?.substring(0, 500) || null,
    });
    if (networkLog.length > 300) networkLog.shift();
  });
  page.on("response", (resp) => {
    const req = resp.request();
    const rtype = req.resourceType();
    if (!NET_TYPES.has(rtype) || droppedRequests.has(req)) return;
    networkLog.push({ ts: Date.now(), dir: "RES", status: resp.status(), ...entry(req, rtype) });
    if (networkLog.length > 300) networkLog.shift();
  });
}

// Routes that manage the tabs themselves: their errors do not repeat the active tab.
const TAB_ROUTES = new Set(["/new_tab", "/switch_tab", "/close_tab", "/list_tabs"]);

// Follows the tabs of a page: its popups adopted, its closing taken out of the session.
function followTabs(s: Session, page: Page): void {
  if (page.__elpisTabsTracked) return;
  page.__elpisTabsTracked = true;
  page.on("popup", (popup) => adoptTab(s, popup));
  page.on("close", () => removeTab(s, page));
}

// New tab of the session (tab_new, popup): dialogs, logs and its own popups.
export function wireTab(s: Session, page: Page): void {
  attachDialogHandler(page, s.dialogState);
  attachPageLoggers(page, s.consoleLogs, s.networkLog);
  followTabs(s, page);
}

// A popup joins the session without becoming the active tab; the next reply announces it.
function adoptTab(s: Session, page: Page): void {
  if (s.tabs.includes(page) || page.isClosed()) return;
  wireTab(s, page);
  s.tabs.push(page);
  (s.openedTabs ||= []).push(page);
  console.log(`[TABS] onglet ouvert par la page (${s.tabs.length} onglets)`);
}

// A closed tab leaves the session; if it was active its neighbour takes its place (announced when the page closed by itself).
export function removeTab(s: Session, page: Page): void {
  const i = s.tabs.indexOf(page);
  if (i < 0) return;
  s.tabs.splice(i, 1);
  s.openedTabs = (s.openedTabs || []).filter((p) => p !== page);
  if (s.page === page && s.tabs.length) s.page = s.tabs[Math.min(i, s.tabs.length - 1)]!;
  if (!page.__elpisClosedByService) (s.closedTabs ||= []).push({ index: i, url: tabUrl(page) });
}

// JSON reply of a session route: tabs that the page opened or closed are announced (after a short wait for a click), the active tab is repeated on an error.
export function announceTabs(req: Call, res: Response): void {
  const s = req.session!;
  const send = res.json.bind(res);
  res.json = function (this: Response, payload?: unknown): Response {
    const announce = req.path !== "/stop" && (req.method === "POST" || req.path === "/list_tabs");
    if (!announce || !payload || typeof payload !== "object" || Array.isArray(payload)) return send(payload);
    try {
      attachTabs(payload, {
        tabs: s.tabs,
        page: s.page,
        opened: (s.openedTabs || []).splice(0),
        closed: (s.closedTabs || []).splice(0),
        error: this.statusCode >= 400 && !TAB_ROUTES.has(req.path),
      });
    } catch (e) {
      console.warn("[TABS] annonce impossible :", (e as Error).message);
    }
    return send(payload);
  };
}

/** What a navigation that answered adds to the reply. */
interface DetailsNavigation {
  http_status?: number;
  final_url?: string;
  tls_warning?: TlsWarning;
}

// HTTP status, final address (redirect) and TLS warning of a navigation that answered.
export async function detailsNavigation(
  resp: PwResponse | null | undefined,
  target: unknown,
  arrival: string | null | undefined,
): Promise<DetailsNavigation> {
  if (!resp) return {};
  const d: DetailsNavigation = {};
  try {
    d.http_status = resp.status();
  } catch (e) {
    noteFailure("evenements.detailsNavigation", e);
    /* response detached */
  }
  const fin = finalUrl(target, arrival);
  if (fin) d.final_url = fin;
  const tls = tlsWarning(await resp.securityDetails().catch(tolerated("evenements.securityDetails", null)));
  if (tls) d.tls_warning = tls;
  return d;
}
